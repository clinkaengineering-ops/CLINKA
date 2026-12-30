"use client";

import { useMemo } from "react";
import { useI18n } from "@/i18n";
import { canStand, stripsToAsk, type Stand } from "../engine/standOut";
import type { SiteInputs } from "../engine/siteWorks";
import type { Layout, ParsedDrawing, Wall } from "../engine/types";

export interface StandFloor {
  /** the slabs with this plan; null: the building's own plan */
  slabs: number[] | null;
  title: { en: string; ar: string };
  layout: Layout;
  drawing: ParsedDrawing;
  fence?: Wall[];
  said: Stand[];
}
type Place = Omit<Stand, "slab">;

const BTN = "rounded-lg border px-3 py-1 text-xs font-semibold";
const m = (v: number) => (v / 1000).toFixed(2);

/** The lines each floor's plan draws outside its slab, put to the engineer (engine/standOut.ts). */
export function StandOutCard({ floors, site, onSay }: { floors: StandFloor[]; site?: SiteInputs; onSay: (f: StandFloor, s: Place, slab: boolean | undefined) => void }) {
  const { t, lang } = useI18n();
  const asked = useMemo(() => floors.map((f) => ({ f, strips: stripsToAsk(f.layout, f.drawing, f.said, site, f.fence) })).filter((q) => q.strips.length || q.f.said.length), [floors, site]);
  if (!asked.length) return null;
  const open = asked.some((q) => q.strips.length);
  return (
    <div className={`rounded-lg border p-3 text-sm ${open ? "border-sky-300 bg-sky-50 dark:border-sky-500/40 dark:bg-sky-500/10" : "border-slate-300 dark:border-slate-700"}`} data-testid="stand-out">
      <p className="font-semibold">{t("st.stand.ask")}</p>
      {open && <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{t("st.stand.why")}</p>}
      {asked.map(({ f, strips }) => (
        <div key={f.slabs?.join(",") ?? "design"} className="mt-2 text-xs">
          <p className="font-semibold">{lang === "ar" ? f.title.ar : f.title.en}</p>
          <ul className="space-y-1.5">
            {strips.map((s) => {
              const can = canStand(f.layout, s);
              return (
                <li key={`${s.side}${s.at},${s.lo}`} className="flex flex-wrap items-center gap-2">
                  <span>{t("st.stand.strip", { side: t(`st.stand.side.${s.side}`), out: m(s.gap), len: m(s.hi - s.lo) })}</span>
                  {can && <button type="button" onClick={() => onSay(f, s, true)} className={`${BTN} border-teal-600 bg-teal-600 text-white`}>{t("st.stand.yes")}</button>}
                  <button type="button" onClick={() => onSay(f, s, false)} className={`${BTN} border-slate-400`}>{t("st.stand.no")}</button>
                  {(s.hidden || !can) && <span className="w-full text-slate-500">{t(s.hidden ? "st.stand.hidden" : "st.stand.noBeam")}</span>}
                </li>
              );
            })}
            {f.said.map((s) => (
              <li key={`said${s.side}${s.at},${s.lo}`} className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
                <span>{t(`st.stand.side.${s.side}`)} ({m(s.hi - s.lo)}): {t(s.slab ? "st.stand.isSlab" : "st.stand.isNot")}</span>
                <button type="button" onClick={() => onSay(f, s, undefined)} className={`${BTN} border-slate-400`}>{t("st.stand.undo")}</button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
