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

// externalId makes each event idempotent in Polar: a +1 or -1 sent twice for
// the same provider and period counts once.
async function report(ownerUserId, delta, providerId, periodStart) {
  const kind = delta > 0 ? "add" : "void";
  await createPolarClient().events.ingest({
    events: [{ name: MAINTENANCE_EVENT, externalCustomerId: ownerUserId, externalId: `maint-${kind}-${providerId}-${periodStart}`, metadata: { delta } }],
  });
}

// The -1s the database owes Polar: when work opens on a provider billed as
// maintenance, a trigger voids the mark at once (migration
// 20261206000000_cred_maintenance_void_on_change) and leaves void_reported_at
// empty. Sent right after the change, so a provider back in work on the
// period's last day is never billed both ways.
//
// `supabase` is the person's own session (RLS); never throws — whatever
// fails here the daily job sends later.
export async function flushMaintenanceVoids(supabase, orgId) {
  if (!orgId) return 0;
  try {
    const { data: pending } = await supabase
      .from("cred_maintenance_marks")
      .select("provider_id, period_start")
      .eq("org_id", orgId)
      .not("voided_at", "is", null)
      .is("void_reported_at", null);
    if (!pending?.length) return 0;
    const { data: org } = await supabase.from("cred_organizations").select("owner_user_id").eq("id", orgId).maybeSingle();
    if (!org?.owner_user_id) return 0;
    const sent = [];
    for (const m of pending) {
      try {
        await report(org.owner_user_id, -1, m.provider_id, m.period_start);
        sent.push(m);
      } catch (err) {
        console.error("maintenance void not sent", m.provider_id, err.message);
      }
    }
    if (sent.length) {
      await supabase.rpc("cred_confirm_maintenance_voids", {
        p_org_id: orgId,
        p_provider_ids: sent.map((m) => m.provider_id),
        p_period_starts: sent.map((m) => m.period_start),
      });
    }
    return sent.length;
  } catch (err) {
    console.error("maintenance voids", err.message);
    return 0;
  }
}

async function hasOwed(admin, orgId) {
  const { count } = await admin.from("cred_maintenance_marks").select("provider_id", { count: "exact", head: true }).eq("org_id", orgId).not("voided_at", "is", null).is("void_reported_at", null);
  return (count ?? 0) > 0;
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
      if (!ids.length && !(await hasOwed(admin, org.id))) continue;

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
          await report(org.owner_user_id, 1, id, start);
          await admin.from("cred_maintenance_marks").insert({ provider_id: id, org_id: org.id, period_start: start });
          added++;
        }
      }
      for (const [id, m] of marked) {
        if (!m.voided_at && worked.has(id)) {
          await report(org.owner_user_id, -1, id, start);
          const now = new Date().toISOString();
          await admin.from("cred_maintenance_marks").update({ voided_at: now, void_reported_at: now }).eq("provider_id", id).eq("period_start", start);
          voided++;
        }
      }
      // -1s still owed from a change in the app (any period, the previous
      // one included: that is the case this exists for).
      const { data: owed } = await admin
        .from("cred_maintenance_marks")
        .select("provider_id, period_start")
        .eq("org_id", org.id)
        .not("voided_at", "is", null)
        .is("void_reported_at", null);
      for (const m of owed ?? []) {
        await report(org.owner_user_id, -1, m.provider_id, m.period_start);
        await admin.from("cred_maintenance_marks").update({ void_reported_at: new Date().toISOString() }).eq("provider_id", m.provider_id).eq("period_start", m.period_start);
        voided++;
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
