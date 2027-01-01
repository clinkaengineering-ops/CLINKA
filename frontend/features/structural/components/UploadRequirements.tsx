// What kind of drawing the platform reads well, said on the upload step before a file is chosen.
// A file that does not follow the list is still accepted: the file check (PreCheckCard) then says what was not understood.
import { useState } from "react";
import { useI18n } from "@/i18n";

/** the requirements, in the order they are shown (i18n keys st.req.1 … st.req.7) */
export const UPLOAD_REQUIREMENTS = [1, 2, 3, 4, 5, 6, 7] as const;

export function UploadRequirements({ defaultOpen = true }: { defaultOpen?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section data-testid="upload-requirements" className="rounded-2xl border border-brand-teal/30 bg-brand-teal/5 p-5 text-start">
      <button type="button" aria-expanded={open} aria-controls="upload-requirements-list" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between gap-3 text-start">
        <span>
          <span className="block font-semibold">{t("st.req.title")}</span>
          <span className="block text-xs text-slate-500">{t("st.req.subtitle")}</span>
        </span>
        <span className="shrink-0 text-sm text-teal-700 underline underline-offset-2 dark:text-teal-300">{t(open ? "st.req.hide" : "st.req.show")}</span>
      </button>
      {open && (
        <div id="upload-requirements-list">
          <ol className="mt-3 list-decimal space-y-1.5 ps-5 text-sm text-slate-700 dark:text-slate-300">
            {UPLOAD_REQUIREMENTS.map((n) => <li key={n}>{t(`st.req.${n}`)}</li>)}
          </ol>
          <p className="mt-3 rounded-lg bg-white/70 px-3 py-2 text-xs text-slate-600 dark:bg-slate-900/40 dark:text-slate-300">{t("st.req.accepted")}</p>
        </div>
      )}
    </section>
  );
}
