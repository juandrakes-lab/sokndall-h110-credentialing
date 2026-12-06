import { createClient as createSupabaseClient } from "@supabase/supabase-js";

// Service-role client: bypasses RLS entirely. Only ever use this from
// trusted server-only code with no end-user request context — today that
// means the cron routes under app/api/cron/, which need to iterate every
// org to send digests/alerts. One exception, by decision (2026-11-08): the
// demo link route (app/demo/[code]), which only ever opens accounts that have
// a cred_demos row — sample data, never a customer's. A third (2026-11-16): the live
// client status page (app/status/[token], lib/live-links.js), which reads one
// client resolved from an unguessable token, every query filtered by its id. A fourth
// (2026-12-06): the weekly client status email — its signed link (same page)
// and its unsubscribe page (app/unsubscribe/client), which only ever stamps
// the one recipient its signed token names. Never import this from a page, a Server
// Action reachable by a logged-in user, or anything that runs with a
// specific user's request.
export function createAdminClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}
