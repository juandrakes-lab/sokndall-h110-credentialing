import { createPolarClient } from "@/lib/polar";
import { todayISO } from "@/lib/credentials";

// Maintenance providers (founder rules, 2026-12-01; migration
// 20261201000000_cred_maintenance_providers).
//
//   in work      active, with an application not_started / submitted /
//                in_review / info_requested
//   maintenance  active, with none of those (all approved or denied, or none)
//   inactive     no cost
//
// Practice and Billing Co bill each maintenance provider $6 on the next
// invoice, once per month, and only if it had no day in work that month — a
// month with any day in work is billed as active (it counts against the plan
// and its extra providers instead). Solo has no maintenance.
//
// Polar's meter "Maintenance providers" sums the deltas this daily job sends:
// +1 the first time a provider is maintenance in a billing period, -1 if it
// later turns out to have been in work in that same period.

export const MAINTENANCE_PRICE = 6;
export const IN_WORK = ["not_started", "submitted", "in_review", "info_requested"];
export const MAINTENANCE_EVENT = "maintenance_providers";
export const hasMaintenance = (plan) => plan === "practice" || plan === "billing_co";

// The billing period that ends at `periodEnd`: the same day one month before.
export function periodStartOf(periodEnd) {
  if (!periodEnd) return null;
  const d = new Date(periodEnd);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 10);
}

// Each provider's state, for the screens. `supabase` reads with the person's
// own session (RLS): every client they can reach.
export async function providerStates(supabase) {
  const { data: providers } = await supabase
    .from("cred_providers")
    .select("id, first_name, last_name, status, client_org_id, cred_client_orgs(name)")
    .order("last_name");
  const ids = (providers ?? []).map((p) => p.id);
  const { data: open } = ids.length
    ? await supabase.from("cred_enrollments").select("provider_id").in("status", IN_WORK).in("provider_id", ids)
    : { data: [] };
  const working = new Set((open ?? []).map((e) => e.provider_id));
  return (providers ?? []).map((p) => ({
    id: p.id,
    name: `${p.first_name} ${p.last_name}`,
    client: p.cred_client_orgs?.name ?? "",
    state: p.status !== "active" ? "inactive" : working.has(p.id) ? "in_work" : "maintenance",
  }));
}

async function report(ownerUserId, delta) {
  await createPolarClient().events.ingest({
    events: [{ name: MAINTENANCE_EVENT, externalCustomerId: ownerUserId, metadata: { delta } }],
  });
}

// Daily (the alerts cron, service role).
export async function runMaintenanceBilling(admin, { orgIds } = {}) {
  let q = admin
    .from("cred_organizations")
    .select("id, owner_user_id, plan, current_period_end, polar_subscription_id")
    .in("plan", ["practice", "billing_co"])
    .not("polar_subscription_id", "is", null)
    .not("current_period_end", "is", null);
  if (orgIds) q = q.in("id", orgIds);
  const { data: orgs } = await q;
  const today = todayISO();
  const out = [];

  for (const org of orgs ?? []) {
    try {
      const start = periodStartOf(org.current_period_end);
      const { data: providers } = await admin.from("cred_providers").select("id, status, client_org_id, cred_client_orgs!inner(archived_at)").eq("org_id", org.id);
      const live = (providers ?? []).filter((p) => p.status === "active" && !p.cred_client_orgs?.archived_at);
      const ids = live.map((p) => p.id);
      if (!ids.length) continue;

      const [{ data: open }, { data: days }, { data: marks }] = await Promise.all([
        admin.from("cred_enrollments").select("provider_id").in("status", IN_WORK).in("provider_id", ids),
        admin.from("cred_provider_work_days").select("provider_id").eq("org_id", org.id).gte("day", start),
        admin.from("cred_maintenance_marks").select("provider_id, voided_at").eq("org_id", org.id).eq("period_start", start),
      ]);
      const inWork = new Set((open ?? []).map((e) => e.provider_id));
      // Today counts as a day in work for whoever has work open now.
      if (inWork.size) {
        await admin.from("cred_provider_work_days").upsert([...inWork].map((id) => ({ provider_id: id, org_id: org.id, day: today })), { onConflict: "provider_id,day", ignoreDuplicates: true });
      }
      const worked = new Set([...(days ?? []).map((d) => d.provider_id), ...inWork]);
      const marked = new Map((marks ?? []).map((m) => [m.provider_id, m]));

      let added = 0;
      let voided = 0;
      for (const id of ids) {
        if (!worked.has(id) && !marked.has(id)) {
          await report(org.owner_user_id, 1);
          await admin.from("cred_maintenance_marks").insert({ provider_id: id, org_id: org.id, period_start: start });
          added++;
        }
      }
      for (const [id, m] of marked) {
        if (!m.voided_at && worked.has(id)) {
          await report(org.owner_user_id, -1);
          await admin.from("cred_maintenance_marks").update({ voided_at: new Date().toISOString() }).eq("provider_id", id).eq("period_start", start);
          voided++;
        }
      }
      out.push({ org: org.id, period: start, added, voided });
    } catch (err) {
      out.push({ org: org.id, error: err.message });
    }
  }
  return out;
}

// What this period's maintenance adds to the next invoice so far, for
// Settings: providers already billed as maintenance and not taken back.
export async function maintenanceSoFar(supabase, org) {
  const start = periodStartOf(org.current_period_end);
  if (!start) return 0;
  const { count } = await supabase
    .from("cred_maintenance_marks")
    .select("provider_id", { count: "exact", head: true })
    .eq("org_id", org.id)
    .eq("period_start", start)
    .is("voided_at", null);
  return count ?? 0;
}
