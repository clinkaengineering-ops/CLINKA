"use client";

import { Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { arLabel, type DrawingSet } from "../engine/drawings";
import type { DesignInputs, Layout } from "../engine/types";

/**
 * The foundations the platform proposes, and why: isolated footings, a raft
 * when the footings would cover half the building, piles when even the raft's
 * pressure is above what the soil allows — or the engineer's own choice.
 */
export function FoundationCard({
  set,
  layout,
  inputs,
  setInputs,
}: {
  set: DrawingSet;
  layout: Layout;
  inputs: DesignInputs;
  setInputs: (f: (s: DesignInputs) => DesignInputs) => void;
}) {
  const { t, lang } = useI18n();
  const lab = (s: string) => (lang === "ar" ? arLabel(s) : s);
  // the floor's area, and the share the isolated footings would take of it
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  let floor = 0;
  for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) if (layout.inside[i]?.[j]) floor += ((xs[i + 1] - xs[i]) / 1000) * ((ys[j + 1] - ys[j]) / 1000);
  const footArea = set.piles ? 0 : set.footings.reduce((s, f) => s + (f.L / 1000) * (f.B / 1000), 0);
  const share = floor > 0 ? Math.round((100 * footArea) / floor) : 0;
  const q = inputs.soilBearing;
  // the soil cannot carry the building (average pressure) — or carries it, but not at the heavier edge
  const raftFails = !!set.raft && set.raft.qAverage > q;
  const raftEccentric = !!set.raft && !raftFails && set.raft.qWork > q;
  const want = inputs.foundation ?? "auto";
  // isolated footings by the engineer's choice although they need most of the floor (% of it)
  const crowded = set.warnings.find((w) => w.startsWith("isolated-crowded:"))?.split(":")[1];
  const m = (v: number) => (v / 1000).toFixed(2);

  const types = <T extends { type: string }>(list: T[]) => [...new Map(list.map((f) => [f.type, f])).values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }));
  const th = "px-2 py-2 text-start text-xs font-semibold text-slate-500";
  const td = "px-2 py-2";

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{t("st.fnd.title")}</h3>
          <p className="mt-1 text-sm text-slate-500">{t("st.fnd.hint", { q: (q / 100).toFixed(2) })}</p>
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("st.q.foundation")}>
          {(["auto", "isolated", "raft", "piles"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={want === k}
              onClick={() => setInputs((s) => ({ ...s, foundation: k }))}
              className={cn(
                "rounded-md border px-2.5 py-1 text-sm",
                want === k
                  ? "border-brand-teal bg-brand-teal text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950"
                  : "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800",
              )}
            >
              {t(`st.fnd.pick.${k}`)}
            </button>
          ))}
        </div>
      </div>

      <div
        className={cn(
          "mt-3 rounded-xl border p-4 text-sm",
          raftFails || raftEccentric || set.warnings.includes("pile-data-missing")
            ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100"
            : "border-brand-teal/30 bg-brand-teal/5",
        )}
      >
        <p className="font-bold">{t(`st.fnd.sys.${set.foundation}`)}</p>
        <p className="mt-1">
          {set.foundation === "piles"
            ? t("st.fnd.why.piles", { n: set.piles!.total, d: set.piles!.diameter / 10, c: Math.round(set.piles!.capacity / 10) })
            : set.foundation === "raft"
              ? raftFails
                ? t("st.fnd.why.raftFails", { p: Math.round(set.raft!.qAverage), q: Math.round(q) })
                : raftEccentric
                  ? t("st.fnd.why.raftEccentric", { a: Math.round(set.raft!.qAverage), p: Math.round(set.raft!.qWork), q: Math.round(q) })
                  : t(want === "raft" ? "st.fnd.why.raftAsked" : "st.fnd.why.raft", { p: Math.round(set.raft!.qAverage), q: Math.round(q) })
              : crowded
                ? t("st.fnd.why.isolatedCrowded", { s: crowded })
                : t(want === "isolated" ? "st.fnd.why.isolatedAsked" : "st.fnd.why.isolated", { s: share })}
        </p>
        {set.warnings.includes("pile-data-missing") && <p className="mt-1 font-semibold">{t("st.fnd.pileDataMissing")}</p>}
      </div>

      {/* the pile from the soil report: asked for whenever piles are wanted or needed */}
      {(want === "piles" || raftFails || set.foundation === "piles") && (
        <div className="mt-3 grid max-w-xl gap-3 sm:grid-cols-2">
          {(["diameter", "capacity"] as const).map((k) => (
            <label key={k} className="text-sm">
              <span className="mb-1 block text-slate-600 dark:text-slate-300">{t(k === "diameter" ? "st.q.pileDia" : "st.q.pileLoad")}</span>
              <span className="flex items-center gap-2">
                <input
                  type="number"
                  min={k === "diameter" ? 30 : 10}
                  max={k === "diameter" ? 150 : 1000}
                  step={k === "diameter" ? 10 : 5}
                  value={inputs.pile?.[k] ? inputs.pile[k] / 10 : ""}
                  onChange={(e) => {
                    const v = Math.max(0, Number(e.target.value) || 0) * 10;
                    setInputs((s) => ({ ...s, pile: { diameter: s.pile?.diameter ?? 0, capacity: s.pile?.capacity ?? 0, [k]: Math.round(v) } }));
                  }}
                  className="w-28 rounded-md border border-slate-300 bg-transparent px-2 py-1.5 dark:border-slate-700"
                />
                <span className="text-slate-500">{t(k === "diameter" ? "st.unit.cm" : "st.unit.t")}</span>
              </span>
            </label>
          ))}
          <p className="text-xs text-amber-700 dark:text-amber-400 sm:col-span-2">{t("st.q.pileNote")}</p>
        </div>
      )}

      {set.foundation === "isolated" && set.footings.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>{["type", "count", "size", "long", "short"].map((h) => <th key={h} className={th}>{t(`st.fnd.col.${h}`)}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {types(set.footings).map((f) => (
                <tr key={f.type}>
                  <td className={cn(td, "font-semibold")}>{f.type}</td>
                  <td className={td}>{set.footings.filter((g) => g.type === f.type).length}</td>
                  <td className={td} dir="ltr">{m(f.L)} × {m(f.B)} × {m(f.h)}</td>
                  <td className={td} dir="ltr">{lab(f.meshL.label)}</td>
                  <td className={td} dir="ltr">{lab(f.meshB.label)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {set.ties.length > 0 && <p className="mt-2 text-xs text-slate-500">{t("st.fnd.ties", { n: set.ties.length })}</p>}
        </div>
      )}

      {set.raft && (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-5">
          {[
            ["thickness", `${set.raft.h / 10} ${lang === "ar" ? "سم" : "cm"}`],
            ["mesh", `${lab(set.raft.bottom.label)} / ${lab(set.raft.top.label)}`],
            ["extra", set.raft.extra.length ? `${set.raft.extra.length}` : t("st.fnd.raft.noExtra")],
            ["area", `${Math.round(set.raft.area)} ${lang === "ar" ? "م²" : "m²"}`],
            ["pressure", `${Math.round(set.raft.qAverage)} – ${Math.round(set.raft.qWork)} / ${Math.round(q)} ${lang === "ar" ? "كن/م²" : "kN/m²"}`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
              <dt className="text-xs text-slate-500">{t(`st.fnd.raft.${k}`)}</dt>
              <dd className={cn("font-semibold", k === "pressure" && (raftFails || raftEccentric) && "text-rose-600")} dir="auto">{v}</dd>
            </div>
          ))}
        </dl>
      )}

      {set.piles && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>{["cap", "count", "piles", "size", "long", "short"].map((h) => <th key={h} className={th}>{t(`st.fnd.col.${h}`)}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {types(set.piles.caps).map((c) => (
                <tr key={c.type}>
                  <td className={cn(td, "font-semibold")}>{c.type}</td>
                  <td className={td}>{set.piles!.caps.filter((g) => g.type === c.type).length}</td>
                  <td className={td}>{c.piles.length}</td>
                  <td className={td} dir="ltr">{m(c.L)} × {m(c.B)} × {m(c.h)}</td>
                  <td className={td} dir="ltr">{lab(c.bottomX.label)}</td>
                  <td className={td} dir="ltr">{lab(c.bottomY.label)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500" dir="auto">
            {t("st.fnd.pile", { b: lab(set.piles.pileBars), s: lab(set.piles.pileSpiral) })}
          </p>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">{t("st.fnd.note")}</p>
    </Card>
  );
}
