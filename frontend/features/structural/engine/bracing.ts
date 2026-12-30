// Is the building held sideways, and what its columns' slenderness adds when it is not (ECP 203-2025, 6-4-2 to 6-4-5).
//
// The code calls a building braced only where concrete walls over its whole height hold it (6-4-2), stiff enough
// (Eq. 6-31): walls round a lift or a stair, in the direction looked at. A building of columns and beams alone — most of
// the buildings the platform designs — is not: its columns are short to a slenderness of 10 and not 15 (Table 6-7), their
// effective height is 1.2 to 1.5 of the clear one (Table 6-10-b), and as a floor moves as one, every column of the storey,
// short or slender, gets the same added displacement, the mean of theirs (Eq. 6-40, 6-41), at its ends.
import { concreteE } from "./codes/active";
import { coreWalls } from "./lateral";
import { UNBRACED } from "./codes/ecp203";
import type { ColumnDesign, DesignInputs, Layout } from "./types";

/** one direction of an unbraced building */
export interface SwayWay {
  /** effective height over the clear height: the lowest storey (on its foundation) and the others, for a column side no deeper than the beams / deeper */
  low: { within: number; deeper: number };
  typical: { within: number; deeper: number };
  /** the mean added displacement of the storey's columns, mm, at the storey height `height` */
  addLow: number;
  addTypical: number;
}
export interface Sway {
  X?: SwayWay;
  Y?: SwayWay;
  /** depth of what frames the columns (the shallowest beam, or the slab where there is none), mm */
  drop: number;
  /** the storey height the displacements were worked out for, mm */
  height: number;
  /** which storey is being designed (set by the caller) */
  storey?: "low" | "typical";
  /** α of Eq. 6-31 each way (NO_WALL: no wall that way) and its limit */
  alpha: { X: number; Y: number; limit: number };
}

/** α of a direction with no concrete wall: past every limit (a number, so that it is saved and read back) */
export const NO_WALL = 99;
/** Eq. 6-31: how the walls of each direction hold the building; `service`: all its service load, kN */
export function bracing(layout: Layout, height: number, storeys: number, service: number, fcu: number): Sway["alpha"] {
  const EI = { X: 0, Y: 0 };
  for (const w of coreWalls(layout, 250)) EI[w.dir] += concreteE(fcu) * 1000 * ((w.thickness / 1000) * Math.pow(w.length / 1000, 3)) / 12; // kN·m²
  const of = (ei: number) => (ei > 0 ? (height / 1000) * Math.sqrt(service / ei) : NO_WALL);
  return { X: of(EI.X), Y: of(EI.Y), limit: storeys >= 4 ? UNBRACED.alphaMost : 0.2 + 0.1 * storeys };
}

/** the inputs as the lowest storey or as another sees them */
export const atStorey = (inputs: DesignInputs, storey: "low" | "typical"): DesignInputs => (inputs.sway ? { ...inputs, sway: { ...inputs.sway, storey } } : inputs);
/** clear height of a column, mm */
const clear = (height: number, drop: number) => Math.max(0.5 * height, height - drop);
/** He ÷ Ho of a column side */
const share = (way: SwayWay, storey: "low" | "typical", side: number, drop: number) => (drop >= side ? way[storey].within : way[storey].deeper);
/** slenderness of a column bending its side `side` in an unbraced direction */
export const swaySlenderness = (s: Sway, way: SwayWay, height: number, side: number) => (share(way, s.storey ?? "typical", side, s.drop) * clear(height, s.drop)) / side;
/** what the storey's sway adds to a column's displacement, mm, at its own storey height */
export const swayAdded = (s: Sway, way: SwayWay, height: number) => (s.storey === "low" ? way.addLow : way.addTypical) * Math.pow(clear(height, s.drop) / clear(s.height, s.drop), 2);

/** the mean of the columns' own displacements, those over twice the mean left out (6-4-5-3) */
export function meanAdded(all: number[]): number {
  const mean = (v: number[]) => (v.length ? v.reduce((a, x) => a + x, 0) / v.length : 0), first = mean(all);
  return mean(all.filter((v) => v <= 2 * first + 1e-9));
}

/** The unbraced directions of a building whose columns have been sized once; null when it is braced both ways. */
export function swayOf(layout: Layout, columns: ColumnDesign[], beamDepth: number, height: number, inputs: DesignInputs, whole: { height: number; storeys: number; service: number }): Sway | null {
  const alpha = bracing(layout, whole.height, whole.storeys, whole.service, inputs.fcu);
  const ways = (["X", "Y"] as const).filter((w) => alpha[w] > alpha.limit);
  if (!ways.length || !columns.length) return null;
  const T = UNBRACED.effective, byId = new Map(layout.columns.map((c) => [c.id, c]));
  const s: Sway = { drop: beamDepth, height, alpha };
  for (const w of ways) {
    const way: SwayWay = { low: { within: T[0][0], deeper: T[1][0] }, typical: { within: T[0][0], deeper: T[1][1] }, addLow: 0, addTypical: 0 };
    for (const storey of ["low", "typical"] as const) {
      const own = columns.map((c) => {
        const arch = byId.get(c.id)?.arch, long = Math.max(c.b, c.t), small = Math.min(c.b, c.t);
        // which way it stands is not known: its thin side, which moves more
        const side = !arch || arch.w === arch.h ? small : (arch.w > arch.h) === (w === "X") ? long : small;
        const l = swaySlenderness({ ...s, storey }, way, height, side);
        return (l * l * side) / 2000;
      });
      way[storey === "low" ? "addLow" : "addTypical"] = Math.round(meanAdded(own) * 10) / 10;
    }
    s[w] = way;
  }
  return s;
}
