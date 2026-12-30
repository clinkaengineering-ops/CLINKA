// The drift between storeys of a building its frames alone hold, from the 3-D analysis (P-313).
//
// The simple method gives every storey the ground columns' stiffness and beams that hardly bend. The columns get smaller
// going up and the beams do bend: the analysis found up to twice that drift, and nobody compared it with the code's limit.
// (With concrete walls the drift was the analysis' own already: wallDesign.ts.)
//
// Where it is past the limit the columns are made stiffer where that helps most for the concrete it takes: a column that
// gets smaller going up keeps its section, or its side along the sway grows. The building is analysed again after each step.
import type { ModelResults } from "./buildingModel";
import type { LateralResult } from "./lateral";
import type { ColumnDesign } from "./types";

type Way = "X" | "Y";
export interface StoreyDrift { storey: number; way: Way; drift: number }

/** every storey's drift under the earthquake, over its height, as the code asks for it (with the code's factors) */
export function storeyDrifts(res: ModelResults, amp: number): StoreyDrift[] {
  const { model } = res;
  return (["X", "Y"] as const).flatMap((way) => {
    const disp = res.byPattern[way === "X" ? "EQX" : "EQY"].disp, d = way === "X" ? 0 : 1;
    return model.diaphragms.map((g, s) => ({ storey: s, way, drift: (Math.abs(disp[g.master][d] - (s > 0 ? disp[model.diaphragms[s - 1].master][d] : 0)) / model.storeys[s].height) * amp }));
  });
}

/** the lateral design with the drift the analysis found in place of the simple method's */
export function withModelDrift(L: LateralResult, res: ModelResults): LateralResult {
  if (res.model.walled || !(L.baseShearSeismic > 0)) return L;
  const all = storeyDrifts(res, L.driftAmp ?? 1), most = (way: Way) => Math.max(0, ...all.filter((q) => q.way === way).map((q) => q.drift));
  const x = most("X"), y = most("Y"), ok = x <= L.drift.limit && y <= L.drift.limit, r5 = (v: number) => Math.round(v * 1e5) / 1e5;
  const warnings = [...L.warnings.filter((w) => w !== "drift"), ...(ok ? [] : ["drift"])];
  const bad = warnings.includes("drift") || warnings.includes("wall-failed");
  const reasons = [...L.reasons.filter((q) => q !== "inadequate"), ...(bad ? ["inadequate"] : [])] as LateralResult["reasons"];
  return { ...L, drift: { x: r5(x), y: r5(y), limit: L.drift.limit, ok }, warnings, reasons, needsDynamic: reasons.length > 0 };
}

const STEP = 50; // mm
/** a longer section than this times its width is a wall, not a column */
const MAX_ASPECT = 5;
const MAX_SIDE = 1200;
/** the drift is brought this near to the limit, so that rounding the figures does not take it past */
const AIM = 0.99;
/** the part of what is missing that is asked for in one step */
const PART = 0.6;

export interface Stiffer { b: number; t: number; full: boolean }

/**
 * The column types to stiffen for the storey that sways most, each with its new section, or null where nothing is past
 * the limit or no column may grow further. `start`: each type's section before any of this; no side grows by more than `most`.
 */
