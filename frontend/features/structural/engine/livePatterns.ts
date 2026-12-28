// Live load on the bays that make each force of a beam largest, not on every bay at once (P-102).
//
// A span sags most with its neighbours empty and hogs most over a support with the two bays beside it loaded. The
// bays are put in sixteen groups, four by four in turn along both directions of the grid; the 3-D model is solved
// once for each group (it is factorised already), and each force of each beam takes the groups that add to it. The
// same groups are loaded on every storey. Dead load stays whole on every bay.
import { maxSaggingZ, hoggingZ, momentZAt, type Ends3, type SpaceFrame, type Strip } from "./frame3d";
import type { BuildingModel, ModelResults } from "./buildingModel";
import type { SlabPanel } from "./types";

const TURN = 4;

/** which group a panel's live load is in, from its place between the grid lines */
export function bayGroup(p: Pick<SlabPanel, "min">, gx: number[], gy: number[]): number {
  const at = (line: number[], v: number) => line.reduce((best, g, i) => (Math.abs(g - v) < Math.abs(line[best] - v) ? i : best), 0);
  return (at(gx, p.min.x) % TURN) * TURN + (at(gy, p.min.y) % TURN);
}

/** the beams' end forces under the live load of each group alone */
export function liveByBays(model: BuildingModel, frame: SpaceFrame): Ends3[][] {
  const groups = new Map<number, Map<number, Strip[]>>();
  model.loads.LIVE.strips.forEach((list, m) => {
    for (const s of list) {
      const g = groups.get(s.bay ?? -1) ?? new Map<number, Strip[]>();
      groups.set(s.bay ?? -1, g.set(m, [...(g.get(m) ?? []), s]));
    }
  });
  return groups.size > 1 ? [...groups.values()].map((strips) => frame.solve({ strips }).ends) : [];
}

const add = (list: { e: Ends3; f: number }[]): Ends3 => {
  const sum = (k: "i" | "j") => [0, 1, 2, 3, 4, 5].map((d) => list.reduce((s, { e, f }) => s + f * e[k][d], 0)) as Ends3["i"];
  return { i: sum("i"), j: sum("j"), L: list[0].e.L, qy: list.flatMap(({ e, f }) => e.qy.map((s) => ({ a: s.a, b: s.b, wa: f * s.wa, wb: f * s.wb }))) };
};

/** a beam's largest sagging and hogging moments and end shear over the arrangements of live load, by the ultimate gravity combinations */
export function livePatternForces(res: ModelResults): ((member: number) => { pos: number; neg: number; v: number }) | null {
  const bays = res.live();
  if (!bays.length) return null;
  return (k) => {
    const out = { pos: 0, neg: 0, v: 0 };
    for (const { factors: c } of res.model.combos) {
      const f = c.LIVE ?? 0;
      if (!f) continue;
      const dead = add([{ e: res.byPattern.DEAD.ends[k], f: c.DEAD ?? 0 }, { e: res.byPattern.SDL.ends[k], f: c.SDL ?? 0 }]);
      const parts = bays.map((b) => b[k]);
      const most = (g: (e: Ends3) => number) => g(dead) + f * parts.reduce((s, e) => s + Math.max(0, g(e)), 0);
      out.neg = Math.max(out.neg, most((e) => hoggingZ(e).i), most((e) => hoggingZ(e).j));
      for (const sign of [1, -1]) out.v = Math.max(out.v, most((e) => sign * e.i[1]), most((e) => sign * e.j[1]));
      // sagging: the groups that make the middle of the span sag, all of that arrangement's own diagram
      const L = dead.L;
      out.pos = Math.max(out.pos, maxSaggingZ(add([{ e: dead, f: 1 }, ...parts.filter((e) => momentZAt(e, L / 2) > 0).map((e) => ({ e, f }))])));
    }
    return out;
  };
}
