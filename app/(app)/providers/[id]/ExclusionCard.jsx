import { Badge, Card, CardHeader, ICONS, buttonClass } from "@/components/app/ui";
import SubmitButton from "@/components/app/SubmitButton";
import { formatDate } from "@/lib/credentials";
import { SOURCES } from "@/lib/exclusions-labels";

const STATE = {
  clear: { tone: "green", text: "No match" },
  possible_match: { tone: "red", text: "Possible match" },
  confirmed: { tone: "red", text: "Confirmed by you" },
  dismissed: { tone: "neutral", text: "Ruled out by you" },
};
const KIND = { npi: "Same NPI", name_state: "Same name and state", name: "Same name (no state on file to compare)" };

// Exclusion monitoring (pedido 2026-12-13): this provider against OIG's LEIE
// and SAM.gov's exclusions. A lookup in the official public lists, never
// primary source verification — the card says so, and a match stays possible
// until a person decides.
export default function ExclusionCard({ checks, lists, decideAction, readOnly, sample }) {
  return (
    <Card id="exclusions" className="scroll-mt-24 overflow-hidden">
      <CardHeader icon={ICONS.shield} title="Exclusion monitoring" description="Checked against the official OIG and SAM.gov exclusion lists. A lookup, not primary source verification." />
      <ul className="divide-y divide-ink-100">
        {Object.entries(SOURCES).map(([key, s]) => {
          const c = checks.find((x) => x.source === key);
          const list = lists.find((l) => l.source === key);
          const state = c ? STATE[c.status] : null;
          const asOf = c?.list_date ? formatDate(c.list_date) : list?.file_date ? formatDate(list.file_date) : null;
          return (
            <li key={key} className="flex flex-col gap-2 px-5 py-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-ink-900">{s.long}</span>
                {state ? <Badge tone={state.tone}>{state.text}</Badge> : <Badge tone="neutral">Not checked yet</Badge>}
              </div>
              {!c && <p className="text-xs text-ink-500">{list ? "Checked the next time the list is read (daily)." : "The first copy of the list hasn't been downloaded yet."}</p>}
              {c?.status === "clear" && (
                <p className="text-xs text-ink-500">
                  {s.label} exclusions: no match as of {asOf}
                  {sample ? " (sample provider)" : ""}.
                </p>
              )}
              {c && c.status !== "clear" && c.match && (
                <div className="flex flex-col gap-2 rounded-lg bg-ink-50 p-3 text-xs text-ink-700">
                  {c.status === "possible_match" && (
                    <p className="font-semibold text-status-expired">
                      Possible {s.label} exclusion match. Confirm on {s.confirmOn} before acting: the list has no SSN, so a name alone doesn&apos;t confirm it.
                    </p>
                  )}
                  <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-2 gap-y-1">
                    <dt className="text-ink-500">Why</dt>
                    <dd>{KIND[c.match_kind] ?? "Name"}</dd>
                    <dt className="text-ink-500">On the list</dt>
                    <dd>{c.match.name}</dd>
                    {c.match.npi && (
                      <>
                        <dt className="text-ink-500">NPI</dt>
                        <dd className="font-mono">{c.match.npi}</dd>
                      </>
                    )}
                    <dt className="text-ink-500">Location</dt>
                    <dd>{[c.match.city, c.match.state].filter(Boolean).join(", ") || "—"}</dd>
                    {c.match.description && (
                      <>
                        <dt className="text-ink-500">{key === "sam" ? "Agency" : "Profession"}</dt>
                        <dd>{c.match.description}</dd>
                      </>
                    )}
                    <dt className="text-ink-500">Exclusion</dt>
                    <dd>{[c.match.type, c.match.date && `since ${formatDate(c.match.date)}`].filter(Boolean).join(" · ") || "—"}</dd>
                    <dt className="text-ink-500">List as of</dt>
                    <dd>{asOf ?? "—"}</dd>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a href={s.search} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>
                      Open the {s.label} search ↗
                    </a>
                    {!readOnly && c.status === "possible_match" && (
                      <>
                        <form action={decideAction.bind(null, key, "dismissed")}>
                          <SubmitButton pendingLabel="Saving…" className={buttonClass("ghost", "sm")}>
                            Not the same person
                          </SubmitButton>
                        </form>
                        <form action={decideAction.bind(null, key, "confirmed")}>
                          <SubmitButton pendingLabel="Saving…" className={buttonClass("ghost", "sm")}>
                            Same person
                          </SubmitButton>
                        </form>
                      </>
                    )}
                    {!readOnly && c.status !== "possible_match" && (
                      <form action={decideAction.bind(null, key, "possible_match")}>
                        <SubmitButton pendingLabel="Saving…" className={buttonClass("ghost", "sm")}>
                          Undo
                        </SubmitButton>
                      </form>
                    )}
                  </div>
                  {c.decided_at && <p className="text-ink-500">Decided {formatDate(c.decided_at.slice(0, 10))}.</p>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
