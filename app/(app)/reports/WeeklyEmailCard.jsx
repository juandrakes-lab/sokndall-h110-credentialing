"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, FormError, FormNotice, buttonClass, inputClass } from "@/components/app/ui";
import SubmitButton from "@/components/app/SubmitButton";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

// Weekly status email to the client (pedido 2026-12-06): on/off, up to three
// of the client's addresses, the day it goes out, and a preview to yourself.
// Save stays off until something changed; both buttons show progress.
export default function WeeklyEmailCard({ clientName, firmName, settings, recipients, status, saveAction, previewAction, canEdit }) {
  const router = useRouter();
  const active = recipients.filter((r) => !r.unsubscribed);
  const unsubscribed = recipients.filter((r) => r.unsubscribed);
  const initial = {
    enabled: Boolean(settings?.enabled),
    weekday: String(settings?.send_weekday ?? 1),
    emails: [0, 1, 2].map((i) => active[i]?.email ?? ""),
  };
  const [form, setForm] = useState(initial);
  const [saved, saveFormAction, saving] = useActionState(saveAction, null);
  const [preview, previewFormAction, previewing] = useActionState(previewAction, null);

  // After a save the page re-renders with the stored values: start from them.
  const key = JSON.stringify(initial);
  useEffect(() => {
    setForm(JSON.parse(key));
  }, [key]);
  useEffect(() => {
    if (saved?.notice) router.refresh();
  }, [saved, router]);

  const changed = JSON.stringify(form) !== key;
  const room = 3 - unsubscribed.length;
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  return (
    <div className="flex flex-col gap-4 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink-900">Weekly status email to {clientName}</p>
          <p className="text-sm text-ink-500">
            Every week your client gets what moved, what was approved, what&apos;s stalled, what the payer is waiting on and what expires in 60 days — from {firmName}, with replies coming to you. Only this client&apos;s data.
          </p>
          <p className="mt-1 text-xs text-ink-500">{status}</p>
        </div>
        <Badge tone={settings?.enabled ? "green" : "neutral"} dot>
          {settings?.enabled ? "On" : "Off"}
        </Badge>
      </div>

      <form action={saveFormAction} className="flex flex-col gap-4">
        <label className="flex items-center gap-2 text-sm font-medium text-ink-900">
          <input
            type="checkbox"
            name="enabled"
            checked={form.enabled}
            disabled={!canEdit}
            onChange={(e) => set({ enabled: e.target.checked })}
            className="h-4 w-4 rounded border-ink-300 accent-brand-600"
          />
          Send the weekly status email to this client
        </label>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_15rem]">
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-ink-700">Client&apos;s email addresses (up to 3)</span>
            {[0, 1, 2].slice(0, Math.max(room, 0)).map((i) => (
              <input
                key={i}
                type="email"
                name={`email${i}`}
                value={form.emails[i]}
                disabled={!canEdit}
                placeholder={i === 0 ? "office.manager@clinic.com" : "Another address (optional)"}
                onChange={(e) => set({ emails: form.emails.map((v, j) => (j === i ? e.target.value : v)) })}
                className={inputClass}
              />
            ))}
            {unsubscribed.map((r) => (
              <p key={r.email} className="text-xs text-ink-500">
                <span className="font-medium text-ink-700">{r.email}</span> unsubscribed on {r.unsubscribed} — it can&apos;t be added back.
              </p>
            ))}
          </div>
          <label className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-ink-700">Day it goes out</span>
            <select name="weekday" value={form.weekday} disabled={!canEdit} onChange={(e) => set({ weekday: e.target.value })} className={inputClass}>
              {DAYS.map((d, i) => (
                <option key={d} value={String(i + 1)}>
                  {d}, 8 AM Eastern
                </option>
              ))}
            </select>
          </label>
        </div>

        <FormError message={saved?.error} />
        {!changed && <FormNotice message={saved?.notice} />}

        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={saving} disabled={!changed} pendingLabel="Saving…" className={buttonClass("primary", "sm")}>
              Save
            </SubmitButton>
            <button type="submit" formAction={previewFormAction} disabled={previewing} className={`${buttonClass("secondary", "sm")} inline-flex items-center gap-2 disabled:opacity-60`}>
              {previewing && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />}
              {previewing ? "Sending…" : "Send a preview to me"}
            </button>
          </div>
        )}
        <FormError message={preview?.error} />
        <FormNotice message={preview?.notice} />
      </form>
    </div>
  );
}
