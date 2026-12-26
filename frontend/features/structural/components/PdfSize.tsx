"use client";

import { useState } from "react";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";

/**
 * How large the building comes out at the PDF's scale, and the way to put it right that needs no scale: a sheet printed
 * "fit to page" is at 1:86 or so, which nobody can know — but the engineer knows how long the building is.
 */
export function PdfSize({ scale, w, h, onScale }: { scale: number; w: number; h: number; onScale: (scale: number) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const long = Math.max(w, h), typed = Number(text.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[٫,]/, "."));
  // four times off either way is a slip of the hand
  const ok = typed > 0 && typed * 1000 > long / 4 && typed * 1000 < long * 4;
  const set = () => { if (ok) { onScale(Math.round(((scale * typed * 1000) / long) * 100) / 100); setText(""); } };
  if (!(long > 0)) return null;
  return (
    <form className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300" onSubmit={(e) => { e.preventDefault(); set(); }}>
      <span>{t("st.pdf.size", { w: (Math.min(w, h) / 1000).toFixed(2), h: (long / 1000).toFixed(2) })}</span>
      <input inputMode="decimal" dir="ltr" aria-label={t("st.pdf.sizeLabel")} placeholder={(long / 1000).toFixed(2)} value={text} onChange={(e) => setText(e.target.value)} className="w-20 rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700" />
      <Button type="submit" size="sm" variant="secondary" disabled={!ok}>{t("st.pdf.sizeSet")}</Button>
    </form>
  );
}
