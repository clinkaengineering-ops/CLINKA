"use client";

import { useMemo } from "react";
import { Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { arLabel } from "../engine/drawings";
import { columnPlans, realFloors, storeyRange, type RealFloor } from "../engine/floorSet";
import type { ColumnTypeLevels } from "../engine/levels";
import { columnOrientation, columnRect } from "../engine/orientation";
import { beamSchedule } from "../engine/schedules";
import { stirrupsShown } from "../engine/stirrupZones";
import type { DesignInputs, DesignResult, Layout, Wall } from "../engine/types";

interface Props {
  layout: Layout;
  design: DesignResult;
  inputs: DesignInputs;
  levels: ColumnTypeLevels[];
  walls: Wall[];
  /** the floor shown (floorId), shared with the plan at the top of the page */
  selected: string;
  onSelect: (id: string) => void;
}

/** a floor can be met twice (the same plan below and above another): told apart by its slabs */
export const floorId = (f: RealFloor) => `${f.key}-${f.slabs[0]}`;

/**
 * The structure floor by floor: every slab the building really has (the slab over a basement, the floors, the ones
 * with a plan of their own, the roof), with its own beams and slab steel — and the columns storey by storey.
 */
export function FloorsDesignCard({ layout, design, inputs, levels, walls, selected, onSelect }: Props) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const lab = (s: string) => (ar ? arLabel(s) : s);
  const name = (x: { en: string; ar: string }) => (ar ? x.ar : x.en);
  const floors = useMemo(() => realFloors(layout, design, inputs, levels), [layout, design, inputs, levels]);
  const plans = useMemo(() => columnPlans(layout, design, inputs, levels), [layout, design, inputs, levels]);
  const floor = floors.find((f) => floorId(f) === selected) ?? floors[0];
  if (!floor) return null;
  const d = floor.design;
  const thick = [...new Set(d.slabs.map((s) => s.thickness))].sort((a, b) => a - b);
  const types = [...new Set(design.columns.map((c) => c.type))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const cellOf = (type: string, k: number) => {
    const cs = plans[k].columns.filter((c) => c.type === type);
    return cs.length ? `${cs[0].b}×${cs[0].t} — ${lab(cs[0].bars.label)} (${cs.length})` : t("st.fl.none");
  };

  return (
    <Card className="p-5">
      <h3 id="floors-design" className="scroll-mt-24 font-semibold">{t("st.fl.title")}</h3>
      <p className="mb-3 text-sm text-slate-500">{t("st.fl.hint")}</p>
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label={t("st.fl.title")}>
        {floors.map((f) => (
          <button
            key={floorId(f)}
            type="button"
            role="tab"
            aria-selected={f === floor}
            onClick={() => onSelect(floorId(f))}
            className={cn(
              "rounded-full border px-3 py-1 text-sm",
              f === floor
                ? "border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200"
                : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300",
            )}
          >
            {name(f.title)}
          </button>
        ))}
      </div>

      <p className="mb-3 text-sm">
        {t("st.fl.facts", {
          n: floor.slabs.length,
          z: floor.levels.map((z) => z.toFixed(2)).join(ar ? "، " : ", "),
          t: thick.join(" / ") || d.slabThickness,
          live: floor.live,
          fin: floor.finishes,
        })}
        {floor.plan && ` · ${t("st.fl.plan", { p: floor.plan })}`}
      </p>

      <FloorPlan floor={floor} walls={walls} label={name(floor.title)} />

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <div className="overflow-x-auto">
          <h4 className="mb-2 text-sm font-semibold">{t("st.sch.beams")} — {name(floor.title)}</h4>
          <Rows
            head={[t("st.col.type"), t("st.col.size"), t("st.col.count"), t("st.col.span"), t("st.col.bottom"), t("st.col.top"), t("st.col.stirrups")]}
            rows={[
              ...beamSchedule(d).map((b) => [b.ok ? b.type : `${b.type} ⚠`, `${b.b}×${b.h}`, b.count, (b.maxLength / 1000).toFixed(2), lab(b.bottom.label), lab(b.top.label), lab(stirrupsShown(b))]),
              ...(d.slopedBeams ?? []).map((b) => [b.ok ? b.id : `${b.id} ⚠`, `${b.b0}×${b.h}`, 1, (b.length / 1000).toFixed(2), lab(b.bottom.label), lab(b.top.label), lab(b.stirrups)]),
            ]}
          />
        </div>
        <div className="overflow-x-auto">
          <h4 className="mb-2 text-sm font-semibold">{t("st.sch.slabs")} — {name(floor.title)}</h4>
          <Rows
            head={[t("st.col.panel"), t("st.col.dims"), t("st.fl.kind"), t("st.fl.t"), t("st.col.short"), t("st.col.long"), t("st.col.top")]}
            rows={d.slabs.map((s) => [
              s.ok ? s.id : `${s.id} ⚠`,
              `${(s.la / 1000).toFixed(2)} × ${(s.lb / 1000).toFixed(2)}`,
              `${t(`st.fl.kind.${s.kind ?? "solid"}`)}${s.kind === "flat" ? "" : ` — ${t(`st.slab.${s.type}`)}`}`,
              s.thickness,
              lab(s.bottomShort.label),
              lab(s.bottomLong.label),
              lab(s.top.label),
            ])}
          />
        </div>
        {!!d.cantilevers?.length && (
          <div className="overflow-x-auto xl:col-span-2">
            <h4 className="mb-1 text-sm font-semibold">{t("st.cant.title")} — {name(floor.title)}</h4>
            <p className="mb-2 text-sm text-slate-500">{t("st.cant.hint")}</p>
            <Rows
              head={[t("st.cant.id"), t("st.cant.beam"), t("st.cant.size"), t("st.cant.t"), t("st.cant.top"), t("st.cant.bottom"), t("st.cant.back")]}
              rows={d.cantilevers.map((c) => [c.ok ? c.id : `${c.id} ⚠`, c.beamId, `${(c.projection / 1000).toFixed(2)} × ${(c.length / 1000).toFixed(2)}`, c.t, lab(c.top.label), lab(c.bottom.label), (c.anchorBack / 1000).toFixed(2)])}
            />
          </div>
        )}
      </div>

      <div className="mt-6 overflow-x-auto border-t border-slate-200 pt-4 dark:border-slate-800">
        <h4 className="mb-1 text-sm font-semibold">{t("st.fl.cols")}</h4>
        <p className="mb-2 text-sm text-slate-500">{t("st.fl.cols.hint")}</p>
        <Rows
          head={[t("st.col.type"), t("st.col.load"), ...plans.map((p) => name(storeyRange(p.from, p.to, inputs))), t("st.col.ties")]}
          rows={types.map((type) => {
            const cs = design.columns.filter((c) => c.type === type);
            return [type, Math.round(Math.max(...cs.map((c) => c.pu))), ...plans.map((_, k) => cellOf(type, k)), cs[0].ties];
          })}
        />
        {inputs.basement && <p className="mt-2 text-xs text-slate-500">{t("st.fl.cols.basement")}</p>}
        <p className="mt-2 text-xs text-slate-500">{t("st.fl.sog")}</p>
      </div>
    </Card>
  );
}

/** The floor's own plan: its panels with their steel, its beams, the columns that stand under it. */
export function FloorPlan({ floor, walls, label }: { floor: RealFloor; walls: Wall[]; label: string }) {
  const { layout, design } = floor;
  const pts = [...layout.slabs.flatMap((s) => [s.min, s.max]), ...layout.columns.map((c) => c.at), ...layout.beams.flatMap((b) => [b.a, b.b])];
  if (!pts.length) return null;
  const pad = 900;
  const x0 = Math.min(...pts.map((p) => p.x)) - pad, x1 = Math.max(...pts.map((p) => p.x)) + pad;
  const y0 = Math.min(...pts.map((p) => p.y)) - pad, y1 = Math.max(...pts.map((p) => p.y)) + pad;
  const W = x1 - x0, H = y1 - y0, fs = Math.max(W, H) / 85;
  const X = (x: number) => x - x0, Y = (y: number) => y1 - y;
  const slab = new Map(design.slabs.map((s) => [s.id, s])), beam = new Map(design.beams.map((b) => [b.id, b])), col = new Map(design.columns.map((c) => [c.id, c]));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} direction="ltr" className="max-h-[560px] w-full rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
      {layout.slabs.map((p) => {
        const s = slab.get(p.id);
        const poly = p.poly && p.poly.length > 2 ? p.poly : [p.min, { x: p.max.x, y: p.min.y }, p.max, { x: p.min.x, y: p.max.y }];
        const cx = X((p.min.x + p.max.x) / 2), cy = Y((p.min.y + p.max.y) / 2), f = Math.min(fs, (p.max.x - p.min.x) / 9);
        return (
          <g key={p.id}>
            <polygon points={poly.map((q) => `${X(q.x)},${Y(q.y)}`).join(" ")} className={cn("stroke-slate-300 dark:stroke-slate-700", s && !s.ok ? "fill-red-100 dark:fill-red-950" : "fill-teal-50 dark:fill-teal-950/40")} strokeWidth={W / 900} />
            {s && (
              <text x={cx} y={cy} fontSize={f} textAnchor="middle" className="fill-slate-700 dark:fill-slate-200">
                <tspan x={cx} fontWeight="bold">{p.id} · {s.thickness}</tspan>
                <tspan x={cx} dy={f * 1.2}>{s.bottomShort.label}</tspan>
              </text>
            )}
          </g>
        );
      })}
      {(layout.openings ?? []).map((o, i) => (
        <rect key={i} x={X(o.at.x - o.w / 2)} y={Y(o.at.y + o.h / 2)} width={o.w} height={o.h} className="fill-white stroke-slate-400 dark:fill-slate-950" strokeWidth={W / 900} strokeDasharray={W / 150} />
      ))}
      {layout.beams.map((b) => {
        const g = beam.get(b.id);
        if (!g) return null;
        const mx = X((b.a.x + b.b.x) / 2), my = Y((b.a.y + b.b.y) / 2), vertical = b.axis === "Y";
        return (
          <g key={b.id}>
            <line x1={X(b.a.x)} y1={Y(b.a.y)} x2={X(b.b.x)} y2={Y(b.b.y)} strokeWidth={g.b} className={g.ok ? "stroke-sky-600/50" : "stroke-red-600/70"} />
            <text x={mx} y={my} dy={-g.b * 0.7} fontSize={fs * 0.85} textAnchor="middle" transform={vertical ? `rotate(-90 ${mx} ${my})` : undefined} className="fill-sky-800 dark:fill-sky-300">{g.type}</text>
          </g>
        );
      })}
      {(design.slopedBeams ?? []).map((b) => (
        <line key={b.id} x1={X(b.a.x)} y1={Y(b.a.y)} x2={X(b.b.x)} y2={Y(b.b.y)} strokeWidth={b.b0} className="stroke-indigo-600/50" />
      ))}
      {layout.columns.map((c) => {
        const k = col.get(c.id);
        if (!k) return null;
        const r = columnRect(c, k.b, k.t, columnOrientation(c, walls));
        const cx = X((r.minX + r.maxX) / 2), cy = Y((r.minY + r.maxY) / 2);
        return (
          <g key={c.id}>
            {c.arch?.round
              ? <circle cx={X(c.at.x)} cy={Y(c.at.y)} r={k.b / 2} className="fill-slate-800 dark:fill-slate-200" />
              : <rect x={X(r.minX)} y={Y(r.maxY)} width={r.maxX - r.minX} height={r.maxY - r.minY} transform={c.arch?.angle ? `rotate(${-c.arch.angle} ${cx} ${cy})` : undefined} className="fill-slate-800 dark:fill-slate-200" />}
            <text x={X(r.maxX) + fs * 0.2} y={Y(r.maxY) - fs * 0.2} fontSize={fs * 0.9} fontWeight="bold" className="fill-slate-800 dark:fill-slate-200">{k.type}</text>
          </g>
        );
      })}
    </svg>
  );
}

function Rows({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
          {head.map((h, i) => <th key={i} className="px-2 py-1.5 text-start font-medium">{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
            {r.map((c, j) => <td key={j} className="whitespace-nowrap px-2 py-1.5 tabular-nums"><bdi>{c}</bdi></td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
