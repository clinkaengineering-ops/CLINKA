// Column sections stepped up the building: the bottom floors carry every
// floor above, the top ones only a few, so each column type gets smaller
// sections every `floorsPerGroup` floors (keeping its width for formwork).
import type { BarSet, DesignInputs, DesignResult, Layout } from "./types";
import { columnBars, withGravity } from "./design";
import { columnSteelWithMoments } from "./columnPM";
import { swaySteel } from "./columnSway";
import { PREFERRED_MAX_STEEL, gravityColumnSteel } from "./gravityMoments";
import { atStorey } from "./bracing";
import { floorSequence } from "./floorDesign";
import { storeyHeights } from "./storeys";
import { PRACTICE_MIN_COLUMN_LENGTH } from "./codes/assumptions";
import { columnTieSpacing, TIE_DIA, columnAreaFor, columnAxialSteel, withCode } from "./codes/active";

export interface ColumnLevel {
  fromFloor: number; // 1 = lowest floor
  toFloor: number;
  b: number;
  t: number;
  bars: BarSet;
  ties: string;
  /** the largest ultimate load of the type's columns in its lowest storey, kN */
  pu?: number;
}

export interface ColumnTypeLevels {
  type: string;
  count: number;
  levels: ColumnLevel[];
}

/** a column type's section in one storey (1 = the lowest); null when the schedule has none there */
export const sectionInStorey = (levels: ColumnTypeLevels[], type: string, storey: number): Pick<ColumnLevel, "b" | "t"> | null =>
  levels.find((q) => q.type === type)?.levels.find((q) => q.fromFloor <= storey && storey <= q.toFloor) ?? null;

const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

export function columnLevels(layout: Layout, design: DesignResult, inputs: DesignInputs) : ColumnTypeLevels[] {
  return withCode(inputs.profile, () => columnLevelsImpl(layout, design, inputs));
}

