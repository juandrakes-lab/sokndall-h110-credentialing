"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { buttonClass, inputClass } from "@/components/app/ui";
import { PLANS } from "@/lib/plans";
import SubmitButton from "@/components/app/SubmitButton";
import { emailError } from "@/lib/validation";
import { REFERRAL_COOKIE, REFERRAL_MAX_AGE, REFERRAL_NOTE_COOKIE, readCookie, writeCookie } from "@/lib/attribution";
import { TERMS_VERSION, passwordChecks } from "@/lib/password-rules";
import { AuthField, AuthShell, Captcha, Divider, GoogleButton, PasswordChecklist, PasswordInput, captchaRequired, safeNext } from "@/components/app/AuthParts";

export default function SignupPage() {
  return (
    <Suspense>
      <Signup />
    </Suspense>
  );
}

function signupErrors(v) {
  const e = {};
  if (!v.first_name.trim()) e.first_name = "Enter your first name.";
  if (!v.last_name.trim()) e.last_name = "Enter your last name.";
  if (!v.email.trim()) e.email = "Enter your work email.";
  else if (emailError(v.email)) e.email = emailError(v.email);
  if (!passwordChecks(v.password, { email: v.email, name: v.first_name }).every((c) => c.ok)) e.password = "The password doesn't meet the requirements below.";
  if (!v.terms) e.terms = "Accept the Terms and Privacy Policy to continue.";
  return e;
}

