// Offer links (2026-12-01): a link Juan hands one prospect, sokndall.com/offer/<code>,
// that signs them up on a given plan with a longer trial. Server-only: the
// codes never reach the browser bundle. The link only changes the trial
// length; the plan's prices — and its extra and maintenance providers, billed
// on the next invoice — are the product's own in Polar.
//
// To add one: a new random code (node -e "console.log(require('crypto').randomBytes(9).toString('base64url'))"),
// the plan, the trial days and the last day it can be used.

export const OFFER_COOKIE = "sk_offer";

const OFFERS = {
  // First customer, Practice, 30-day trial (Juan, 2026-12-01).
  zm8jpx2XU64P: { plan: "practice", trialDays: 30, until: "2027-01-31" },
};

export function offerFor(code) {
  const offer = typeof code === "string" ? OFFERS[code] : null;
  if (!offer) return null;
  if (new Date(`${offer.until}T23:59:59Z`) < new Date()) return null;
  return { code, ...offer };
}
