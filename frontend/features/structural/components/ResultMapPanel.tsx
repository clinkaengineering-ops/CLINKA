"use client";

import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { extremes, type MapKind, type PanelResult, type ResultMap } from "../engine/resultMaps";
import type { Pt } from "../engine/types";

export const MAP_UNIT: Record<MapKind, string> = { mx: "kN·m/m", my: "kN·m/m", mxy: "kN·m/m", w: "mm", q: "kN/m²" };
const DIGITS: Record<MapKind, number> = { mx: 1, my: 1, mxy: 1, w: 2, q: 1 };
const KINDS: MapKind[] = ["mx", "my", "mxy", "w", "q"];
export const num = (v: number, kind: MapKind) => { const s = v.toFixed(DIGITS[kind]); return Number(s) === 0 ? "0" : s; };

// one hue from faint to strong on each side of zero; the faint end is the one near the page's own colour
const RAMP = {
  light: { plus: ["#e4eefa", "#9dc8f7", "#519ced", "#2370cd", "#0e3d7e"], minus: ["#fae6e5", "#f3a9a7", "#e5615f", "#bd2f2f", "#7a1a1a"], one: ["#e4eefa", "#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"] },
  dark: { plus: ["#22303f", "#0f4a96", "#2370cd", "#519ced", "#b6d5f8"], minus: ["#3f2626", "#8a2424", "#c93c3b", "#ec7a78", "#f9cbc9"], one: ["#22303f", "#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#9dc8f7", "#cce3fd"] },
};

/** the colour of each band between two neighbouring levels */
export function bandColors(levels: number[], dark: boolean): string[] {
  const r = RAMP[dark ? "dark" : "light"], n = levels.length - 1, below = levels.filter((v) => v < 0).length, above = n - below;
  const most = Math.max(below, above, 1);
  const pick = (ramp: string[], k: number) => ramp[most === 1 ? ramp.length - 2 : Math.round((k * (ramp.length - 1)) / (most - 1))];
  return Array.from({ length: n }, (_, k) => (k < below ? pick(r.minus, below - 1 - k) : pick(below ? r.plus : r.one, k - below)));
}

export function MapLegend({ kind, levels, map, dark, raft }: { kind: MapKind; levels: number[]; map: ResultMap; dark: boolean; raft: boolean }) {
  const { t } = useI18n();
  const e = extremes(map, kind), colors = bandColors(levels, dark);
  return (
    <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="mb-1 font-semibold">{t(raft && kind === "w" ? "st.map.wRaft" : `st.map.${kind}`)} (<bdi dir="ltr">{MAP_UNIT[kind]}</bdi>)</p>
          <div dir="ltr" className="flex" role="img" aria-label={levels.join(" · ")}>
            {colors.map((c, k) => (
              <span key={k} className="w-11">
                <span className="block h-3" style={{ background: c }} />
                <span className="-ms-3 block w-6 text-center tabular-nums">{levels[k]}</span>
              </span>
            ))}
            <span className="-ms-3 mt-3 block w-6 text-center tabular-nums">{levels[levels.length - 1]}</span>
          </div>
        </div>
        <p>
          {e && <bdi>{t("st.map.range", { min: num(e.min, kind), max: num(e.max, kind), unit: MAP_UNIT[kind] })}</bdi>}
          {" · "}
          {t("st.map.equilibrium", { v: map.equilibrium.toFixed(3) })}
        </p>
      </div>
      <p>{t("st.map.click")}{(kind === "mx" || kind === "my") && ` ${t("st.map.sign")}`}{kind === "mxy" && ` ${t("st.map.signMxy")}`}</p>
      <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">{t(raft ? "st.map.note.raft" : map.flat ? "st.map.note.flat" : "st.map.note.slab")}</p>
    </div>
  );
}

