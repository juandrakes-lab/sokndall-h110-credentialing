import { formatDate } from "@/lib/credentials";
import { WEEKDAYS, nextSendDate } from "@/lib/client-status-email";

// "Weekly email: on · last sent Dec 7, 2026 · next Mon, Dec 14" — the line the
// firm sees on /reports and /clients (pedido 2026-12-06, punto 3).
export function weeklyEmailLine(settings, recipients = []) {
  const live = recipients.filter((r) => !r.unsubscribed_at).length;
  const gone = recipients.length - live;
  const tail = gone ? ` · ${gone} unsubscribed` : "";
  if (!settings?.enabled) return `Weekly email: off${settings?.last_sent_at ? ` · last sent ${formatDate(settings.last_sent_at.slice(0, 10))}` : ""}${tail}`;
  if (!live) return `Weekly email: on, but every address unsubscribed — add one to keep sending${tail}`;
  const next = nextSendDate(settings.send_weekday, settings.last_sent_at);
  return `Weekly email: on · ${settings.last_sent_at ? `last sent ${formatDate(settings.last_sent_at.slice(0, 10))}` : "not sent yet"} · next ${WEEKDAYS[settings.send_weekday - 1]}, ${formatDate(next)} · to ${live} address${live === 1 ? "" : "es"}${tail}`;
}

// The short form for the all-clients table: on/off and the next send.
export function weeklyEmailShort(settings, recipients = []) {
  const live = recipients.filter((r) => !r.unsubscribed_at).length;
  if (!settings?.enabled) return "Weekly email off";
  if (!live) return "Weekly email on · no address left";
  const next = nextSendDate(settings.send_weekday, settings.last_sent_at);
  return `Weekly email on · next ${WEEKDAYS[settings.send_weekday - 1].slice(0, 3)} ${formatDate(next).replace(/, \d{4}$/, "")}`;
}
