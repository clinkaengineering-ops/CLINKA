// Tie beams (ميدات): the beams at ground level that join the footings, as
// every Egyptian foundation plan has. They carry the ground-floor walls down
// to the footings, and tie the footings together so they cannot move apart
// (in an earthquake, or on uneven soil).
//
// Each tie beam spans between two columns along a grid line of the plan's
// beams. Design: bending from the wall on it and its own weight (wL²/10,
// continuous), plus an axial force of 10 % of the larger column load, taken
// half by each face; stirrups Φ8 at 200.
import { carriedWall } from "./beamWall";
import type { BarSet, DesignInputs, DesignResult, Layout } from "./types";
import { CONCRETE_UNIT, TIE_BEAM, barCentre, fyd, beamMinSteel, gravityUltimate } from "./codes/active";
import { beamBars, flexureSteel } from "./design";

export interface TieBeamDesign {
  id: string; // the plan beam it follows
  type: string; // TB1, TB2…
  axis: "X" | "Y";
  line: number;
  from: number;
  to: number;
  length: number; // mm
  b: number;
  h: number;
  /** ultimate load on it, kN/m, and its moment, kN·m */
  wu: number;
  mu: number;
  /** axial tie force, kN */
  tie: number;
  top: BarSet;
  bottom: BarSet;
  stirrups: string;
  ok: boolean;
  /**
   * "wall": a ground-floor wall stands on it (سمل) — it carries that wall to the footings as well as tying them;
   * "tie": no wall on it (شداد) — it only ties the two footings.
   */
  role: "wall" | "tie";
  /** thickness of the wall on it, mm (0: none) */
  wall: number;
}

const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

export function designTieBeams(layout: Layout, design: DesignResult, inputs: DesignInputs): TieBeamDesign[] {
  const colAt = new Map(layout.columns.map((c) => [`${c.xi},${c.yi}`, c]));
  const pu = new Map(design.columns.map((c) => [c.id, c.pu]));
  const groundH = (inputs.groundHeight ?? inputs.floorHeight) / 1000;
  const out: Omit<TieBeamDesign, "type">[] = [];
  for (const bm of layout.beams) {
    // only between two columns: a tie beam joins footings
    const ends = bm.axis === "X" ? [`${bm.from},${bm.line}`, `${bm.to},${bm.line}`] : [`${bm.line},${bm.from}`, `${bm.line},${bm.to}`];
    const ca = colAt.get(ends[0]), cb = colAt.get(ends[1]);
    if (!ca || !cb) continue;
    const L = bm.length / 1000;
    const b = Math.max(TIE_BEAM.minWidth, up(bm.wallThickness || 0, 50));
    let h = Math.max(TIE_BEAM.minDepth, up((L * 1000) / TIE_BEAM.spanDepth, 50));
    const wall = carriedWall(bm) ? inputs.wallUnitWeight * (carriedWall(bm) / 1000) * groundH : 0;
    const tie = TIE_BEAM.tieShare * Math.max(pu.get(ca.id) ?? 0, pu.get(cb.id) ?? 0);
    let ok = false, top: BarSet = beamBars(0, b), bottom: BarSet = beamBars(0, b), wu = 0, mu = 0;
    for (; h <= 1200; h += 50) {
      wu = gravityUltimate(wall + CONCRETE_UNIT * (b / 1000) * (h / 1000), 0); // dead load only
      mu = (wu * L * L) / 10;
      const d = h - barCentre();
      const as = flexureSteel(mu, b, d, inputs.fcu, inputs.fy);
      if (as === null) continue;
      const asTie = (tie * 1000) / fyd(inputs.fy) / 2; // each face
      const asMin = beamMinSteel(inputs.fcu, inputs.fy, b, d);
      bottom = beamBars(Math.max(as + asTie, asMin), b);
      top = beamBars(Math.max(as + asTie, asMin), b); // moments change sign along a continuous tie
      ok = true;
      break;
    }
    if (!ok) h = 1200;
    out.push({
      id: bm.id, axis: bm.axis, line: bm.line, from: bm.from, to: bm.to, length: bm.length, b, h,
      wu: Math.round(wu * 10) / 10, mu: Math.round(mu * 10) / 10, tie: Math.round(tie), top, bottom, stirrups: "Φ8@200", ok,
      role: wall > 0 ? "wall" : "tie", wall: wall > 0 ? bm.wallThickness : 0,
    });
  }
  // types: same section and bars
  // a type is a section, its bars and its role: a beam under a wall and a tie are never one type
  const key = (t: Omit<TieBeamDesign, "type">) => `${t.b}x${t.h}|${t.top.label}|${t.bottom.label}|${t.role}`;
  const keys = [...new Set(out.sort((a, b) => b.h - a.h || b.b - a.b).map(key))];
  return out.map((t) => ({ ...t, type: `TB${keys.indexOf(key(t)) + 1}` }));
}
