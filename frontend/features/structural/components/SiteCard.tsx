"use client";

import { Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { withSite, withoutSite } from "../engine/siteInputs";
import { rampOfLength, type SiteDesign, type SiteInputs } from "../engine/siteWorks";
import type { DesignInputs, Layout } from "../engine/types";

/**
 * The works around a building whose lowest storey stands in an open yard: what the drawing shows of them (siteRead.ts),
 * the engineer's word to design them, and what the design came to. Nothing is designed until the engineer asks.
 */
export function SiteCard({ found, layout, inputs, design, roofRooms, levels, setInputs }: {
  found: SiteInputs | null; layout: Layout; inputs: DesignInputs; design?: SiteDesign; roofRooms: boolean; levels: Parameters<typeof withSite>[3]; setInputs: (f: (s: DesignInputs) => DesignInputs) => void;
}) {
  const { t } = useI18n();
  const site = inputs.site, m = (v: number) => (v / 1000).toFixed(2), x0 = layout.grid.x[0]?.pos ?? 0, y0 = layout.grid.y[0]?.pos ?? 0;
  if (!site && !found) return null;
  const read = site ?? found!, pool = site?.pool;
  const change = (part: Partial<SiteInputs>) => setInputs((s) => (s.site ? { ...s, site: { ...s.site, ...part } } : s));
  const num = (label: string, value: number, set: (v: number) => void) => (
    <label key={label} className="text-xs text-slate-500">
      {label}
      <input type="number" step="0.05" dir="ltr" className="mt-1 block w-24 rounded border border-slate-300 bg-transparent px-2 py-1 text-sm dark:border-slate-600" key={value} defaultValue={Number((value / 1000).toFixed(3))}
        // the whole building is designed again: once, when the number is finished
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        onBlur={(e) => { const v = Math.round(Number(e.target.value) * 1000); if (e.target.value !== "" && Number.isFinite(v) && v !== Math.round(value)) set(v); }} />
    </label>
  );
  return (
    <Card className="p-5">
      <h3 className="font-semibold">{t("st.site.title")}</h3>
      <p className="mt-1 text-sm text-slate-500">{t("st.site.hint")}</p>
      <ul className="mt-3 list-disc space-y-1 ps-5 text-sm">
        <li>{t("st.site.wall", { t: read.t, d: m(read.yard) })}</li>
        {read.ramp && <li>{t("st.site.ramp", { s: ((100 * read.ramp.drop) / (read.ramp.high === "N" || read.ramp.high === "S" ? read.ramp.max.y - read.ramp.min.y : read.ramp.max.x - read.ramp.min.x)).toFixed(1) })}</li>}
        {read.pool && <li>{t("st.site.poolRead", { a: m(read.pool.max.x - read.pool.min.x), b: m(read.pool.max.y - read.pool.min.y), d: m(read.pool.depth) })}</li>}
        {!!read.bridges?.length && <li>{t("st.site.bridges", { n: read.bridges.length })}</li>}
      </ul>
      {site ? (
        <>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!pool} onChange={(e) => change({ pool: e.target.checked ? found?.pool ?? { min: { x: x0 + 500, y: y0 + 500 }, max: { x: x0 + 5500, y: y0 + 4500 }, depth: 1200 } : undefined })} />
            {t("st.site.pool")}
          </label>
          {!pool && found?.pool && <p className="mt-1 text-sm text-amber-600">{t("st.site.poolDrawn", { a: m(found.pool.max.x - found.pool.min.x), b: m(found.pool.max.y - found.pool.min.y) })}</p>}
          {pool && (
            <div className="mt-2 flex flex-wrap gap-3">
              {num(t("st.site.x1"), pool.min.x - x0, (v) => change({ pool: { ...pool, min: { ...pool.min, x: x0 + v } } }))}
              {num(t("st.site.x2"), pool.max.x - x0, (v) => change({ pool: { ...pool, max: { ...pool.max, x: x0 + v } } }))}
              {num(t("st.site.y1"), pool.min.y - y0, (v) => change({ pool: { ...pool, min: { ...pool.min, y: y0 + v } } }))}
              {num(t("st.site.y2"), pool.max.y - y0, (v) => change({ pool: { ...pool, max: { ...pool.max, y: y0 + v } } }))}
              {num(t("st.site.depth"), pool.depth, (v) => change({ pool: { ...pool, depth: v } }))}
            </div>
          )}
          {site.ramp && (() => {
            const r = site.ramp, len = r.high === "N" || r.high === "S" ? r.max.y - r.min.y : r.max.x - r.min.x;
            return (
              <div className="mt-3 flex flex-wrap items-end gap-3" data-testid="ramp-edit">
                {num(t("st.site.rampLen"), len, (v) => change({ ramp: rampOfLength(r, v) }))}
                {num(t("st.site.rampDrop"), r.drop, (v) => change({ ramp: { ...r, drop: Math.max(100, v) } }))}
                <p className="text-sm text-slate-500">{t("st.site.rampSlope", { s: ((100 * r.drop) / len).toFixed(1) })}</p>
              </div>
            );
          })()}
          {design && <p className="mt-3 text-sm text-slate-500">{t("st.site.done", { n: design.walls.length + (design.ramp ? 1 : 0) + design.bridges.length + (design.pool ? 1 : 0) })}</p>}
          <button type="button" className="mt-3 rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600" onClick={() => setInputs(withoutSite)}>{t("st.site.off")}</button>
        </>
      ) : (
        <>
          <p className="mt-3 text-sm text-amber-600">{t("st.site.changes")}</p>
          <button type="button" className="mt-2 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white" onClick={() => setInputs((s) => withSite(s, found!, roofRooms, levels))}>{t("st.site.on")}</button>
        </>
      )}
    </Card>
  );
}
