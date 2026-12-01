import { NextResponse } from "next/server";
import { OFFER_COOKIE, offerFor } from "@/lib/offers";

// sokndall.com/offer/<code>: keeps the offer for 30 days and goes to sign-up
// with the plan already chosen. An unknown or expired code goes to /pricing.
export async function GET(request, { params }) {
  const { code } = await params;
  const offer = offerFor(code);
  const origin = new URL(request.url).origin;
  if (!offer) return NextResponse.redirect(`${origin}/pricing`, 302);
  const next = `/start?plan=${offer.plan}`;
  const res = NextResponse.redirect(`${origin}/signup?next=${encodeURIComponent(next)}&offer=${offer.trialDays}`, 302);
  res.cookies.set(OFFER_COOKIE, code, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
