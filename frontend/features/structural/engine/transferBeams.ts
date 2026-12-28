// The transfer beam under a planted column.
//
// A column of the upper floors that a floor below does not reach starts in
// mid-air: everything it carries must be brought sideways, by a beam, to the
// columns that do go down. The platform found such columns and told the
// engineer; the beam itself was left to him, with no size to start from.
//
// This gives the beam a preliminary design, by plain statics an engineer can
// follow on one sheet of paper:
//
//   · the load: the planted column's own design load, for the share of the
//     building's floors that stand on it;
//   · the beam: on the axis through the column, between the nearest columns on
//     each side that continue down — the direction with the shorter span. With
//     a continuing column on one side only it is a cantilever, and is said to be;
//   · taken as simply supported (no help from continuity) under the point load
//     and the line load the floor's beam there already carries:
//         M = w L² / 8 + P a b / L        V = w L / 2 + P · max(a, b) / L
//     a cantilever:  M = P a + w a² / 2   V = P + w a
//   · the section: as wide as the column, deepened until the moment and the
//     shear stress pass; bars and stirrups as for any beam.
//
// It is a starting size and a check that such a beam is possible — not the
// beam's final design. A transfer beam is the member a building's safety hangs
// on: its deflection under the column, its shear at the supports (a short deep
// one works as a strut and tie, which this does not check) and its behaviour in
// an earthquake (a discontinuous column is a vertical irregularity in every
// code) are the engineer's to design.
//
// The load goes all the way down: the 3-D model leaves the column out below the
// beam and gives the beam its own section there (buildingModel.ts), so the
// columns that receive its reactions, and their footings, are designed for them
// (design.ts) — and the beam itself for no less than the 3-D analysis finds in it.
import type { BarSet, DesignInputs, DesignResult, Layout, Pt } from "./types";
import { stirrupGrade } from "./stirrups";
import { BEAM_COVER, CONCRETE_UNIT, DEAD_FACTOR, beamFloorSteel, beamMinSteel, shearQcuCracked, shearQmax, stirrupFyd, withCode } from "./codes/active";
import { beamBars, flexureSteel } from "./design";

export interface PlantedColumn {
  /** the column's id in the layout */
  id: string;
  /** the share (0…1) of the building's floors that stand on it — the floors above where it starts */
  share: number;
}

export interface TransferBeamDesign {
  id: string; // TB1, TB2 …
  /** the planted column it carries */
  column: string;
  /** along X or along Y */
  axis: "X" | "Y";
  /** the columns it rests on (one of them missing: a cantilever) */
  supports: [string | null, string | null];
  a: Pt;
  b: Pt;
  /** span between the supports (a cantilever: its length), and the column's distance from the first support, mm */
  span: number;
  at: number;
  cantilever: boolean;
  /** the column's load on it, kN (ultimate), and the line load along it, kN/m */
  P: number;
  wu: number;
  b0: number; // width, mm
  h: number;
  mu: number; // kN·m
  vu: number; // kN
  bottom: BarSet;
  top: BarSet;
  stirrups: string;
  /** span ÷ depth under 4: works as a strut and tie, not as a beam */
  deep: boolean;
  /** a section was found for the moment and the shear */
  ok: boolean;
  /** why not, when not */
  why?: "no-support" | "too-heavy";
  /** the storeys (from the lowest over the foundations, a basement's not counted) the planted column does not stand in: the beam is in the slab over the last of them */
  below: number;
}

/** the transfer beams that are in a slab of the building: drawn, scheduled and counted */
export const builtTransfers = (design: Pick<DesignResult, "transfers">) => (design.transfers ?? []).filter((t) => t.ok && t.below > 0);

/**
 * How far its long bars run past the support, mm: the anchorage length into the columns. A cantilever's top bars run back
 * past its column by its own length at least, into the floor behind it.
 */
export const transferAnchor = (t: Pick<TransferBeamDesign, "cantilever" | "span">, dia: number, lap: number, face: "top" | "bottom") =>
  Math.max(lap * dia, t.cantilever && face === "top" ? t.span : 0);

/** what the 3-D analysis finds in a transfer beam: the design takes no less */
export interface TransferForces { pos: number; neg: number; v: number }

const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;
const bar = (d: number) => (Math.PI * d * d) / 4;

export function designTransferBeams(layout: Layout, design: DesignResult, inputs: DesignInputs, planted: PlantedColumn[], found3d?: Map<string, TransferForces>): TransferBeamDesign[] {
  return withCode(inputs.profile, () => impl(layout, design, inputs, planted, found3d));
}

