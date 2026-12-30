// What a floor weighs in the earthquake beyond its slab, finishes and walls as first designed (P-312).
//
// The floor's concrete is counted when it is designed for gravity. After that its columns and beams grow (the frames'
// moments, the drift, the 3-D analysis), and a balcony, a beam under a sloped wall and the concrete walls round a lift
// were never in it: they are on the frames of the 3-D model, and not in the force the earthquake was taken from.
import { balconyLive, CONCRETE_UNIT, DEAD_FACTOR } from "./codes/active";
import { designCantilever, type Cantilever } from "./cantilevers";
import type { SlopedBeamDesign } from "./slopedBeams";
import type { BeamDesign, DesignInputs, SlabDesign } from "./types";

/** the beams' concrete below the slab, m³ */
export const websConcrete = (slabs: Pick<SlabDesign, "thickness">[], beams: Pick<BeamDesign, "b" | "h" | "length" | "hidden">[]): number =>
  beams.reduce((s, b) => s + (b.hidden ? 0 : (b.b / 1000) * (Math.max(0, b.h - (slabs[0]?.thickness ?? 0)) / 1000) * (b.length / 1000)), 0);

/** a balcony with its finishes, parapet and posts, and `share` of its live load, kN */
export function cantileverWeight(c: Cantilever, floorT: number, inputs: DesignInputs, share: number): number {
  const d = designCantilever(c, floorT, inputs), L = c.projection / 1000;
  const slab = ((d.t / 1000) * CONCRETE_UNIT + inputs.floorCover + share * balconyLive(inputs.liveLoad)) * L;
  // what stands on its tip: the rest of the line load it gives its beam, which is ultimate
  return (slab + Math.max(0, d.beamLoad - d.wu * L) / DEAD_FACTOR) * (c.length / 1000);
}

/** the balconies of a floor; over the last storey only where the floor itself stands out */
export const balconiesWeight = (list: Cantilever[] | undefined, floorT: number, inputs: DesignInputs, share: number, roof: boolean): number =>
  (list ?? []).reduce((s, c) => s + (roof && !c.projects ? 0 : cantileverWeight(c, floorT, inputs, share)), 0);

/** the beams under sloped walls, below the slab (their walls are on the slab's panels), kN */
export const slopedBeamsWeight = (list: Pick<SlopedBeamDesign, "b0" | "h" | "length">[] | undefined, floorT: number): number =>
  (list ?? []).reduce((s, b) => s + (b.b0 / 1000) * (Math.max(0, b.h - floorT) / 1000) * (b.length / 1000) * CONCRETE_UNIT, 0);

/** the concrete walls round the lifts and stairs, kN for each metre of height */
export const coreWeight = (walls: { length: number; thickness: number }[]): number =>
  walls.reduce((s, w) => s + (w.length / 1000) * (w.thickness / 1000) * CONCRETE_UNIT, 0);
