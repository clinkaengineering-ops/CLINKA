"use client";

import { Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { arLabel } from "../engine/drawings";
import type { SlopedBeamDesign } from "../engine/slopedBeams";

/**
 * The beams the platform designed under sloped walls, apart from the grid:
 * section, steel, and what each end rests on — a column, a grid beam (which
 * then takes a point load to check), or a column that has to be added.
 */
export function SlopedBeamsCard({ beams }: { beams: SlopedBeamDesign[] }) {
  const { t, lang } = useI18n();
  if (!beams.length) return null;
  const lab = (s: string) => (lang === "ar" ? arLabel(s) : s);
  const m = (mm: number) => (mm / 1000).toFixed(2);
  const needColumns = beams.reduce((s, b) => s + b.supports.filter((x) => x.kind === "new").length, 0);
  const onBeams = beams.reduce((s, b) => s + b.supports.filter((x) => x.kind === "beam" || x.kind === "sloped").length, 0);
  return (
    <Card className="mt-5 p-5">
      <h3 className="text-base font-bold text-slate-900 dark:text-white">{t("st.sb.title")}</h3>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{t("st.sb.intro", { n: beams.length })}</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-start text-xs text-slate-500 dark:border-slate-700">
              {["st.sb.col.id", "st.sb.col.length", "st.sb.col.section", "st.sb.col.bottom", "st.sb.col.top", "st.sb.col.stirrups", "st.sb.col.supports"].map((k) => (
                <th key={k} className="px-2 py-1.5 text-start font-semibold">{t(k)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {beams.map((b) => (
              <tr key={b.id} className="border-b border-slate-100 align-top dark:border-slate-800">
                <td className="px-2 py-1.5 font-bold text-violet-700 dark:text-violet-300">{b.id}</td>
                <td className="px-2 py-1.5">
                  {b.spans > 1 ? t("st.sb.spans", { n: b.spans, s: m(b.span), l: m(b.length) }) : `${m(b.length)} ${t("st.unit.m")}`}
                  <div className="text-xs text-slate-500">{b.angle}°</div>
                </td>
                <td className="px-2 py-1.5">
                  {b.b0 / 10} × {b.h / 10}
                  {b.slab > 0 && <div className="text-xs text-teal-700 dark:text-teal-400">{t("st.sb.slab", { a: b.slab })}</div>}
                  {!b.ok && <div className="text-xs font-semibold text-red-600">{t("st.sb.deflection")}</div>}
                </td>
                <td className="px-2 py-1.5">{lab(b.bottom.label)}</td>
                <td className="px-2 py-1.5">{lab(b.top.label)}</td>
                <td className="px-2 py-1.5">{lab(b.stirrups)}</td>
                <td className="px-2 py-1.5 text-xs">
                  {b.supports.map((s, i) => (
                    <div key={i} className={s.kind === "new" ? "font-semibold text-red-600" : s.kind === "beam" || s.kind === "sloped" ? "text-amber-700 dark:text-amber-400" : ""}>
                      {t(`st.sb.on.${s.kind}`, { ref: s.ref ?? "", r: s.reaction })}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {needColumns > 0 && <p role="alert" className="mt-3 text-sm font-semibold text-red-600">{t("st.sb.needColumns", { n: needColumns })}</p>}
      {onBeams > 0 && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{t("st.sb.onBeams", { n: onBeams })}</p>}
      <p className="mt-2 text-xs text-slate-500">{t("st.sb.note")}</p>
    </Card>
  );
}