function impl(layout: Layout, design: DesignResult, inputs: DesignInputs, planted: PlantedColumn[], found3d?: Map<string, TransferForces>): TransferBeamDesign[] {
  const n = Math.max(1, inputs.floors);
  const out: TransferBeamDesign[] = [];
  const isPlanted = new Set(planted.map((p) => p.id));
  const designOf = new Map(design.columns.map((c) => [c.id, c]));
  const beamOf = new Map(design.beams.map((b) => [b.id, b]));
  for (const pc of planted) {
    const col = layout.columns.find((c) => c.id === pc.id), cd = designOf.get(pc.id);
    if (!col || !cd) continue;
    const P = Math.round(cd.pu * Math.max(0, Math.min(1, pc.share)));
    const below = n < 2 ? 0 : Math.max(1, Math.min(n - 1, Math.round((1 - pc.share) * n)));
    const f3 = found3d?.get(col.id);
    // the columns on each of its two axes that continue down, nearest first on each side
    const others = layout.columns.filter((c) => c.id !== col.id && !isPlanted.has(c.id));
    const options = (["X", "Y"] as const).map((axis) => {
      const on = others.filter((c) => (axis === "X" ? c.yi === col.yi : c.xi === col.xi));
      const pos = (c: { at: Pt }) => (axis === "X" ? c.at.x : c.at.y);
      const before = on.filter((c) => pos(c) < pos(col) - 100).sort((p, q) => pos(q) - pos(p))[0] ?? null;
      const after = on.filter((c) => pos(c) > pos(col) + 100).sort((p, q) => pos(p) - pos(q))[0] ?? null;
      // the heaviest line load a beam of the floor already carries on that stretch
      const lo = before ? pos(before) : pos(col), hi = after ? pos(after) : pos(col);
      let wu = 0;
      for (const b of layout.beams) {
        if (b.axis !== axis || b.line !== (axis === "X" ? col.yi : col.xi)) continue;
        const b0 = Math.min(pos({ at: b.a }), pos({ at: b.b })), b1 = Math.max(pos({ at: b.a }), pos({ at: b.b }));
        if (b1 > lo + 1 && b0 < hi - 1) wu = Math.max(wu, beamOf.get(b.id)?.wu ?? 0);
      }
      return { axis, before, after, wu, span: before && after ? pos(after) - pos(before) : before ? pos(col) - pos(before) : after ? pos(after) - pos(col) : 0, at: before ? pos(col) - pos(before) : 0 };
    });
    // both ends supported and the shorter span first; then a cantilever, the shorter first
    const both = options.filter((o) => o.before && o.after).sort((p, q) => p.span - q.span)[0];
    const one = options.filter((o) => (o.before || o.after) && !(o.before && o.after)).sort((p, q) => p.span - q.span)[0];
    const pick = both ?? one;
    const id = `TB${out.length + 1}`;
    const b0 = Math.min(800, Math.max(300, up(Math.min(cd.b, cd.t), 50)));
    if (!pick) {
      out.push({ id, column: col.id, axis: "X", supports: [null, null], a: col.at, b: col.at, span: 0, at: 0, cantilever: false, P, wu: 0, b0, h: 0, mu: 0, vu: 0, bottom: beamBars(0, b0), top: beamBars(0, b0), stirrups: "-", deep: false, ok: false, why: "no-support", below });
      continue;
    }
    const cantilever = !(pick.before && pick.after);
    const L = pick.span / 1000, a = pick.at / 1000, bb = L - a;
    let found: Pick<TransferBeamDesign, "h" | "mu" | "vu" | "bottom" | "top" | "stirrups" | "wu"> | null = null;
    for (let h = Math.max(600, up(pick.span / (cantilever ? 5 : 10), 50)); h <= 2500; h += 50) {
      // the line load with this section's own weight in place of the floor beam's (taken on top: on the safe side)
      const wu = pick.wu + DEAD_FACTOR * (b0 / 1000) * (h / 1000) * CONCRETE_UNIT;
      const mu = Math.max(cantilever ? P * L + (wu * L * L) / 2 : (wu * L * L) / 8 + (P * a * bb) / L, (cantilever ? f3?.neg : f3?.pos) ?? 0);
      const vu = Math.max(cantilever ? P + wu * L : (wu * L) / 2 + (P * Math.max(a, bb)) / L, f3?.v ?? 0);
      // the face away from the main tension: what the 3-D analysis finds there (the beam is held by its columns)
      const asOther = flexureSteel((cantilever ? f3?.pos : f3?.neg) ?? 0, b0, h - BEAM_COVER - 10 - 12, inputs.fcu, inputs.fy);
      const d = h - BEAM_COVER - 10 - 12;
      const as = flexureSteel(mu, b0, d, inputs.fcu, inputs.fy);
      const qu = (vu * 1000) / (b0 * d);
      if (as === null || asOther === null || qu > shearQmax(inputs.fcu)) continue;
      const main = beamBars(Math.max(as, beamMinSteel(inputs.fcu, inputs.fy, b0, d), beamFloorSteel(inputs.fcu, inputs.fy, b0, h)), b0);
      const other = beamBars(Math.max(0.3 * main.area, bar(16) * 2, asOther), b0); // the face away from the tension
      const legs = b0 >= 400 ? 4 : 2;
      const qsu = Math.max(0, qu - shearQcuCracked(inputs.fcu));
      let stirrups = `5Φ10/m' (${legs} legs)`;
      let fits = qsu === 0;
      for (const dia of [10, 12, 16]) {
        if (qsu === 0) break;
        const s = (legs * bar(dia) * stirrupFyd(stirrupGrade())) / (qsu * b0);
        const spacing = Math.min(200, Math.floor(s / 25) * 25);
        if (spacing >= 100) { stirrups = `${Math.ceil(1000 / spacing)}Φ${dia}/m' (${legs} legs)`; fits = true; break; }
      }
      if (!fits) continue;
      found = { h, mu: Math.round(mu), vu: Math.round(vu), wu: Math.round(wu * 10) / 10, bottom: cantilever ? other : main, top: cantilever ? main : other, stirrups };
      break;
    }
    const ends: [Pt, Pt] = [pick.before?.at ?? col.at, pick.after?.at ?? col.at];
    const base = { id, column: col.id, axis: pick.axis, supports: [pick.before?.id ?? null, pick.after?.id ?? null] as [string | null, string | null], a: ends[0], b: ends[1], span: Math.round(pick.span), at: Math.round(pick.at), cantilever, P, b0, below };
    if (!found) out.push({ ...base, wu: Math.round(pick.wu * 10) / 10, h: 2500, mu: 0, vu: 0, bottom: beamBars(0, b0), top: beamBars(0, b0), stirrups: "-", deep: false, ok: false, why: "too-heavy" });
    else out.push({ ...base, ...found, deep: pick.span / found.h < 4, ok: true });
  }
  return out;
}