export function stiffenForDrift(res: ModelResults, columns: ColumnDesign[], L: LateralResult, start: Map<string, { b: number; t: number }>, most: number): Map<string, Stiffer> | null {
  const worst = storeyDrifts(res, L.driftAmp ?? 1).reduce<StoreyDrift | null>((a, q) => (!a || q.drift > a.drift ? q : a), null);
  if (!worst || worst.drift <= L.drift.limit) return null;
  const { model } = res, ends = res.byPattern[worst.way === "X" ? "EQX" : "EQY"].ends, at = worst.storey;
  /** the work done in bending a member, about one of its axes (its ends' moments have one sign where it bends both ways) */
  const work = (k: number, axis: 4 | 5) => {
    const m = model.members[k], p = ends[k].i[axis], q = ends[k].j[axis], I = axis === 5 ? m.Iz : m.Iy;
    const length = Math.hypot(...(["x", "y", "z"] as const).map((c) => model.nodes[m.j][c] - model.nodes[m.i][c]));
    return I > 0 ? (length * (p * p - p * q + q * q)) / (6 * m.E * I) : 0;
  };
  const typeOf = new Map(columns.map((c) => [c.id, c.type])), first = new Map<string, ColumnDesign>();
  for (const c of columns) if (!first.has(c.type)) first.set(c.type, c);
  // the storey sways by the bending of its columns, and of the beams over and under them
  let total = 0;
  const own: { type: string; b: number; h: number; work: number }[] = [];
  model.members.forEach((m, k) => {
    if (m.kind === "beam" && (m.storey === at || m.storey === at - 1)) total += (work(k, 4) + work(k, 5)) / 2;
    if (m.kind !== "column" || m.storey !== at) return;
    total += work(k, 4) + work(k, 5);
    const type = typeOf.get(m.ref);
    if (type) own.push({ type, b: m.b, h: m.h, work: work(k, worst.way === "X" ? 5 : 4) });
  });
  if (!(total > 0)) return null;
  const now = new Map<string, Stiffer>([...first].map(([type, c]) => [type, { b: c.b, t: c.t, full: !!c.full }])), out = new Map<string, Stiffer>();
  const count = new Map<string, number>();
  for (const c of columns) count.set(c.type, (count.get(c.type) ?? 0) + 1);
  /** what a member of the type is, in the model's sides, when its section is `s` */
  const sides = (o: (typeof own)[number], s: { b: number; t: number }) => { const hi = Math.max(s.b, s.t), lo = Math.min(s.b, s.t); return o.b >= o.h ? { b: hi, h: lo } : { b: lo, h: hi }; };
  const inertia = (q: { b: number; h: number }) => (worst.way === "X" ? q.h * q.b ** 3 : q.b * q.h ** 3);
  /** what is left of the bending work of the type's columns with section `s` */
  const left = (type: string, s: { b: number; t: number }) => own.filter((o) => o.type === type).reduce((a, o) => a + o.work * Math.min(1, inertia(o) / inertia(sides(o, s))), 0);
  // (stiffer columns move the bending to the beams and hold the storeys beside them too: a part at a time, then analysed again)
  let need = PART * total * (1 - (AIM * L.drift.limit) / worst.drift);
  for (let k = 0; k < 200 && need > 0; k++) {
    const moves: { type: string; to: Stiffer; gain: number; cost: number }[] = [];
    for (const [type, s] of now) {
      const mine = own.filter((o) => o.type === type);
      if (!mine.length) continue;
      const here = Math.max(...mine.map((o) => o.b * o.h)), smaller = !s.full && here < s.b * s.t - 1;
      const from = start.get(type) ?? s, longB = s.b > s.t, tries: Stiffer[] = [];
      if (smaller) tries.push({ ...s, full: true });
      else for (const side of ["b", "t"] as const) {
        const to = { ...s, full: true, [side]: s[side] + STEP }, hi = Math.max(to.b, to.t), lo = Math.min(to.b, to.t);
        // (the short side stays the short one: the column keeps its way on the plan)
        if (to[side] - from[side] <= most && hi <= Math.max(MAX_SIDE, Math.max(s.b, s.t)) && hi <= Math.max(MAX_ASPECT * lo, Math.max(s.b, s.t)) && (s.b === s.t || longB === to.b > to.t)) tries.push(to);
      }
      const before = smaller ? mine.reduce((a, o) => a + o.work, 0) : left(type, s);
      for (const to of tries) {
        const gain = before - left(type, to), cost = Math.max(1, to.b * to.t - (smaller ? here : s.b * s.t)) * count.get(type)!;
        if (gain > 1e-12 * total) moves.push({ type, to, gain, cost });
      }
    }
    if (!moves.length) break;
    // the one that gives most for its concrete — or, where that is more than is needed, the cheapest that is enough
    let best = moves.reduce((a, m) => (m.gain / m.cost > a.gain / a.cost ? m : a));
    if (best.gain >= need) best = moves.reduce((a, m) => (m.gain >= need && m.cost < a.cost ? m : a), best);
    now.set(best.type, best.to); out.set(best.type, best.to);
    need -= best.gain;
  }
  return out.size ? out : null;
}
