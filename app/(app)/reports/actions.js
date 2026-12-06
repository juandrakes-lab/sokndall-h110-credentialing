"use server";

import { createHash, randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/org";
import { SHARE_DAYS, buildReportSnapshot } from "@/lib/reports";
import { sendPreview } from "@/lib/client-status-email";

// Client status reports (pedido 2026-10-19, función 1). Everything runs as
// the signed-in user: the snapshot is read through their RLS-scoped client,
// and cred_reports' own RLS only lets them write reports for a client they
// can reach — the active client, which getAppContext already limits to theirs.

export async function generateReport() {
  const { supabase, client, practice, org } = await getAppContext();
  if (!client) throw new Error("No client is open.");
  const data = await buildReportSnapshot(supabase, { client, practice });
  // A demo's report says so on its face, link included (lib/demo.js).
  if (org?.demo) data.demo = true;
  const { data: row, error } = await supabase.from("cred_reports").insert({ client_org_id: client.id, data }).select("id").single();
  if (error) throw new Error(error.message);
  revalidatePath("/reports");
  redirect(`/report/${row.id}`);
}

async function siteOrigin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return process.env.NEXT_PUBLIC_SITE_URL ?? "https://sokndall.com";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

// A new read-only link for one report. The token is shown once; only its
// sha256 is stored. Replacing a link makes the old one stop working.
export async function createShareLink(reportId, _prev, formData) {
  const days = Number(formData.get("days"));
  if (!SHARE_DAYS.includes(days)) return { error: "Choose how long the link lasts." };
  const { supabase, org } = await getAppContext();
  const token = randomBytes(32).toString("base64url");
  // A demo's link never outlives the demo.
  const until = Math.min(Date.now() + days * 86400000, org?.demo?.expires_at ? new Date(org.demo.expires_at).getTime() : Infinity);
  const { error } = await supabase
    .from("cred_reports")
    .update({
      share_token_hash: createHash("sha256").update(token).digest("hex"),
      share_expires_at: new Date(until).toISOString(),
    })
    .eq("id", reportId)
    .select("id")
    .single();
  if (error) return { error: "That report isn't available to you." };
  revalidatePath("/reports");
  return { url: `${await siteOrigin()}/shared/report/${token}`, days };
}

export async function revokeShareLink(reportId) {
  const { supabase } = await getAppContext();
  const { error } = await supabase.from("cred_reports").update({ share_revoked_at: new Date().toISOString() }).eq("id", reportId);
  if (error) throw new Error(error.message);
  revalidatePath("/reports");
}

export async function deleteReport(reportId) {
  const { supabase } = await getAppContext();
  const { error } = await supabase.from("cred_reports").delete().eq("id", reportId);
  if (error) throw new Error(error.message);
  revalidatePath("/reports");
}


// Live link (pedido 2026-11-16, punto 2): one per client, always current, no
// expiry. Shown once; a new one replaces the old. The database checks the
// person can work on this client and that the account is writable.
export async function createLiveLink(_prev) {
  const { supabase, client } = await getAppContext();
  if (!client) return { error: "No client is open." };
  const token = randomBytes(32).toString("base64url");
  const { error } = await supabase.rpc("cred_create_live_link", {
    p_client_org_id: client.id,
    p_token_hash: createHash("sha256").update(token).digest("hex"),
  });
  if (error) return { error: error.message.replace(/^[A-Z_]+: /, "") };
  revalidatePath("/reports");
  return { url: `${await siteOrigin()}/status/${token}` };
}

export async function revokeLiveLink() {
  const { supabase, client } = await getAppContext();
  const { error } = await supabase.rpc("cred_revoke_live_link", { p_client_org_id: client.id });
  if (error) throw new Error(error.message);
  revalidatePath("/reports");
}


// Weekly status email to the client (pedido 2026-12-06). The database checks
// access, the account being writable, 1-3 addresses, and keeps unsubscribed
// addresses unsubscribed.
export async function saveClientStatusEmail(_prev, formData) {
  const { supabase, client } = await getAppContext();
  if (!client) return { error: "No client is open." };
  const enabled = formData.get("enabled") === "on";
  const emails = [0, 1, 2].map((i) => formData.get(`email${i}`)?.toString().trim() ?? "").filter(Boolean);
  const bad = emails.find((e) => !/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(e));
  if (bad) return { error: `"${bad}" doesn't look like an email address.` };
  const weekday = Number(formData.get("weekday"));
  const { error } = await supabase.rpc("cred_set_client_status_email", {
    p_client_org_id: client.id,
    p_enabled: enabled,
    p_emails: emails,
    p_weekday: weekday,
  });
  if (error) return { error: error.message.replace(/^[A-Z_]+: /, "") };
  revalidatePath("/reports");
  revalidatePath("/clients");
  return { notice: enabled ? "Saved. The weekly email is on." : "Saved. The weekly email is off.", at: Date.now() };
}

export async function sendClientStatusPreview() {
  const { supabase, user, org, client } = await getAppContext();
  if (!client || !user?.email) return { error: "No client is open." };
  const { data: directory } = await supabase.rpc("cred_org_directory");
  const owner = (directory ?? []).find((d) => d.role === "owner");
  try {
    await sendPreview(supabase, { org, client, to: user.email, replyTo: owner?.email });
  } catch (err) {
    return { error: `Couldn't send the preview: ${err.message}` };
  }
  return { notice: `Preview sent to ${user.email}.`, at: Date.now() };
}