// The first screen of Sokndall for a newcomer (alcance §10.1, step 1): who you
// are, then choose a plan. A login that came from an invitation goes back to
// it (?next=/invite/…) instead.
function Signup() {
  const router = useRouter();
  const params = useSearchParams();
  const supabase = createClient();
  const next = safeNext(params.get("next")) ?? "/start";
  const callback = `${typeof window === "undefined" ? "" : window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  const [v, setV] = useState({ first_name: "", last_name: "", email: params.get("email") ?? "", password: "", terms: false });
  const [touched, setTouched] = useState({});
  const [attempted, setAttempted] = useState(false);
  const [captcha, setCaptcha] = useState(null);
  const [error, setError] = useState(null);
  const [sentTo, setSentTo] = useState(null);
  const [loading, setLoading] = useState(false);
  // Came through a partner's link: the question would only repeat it.
  const [referred, setReferred] = useState(true);
  const [note, setNote] = useState("");
  useEffect(() => {
    setReferred(Boolean(readCookie(REFERRAL_COOKIE)));
  }, []);
  const keepNote = () => {
    if (note.trim()) writeCookie(REFERRAL_NOTE_COOKIE, note.trim().slice(0, 300), REFERRAL_MAX_AGE);
  };

  const errors = signupErrors(v);
  const show = (f) => (attempted || touched[f] ? errors[f] : null);
  const set = (f) => (e) => setV((s) => ({ ...s, [f]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const blur = (f) => () => setTouched((t) => ({ ...t, [f]: true }));
  const checks = passwordChecks(v.password, { email: v.email, name: v.first_name });

  async function google() {
    setError(null);
    keepNote();
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback } });
    if (error) setError("Google sign-up isn't available right now. Use your email instead.");
  }

  async function submit(e) {
    e.preventDefault();
    setError(null);
    if (Object.keys(errors).length) {
      setAttempted(true);
      const first = ["first_name", "last_name", "email", "password", "terms"].find((f) => errors[f]);
      document.getElementById(`su-${first}`)?.focus();
      return;
    }
    if (captchaRequired() && !captcha) {
      setError("Complete the check above the button.");
      return;
    }
    setLoading(true);
    keepNote();
    const { data, error } = await supabase.auth.signUp({
      email: v.email.trim().toLowerCase(),
      password: v.password,
      options: {
        emailRedirectTo: callback,
        captchaToken: captcha ?? undefined,
        data: { first_name: v.first_name.trim(), last_name: v.last_name.trim(), full_name: `${v.first_name.trim()} ${v.last_name.trim()}`, terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString(), ...(note.trim() ? { referral_note: note.trim().slice(0, 300) } : {}) },
      },
    });
    setLoading(false);

    if (error) {
      // Never confirm or deny that an account exists for an address.
      if (/registered|exists/i.test(error.message)) {
        setError("We couldn't create an account with this email. If you already have one, sign in or reset your password.");
      } else if (/password/i.test(error.message)) {
        setError("That password isn't accepted. Choose a longer one with letters and numbers.");
      } else if (/rate|many/i.test(error.message)) {
        setError("Too many attempts from this connection. Wait a few minutes and try again.");
      } else {
        setError("Something went wrong creating your account. Try again in a minute.");
      }
      return;
    }
    // With email confirmation on, there's no session until the link is opened.
    if (!data.session) {
      setSentTo(v.email.trim());
      return;
    }
    router.push(next);
    router.refresh();
  }

  if (sentTo) {
    return (
      <AuthShell story={1} title="Check your inbox" subtitle={`We sent a confirmation link to ${sentTo}. Open it to continue — it's valid for 24 hours.`}>
        <p className="mt-5 text-sm text-ink-500">Didn&apos;t get it? Check spam, or wait a minute and sign up again with the same address.</p>
      </AuthShell>
    );
  }

  // Came from a plan's own button (/start?plan=…): say which, and offer the way back.
  const planKey = new URLSearchParams(next.split("?")[1] ?? "").get("plan");
  const plan = next.startsWith("/start") ? PLANS[planKey] : null;

  const joining = next.startsWith("/invite/");

  const signInHref = `/login${params.toString() ? `?${params.toString()}` : ""}`;
  // Came through an offer link (/offer/<code>): only the length is shown here;
  // the server checks the offer itself before the checkout.
  const offered = Number(params.get("offer"));
  const trialDays = Number.isInteger(offered) && offered > 14 && offered <= 60 ? offered : 14;

  return (
    <AuthShell story={1}
      step={joining ? undefined : 1}
      title={joining ? "Create your login" : `Start your ${trialDays}-day trial`}
      subtitle={
        joining
          ? "Then you'll join the account that invited you. Nothing to pay — the owner's plan covers you."
          : `Create your account first. Your card goes in on the payment step; you're not charged until day ${trialDays + 1}.`
      }
      eyebrow={
        plan && (
          <p className="mb-4 flex w-fit items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-sm text-brand-700">
            <span className="font-medium">
              {plan.label} plan · ${plan.price}/month
            </span>
            <Link href={`/signup${params.get("email") ? `?email=${encodeURIComponent(params.get("email"))}` : ""}`} className="text-brand-600 underline underline-offset-2 hover:text-brand-700">
              Change
            </Link>
          </p>
        )
      }
      footer={
        <>
          Already have an account?{" "}
          <Link href={signInHref} className="font-medium text-brand-600 hover:underline">
            Log in
          </Link>
        </>
      }
    >
      <div className="mt-6">
        <GoogleButton onClick={google} label="Sign up with Google" />
        <p className="mt-2 text-center text-xs text-ink-500">
          By continuing with Google you accept the{" "}
          <Link href="/terms" target="_blank" className="underline">Terms</Link> and{" "}
          <Link href="/privacy" target="_blank" className="underline">Privacy Policy</Link>.
        </p>
      </div>
      <Divider />

      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <AuthField id="su-first_name" label="First name" error={show("first_name")}>
            <input id="su-first_name" value={v.first_name} onChange={set("first_name")} onBlur={blur("first_name")} autoComplete="given-name" className={inputClass} />
          </AuthField>
          <AuthField id="su-last_name" label="Last name" error={show("last_name")}>
            <input id="su-last_name" value={v.last_name} onChange={set("last_name")} onBlur={blur("last_name")} autoComplete="family-name" className={inputClass} />
          </AuthField>
        </div>
        <AuthField id="su-email" label="Work email" error={show("email")}>
          <input id="su-email" type="email" value={v.email} onChange={set("email")} onBlur={blur("email")} autoComplete="email" className={inputClass} />
        </AuthField>
        <AuthField id="su-password" label="Password" error={show("password")}>
          <PasswordInput id="su-password" value={v.password} onChange={set("password")} onBlur={blur("password")} autoComplete="new-password" />
        </AuthField>
        <PasswordChecklist checks={checks} />
        {!joining && !referred && (
          <AuthField id="su-referral" label="Did someone recommend Sokndall? (optional)">
            <input id="su-referral" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Their name or company" className={inputClass} />
          </AuthField>
        )}
        <div className="flex flex-col gap-1">
          <label className="flex items-start gap-2 text-sm text-ink-700">
            <input id="su-terms" type="checkbox" checked={v.terms} onChange={set("terms")} className="mt-0.5 h-4 w-4 accent-brand-700" />
            <span>
              I accept the <Link href="/terms" target="_blank" className="font-medium text-brand-600 hover:underline">Terms</Link> and the{" "}
              <Link href="/privacy" target="_blank" className="font-medium text-brand-600 hover:underline">Privacy Policy</Link>.
            </span>
          </label>
          {show("terms") && <p role="alert" className="text-xs text-status-expired">{show("terms")}</p>}
        </div>

        <Captcha onToken={setCaptcha} />
        {error && <p role="alert" className="text-sm text-status-expired">{error}</p>}

        <SubmitButton pending={loading} className={`${buttonClass("primary")} w-full`}>
          {loading ? "Creating your account…" : "Create account and continue"}
        </SubmitButton>
      </form>
    </AuthShell>
  );
}
