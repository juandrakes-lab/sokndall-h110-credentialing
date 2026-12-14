"use server";

import { createClient } from "@/lib/supabase/server";
import { getDemo } from "@/lib/demo";
import { fetchNppes, NPPES_FAILURE_MESSAGES } from "@/lib/nppes";

// Live NPI Registry lookup for the forms. Signed-in users only, so the app
// never acts as an open proxy to CMS.
export async function lookupNpi(npi) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Your session expired — sign in again." };

  const result = await fetchNppes(npi);
  if (!result.ok) {
    // Demo providers carry invented NPIs (pedido 2026-12-13, §5): say what
    // the button does in a real account rather than "not found".
    if (result.reason === "not_found" && (await isDemo(supabase, user.id))) {
      return { ok: false, demo: true, message: "This is a sample NPI. In your account, this fills the provider's details from the NPPES registry." };
    }
    return { ok: false, message: NPPES_FAILURE_MESSAGES[result.reason] };
  }
  return { ok: true, record: result.record };
}

async function isDemo(supabase, userId) {
  const { data: m } = await supabase.from("cred_org_members").select("org_id").eq("user_id", userId).limit(1).maybeSingle();
  return m ? Boolean(await getDemo(supabase, m.org_id)) : false;
}
