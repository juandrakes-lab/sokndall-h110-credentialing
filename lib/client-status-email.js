import { createHmac, timingSafeEqual } from "node:crypto";
import { addDays, credentialLabel, daysUntil, formatDate, todayISO } from "@/lib/credentials";
import { ENROLLMENT_STATUS_LABELS, IN_FLIGHT, PAYER_SELECT, resolvePayer, stalledDays } from "@/lib/enrollments";
import { sendEmail } from "@/lib/resend";

// Weekly status email to the firm's client (pedido 2026-12-06). One client
// per email, always: every read below is filtered by that client's id as well
// as by RLS — the cron runs it with the service role, where the filter is the
// only wall between clients (the same rule as lib/reports.js).
//
// Links are signed, not stored: HMAC with a key derived from the server's
// service key, so nothing new has to be configured and nothing secret sits in
// the database. "See full status" carries the client's link_nonce, which
// changes when the email is turned off — old emails' links stop with it.

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
export const EXPIRY_DAYS = 60;
export const MAX_RECIPIENTS = 3;

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://sokndall.com").replace(/\/$/, "");

function sign(kind, payload) {
  const key = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").update("sokndall/client-status-email/v1").digest();
  return createHmac("sha256", key).update(`${kind}:${payload}`).digest("base64url").slice(0, 32);
}
function same(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// /status/w.<client id>.<signature>
export function statusToken(clientId, nonce) {
  return `w.${clientId}.${sign("status", `${clientId}:${nonce}`)}`;
}
export function parseStatusToken(token) {
  const m = /^w\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{32})$/.exec(token ?? "");
  return m && UUID.test(m[1]) ? { clientId: m[1], sig: m[2] } : null;
}
export function statusTokenValid(parsed, nonce) {
  return Boolean(parsed && nonce && same(parsed.sig, sign("status", `${parsed.clientId}:${nonce}`)));
}

// /unsubscribe/client?t=<recipient id>.<signature>
export function unsubscribeToken(recipientId) {
  return `${recipientId}.${sign("unsub", recipientId)}`;
}
export function parseUnsubscribeToken(token) {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{32})$/.exec(token ?? "");
  if (!m || !UUID.test(m[1]) || !same(m[2], sign("unsub", m[1]))) return null;
  return m[1];
}

// 1 = Monday … 7 = Sunday, US Eastern (todayISO is Eastern).
export function weekdayET(iso = todayISO()) {
  const [y, mo, d] = iso.split("-").map(Number);
  const w = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}
// The next date the email goes out, from today (today counts if it hasn't gone yet).
export function nextSendDate(weekday, lastSentAt) {
  const today = todayISO();
  const sentToday = lastSentAt && lastSentAt.slice(0, 10) >= addDays(today, -1) && weekdayET(today) === weekday;
  for (let i = sentToday ? 1 : 0; i < 8; i++) {
    const d = addDays(today, i);
    if (weekdayET(d) === weekday) return d;
  }
  return today;
}

export function logoUrl(supabase, path) {
  return path ? supabase.storage.from("cred-logos").getPublicUrl(path).data.publicUrl : null;
}