/** every result at the point clicked, and the slab it is in */
export function MapPoint({ at, reading, panel, onClose }: { at: Pt; reading: { values: Partial<Record<MapKind, number>> }; panel: PanelResult | null; onClose: () => void }) {
  const { t } = useI18n();
  const d = panel?.design;
  const rows: [string, string][] = [
    ...KINDS.filter((k) => reading.values[k] !== undefined).map((k) => [t(!panel && k === "w" ? "st.map.wRaft" : `st.map.${k}`), `${num(reading.values[k]!, k)} ${MAP_UNIT[k]}`] as [string, string]),
    ...(panel ? ([[t("st.map.thickness"), `${panel.thickness} mm`], [t("st.map.load"), `${panel.load.toFixed(2)} kN/m²`]] as [string, string][]) : []),
    ...(d && !d.strips ? ([[t("st.map.steel.short"), d.bottomShort.label], [t("st.map.steel.long"), d.bottomLong.label], [t("st.map.steel.top"), d.top.label]] as [string, string][]) : []),
  ];
  if (d?.strips) rows.push(...(["csTop", "csBot", "msTop", "msBot"] as const).map((k) => [t(`st.flat.${k}`), d.strips![k].label] as [string, string]));
  return (
    <div className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800" data-testid="map-point">
      <div className="flex items-center justify-between gap-3">
        <b className="text-sm">
          {t("st.map.point")} <span dir="ltr">({(at.x / 1000).toFixed(2)}, {(at.y / 1000).toFixed(2)}) m</span>
          {panel && <> · {t("st.map.slab")} <span dir="ltr">{panel.id}</span></>}
        </b>
        <button type="button" onClick={onClose} aria-label={t("st.m3d.close")} className="rounded px-2 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800">✕</button>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3 lg:grid-cols-5">
        {rows.map(([n, v]) => (
          <div key={n}>
            <dt className="text-slate-500">{n}</dt>
            <dd className="font-medium"><bdi dir="ltr">{v}</bdi></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** the slabs of the map in figures, and those that are not on it */
export function MapPanels({ map, chosen, onPick, raft }: { map: ResultMap; chosen: string | null; onPick: (id: string) => void; raft: boolean }) {
  const { t } = useI18n();
  const list = map.panels.filter((p) => p.range.mx);
  return (
    <>
      {!raft && list.length > 0 && (
        <details className="rounded-lg border border-slate-200 text-xs dark:border-slate-800">
          <summary className="cursor-pointer px-3 py-2 font-semibold">{t("st.map.table")} ({list.length})</summary>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-center tabular-nums">
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
                <tr>
                  <th className="px-2 py-1">{t("st.map.slab")}</th>
                  <th className="px-2 py-1">{t("st.map.load")} <bdi dir="ltr">(kN/m²)</bdi></th>
                  {(["mx", "my"] as const).flatMap((k) => (["pos", "neg"] as const).map((s) => <th key={k + s} className="px-2 py-1"><bdi dir="ltr">{k === "mx" ? "Mx" : "My"}</bdi> {t(`st.map.${s}`)}</th>))}
                  <th className="px-2 py-1">{t("st.map.wMax")}</th>
                </tr>
              </thead>
              <tbody dir="ltr">
                {list.map((p) => (
                  <tr key={p.id} onClick={() => onPick(p.id)} className={cn("cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60", chosen === p.id && "bg-amber-50 dark:bg-amber-500/10")}>
                    <td className="px-2 py-1 font-medium">{p.id}</td>
                    <td>{p.load.toFixed(2)}</td>
                    {(["mx", "my"] as const).flatMap((k) => [<td key={k + "p"}>{num(p.range[k]![1], k)}</td>, <td key={k + "n"}>{num(p.range[k]![0], k)}</td>])}
                    <td>{num(p.range.w![1], "w")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {map.skipped.length > 0 && <p className="text-xs text-slate-500">{t("st.map.skipped", { list: map.skipped.map((s) => `${s.id} (${t(`st.map.why.${s.why}`)})`).join("، ") })}</p>}
    </>
  );
}
