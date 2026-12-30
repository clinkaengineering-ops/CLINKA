// Flat slab: punching shear at every column of every floor, and the drop panels (سقوط) it asks for.
//
// What is checked at a column:
//  1. at d/2 from the column's face, with the slab's depth;
//  2. where that is not enough, a drop panel is put under the slab: again at d/2 from the column's face with the
//     drop's depth, AND at d/2 outside the drop's edge with the slab's own depth (the crack can pass round the drop).
// The force is what the floor really puts on the column: its tributary area, raised where the equivalent frames
// give the column more than its area (the first column inside an edge takes about a tenth more). Openings and stair
// wells near the column take away the part of the perimeter that faces them.
//  3. where a drop is not enough either, stirrups carry it, in the slab alone or in the drop (punchingStirrups.ts): the
//     Egyptian code, a slab of 250 mm or more.
// The strength and the perimeter's shape term are the active code's (codes/): nothing of a code is written here.
import type { BarSet, Beam, BeamDesign, Column, ColumnDesign, DesignInputs, DesignResult, Layout } from "./types";
import type { GravityAnalysis } from "./frameAnalysis";
import { CONCRETE_UNIT, punchingQcup, punchingSteel, slabMinSteel, withCode } from "./codes/active";
import { OPENING_REACH } from "./codes/assumptions";
import { slabBars } from "./design";
import { realFloors, type RealFloor } from "./floorSet";
import type { RibHead } from "./hourdi";
import { columnLevels } from "./levels";
import { columnRect } from "./orientation";
import { punchingStirrups, stirrupVolume, type PunchingStirrups } from "./punchingStirrups";

/** cover + half a bar each way, mm: what the slab's depth loses */
const COVER = 30;
export const MOMENT = { interior: 1.15, edge: 1.3, corner: 1.5 } as const;
const ALPHA = { interior: 4, edge: 3, corner: 2 } as const;
type Kind = keyof typeof MOMENT;

export interface DropPanel {
  /** its outline on the plan, mm */
  min: { x: number; y: number };
  max: { x: number; y: number };
  /** what hangs below the slab, mm */
  extra: number;
  /** punching at d/2 outside its edge, with the slab's own depth */
  outside: number;
  /** its bottom mesh, both ways, per metre */
  mesh: BarSet;
}
/** the top bars over a column inside a hollow-block panel, one way: the box they lie in on the plan (mm), and the slab's hogging moment they carry (kN·m per metre) */
export interface HeadBars {
  bars: BarSet;
  m: number;
  /** steel asked for over steel given, at the column and in the ribs where the solid part ends */
  use: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** how many of its two ends stop at the slab's edge: bent down there */
  bent: number;
}
export interface PunchingCheck {
  id: string;
  kind: Kind;
  /** the floor's load on the column, kN (ultimate) */
  v: number;
  /** v over the load of the column's area alone */
  share: number;
  /** the governing ratio: at the column, or outside the drop */
  ratio: number;
  drop: boolean;
  /** the drop panel, where one is needed */
  panel?: DropPanel;
  /** the stirrups that carry it, where neither the slab nor a drop does alone */
  stirrups?: PunchingStirrups;
  /** a column inside a hollow-block panel (ribPunching.ts): the solid part round it, how far it goes past the column's faces, and the two ratios — at the column, and of the ribs where the solid part ends */
  ribs?: { panel: string; head: RibHead; past: number; column: number; edge: number; slab: number; reaction: number; size: [number, number]; top?: { x: HeadBars; y: HeadBars } };
  /** part of the perimeter lost to openings, 0–1 */
  lost?: number;
  ok: boolean;
}

interface Box { x0: number; x1: number; y0: number; y1: number }
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

/** where the slab is round a column: the four quarters */
export function quarters(layout: Layout, c: Column) {
  const cell = (i: number, j: number) => !!layout.inside[i]?.[j];
  const lb = cell(c.xi - 1, c.yi - 1), rb = cell(c.xi, c.yi - 1), lt = cell(c.xi - 1, c.yi), rt = cell(c.xi, c.yi);
  const n = [lb, rb, lt, rt].filter(Boolean).length;
  const kind: Kind = n >= 4 ? "interior" : n >= 2 ? "edge" : "corner";
  return { kind, left: lb || lt, right: rb || rt, down: lb || rb, up: lt || rt };
}

