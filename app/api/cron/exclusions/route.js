import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron";
import { createAdminClient } from "@/lib/supabase/admin";
import { SOURCES, alertText, checkAll, refreshOig, refreshSam } from "@/lib/exclusions";
import { claimAndSend } from "@/lib/notifications/send";
import { renderExclusionEmail } from "@/lib/notifications/email";
import { demoOrgIds } from "@/lib/demo-cron";

// Daily (vercel.json): refresh OIG's LEIE when OIG has published a new file
// (monthly, after the 10th) and SAM.gov's daily extract, check every active
// provider against both, and email each account owner the possible matches
// they haven't been told about. ?org=<id> narrows the check and the emails to
// one organization (verification); &import=0 skips the downloads.
export const maxDuration = 300;

export async function GET(request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(request.url);
  const org = url.searchParams.get("org");
  const admin = createAdminClient();
  const out = { imports: [], flagged: 0, emails: [] };

  if (url.searchParams.get("import") !== "0") {
    // One list failing never stops the other, nor the check.
    for (const refresh of [refreshOig, refreshSam]) {
      try {
        out.imports.push(await refresh(admin));
      } catch (err) {
        out.imports.push({ error: err.message });
      }
    }
  }

  try {
    out.flagged = (await checkAll(admin, { orgId: org })).length;
    out.emails = await notify(admin, org);
  } catch (err) {
    return NextResponse.json({ ...out, error: err.message }, { status: 500 });
  }
  return NextResponse.json(out);
}

// Every open possible match, grouped per account; the notification log makes
// sure each one (provider + list + list entry) is emailed once.
async function notify(admin, orgId) {
  let q = admin
    .from("cred_provider_exclusion_checks")
    .select("provider_id, source, org_id, match_key, match, cred_providers!inner(first_name, last_name, status), cred_client_orgs!inner(name, archived_at)")
    .eq("status", "possible_match")
    .eq("cred_providers.status", "active")
    .is("cred_client_orgs.archived_at", null);
  if (orgId) q = q.eq("org_id", orgId);
  const { data: rows, error } = await q;
  if (error) throw new Error(error.message);
  const demos = await demoOrgIds(admin);
  const byOrg = new Map();
  for (const r of rows ?? []) {
    if (demos.has(r.org_id)) continue;
    if (!byOrg.has(r.org_id)) byOrg.set(r.org_id, []);
    byOrg.get(r.org_id).push(r);
  }

  const results = [];
  for (const [id, items] of byOrg) {
    const { data: org } = await admin.from("cred_organizations").select("name, owner_user_id").eq("id", id).single();
    const { data: owner } = await admin.auth.admin.getUserById(org.owner_user_id);
    if (!owner?.user?.email) continue;
    const { data: clients } = await admin.from("cred_client_orgs").select("id").eq("org_id", id).is("archived_at", null);
    const multi = (clients ?? []).length > 1;
    const keyOf = (r) => `exclusion:${r.provider_id}:${r.source}:${r.match_key}`;
    const outcome = await claimAndSend(admin, {
      orgId: id,
      kind: "exclusion",
      recipient: owner.user.email,
      cc: null,
      keys: items.map(keyOf),
      build: (keys) =>
        renderExclusionEmail(
          org.name,
          items
            .filter((r) => keys.has(keyOf(r)))
            .map((r) => {
              const who = `${r.cred_providers.first_name} ${r.cred_providers.last_name}`;
              return {
                who,
                client: multi ? r.cred_client_orgs.name : null,
                source: SOURCES[r.source].label,
                text: alertText(r.source, who),
                path: `/providers/${r.provider_id}#exclusions`,
                search: SOURCES[r.source].search,
                match: r.match,
              };
            })
        ),
    });
    results.push({ org: id, to: owner.user.email, ...outcome });
  }
  return results;
}