// The week of one client, from any client (RLS session or service role).
export async function clientWeek(db, clientId) {
  const only = (q) => q.eq("client_org_id", clientId);
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const [{ data: providers }, { data: payerRows }, { data: enrollments }, { data: events }, { data: credentials }] = await Promise.all([
    only(db.from("cred_providers").select("id, first_name, last_name").eq("status", "active")),
    only(db.from("cred_payers_org").select(PAYER_SELECT)),
    only(db.from("cred_enrollments").select("id, provider_id, payer_id, status, status_changed_at, pending_request")),
    only(db.from("cred_enrollment_events").select("enrollment_id, from_status, to_status, created_at")).gte("created_at", since).order("created_at"),
    only(db.from("cred_credentials").select("provider_id, type, custom_name, state, expiration_date")),
  ]);
  const people = new Map((providers ?? []).map((p) => [p.id, `${p.first_name} ${p.last_name}`]));
  const payers = new Map((payerRows ?? []).map(resolvePayer).map((p) => [p.id, p]));
  const apps = (enrollments ?? []).filter((e) => people.has(e.provider_id) && payers.has(e.payer_id));
  const byId = new Map(apps.map((e) => [e.id, e]));
  const line = (e) => ({ provider: people.get(e.provider_id), payer: payers.get(e.payer_id).name });

  // The last move of each application this week (first "from", last "to").
  const moved = new Map();
  for (const ev of events ?? []) {
    if (!byId.has(ev.enrollment_id)) continue;
    const prev = moved.get(ev.enrollment_id);
    moved.set(ev.enrollment_id, { from: prev ? prev.from : ev.from_status, to: ev.to_status, at: ev.created_at });
  }
  const changes = [...moved.entries()]
    .filter(([, m]) => m.from !== m.to)
    .map(([id, m]) => ({ ...line(byId.get(id)), from: m.from ? ENROLLMENT_STATUS_LABELS[m.from] : null, to: ENROLLMENT_STATUS_LABELS[m.to], toStatus: m.to, at: m.at }))
    .sort((a, b) => a.provider.localeCompare(b.provider));

  const approved = changes.filter((c) => c.toStatus === "approved");
  const otherChanges = changes.filter((c) => c.toStatus !== "approved");
  const waiting = apps
    .filter((e) => e.status === "info_requested")
    .map((e) => ({ ...line(e), request: e.pending_request ?? null }));
  const stalled = apps
    .map((e) => ({ e, days: stalledDays(e, payers.get(e.payer_id)) }))
    .filter((x) => x.days !== null && x.e.status !== "info_requested")
    .map(({ e, days }) => ({ ...line(e), status: ENROLLMENT_STATUS_LABELS[e.status], days }))
    .sort((a, b) => b.days - a.days);
  const expiring = (credentials ?? [])
    .filter((c) => people.has(c.provider_id) && c.expiration_date && daysUntil(c.expiration_date) <= EXPIRY_DAYS)
    .map((c) => ({ provider: people.get(c.provider_id), credential: credentialLabel(c.type, c) + (c.state ? ` (${c.state})` : ""), date: c.expiration_date, days: daysUntil(c.expiration_date) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const inProgress = apps.filter((e) => e.status === "not_started" || IN_FLIGHT.includes(e.status)).length;

  return { approved, changes: otherChanges, waiting, stalled, expiring, inProgress, total: apps.length };
}

// ---------------------------------------------------------------------------
// The email. Inline styles and tables (mail clients); a plain-text twin.

const INK = "#0f172a";
const MUTED = "#64748b";
const BRAND = "#0e2a2e";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function pill(text, fg, bg) {
  return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:600;white-space:nowrap">${esc(text)}</span>`;
}
const GREEN = ["#15803d", "#f0fdf4"];
const AMBER = ["#b45309", "#fffbeb"];
const RED = ["#b91c1c", "#fef2f2"];
const GREY = ["#475569", "#f1f5f9"];

function section(title, rows) {
  if (!rows.length) return "";
  return `<tr><td style="padding:14px 28px 0;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:${MUTED}">${esc(title)}</td></tr>
<tr><td style="padding:6px 28px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e2e8f0">${rows.join("")}</table></td></tr>`;
}
function row(title, detail, right) {
  return `<tr><td style="padding:10px 0;border-bottom:1px solid #e2e8f0;font-size:14px"><div style="font-weight:600;color:${INK}">${esc(title)}</div>${detail ? `<div style="color:${MUTED};font-size:13px;margin-top:2px">${esc(detail)}</div>` : ""}</td>
<td align="right" style="padding:10px 0 10px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top">${right}</td></tr>`;
}

const LIMIT = 12;
const cap = (list, render) => list.slice(0, LIMIT).map(render).concat(list.length > LIMIT ? [`<tr><td colspan="2" style="padding:10px 0;font-size:13px;color:${MUTED}">and ${list.length - LIMIT} more on the full status page</td></tr>`] : []);

export function renderClientStatusEmail({ firmName, logo, clientName, week, statusUrl, unsubscribeUrl, preview = false }) {
  const w = week;
  const quiet = !w.approved.length && !w.changes.length;
  const subject = `${clientName}: credentialing this week — ${
    w.approved.length ? `${plural(w.approved.length, "approval")}, ` : ""
  }${quiet ? "no changes" : plural(w.approved.length + w.changes.length, "update")}`;

  const headline = quiet
    ? `No changes this week; ${plural(w.inProgress, "application")} in progress.`
    : `${plural(w.approved.length + w.changes.length, "application")} moved this week${w.approved.length ? `, ${w.approved.length} approved` : ""}. ${plural(w.inProgress, "application")} in progress.`;

  const header = logo
    ? `<img src="${esc(logo)}" alt="${esc(firmName)}" height="40" style="display:block;border:0;max-height:40px;max-width:220px;height:40px;width:auto;color:${BRAND};font-size:18px;font-weight:700">`
    : `<div style="font-size:18px;font-weight:700;color:${BRAND}">${esc(firmName)}</div>`;

  const body = [
    section(`Approved this week · ${w.approved.length}`, cap(w.approved, (c) => row(`${c.provider} · ${c.payer}`, c.from ? `Was ${c.from}` : null, pill("Approved", ...GREEN)))),
    section(`Status changes this week · ${w.changes.length}`, cap(w.changes, (c) => row(`${c.provider} · ${c.payer}`, c.from ? `${c.from} → ${c.to}` : `Opened as ${c.to}`, pill(c.to, ...GREY)))),
    section(`Waiting on you or your provider · ${w.waiting.length}`, cap(w.waiting, (c) => row(`${c.provider} · ${c.payer}`, c.request ? `The payer asked for: ${c.request}` : "The payer asked for more information.", pill("Info requested", ...AMBER)))),
    section(`Stalled with the payer · ${w.stalled.length}`, cap(w.stalled, (c) => row(`${c.provider} · ${c.payer}`, `${c.status}, no movement`, pill(`${c.days} days`, ...AMBER)))),
    section(`Credentials expiring in ${EXPIRY_DAYS} days · ${w.expiring.length}`, cap(w.expiring, (c) => row(c.provider, `${c.credential} · ${c.days < 0 ? "expired" : "expires"} ${formatDate(c.date)}`, pill(c.days < 0 ? "Expired" : `${c.days} days`, ...(c.days <= 14 ? RED : AMBER))))),
  ].join("");

  const html = `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:${INK}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;padding:24px 12px"><tr><td align="center">
${preview ? `<p style="max-width:600px;margin:0 0 12px;font-size:13px;color:${AMBER[0]};background:${AMBER[1]};padding:8px 12px;border-radius:8px">Preview: this is what ${esc(clientName)} receives.</p>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
<tr><td style="padding:24px 28px 8px">${header}</td></tr>
<tr><td style="padding:12px 28px 0;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:${MUTED}">Weekly credentialing status</td></tr>
<tr><td style="padding:4px 28px 0;font-size:22px;font-weight:700">${esc(clientName)}</td></tr>
<tr><td style="padding:8px 28px 6px;font-size:15px;line-height:1.5;color:${INK}">${esc(headline)}</td></tr>
${body}
<tr><td style="padding:20px 28px 28px"><a href="${esc(statusUrl)}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 18px;border-radius:8px">See full status</a>
<div style="font-size:12px;color:${MUTED};margin-top:10px">Every provider and payer, updated live. Questions? Reply to this email and it goes to ${esc(firmName)}.</div></td></tr>
</table>
<p style="font-size:11px;color:${MUTED};margin:14px 0 0">Sent weekly by ${esc(firmName)}. <a href="${esc(unsubscribeUrl)}" style="color:${MUTED}">Stop these emails</a></p>
<p style="font-size:11px;color:#94a3b8;margin:6px 0 0">Powered by Sokndall</p>
</td></tr></table></body></html>`;

  const list = (title, items, fmt) => (items.length ? [``, `${title.toUpperCase()} (${items.length})`, ...items.map((i) => `- ${fmt(i)}`)] : []);
  const text = [
    `${firmName}: weekly credentialing status for ${clientName}`,
    "",
    headline,
    ...list("Approved this week", w.approved, (c) => `${c.provider} · ${c.payer}`),
    ...list("Status changes this week", w.changes, (c) => `${c.provider} · ${c.payer}: ${c.from ? `${c.from} -> ${c.to}` : `opened as ${c.to}`}`),
    ...list("Waiting on you or your provider", w.waiting, (c) => `${c.provider} · ${c.payer}${c.request ? `: ${c.request}` : ""}`),
    ...list("Stalled with the payer", w.stalled, (c) => `${c.provider} · ${c.payer}: ${c.status}, ${c.days} days without movement`),
    ...list(`Credentials expiring in ${EXPIRY_DAYS} days`, w.expiring, (c) => `${c.provider}: ${c.credential}, ${formatDate(c.date)}`),
    "",
    `See full status: ${statusUrl}`,
    "",
    `Stop these emails: ${unsubscribeUrl}`,
    "Powered by Sokndall",
  ].join("\n");

  return { subject, html, text };
}

// "Midwest Credentialing via Sokndall" <notifications@…>: the client sees the
// firm; the address stays ours (the domain is the one Resend verified).
export function fromLine(firmName) {
  const raw = process.env.RESEND_FROM_EMAIL ?? "";
  const address = /<([^>]+)>/.exec(raw)?.[1] ?? raw;
  const name = String(firmName ?? "Your credentialing team").replace(/["<>\\\r\n]/g, "").slice(0, 60).trim();
  return `"${name} via Sokndall" <${address}>`;
}

const listUnsubscribe = (url) => ({ "List-Unsubscribe": `<${url}>` });

// Everything one send needs, for a client the caller can read.
async function compose(db, { org, client, settings, recipientId, preview }) {
  const week = await clientWeek(db, client.id);
  const statusUrl = settings?.enabled ? `${SITE()}/status/${statusToken(client.id, settings.link_nonce)}` : `${SITE()}/reports`;
  const unsubscribeUrl = recipientId ? `${SITE()}/unsubscribe/client?t=${unsubscribeToken(recipientId)}` : `${SITE()}/reports`;
  return {
    email: renderClientStatusEmail({ firmName: org.name, logo: logoUrl(db, org.logo_path), clientName: client.name, week, statusUrl, unsubscribeUrl, preview }),
    unsubscribeUrl,
  };
}

// "Send a preview to me" (a Server Action, the person's own RLS session).
export async function sendPreview(supabase, { org, client, to, replyTo }) {
  const { data: settings } = await supabase.from("cred_client_status_emails").select("enabled, link_nonce").eq("client_org_id", client.id).maybeSingle();
  const { email } = await compose(supabase, { org, client, settings, recipientId: null, preview: true });
  await sendEmail({ to, from: fromLine(org.name), replyTo, ...email, subject: `[Preview] ${email.subject}` });
}

// Daily (the alerts cron, service role): the clients whose day is today.
export async function runClientStatusEmails(admin, { orgIds, claimAndSend, demoIds, force = false } = {}) {
  const today = todayISO();
  const weekday = weekdayET(today);
  let q = admin.from("cred_client_status_emails").select("client_org_id, org_id, send_weekday, link_nonce, last_sent_at").eq("enabled", true);
  if (!force) q = q.eq("send_weekday", weekday);
  if (orgIds) q = q.in("org_id", orgIds);
  const { data: rows, error } = await q;
  if (error) throw new Error(error.message);
  const results = [];
  const week = addDays(today, 1 - weekday);

  for (const s of rows ?? []) {
    try {
      if (demoIds?.has(s.org_id)) continue; // a demo never writes to a real client
      const { data: writable } = await admin.rpc("cred_org_writable", { p_org_id: s.org_id });
      if (!writable) continue;
      const [{ data: org }, { data: client }, { data: recipients }] = await Promise.all([
        admin.from("cred_organizations").select("id, name, owner_user_id, logo_path").eq("id", s.org_id).single(),
        admin.from("cred_client_orgs").select("id, name, archived_at").eq("id", s.client_org_id).eq("org_id", s.org_id).single(),
        admin.from("cred_client_status_recipients").select("id, email").eq("client_org_id", s.client_org_id).is("unsubscribed_at", null),
      ]);
      if (!client || client.archived_at || !recipients?.length) continue;
      const { data: owner } = await admin.auth.admin.getUserById(org.owner_user_id);
      let sent = false;
      for (const r of recipients) {
        const outcome = await claimAndSend(admin, {
          orgId: org.id,
          kind: "client_status",
          recipient: r.email,
          cc: null,
          keys: [`client-status:${client.id}:${week}`],
          build: async () => {
            const { email, unsubscribeUrl } = await compose(admin, { org, client, settings: { enabled: true, link_nonce: s.link_nonce }, recipientId: r.id });
            return { ...email, from: fromLine(org.name), replyTo: owner?.user?.email ?? undefined, headers: listUnsubscribe(unsubscribeUrl) };
          },
        });
        if (outcome.status === "sent") sent = true;
        results.push({ client: client.id, to: r.email, ...outcome });
      }
      if (sent) await admin.from("cred_client_status_emails").update({ last_sent_at: new Date().toISOString() }).eq("client_org_id", client.id);
    } catch (err) {
      results.push({ client: s.client_org_id, error: err.message });
    }
  }
  return results;
}