/** Share of a rectangle's perimeter round `at` that faces an opening no farther than `reach` from the column's face. */
export function lostPerimeter(at: { x: number; y: number }, half: { x: number; y: number }, holes: Box[], face: number, reach: number): number {
  const near = holes.filter((h) => {
    const dx = Math.max(h.x0 - at.x, 0, at.x - h.x1), dy = Math.max(h.y0 - at.y, 0, at.y - h.y1);
    return Math.hypot(dx, dy) - face <= reach;
  });
  if (!near.length) return 0;
  const N = 60; // points a side
  let lost = 0;
  for (let k = 0; k < 4 * N; k++) {
    const u = ((k % N) + 0.5) / N * 2 - 1, side = Math.floor(k / N);
    const p = side === 0 ? { x: u * half.x, y: -half.y } : side === 1 ? { x: half.x, y: u * half.y } : side === 2 ? { x: u * half.x, y: half.y } : { x: -half.x, y: u * half.y };
    if (near.some((h) => facing(at, p, h))) lost += side % 2 ? half.y : half.x;
  }
  return lost / (2 * N * (half.x + half.y));
}
/** does the ray from `at` towards p meet the box (a column standing in the box: is the point in it) */
export function facing(at: { x: number; y: number }, p: { x: number; y: number }, h: Box): boolean {
  if (at.x > h.x0 + 1 && at.x < h.x1 - 1 && at.y > h.y0 + 1 && at.y < h.y1 - 1) return at.x + p.x > h.x0 && at.x + p.x < h.x1 && at.y + p.y > h.y0 && at.y + p.y < h.y1;
  let lo = 0, hi = Infinity;
  for (const [o, d, a, b] of [[at.x, p.x, h.x0, h.x1], [at.y, p.y, h.y0, h.y1]] as const) {
    if (Math.abs(d) < 1e-9) { if (o <= a || o >= b) return false; continue; }
    const s = (a - o) / d, t = (b - o) / d;
    lo = Math.max(lo, Math.min(s, t)); hi = Math.min(hi, Math.max(s, t));
  }
  return hi > lo + 1e-6;
}

/** openings and stair wells of a floor */
export const holesOf = (layout: Layout): Box[] => [
  ...(layout.openings ?? []).map((o) => ({ x0: o.at.x - o.w / 2, x1: o.at.x + o.w / 2, y0: o.at.y - o.h / 2, y1: o.at.y + o.h / 2 })),
  ...(layout.stairs ?? []).map((s) => ({ x0: s.min.x, x1: s.max.x, y0: s.min.y, y1: s.max.y })),
];

/**
 * What the equivalent frames give each column over its own area's load, ≥ 1: the shears at the two ends of the
 * strips meeting there (half the span's load, and the difference of its end moments over the span), against half
 * the load of those strips. Both directions raise it; no relief is taken.
 */
export function frameShares(layout: Layout, strips: Beam[], designs: BeamDesign[], analysis: GravityAnalysis | null): Map<string, number> {
  const out = new Map<string, number>();
  if (!analysis) return out;
  const w = new Map(designs.map((d) => [d.id, d.wu]));
  for (const c of layout.columns) {
    let share = 1;
    for (const dir of ["X", "Y"] as const) {
      let got = 0, area = 0;
      for (const s of strips) {
        if (s.axis !== dir || s.line !== (dir === "X" ? c.yi : c.xi)) continue;
        const at = dir === "X" ? c.xi : c.yi, start = s.from === at, end = s.to === at;
        const f = analysis.beams.get(s.id), load = w.get(s.id), L = s.length / 1000;
        if ((!start && !end) || !f || !load || !(L > 0)) continue;
        const own = Math.abs(start ? f.mNegStart : f.mNegEnd), far = Math.abs(start ? f.mNegEnd : f.mNegStart);
        got += (load * L) / 2 + (own - far) / L;
        area += (load * L) / 2;
      }
      if (area > 0) share += Math.max(0, got / area - 1);
    }
    out.set(c.id, share);
  }
  return out;
}