function columnLevelsImpl(layout: Layout, design: DesignResult, inputs: DesignInputs): ColumnTypeLevels[] {
  const n = Math.max(1, inputs.floors);
  const g = Math.max(1, Math.min(n, Math.round(inputs.floorsPerGroup || n)));
  const colById = new Map(layout.columns.map((c) => [c.id, c]));
  const types = [...new Set(design.columns.map((c) => c.type))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

  const rows: ColumnTypeLevels[] = types.map((type) => ({
    type,
    count: design.columns.filter((c) => c.type === type).length,
    levels: [],
  }));

  // The load each column carries at a storey: its own design load (the slab
  // system's real weight, the frame analysis, the 3-D check — whatever the
  // design used) shared out floor by floor. The schedule never re-computes the
  // loads its own way: it used to assume a solid slab of the same thickness,
  // which put 15–20 % more load — and more steel — in the schedule of a ribbed
  // or flat-slab building than in its design.
  const heights = storeyHeights(inputs);
  const others = n > 1 ? design.otherFloors ?? [] : [];
  const seq = floorSequence(n, others);
  const roofOf = (id: string, typical: number) => design.roof?.columnLoads[id] ?? typical;
  const domeOn = new Set(design.special?.dome?.columns ?? []);
  const roomOf = (id: string) => (design.roofRoom?.perColumn[id] ?? 0) + (domeOn.has(id) ? design.special!.dome!.perColumn : 0);
  const baseOf = (id: string) => design.basement?.columnLoads[id] ?? 0;
  /** the column's ultimate load under the top `carried` floors (with the basement's ground slab at the lowest storey) */
  const puAt = (c: (typeof design.columns)[number], carried: number, lowest: boolean): number => {
    const per = c.perFloor ?? 0;
    if (!(per > 0)) return (c.pu * carried) / n;
    // the slabs standing above, each with what it really puts on this column: a floor with its own plan its own load
    const above = (k: number) => {
      let s = roofOf(c.id, per) + roomOf(c.id);
      for (let slab = n - 1; slab > n - k; slab--) { const of = seq[slab - 1] ?? null; s += of === null ? per : others[of].columnLoads[c.id] ?? 0; }
      return s;
    };
    const total = above(n) + baseOf(c.id);
    return total > 0 ? (c.pu * (above(carried) + (lowest ? baseOf(c.id) : 0))) / total : (c.pu * carried) / n;
  };

  // every storey's own height decides the slenderness there (as in the design); a column that passes a floor unheld is
  // as slender as its whole unbraced height, on every storey of it
  const tallIn = (c: { unbraced?: number }, from: number, to: number) => atStorey({ ...inputs, sway: design.sway, flexible: design.flexible, floorHeight: Math.max(c.unbraced ?? 0, ...heights.slice(from - 1, to)) }, to === 1 ? "low" : "typical");
  const starts: number[] = [];
  for (let start = 1; start <= n; start += g) starts.push(start);
  // The top storey on its own: its columns carry one floor and the whole roof
  // moment, so they may need more steel than the storeys below — which keep
  // their own (lighter) steel instead of taking the top storey's.
  if (n > 1 && starts[starts.length - 1] < n) starts.push(n);
  const endOf = (k: number) => (k + 1 < starts.length ? starts[k + 1] - 1 : n);

  for (const row of rows) {
    const base = design.columns.filter((c) => c.type === row.type);
    const b = base[0].b;
    const baseT = base[0].t;
    const archT = Math.max(...base.map((c) => {
      const col = layout.columns.find((k) => k.id === c.id);
      return col?.arch ? up(Math.max(col.arch.w, col.arch.h), 50) : PRACTICE_MIN_COLUMN_LENGTH;
    }));
    // every storey group of this type: what it carries, and the steel a section of depth tv needs there
    const groups = starts.map((start, gi) => {
      const end = endOf(gi);
      const carried = n - start + 1; // floors this level's columns hold up
      // the same columns, with the load of this storey
      const members = base.map((c) => ({ ...c, pu: puAt(c, carried, start === 1), top: puAt(c, 1, false) }));
      const pu = Math.max(...members.map((c) => c.pu));
      const needT = Math.max(...members.map((c) => up(columnAreaFor(c.pu, inputs.fcu, inputs.fy) / b, 50)));
      // gravity moments of edge / corner columns (they do not shrink going up;
      // the top storey takes the whole floor moment with the load of one floor)
      const gravitySteel = (tv: number) => {
        let need: number | null = 0;
        for (const m of members) {
          const col = colById.get(m.id);
          const gr = m.gravity;
          if (!gr) continue;
          const pos = gr.position;
          const typ = { id: m.id, mX: gr.mX, mY: gr.mY, position: pos };
          const roof = { id: m.id, mX: gr.mXTop, mY: gr.mYTop, position: pos };
          const checks: [number, typeof typ, DesignInputs][] = [];
          // the lowest storey stands on its foundation: it bows less than the ones over it, under more load (bracing.ts)
          if (design.sway && start === 1) { checks.push([m.pu, n > 1 ? typ : roof, tallIn(m, 1, 1)]); if (end > 1) checks.push([puAt(m, carried - 1, false), typ, tallIn(m, 2, end)]); }
          else checks.push([m.pu, n > 1 ? typ : roof, tallIn(m, start, end)]);
          if (end === n && n > 1) checks.push([m.top, roof, tallIn(m, n, n)]);
          for (const [p, gm, at] of checks) {
            if (!gm.mX && !gm.mY && !design.sway) continue;
            const d = gravityColumnSteel(col, b, tv, p, gm, 1, at).steel;
            need = d === null || need === null ? null : Math.max(need, d);
          }
        }
        return need;
      };
      // axial load, gravity moments, and the earthquake / wind moments of the frames (they shrink going up)
      const found = new Map<number, number>();
      const steelFor = (tv: number): number => {
        const had = found.get(tv);
        if (had !== undefined) return had;
        let as = Math.max(0, columnAxialSteel(pu, inputs.fcu, inputs.fy, b * tv), gravitySteel(tv) ?? 0.04 * b * tv);
        // a transfer beam's end bends the columns that hold it
        for (const m of members) if (m.transferM && start <= m.transferM.upTo) as = Math.max(as, columnSteelWithMoments(b, tv, Math.max(m.transferM.n, m.pu), m.transferM.strong, m.transferM.weak, inputs.fcu, inputs.fy) ?? 0.04 * b * tv);
        const L = design.lateral;
        if (L) {
          const ratio = L.shearRatio[start - 1] ?? 1;
          for (const mm of L.columnMoments) {
            const member = members.find((k) => k.id === mm.id);
            if (!member) continue;
            const cases = L.columnCases?.[mm.id];
            if (cases) {
              const here = cases.slice(start - 1, end).flat();
              if (here.length) as = Math.max(as, swaySteel(b, tv, here, inputs.fcu, inputs.fy) ?? 0.04 * b * tv);
              // held by walls too: never less than the part the code leaves to the frames (wallDesign.ts)
              if (!L.walls.length) continue;
            }
            const seismic = { strong: mm.strong * ratio, weak: mm.weak * ratio };
            if (seismic.strong <= 0 && seismic.weak <= 0) continue;
            const wg = withGravity(seismic, { b, t: tv, gravity: member.gravity }, colById.get(mm.id));
            as = Math.max(as, columnSteelWithMoments(b, tv, member.pu, wg.strong, wg.weak, inputs.fcu, inputs.fy) ?? 0.04 * b * tv);
          }
        }
        found.set(tv, as);
        return as;
      };
      // the smallest section this group could have: its axial load, the practice
      // minimum (or the architect's column), no more than 3 % steel, and never
      // shallower than the width (the drift widening can make b > 400)
      let t = start === 1 || base.some((c) => c.full) ? baseT : Math.max(b, Math.min(baseT, Math.max(PRACTICE_MIN_COLUMN_LENGTH, archT, needT)));
      while (t < baseT && steelFor(t) > PREFERRED_MAX_STEEL * b * t) t = Math.min(baseT, t + 50);
      return { start, end, steelFor, t, pu };
    });
    // Going up a column never grows: a storey is at least as deep as every storey above it.
    for (let k = groups.length - 2; k >= 0; k--) groups[k].t = Math.max(groups[k].t, groups[k + 1].t);
    // And it shrinks only when that costs no more steel than the storeys below:
    // an engineer keeps the section rather than cut 10 cm of concrete and double the bars.
    let below: ColumnLevel | null = null;
    for (const gr of groups) {
      let t = gr.t;
      let bars = columnBars(gr.steelFor(t), b, t);
      while (below && t < below.t && bars.area > below.bars.area) {
        t = Math.min(below.t, t + 50);
        bars = columnBars(gr.steelFor(t), b, t);
      }
      // the lowest storeys are the design's own columns: never less than its steel (the plan tags show it)
      if (gr.start === 1 && bars.area < base[0].bars.area) bars = base[0].bars;
      const ties = `Φ${TIE_DIA} @ ${columnTieSpacing(bars.dia, b)}`;
      // every type gets the same floor ranges so the schedule lines up
      below = { fromFloor: gr.start, toFloor: gr.end, b, t, bars, ties, pu: Math.round(gr.pu) };
      row.levels.push(below);
    }
  }
  // the top storey came out like the storeys under it in every type: one range, as before
  const same = (a: ColumnLevel, c: ColumnLevel) => a.b === c.b && a.t === c.t && a.bars.label === c.bars.label && a.ties === c.ties;
  if (starts.length > Math.ceil(n / g) && rows.every((r) => same(r.levels[r.levels.length - 1], r.levels[r.levels.length - 2])))
    for (const r of rows) {
      const top = r.levels.pop()!;
      r.levels[r.levels.length - 1].toFloor = top.toFloor;
    }
  return rows;
}
/** "1–4" style floor range label. */
export const floorRange = (l: ColumnLevel) => (l.fromFloor === l.toFloor ? `${l.fromFloor}` : `${l.fromFloor}–${l.toFloor}`);
