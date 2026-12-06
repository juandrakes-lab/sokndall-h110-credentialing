import { after } from "next/server";
import { getAppContext } from "@/lib/org";
import { flushMaintenanceVoids } from "@/lib/maintenance";

// Call after any change that can open work on a provider (an application's
// status, a provider made active again, an import). Sends the -1s the
// database now owes Polar once the response is out, so the screen doesn't
// wait on Polar. Server Actions only.
export async function settleMaintenance() {
  const { supabase, org } = await getAppContext();
  if (!org?.id || !["practice", "billing_co"].includes(org.plan)) return;
  after(() => flushMaintenanceVoids(supabase, org.id));
}