/** one column on one floor */
function checkColumn(
  layout: Layout, c: Column, size: { b: number; t: number }, v: number, share: number, t: number, wu: number, inputs: DesignInputs, holes: Box[],
): PunchingCheck {
  const q = quarters(layout, c), alpha = ALPHA[q.kind], beta = MOMENT[q.kind], d = t - COVER;
  const round = !!c.arch?.round;
  let worstLost = 0;
  const force = (dd: number) => {
    const { b, t: h } = size;
    // (which way an edge column stands is not settled here: the shorter of the two perimeters)
    const full = q.kind === "interior" ? 2 * (b + dd + h + dd) * (round ? Math.PI / 4 : 1)
      : q.kind === "edge" ? 2 * (Math.min(b, h) + dd / 2) + Math.max(b, h) + dd
      : b + dd / 2 + h + dd / 2;
    const m = (Math.max(b, h) + dd) / 2;
    const lost = lostPerimeter(c.at, { x: m, y: m }, holes, Math.max(b, h) / 2, OPENING_REACH * t);
    worstLost = Math.max(worstLost, lost);
    const b0 = full * onSlab(q.kind, lost);
    const vu = Math.max(0, v - wu * ((b + dd) / 1000) * ((h + dd) / 1000)) * beta;
    return { b0, vu };
  };
  const atColumn = (dd: number) => {
    const { b0, vu } = force(dd);
    return b0 <= 0 ? 9.99 : (vu * 1000) / (b0 * dd) / punchingQcup(inputs.fcu, Math.min(size.b, size.t), Math.max(size.b, size.t), alpha, dd, b0);
  };
  const r2 = (x: number) => Math.round(Math.min(9.99, x) * 100) / 100;
  const bare = atColumn(d);
  const row = (ratio: number, extra: Partial<PunchingCheck>): PunchingCheck => ({
    id: c.id, kind: q.kind, v: Math.round(v), share: Math.round(share * 100) / 100, ratio: r2(ratio), drop: false,
    ...(worstLost > 0.005 ? { lost: r2(worstLost) } : {}), ok: ratio <= 1, ...extra,
  });
  if (bare <= 1) return row(bare, {});
  // the drop: half the slab's depth more, a sixth of the longer span each side of the column — more where the check
  // outside it asks, up to a quarter
  const span = spansAt(layout, c), extra = up(t / 2, 10), D = Math.round(t * 1.5) - COVER;
  const withDrop = atColumn(D);
  let best: { panel: DropPanel; outside: number } | null = null;
  const tried: { panel: DropPanel; outside: number }[] = [];
  for (const part of [1 / 6, 1 / 5, 1 / 4]) {
    const hx = up(span.x * part, 50), hy = up(span.y * part, 50), face = Math.min(size.b, size.t) / 2; // (it stops at the slab's edge)
    const min = { x: c.at.x - (q.left ? hx : face), y: c.at.y - (q.down ? hy : face) }, max = { x: c.at.x + (q.right ? hx : face), y: c.at.y + (q.up ? hy : face) };
    const X = max.x - min.x, Y = max.y - min.y;
    const full = q.kind === "interior" ? 2 * (X + d + Y + d)
      : q.kind === "edge" ? Math.min(2 * (X + d / 2) + Y + d, 2 * (Y + d / 2) + X + d)
      : X + d / 2 + Y + d / 2;
    const lost = lostPerimeter(c.at, { x: hx + d / 2, y: hy + d / 2 }, holes, Math.max(size.b, size.t) / 2, OPENING_REACH * t);
    const b0 = full * onSlab(q.kind, lost);
    const vu = Math.max(0, v - wu * ((X + d) / 1000) * ((Y + d) / 1000)) * beta;
    const outside = b0 > 0 ? (vu * 1000) / (b0 * d) / punchingQcup(inputs.fcu, Math.min(X, Y), Math.max(X, Y), alpha, d, b0) : 9.99;
    const mesh = slabBars(slabMinSteel(inputs.fy, 1000, D, undefined, inputs.fcu));
    best = { outside, panel: { min, max, extra, outside: r2(outside), mesh } };
    tried.push(best);
    if (outside <= 1 && withDrop <= 1) break;
  }
  // (the first drop whose edge is safe is the one a column that stands with it gets, and the one a failing column shows)
  const first = tried.find((p) => p.outside <= 1) ?? best!;
  if (withDrop > 1 || first.outside > 1) {
    const stir = (tt: number, within?: DropPanel) => stirrupsAt(layout, c, size, tt, inputs, holes, force(tt - COVER), alpha, within);
    const alone = stir(t);
    if (alone) return row(stirrupRatio(alone), { stirrups: alone });
    for (const p of tried) {
      const inDrop = p.outside <= 1 && t >= (punchingSteel?.minThickness ?? Infinity) ? stir(D + COVER, p.panel) : null;
      if (inDrop) return row(Math.max(stirrupRatio(inDrop), p.outside), { drop: true, panel: p.panel, stirrups: inDrop });
    }
  }
  best = first;
  return row(Math.max(withDrop, best!.outside), { drop: true, panel: best!.panel });
}
const stirrupRatio = (p: PunchingStirrups) => Math.max(p.q / p.qu, p.q / p.qMax, p.outside);
/** the stirrups at a column (punchingStirrups.ts), told where its slab, its openings and its bays are */
function stirrupsAt(
  layout: Layout, c: Column, size: { b: number; t: number }, t: number, inputs: DesignInputs, holes: Box[], at: { b0: number; vu: number }, alpha: number, within?: DropPanel,
): PunchingStirrups | null {
  if (!punchingSteel || c.arch?.round || c.arch?.angle || at.b0 <= 0) return null; // (a round or a turned column's cages are not laid out)
  const r = columnRect(c, size.b, size.t, (c.arch && c.arch.w !== c.arch.h ? c.arch.w > c.arch.h : c.along !== "Y") ? "X" : "Y");
  const mid = { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 }, half = { x: (r.maxX - r.minX) / 2, y: (r.maxY - r.minY) / 2 }, d = t - COVER, q = quarters(layout, c);
  const cell = (right: boolean, up: boolean) => !!layout.inside[c.xi - (right ? 0 : 1)]?.[c.yi - (up ? 0 : 1)];
  const near = holes.filter((h) => Math.hypot(Math.max(h.x0 - mid.x, 0, mid.x - h.x1), Math.max(h.y0 - mid.y, 0, mid.y - h.y1)) - Math.max(half.x, half.y) <= OPENING_REACH * (t - (within?.extra ?? 0)));
  // a point beside the column (within its width) belongs to the slab on either side of its axis
  const counted = (p: { x: number; y: number }) =>
    [true, false].some((R) => (Math.abs(p.x) <= half.x || R === p.x > 0) && [true, false].some((U) => (Math.abs(p.y) <= half.y || U === p.y > 0) && cell(R, U))) && !near.some((h) => facing(mid, p, h));
  const bay = (axis: "x" | "y", way: 1 | -1) => {
    const g = layout.columns.filter((o) => (axis === "x" ? o.yi === c.yi : o.xi === c.xi) && o.id !== c.id).map((o) => (o.at[axis] - c.at[axis]) * way).filter((v) => v > 0);
    return g.length ? Math.min(...g) : 0;
  };
  return punchingStirrups({
    half, at: mid, t, d, q: (at.vu * 1000) / (at.b0 * d), vu: at.vu, b0: at.b0, alpha, fcu: inputs.fcu, counted,
    free: (b) => !holes.some((h) => h.x0 < mid.x + b.x1 && h.x1 > mid.x + b.x0 && h.y0 < mid.y + b.y1 && h.y1 > mid.y + b.y0),
    sides: { left: q.left, right: q.right, up: q.up, down: q.down },
    bays: { left: bay("x", -1), right: bay("x", 1), up: bay("y", 1), down: bay("y", -1) },
    ...(within ? { within: { left: mid.x - within.min.x, right: within.max.x - mid.x, up: within.max.y - mid.y, down: mid.y - within.min.y } } : {}),
  });
}
/** an opening is lost from the whole round of the column; an edge column has only part of it, so it loses a larger share of what it has */
const onSlab = (kind: Kind, lost: number) => Math.max(0, 1 - lost * (kind === "interior" ? 1 : kind === "edge" ? 4 / 3 : 2));

