"use client";

import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import type { StoreyHint } from "../engine/stairStorey";

/** The steps drawn do not suit the storey's height: the height that suits them, one click away. */
export function StairStoreyNote({ hint, onUse }: { hint: StoreyHint; onUse: (height: number) => void }) {
  const { t } = useI18n(), m = (v: number) => (v / 1000).toFixed(2);
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-900 dark:bg-amber-950/40">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{t("st.stairStorey.title", { n: hint.risers, r: (hint.riser / 10).toFixed(1) })}</span>
        <span className="block text-xs text-slate-600 dark:text-slate-300">{t(hint.fromLevels ? "st.stairStorey.levels" : "st.stairStorey.range", { a: m(hint.min), b: m(hint.max) })}</span>
      </span>
      <Button size="sm" variant="secondary" onClick={() => onUse(hint.height)}>{t("st.stairStorey.use", { h: m(hint.height) })}</Button>
    </div>
  );
}
