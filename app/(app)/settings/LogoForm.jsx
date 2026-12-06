"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { FormError, FormNotice, buttonClass } from "@/components/app/ui";
import { removeLogo, saveLogo } from "./actions";

const MAX_W = 600;
const MAX_H = 160;

// Scaled down in the browser (never up), PNG so a transparent background stays.
async function scaledPng(file) {
  const bitmap = await createImageBitmap(file);
  const k = Math.min(1, MAX_W / bitmap.width, MAX_H / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * k);
  canvas.height = Math.round(bitmap.height * k);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

// The firm's logo, optional: on the weekly client status email and the live
// status page. Without one, the company name shows there instead.
export default function LogoForm({ orgId, orgName, logo, canEdit }) {
  const router = useRouter();
  const input = useRef(null);
  const [busy, setBusy] = useState(null); // "upload" | "remove"
  const [state, setState] = useState(null);

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return setState({ error: "Choose a PNG, JPG or WebP image." });
    if (file.size > 10 * 1024 * 1024) return setState({ error: "That image is over 10 MB. Choose a smaller one." });
    setBusy("upload");
    setState(null);
    try {
      const blob = await scaledPng(file);
      if (blob.size > 1024 * 1024) throw new Error("the logo is still over 1 MB after resizing; try a simpler image");
      const path = `${orgId}/${crypto.randomUUID()}.png`;
      const { error } = await createClient().storage.from("cred-logos").upload(path, blob, { contentType: "image/png" });
      if (error) throw new Error(error.message);
      setState(await saveLogo(path));
      router.refresh();
    } catch (err) {
      setState({ error: `Couldn't upload the logo: ${err.message}` });
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remove");
    setState(null);
    setState(await removeLogo());
    setBusy(null);
    router.refresh();
  }

  const spinner = <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />;

  return (
    <div className="flex flex-col gap-4">
      <FormError message={state?.error} />
      <FormNotice message={state?.notice} />
      <div className="flex flex-wrap items-center gap-5">
        <div className="flex h-16 min-w-[10rem] items-center justify-center rounded-xl bg-ink-50 px-4 ring-1 ring-inset ring-ink-900/[0.06]">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={orgName} className="max-h-10 w-auto max-w-[12rem] object-contain" />
          ) : (
            <span className="text-sm font-semibold text-brand-700">{orgName}</span>
          )}
        </div>
        {canEdit ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => input.current?.click()} disabled={Boolean(busy)} className={buttonClass("secondary")}>
                {busy === "upload" && spinner}
                {logo ? "Change logo" : "Upload a logo"}
              </button>
              {logo && (
                <button type="button" onClick={remove} disabled={Boolean(busy)} className={buttonClass("ghost")}>
                  {busy === "remove" && spinner}
                  Remove
                </button>
              )}
            </div>
            <p className="text-xs text-ink-500">Optional. A wide logo on a white or transparent background works best.</p>
          </div>
        ) : (
          <p className="text-xs text-ink-500">Only the account owner can change the logo.</p>
        )}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={pick} />
    </div>
  );
}
