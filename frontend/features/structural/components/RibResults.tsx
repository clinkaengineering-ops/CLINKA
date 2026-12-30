"use client";

import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import type { NoRibs, RibCheck, RibFloor } from "../engine/grillage";
import { ribEnds, solidFrom } from "../engine/hourdi";
import type { PunchingCheck } from "../engine/punching";
import type { SlabDesign } from "../engine/types";

/** what the ribs' analysis of a floor says: its balance, what it is, and each panel's forces beside its own bars */
export function RibResults({ floor, checks, slabs, ultimate, punching = [] }: { floor: RibFloor | NoRibs; checks: RibCheck[]; slabs: SlabDesign[]; ultimate: boolean; punching?: PunchingCheck[] }) {
  const { t } = useI18n();
  const note = "rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100";
  if ("why" in floor) return <p className={note}>{t(`st.ribs.why.${floor.why}`)}</p>;
  const by = new Map(slabs.map((s) => [s.id, s]));
  // the ones that use most of what they have first
  const most = (c: RibCheck) => Math.max(c.bottom, c.top, c.web);
  const rows = [...checks].sort((a, b) => most(b) - most(a));
  const inside = punching.filter((p) => p.ribs).sort((a, b) => b.ratio - a.ratio);
  const use = (v: number) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : "—");
  return (
    <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
      <p>
        {t("st.ribs.sign")} · {t("st.map.equilibrium", { v: floor.equilibrium.toFixed(3) })}
      </p>
      <p className={note}>{t("st.ribs.note")}</p>
      <details className="rounded-lg border border-slate-200 dark:border-slate-800" open data-testid="rib-table">
        <summary className="cursor-pointer px-3 py-2 font-semibold">{t("st.ribs.table")} ({rows.length})</summary>
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-center tabular-nums">
            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
              <tr>
                {["st.map.slab", "st.ribs.dir", "st.ribs.pos", "st.ribs.neg", "st.ribs.shear", "st.ribs.bottom", "st.ribs.top", "st.ribs.solid", ...(ultimate ? ["st.ribs.use"] : [])].map((k) => <th key={k} className="px-2 py-1">{t(k)}</th>)}
              </tr>
            </thead>
            <tbody dir="ltr">
              {rows.map((c) => {
                const s = by.get(c.panel), over = ultimate && most(c) > 1.005;
                return (
                  <tr key={c.panel + c.dir} className={cn("border-t border-slate-100 dark:border-slate-800", over && "bg-amber-50 dark:bg-amber-500/10")}>
                    <td className="px-2 py-1 font-medium">{c.panel}</td>
                    <td>{c.dir}</td>
                    <td>{c.pos.toFixed(1)}</td>
                    <td>{(-c.neg).toFixed(1)}</td>
                    <td>{c.shear.toFixed(1)}</td>
                    <td>{s?.rib?.bars}</td>
                    <td>{s?.rib?.top ?? "—"}</td>
                    <td><bdi>{s?.rib ? [...new Set(ribEnds(c.dir).map((k) => Math.round(solidFrom(s.rib!, k) / 10)))].join(" · ") : 0}</bdi></td>
                    {ultimate && <td><bdi>{use(c.bottom)} · {use(c.top)} · {use(c.web)}</bdi>{over && <b className="ms-1">{t("st.ribs.over")}</b>}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
      {inside.length > 0 && (
        <details className="rounded-lg border border-slate-200 dark:border-slate-800" open data-testid="rib-punching">
          <summary className="cursor-pointer px-3 py-2 font-semibold">{t("st.ribs.punching")} ({inside.length})</summary>
          <table className="w-full text-center tabular-nums">
            <thead className="bg-slate-100 dark:bg-slate-800">
              <tr>{["pCol", "pLoad", "pSolid", "pAt", "pEdge", "pTop", "pStirrups"].map((k) => <th key={k} className="px-2 py-1">{t(`st.ribs.${k}`)}</th>)}</tr>
            </thead>
            <tbody dir="ltr">
              {inside.map((p) => (
                <tr key={p.id} className={cn("border-t border-slate-100 dark:border-slate-800", !p.ok && "bg-amber-50 dark:bg-amber-500/10")}>
                  <td className="px-2 py-1 font-medium">{p.id} ({p.ribs!.panel})</td>
                  <td>{p.v}</td>
                  <td>{((p.ribs!.head.x1 - p.ribs!.head.x0) / 1000).toFixed(2)} × {((p.ribs!.head.y1 - p.ribs!.head.y0) / 1000).toFixed(2)}</td>
                  <td>{use(p.ribs!.column)}</td>
                  <td>{use(p.ribs!.edge)}{!p.ok && <b className="ms-1">{t("st.ribs.over")}</b>}</td>
                  <td>{p.ribs!.top ? `${p.ribs!.top.x.bars.label} · ${p.ribs!.top.y.bars.label}` : "—"}</td>
                  <td>{p.stirrups ? `Φ${p.stirrups.dia}@${p.stirrups.s}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
