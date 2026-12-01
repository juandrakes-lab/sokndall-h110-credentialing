// One-off (founder rules, 2026-12-01): maintenance providers and Practice
// extra providers billed on the next invoice.
//
//   meter "Maintenance providers"   sum of event "maintenance_providers".delta
//                                   (+1 when a provider is billed as
//                                   maintenance for the month, -1 if it turns
//                                   out to have been in work that month)
//   Practice                        archive the seat price (no customer uses
//                                   it); add $25 per extra provider on the
//                                   "Extra providers" meter (max of the month)
//                                   and $6 per maintenance provider
//   Billing Co                      add $6 per maintenance provider
//
// Idempotent. Existing prices keep their ids. Reads .env.local; for
// production set POLAR_SERVER=production and POLAR_ACCESS_TOKEN in the shell
// (products and meters are then found by name, plan and price).
//
//   node scripts/setup-maintenance.mjs
import { readFileSync } from "node:fs";
import { Polar } from "@polar-sh/sdk";

const env = { ...Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])), ...process.env };
const server = env.POLAR_SERVER === "production" ? "production" : "sandbox";
const polar = new Polar({ accessToken: env.POLAR_ACCESS_TOKEN, server });

async function meter(name, event, func, property) {
  for await (const page of await polar.meters.list({ query: name, limit: 100 })) {
    const hit = page.result.items.find((m) => m.name === name && !m.archivedAt);
    if (hit) return hit;
  }
  return polar.meters.create({
    name,
    filter: { conjunction: "and", clauses: [{ property: "name", operator: "eq", value: event }] },
    aggregation: { func, property },
  });
}

async function productId(envKey, name, plan, price) {
  if (server !== "production" && env[envKey]) return env[envKey];
  const hits = [];
  for await (const page of await polar.products.list({ query: name, isArchived: false, limit: 100 })) {
    hits.push(...page.result.items.filter((p) => p.name === name && p.metadata?.plan === plan && p.prices.some((x) => x.amountType === "fixed" && x.priceAmount === price && !x.isArchived)));
  }
  if (hits.length !== 1) throw new Error(`expected one live "${name}" at $${price / 100}, found ${hits.length}`);
  return hits[0].id;
}

const live = (prices) => prices.filter((p) => !p.isArchived);
const hasMetered = (prices, meterId) => live(prices).some((p) => p.amountType === "metered_unit" && p.meterId === meterId);

async function main() {
  console.log(`Polar ${server}`);
  const extra = await meter("Extra providers", "extra_providers", "max", "quantity");
  const maint = await meter("Maintenance providers", "maintenance_providers", "sum", "delta");
  console.log(`meters: extra ${extra.id}, maintenance ${maint.id}`);

  const practiceId = await productId("POLAR_PRODUCT_PRACTICE", "Sokndall Practice", "practice", 29900);
  const practice = await polar.products.get({ id: practiceId });
  const keepPractice = live(practice.prices).filter((p) => p.amountType !== "seat_based").map((p) => ({ id: p.id }));
  const addPractice = [];
  if (!hasMetered(practice.prices, extra.id)) addPractice.push({ amountType: "metered_unit", priceCurrency: "usd", meterId: extra.id, unitAmount: 2500 });
  if (!hasMetered(practice.prices, maint.id)) addPractice.push({ amountType: "metered_unit", priceCurrency: "usd", meterId: maint.id, unitAmount: 600 });
  const dropSeat = live(practice.prices).some((p) => p.amountType === "seat_based");
  if (addPractice.length || dropSeat) {
    await polar.products.update({ id: practiceId, productUpdate: { prices: [...keepPractice, ...addPractice] } });
    console.log(`Practice: ${dropSeat ? "seat price archived; " : ""}${addPractice.length} metered price(s) added`);
  } else console.log("Practice: already set");

  const billingId = await productId("POLAR_PRODUCT_BILLING_CO", "Sokndall Billing Co", "billing_co", 69900);
  const billing = await polar.products.get({ id: billingId });
  if (!hasMetered(billing.prices, maint.id)) {
    await polar.products.update({
      id: billingId,
      productUpdate: { prices: [...live(billing.prices).map((p) => ({ id: p.id })), { amountType: "metered_unit", priceCurrency: "usd", meterId: maint.id, unitAmount: 600 }] },
    });
    console.log("Billing Co: maintenance price added ($6)");
  } else console.log("Billing Co: already set");

  for (const id of [practiceId, billingId]) {
    const p = await polar.products.get({ id });
    console.log(p.name, "→", live(p.prices).map((x) => (x.amountType === "metered_unit" ? `metered ${x.unitAmount / 100}` : x.amountType === "fixed" ? `fixed ${x.priceAmount / 100}` : x.amountType)).join(", "));
  }
}

await main();