/** the longer span each way at a column, mm */
function spansAt(layout: Layout, c: Column) {
  const near = (axis: "x" | "y") => {
    const line = layout.columns.filter((o) => (axis === "x" ? o.yi === c.yi : o.xi === c.xi) && o.id !== c.id).map((o) => o.at[axis] - c.at[axis]);
    const gaps = [Math.min(...line.filter((g) => g > 0)), Math.min(...line.filter((g) => g < 0).map((g) => -g))].filter(Number.isFinite);
    return gaps.length ? Math.min(12000, Math.max(...gaps)) : 0;
  };
  const x = near("x"), y = near("y");
  return { x: x || y || 4000, y: y || x || 4000 };
}

/** Punching at the columns of one floor, from the load of their areas and the frames' shares. */
export function floorPunching(layout: Layout, columns: ColumnDesign[], shares: Map<string, number>, t: number, wu: number, inputs: DesignInputs): PunchingCheck[] {
  const holes = holesOf(layout), at = new Map(layout.columns.map((c) => [c.id, c]));
  return columns.flatMap((cd) => {
    const c = at.get(cd.id), share = shares.get(cd.id) ?? 1;
    return c ? [checkColumn(layout, c, cd, cd.tribArea * wu * share, share, t, wu, inputs, holes)] : [];
  });
}

