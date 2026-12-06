import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseUnsubscribeToken } from "@/lib/client-status-email";
import { buttonClass } from "@/components/app/ui";
import SubmitButton from "@/components/app/SubmitButton";

export const metadata = { title: "Stop weekly status emails", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// The link at the foot of the weekly client status email. One click, not on
// open: mail scanners open links on their own. The firm sees the address
// marked as unsubscribed and cannot add it back. Service role, documented in
// lib/supabase/admin.js: it only ever stamps the recipient the signed token names.
async function recipientFor(token) {
  const id = parseUnsubscribeToken(token);
  if (!id) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("cred_client_status_recipients")
    .select("id, email, unsubscribed_at, cred_organizations(name)")
    .eq("id", id)
    .maybeSingle();
  return data;
}

export default async function ClientUnsubscribePage({ searchParams }) {
  const { t: token, done } = await searchParams;
  const recipient = done ? null : await recipientFor(token);
  const firm = recipient?.cred_organizations?.name ?? "your credentialing team";

  async function confirm() {
    "use server";
    const r = await recipientFor(token);
    if (!r) redirect("/unsubscribe/client?done=0");
    await createAdminClient()
      .from("cred_client_status_recipients")
      .update({ unsubscribed_at: new Date().toISOString() })
      .eq("id", r.id)
      .is("unsubscribed_at", null);
    redirect("/unsubscribe/client?done=1");
  }

  const body =
    done === "1" ? (
      <>
        <h1 className="text-2xl font-semibold text-ink-900">You&apos;re unsubscribed</h1>
        <p className="mt-2 text-sm text-ink-500">You won&apos;t get the weekly credentialing status email at this address any more.</p>
      </>
    ) : done === "0" || !recipient ? (
      <>
        <h1 className="text-2xl font-semibold text-ink-900">That link didn&apos;t work</h1>
        <p className="mt-2 text-sm text-ink-500">It may be incomplete. Reply to the email you received and your credentialing team will take you off the list.</p>
      </>
    ) : recipient.unsubscribed_at ? (
      <>
        <h1 className="text-2xl font-semibold text-ink-900">Already unsubscribed</h1>
        <p className="mt-2 text-sm text-ink-500">{recipient.email} no longer gets the weekly status email.</p>
      </>
    ) : (
      <>
        <h1 className="text-2xl font-semibold text-ink-900">Stop weekly status emails</h1>
        <p className="mt-2 text-sm text-ink-500">
          {recipient.email} will stop getting the weekly credentialing status from {firm}. {firm} will see that you unsubscribed.
        </p>
        <form action={confirm} className="mt-5">
          <SubmitButton className={buttonClass("primary")} pendingLabel="Unsubscribing…">
            Unsubscribe
          </SubmitButton>
        </form>
      </>
    );

  return (
    <main className="flex min-h-screen items-center justify-center bg-ink-50 px-4">
      <div className="w-full max-w-md rounded-xl border border-ink-200 bg-white p-6">
        {body}
        <p className="mt-6 text-xs text-ink-500/70">Powered by Sokndall</p>
      </div>
    </main>
  );
}
