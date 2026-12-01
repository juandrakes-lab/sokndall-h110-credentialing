"use client";

import { useActionState, useState } from "react";
import { changeExtraProviders } from "@/lib/billing-actions";
import { buttonClass } from "@/components/app/ui";
import SubmitButton from "@/components/app/SubmitButton";
import { EXTRA, PRACTICE_NUDGE_FROM } from "@/lib/extra-providers-rules";

const usd = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null);

// Settings → Billing, Practice and Billing Co: how many providers in work the
// plan holds (included + extra) and a control to change the extra number.
// Extra providers are billed on the next invoice at the month's highest
// number (Practice since 2026-12-01, like Billing Co); maintenance providers
// never count here.
export default function ExtraProvidersCard({ plan, planPrice, current, used, peak, periodEnd }) {
  const rule = EXTRA[plan];
  const [extra, setExtra] = useState(current);
  const [state, action] = useActionState(changeExtraProviders, null);
  const max = rule.max === null ? 1000 : rule.max - rule.included;
  const min = Math.max(0, used - rule.included);
  const total = rule.included + extra;
  const changed = extra !== current;
  const up = extra > current;
  const billed = Math.max(peak, extra);

  const when = !changed
    ? null
    : up
      ? `Room right away. On your next invoice (${day(periodEnd)}): ${billed} extra × $${rule.price} = ${usd(billed * rule.price)} for this month, then ${usd(extra * rule.price)} a month while you keep ${extra}.`
      : `This month is still billed at its highest, ${billed} × $${rule.price} = ${usd(billed * rule.price)}, on ${day(periodEnd)}. From the next month: ${usd(extra * rule.price)} a month.`;

  return (
    <div id="providers" className="flex scroll-mt-8 flex-col gap-3 rounded-lg border border-ink-200 p-4">
      <div>
        <p className="text-sm font-semibold text-ink-900">Providers in work</p>
        <p className="mt-0.5 text-sm text-ink-700">
          {rule.included} included{current > 0 ? ` + ${current} extra` : ""} = room for {rule.included + current} · {used} in work now
        </p>
        <p className="text-xs text-ink-500">
          Extra providers: ${rule.price}/month each{rule.max ? `, up to ${rule.max} in all` : ""}, billed on your next invoice at the highest number you had that month.
          Providers in maintenance don&apos;t take room here.
        </p>
      </div>

      <form action={action} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-700">Extra providers</span>
          <button type="button" aria-label="One fewer" disabled={extra <= min} onClick={() => setExtra((n) => Math.max(min, n - 1))} className={`${buttonClass("secondary", "sm")} w-9 disabled:opacity-40`}>
            −
          </button>
          <input
            name="extra"
            type="number"
            min={min}
            max={max}
            value={extra}
            onChange={(e) => setExtra(Math.max(min, Math.min(max, Number.parseInt(e.target.value || "0", 10) || 0)))}
            className="h-9 w-16 rounded-md border border-ink-200 px-2 text-center text-sm tabular-nums"
          />
          <button type="button" aria-label="One more" disabled={extra >= max} onClick={() => setExtra((n) => Math.min(max, n + 1))} className={`${buttonClass("secondary", "sm")} w-9 disabled:opacity-40`}>
            +
          </button>
          <span className="text-sm text-ink-500">= room for {total} in work</span>
        </div>
        {min > 0 && extra === min && current > min && <p className="text-xs text-ink-500">{used} providers are in work: finish their applications or mark some inactive to go lower.</p>}
        {when && <p className="text-sm text-ink-900">{when}</p>}
        {plan === "practice" && total >= PRACTICE_NUDGE_FROM && (
          <p className="rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-700">
            With {extra} extra, Practice is {usd(planPrice + extra * rule.price)}/month. Billing Co is $699 with room for 50 in work and 10 users — change plan below.
          </p>
        )}
        <SubmitButton disabled={!changed} pendingLabel="Saving…" className={`${buttonClass("primary", "sm")} self-start disabled:cursor-not-allowed disabled:opacity-50`}>
          {changed ? (up ? `Add ${extra - current} extra` : `Lower to ${total}`) : "Change the number to continue"}
        </SubmitButton>
        {state?.error && <p role="alert" className="text-sm text-status-expired">{state.error}</p>}
        {state?.done && !changed && <p className="text-sm text-status-active">Saved. You now have room for {rule.included + current} in work.</p>}
      </form>
    </div>
  );
}
