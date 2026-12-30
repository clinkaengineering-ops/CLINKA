"use client";

import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import type { FlatCheck, FlatDeflection } from "../engine/flatPlate";
import type { PunchingCheck } from "../engine/punching";
import type { SlabDesign } from "../engine/types";

export interface FlatFloorResults {
  checks: FlatCheck[];
  slabs: SlabDesign[];
  /** null: could not be worked out */
  sag: FlatDeflection[] | null;
  punching: PunchingCheck[];
  /** what the plate puts on each column, kN */
  reactions: Map<string, number>;
}

/** a flat floor in figures: the strips' moments beside their steel, each panel's long-term deflection, each column's punching */
export function FlatResults({ floor, ultimate }: { floor: FlatFloorResults; ultimate: boolean }) {
  const { t } = useI18n();
  const box = "rounded-lg border border-slate-200 text-xs dark:border-slate-800", head = "cursor-pointer px-3 py-2 font-semibold", row = "border-t border-slate-100 dark:border-slate-800", mark = "bg-amber-50 dark:bg-amber-500/10";
  const steel = new Map(floor.slabs.map((s) => [s.id, s.strips])), pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : "—");
  const checks = [...floor.checks].sort((a, b) => b.use - a.use), sag = [...(floor.sag ?? [])].sort((a, b) => b.total / b.allowed - a.total / a.allowed), punching = [...floor.punching].sort((a, b) => b.ratio - a.ratio);
  const th = (keys: string[]) => (
    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
      <tr>{keys.map((k) => <th key={k} className="px-2 py-1">{t(k)}</th>)}</tr>
    </thead>
  );
  const over = <b className="ms-1">{t("st.ribs.over")}</b>;
  return (
    <div className="space-y-2">
      <details className={box} open data-testid="flat-strips">
        <summary className={head}>{t("st.flat.strips")} ({checks.length})</summary>
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-center tabular-nums">
            {th(["st.map.slab", "st.ribs.dir", "st.flat.csTop", "st.flat.csBot", "st.flat.msTop", "st.flat.msBot", ...(ultimate ? ["st.flat.use"] : [])])}
            <tbody dir="ltr">
              {checks.map((c) => {
                const s = steel.get(c.panel), bad = ultimate && c.use > 1.005;
                return (
                  <tr key={c.panel + c.dir} className={cn(row, bad && mark)}>
                    <td className="px-2 py-1 font-medium">{c.panel}</td>
                    <td>{c.dir}</td>
                    {(["csTop", "csBot", "msTop", "msBot"] as const).map((k) => <td key={k}>{c[k].toFixed(1)} <span className="text-slate-500">{s?.[k].label}</span></td>)}
                    {ultimate && <td>{pct(c.use)}{bad && over}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
      <details className={box} data-testid="flat-deflection">
        <summary className={head}>{t("st.flat.sag")}{sag.length > 0 && ` (${sag.length})`}</summary>
        <p className="px-3 pb-2 text-slate-600 dark:text-slate-300">{t(floor.sag ? "st.flat.sagNote" : "st.flat.sagFailed")}</p>
        {sag.length > 0 && (
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-center tabular-nums">
              {th(["st.map.slab", "st.flat.total", "st.flat.allowed", "st.flat.live"])}
              <tbody dir="ltr">
                {sag.map((d) => (
                  <tr key={d.panel} className={cn(row, !d.ok && mark)}>
                    <td className="px-2 py-1 font-medium">{d.panel}</td>
                    <td>{d.total.toFixed(1)}</td>
                    <td>{d.allowed.toFixed(1)}{!d.ok && over}</td>
                    <td>{d.live.toFixed(1)} / {d.liveAllowed.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
      {punching.length > 0 && (
        <details className={box} data-testid="flat-punching">
          <summary className={head}>{t("st.flat.punching")} ({punching.length})</summary>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-center tabular-nums">
              {th(["st.flat.column", "st.flat.v", ...(ultimate ? ["st.flat.plateV"] : []), "st.flat.ratio", "st.flat.drop", ...(punching.some((p) => p.stirrups) ? ["st.flat.stirrups"] : [])])}
              <tbody dir="ltr">
                {punching.map((p) => (
                  <tr key={p.id} className={cn(row, !p.ok && mark)}>
                    <td className="px-2 py-1 font-medium">{p.id}</td>
                    <td>{p.v}</td>
                    {ultimate && <td>{p.kind === "interior" && floor.reactions.has(p.id) ? Math.round(floor.reactions.get(p.id)!) : "—"}</td>}
                    <td>{pct(p.ratio)}{!p.ok && over}</td>
                    <td>{p.panel ? `+${p.panel.extra} mm` : "—"}</td>
                    {punching.some((q) => q.stirrups) && <td>{p.stirrups ? `Φ${p.stirrups.dia}@${p.stirrups.s}` : "—"}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
