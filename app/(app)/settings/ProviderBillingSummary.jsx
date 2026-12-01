import { MAINTENANCE_PRICE } from "@/lib/maintenance";

const usd = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null);
const STATE = {
  in_work: { label: "In work", tone: "bg-brand-50 text-brand-700" },
  maintenance: { label: "Maintenance", tone: "bg-ink-100 text-ink-700" },
  inactive: { label: "Inactive", tone: "bg-white text-ink-500 ring-1 ring-inset ring-ink-200" },
};

// Settings → Billing (founder rules, 2026-12-01): providers in work and in
// maintenance, each provider's state, and the next invoice as it stands today.
// "So far" because maintenance and extra providers are billed after the month:
// a provider that goes back to work this month moves from maintenance to
// active on the bill.
export default function ProviderBillingSummary({ states, planLabel, planPrice, extraUsersMonthly, extraPrice, extraBilled, maintenanceBilled, periodEnd }) {
  const counts = { in_work: 0, maintenance: 0, inactive: 0 };
  for (const s of states) counts[s.state] += 1;
  const lines = [
    { label: `${planLabel} plan`, amount: planPrice },
    ...(extraUsersMonthly ? [{ label: "Additional users", amount: extraUsersMonthly }] : []),
    ...(extraBilled ? [{ label: `Extra providers in work (highest this month: ${extraBilled} × $${extraPrice})`, amount: extraBilled * extraPrice }] : []),
    ...(maintenanceBilled ? [{ label: `Providers in maintenance (${maintenanceBilled} × $${MAINTENANCE_PRICE})`, amount: maintenanceBilled * MAINTENANCE_PRICE }] : []),
  ];
  const total = lines.reduce((s, l) => s + l.amount, 0);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-ink-200 p-4">
      <div>
        <p className="text-sm font-semibold text-ink-900">Providers</p>
        <p className="mt-0.5 text-sm text-ink-700">
          {counts.in_work} in work · {counts.maintenance} in maintenance · {counts.inactive} inactive
        </p>
        <p className="text-xs text-ink-500">
          In maintenance: every application approved or denied, or none yet. ${MAINTENANCE_PRICE} a month each, on the next invoice — a month with
          any day in work counts as active instead. Inactive providers cost nothing.
        </p>
      </div>

      <div className="rounded-md bg-ink-50 px-3 py-2">
        <p className="text-xs font-semibold text-ink-700">Next invoice{periodEnd ? ` (${day(periodEnd)})` : ""}, as of today</p>
        <p className="text-xs text-ink-500">Maintenance is counted once a day, so a provider that changed today shows up tomorrow.</p>
        <ul className="mt-1 flex flex-col gap-0.5 text-sm text-ink-900">
          {lines.map((l) => (
            <li key={l.label} className="flex justify-between gap-3">
              <span>{l.label}</span>
              <span className="tabular-nums">{usd(l.amount)}</span>
            </li>
          ))}
          <li className="mt-1 flex justify-between gap-3 border-t border-ink-200 pt-1 font-semibold">
            <span>Estimated total, before tax</span>
            <span className="tabular-nums">{usd(total)}</span>
          </li>
        </ul>
      </div>

      {states.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-ink-700 underline underline-offset-2">Each provider&apos;s state</summary>
          <ul className="mt-2 max-h-72 divide-y divide-ink-100 overflow-y-auto">
            {states.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 truncate">
                  {s.name}
                  {s.client && <span className="text-ink-500"> · {s.client}</span>}
                </span>
                <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-medium ${STATE[s.state].tone}`}>{STATE[s.state].label}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