/** concrete of the drops below the slab, m³; their sides, m² (the soffit is the slab's own, lower) */
export function dropQuantities(rows: PunchingCheck[] | undefined): { concrete: number; sides: number; steel: number } {
  let concrete = 0, sides = 0, steel = 0;
  for (const p of rows ?? []) {
    if (p.stirrups) steel += stirrupVolume(p.stirrups);
    if (!p.panel) continue;
    const X = (p.panel.max.x - p.panel.min.x) / 1000, Y = (p.panel.max.y - p.panel.min.y) / 1000, e = p.panel.extra / 1000;
    concrete += X * Y * e; sides += 2 * (X + Y) * e; steel += (2 * p.panel.mesh.area * X * Y) / 1e6;
  }
  return { concrete, sides, steel };
}
/** the drops' own weight spread over the floor, kN/m² (not factored) */
export const dropWeight = (rows: PunchingCheck[], area: number) => (area > 0 ? (dropQuantities(rows).concrete * CONCRETE_UNIT) / area : 0);

/**
 * Every flat floor of the finished building checked again with the columns that really stand under it: the sections
 * step down going up, and a floor with a plan of its own, the roof and the slab over a basement have their own loads.
 */
export function punchEveryFloor(layout: Layout, design: DesignResult, inputs: DesignInputs): DesignResult {
  if (inputs.system !== "flat" || !design.punching) return design;
  return withCode(inputs.profile, () => {
    const levels = columnLevels(layout, design, inputs), byType = new Map(levels.map((l) => [l.type, l.levels]));
    const again = (f: RealFloor): PunchingCheck[] | undefined => {
      const rows = f.design.punching, wu = f.design.slabs[0]?.wu;
      if (!rows || !wu) return rows;
      const at = new Map(f.layout.columns.map((c) => [c.id, c])), sec = new Map(f.design.columns.map((c) => [c.id, c])), holes = holesOf(f.layout), top = f.slabs[f.slabs.length - 1];
      return rows.flatMap((r) => {
        if (r.ribs) return [r]; // (a column inside a hollow-block panel has its own check, made with its final size)
        const c = at.get(r.id), cd = sec.get(r.id);
        if (!c || !cd) return []; // a column that does not reach this floor
        const l = top > 1 ? byType.get(cd.type)?.find((k) => top >= k.fromFloor && top <= k.toFloor) : undefined;
        const size = l ? { b: l.b, t: l.t } : { b: cd.b, t: cd.t };
        return [checkColumn(f.layout, c, size, r.v, r.share, f.design.slabThickness, wu, inputs, holes)];
      });
    };
    const out: DesignResult = { ...design, ...(design.otherFloors ? { otherFloors: [...design.otherFloors] } : {}) };
    const all: PunchingCheck[] = [];
    for (const f of realFloors(layout, design, inputs, levels)) {
      const rows = again(f);
      if (!rows) continue;
      all.push(...rows);
      if (f.kind === "ground" && out.basement) out.basement = { ...out.basement, punching: rows };
      else if (f.kind === "roof" && out.roof) out.roof = { ...out.roof, punching: rows };
      else if (f.kind === "other" && f.other !== undefined && out.otherFloors) out.otherFloors[f.other] = { ...out.otherFloors[f.other], punching: rows };
      else out.punching = rows;
    }
    const warnings = design.warnings.filter((w) => w !== "flat-drop-panels" && w !== "flat-punching-stirrups" && w !== "flat-punching-failed" && w !== "flat-opening-near-column");
    if (all.some((p) => p.drop)) warnings.push("flat-drop-panels");
    if (all.some((p) => p.stirrups)) warnings.push("flat-punching-stirrups");
    if (all.some((p) => !p.ok)) warnings.push("flat-punching-failed");
    if (all.some((p) => (p.lost ?? 0) >= 0.05)) warnings.push("flat-opening-near-column");
    return { ...out, warnings };
  });
}
