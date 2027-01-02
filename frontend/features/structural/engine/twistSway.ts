// The sway of a building's edges under the earthquake where its floors turn (AN-08).
//
// SBC 301-CR-18 (ASCE 7), seismic design category C and up, Table 12-2 type 1a: where a storey's drift at one edge, with
// the torque of the accidental eccentricity, is more than 1.2 times the mean of its two edges, the building is irregular
// in torsion. Then that torque is multiplied by Ax = (δmax / 1.2 δavg)², from 1 to 3 (12.8.4.5), and the drift is the one
// along the edges, not at the floors' centres (12.8.6.4). Neither was done: the forces and the drift came out too small.
import type { BuildingModel, ModelResults } from "./buildingModel";

export type Way = "X" | "Y";
/** what the twist asks for under each direction's earthquake: Ax of every floor; absent where the building is not irregular */
export type TwistUp = Partial<Record<Way, number[]>>;

/** Ax from the displacements at the two edges of a level (SBC 301 Eq. 12-25) */
export const amplification = (a: number, b: number) => {
  const mean = Math.abs(a + b) / 2, most = Math.max(Math.abs(a), Math.abs(b));
  return mean > 1e-12 ? Math.min(3, Math.max(1, (most / (1.2 * mean)) ** 2)) : 1;
};

type Solved = Pick<ModelResults, "model" | "byPattern">;

/** how far a storey's floor moves past the one below at its two edges across the force, m, with `turn` times the accidental torque */
function edges(res: Solved, way: Way, s: number, turn: number, overall = false): [number, number] {
  const { model, byPattern } = res, at = (p: "EQX" | "EQY" | "TQX" | "TQY", si: number, d: number) => (si < 0 ? 0 : byPattern[p].disp[model.diaphragms[si].master][d]);
  const [eq, tq] = way === "X" ? (["EQX", "TQX"] as const) : (["EQY", "TQY"] as const), d = way === "X" ? 0 : 1;
  const across = way === "X" ? "y" : "x", held = model.diaphragms[s].slaves.map((n) => model.nodes[n][across]);
  const ends = held.length ? [Math.min(...held), Math.max(...held)] : [model.nodes[model.diaphragms[s].master][across]];
  const moved = (si: number, line: number) => {
    if (si < 0) return 0;
    const arm = line - model.nodes[model.diaphragms[si].master][across], turned = at(eq, si, 5) + turn * at(tq, si, 5);
    return at(eq, si, d) + turn * at(tq, si, d) + (way === "X" ? -turned * arm : turned * arm);
  };
  const [p, q] = ends.map((line) => moved(s, line) - (overall ? 0 : moved(s - 1, line)));
  return [p, q ?? p];
}

/** the directions in which the building is irregular in torsion, with Ax of each floor; the torque still as it is (Ax = 1) */
export function twistOf(res: Solved): TwistUp {
  const out: TwistUp = {};
  for (const way of ["X", "Y"] as const) {
    const floors = res.model.diaphragms.map((_, s) => s);
    const irregular = floors.some((s) => [1, -1].some((turn) => { const [a, b] = edges(res, way, s, turn); return Math.max(Math.abs(a), Math.abs(b)) > (1.2 * Math.abs(a + b)) / 2 + 1e-9; }));
    if (irregular) out[way] = floors.map((s) => Math.max(...[1, -1].map((turn) => amplification(...edges(res, way, s, turn, true)))));
  }
  return out;
}

/** the torque of a model's accidental eccentricity multiplied, floor by floor */
export function raiseTwist(model: BuildingModel, up: TwistUp): void {
  for (const way of ["X", "Y"] as const) if (up[way]) model.diaphragms.forEach((d, s) => {
    const load = model.loads[way === "X" ? "TQX" : "TQY"].nodal.get(d.master);
    if (load) load[5] *= up[way]![s];
  });
}

/** a storey's drift over its height, elastic: at its floor's centre, or along its edges where the building is irregular in torsion */
export function storeySway(res: Solved, way: Way, s: number): number {
  const { model, byPattern } = res, h = model.storeys[s].height;
  if (model.twistUp?.[way]) return Math.max(...[1, -1].flatMap((turn) => edges(res, way, s, turn)).map(Math.abs)) / h;
  const disp = byPattern[way === "X" ? "EQX" : "EQY"].disp, d = way === "X" ? 0 : 1;
  return Math.abs(disp[model.diaphragms[s].master][d] - (s > 0 ? disp[model.diaphragms[s - 1].master][d] : 0)) / h;
}
