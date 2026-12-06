import { createAdminClient } from "@/lib/supabase/admin";
import { buildReportSnapshot } from "@/lib/reports";
import { logoUrl, parseStatusToken, statusTokenValid } from "@/lib/client-status-email";

// Live client status link (pedido 2026-11-16, punto 2): the public page
// app/status/[token] shows one client's current status, rebuilt on every
// visit. Nobody signs in, so it reads with the service role — the third
// documented exception in lib/supabase/admin.js. The token resolves to one
// client (cred_live_link_client: not revoked, client not archived, demo not
// over) and every read in buildReportSnapshot is filtered by that client's id.
export async function liveReport(token) {
  if (typeof token !== "string" || token.length < 32 || token.length > 100) return null;
  const admin = createAdminClient();
  const weekly = parseStatusToken(token);
  const link = weekly ? await weeklyEmailLink(admin, weekly) : (await admin.rpc("cred_live_link_client", { p_token: token })).data?.[0];
  if (!link) return null;

  const [{ data: client }, { data: practice }] = await Promise.all([
    admin.from("cred_client_orgs").select("id, name").eq("id", link.client_org_id).single(),
    admin.from("cred_practices").select("legal_name").eq("client_org_id", link.client_org_id).maybeSingle(),
  ]);
  if (!client) return null;
  const data = await buildReportSnapshot(admin, { client, practice });
  if (link.demo) data.demo = true;
  // The firm's name and logo on top (pedido 2026-12-06): the client sees
  // their credentialing team, with a small "Powered by Sokndall".
  const { data: org } = await admin.from("cred_organizations").select("name, logo_path").eq("id", link.org_id).single();
  data.firm = { name: org?.name ?? null, logo: logoUrl(admin, org?.logo_path) };
  if (!weekly) {
    await admin
      .from("cred_live_links")
      .update({ last_viewed_at: new Date().toISOString() })
      .eq("client_org_id", link.client_org_id)
      .is("revoked_at", null);
  }
  return data;
}

// The link in the weekly status email (lib/client-status-email.js): signed,
// valid while that client's email is on and the client isn't archived, and
// — for a demo — while the demo lasts. Same answer shape as cred_live_link_client.
async function weeklyEmailLink(admin, parsed) {
  const { data: s } = await admin
    .from("cred_client_status_emails")
    .select("client_org_id, org_id, enabled, link_nonce, cred_client_orgs!inner(archived_at)")
    .eq("client_org_id", parsed.clientId)
    .maybeSingle();
  if (!s?.enabled || s.cred_client_orgs?.archived_at || !statusTokenValid(parsed, s.link_nonce)) return null;
  const { data: demo } = await admin.from("cred_demos").select("revoked_at, expires_at").eq("org_id", s.org_id).maybeSingle();
  if (demo && (demo.revoked_at || (demo.expires_at && new Date(demo.expires_at) <= new Date()))) return null;
  return { client_org_id: s.client_org_id, org_id: s.org_id, demo: Boolean(demo) };
}
