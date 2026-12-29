// The height of every storey of the building.
//
// The platform knew two heights: the typical storey's and, when it differs,
// the ground storey's. A building is not always so regular — a tall ground
// floor of shops, a mezzanine cutting it in two, a lower floor of services, a
// taller top floor. Every part of the engine that stacks storeys (the 3-D
// model, the lateral loads, the columns' own weight and slenderness, the
// checks) now asks ONE place how tall each storey is.
//
//   inputs.storeyHeights   every storey, bottom to top (mm) — when the engineer
//                          gave them or took them from the sections' level marks;
//   else                   the ground storey's height then the typical one's,
//                          as before.
//
// One level per floor all the same: a floor whose slab steps (a split level) or
// slopes is not modelled, and the geometry check says so.
import type { DesignInputs } from "./types";

const sane = (h: unknown): h is number => typeof h === "number" && Number.isFinite(h) && h > 0;

/** Is the list usable: one sane height for each storey? */
export function storeyHeightsGiven(inputs: Pick<DesignInputs, "floors" | "storeyHeights">): boolean {
  const n = Math.max(1, inputs.floors);
  return Array.isArray(inputs.storeyHeights) && inputs.storeyHeights.length === n && inputs.storeyHeights.every(sane);
}

/** Every storey's height, bottom to top, mm (the storey under each slab; the last is under the roof). */
export function storeyHeights(inputs: Pick<DesignInputs, "floors" | "floorHeight" | "groundHeight" | "storeyHeights">): number[] {
  const n = Math.max(1, inputs.floors);
  if (storeyHeightsGiven(inputs)) return [...inputs.storeyHeights!];
  return Array.from({ length: n }, (_, k) => (k === 0 ? inputs.groundHeight ?? inputs.floorHeight : inputs.floorHeight));
}

/** the top of the foundation over the street, m: known only where the site is (the lowest storey in an open yard) */
export const siteDatum = (inputs: { site?: { yard: number } }): number => (inputs.site ? -inputs.site.yard / 1000 : 0);

/** The level of every slab above the foundation's top, m, bottom to top. */
export function slabLevels(inputs: Parameters<typeof storeyHeights>[0]): number[] {
  let z = 0;
  return storeyHeights(inputs).map((h) => (z += h / 1000));
}

/** The building's height above the foundation's top, mm. */
export const buildingHeight = (inputs: Parameters<typeof storeyHeights>[0]) => storeyHeights(inputs).reduce((s, h) => s + h, 0);

/** the height kept clear under a beam: a door of 2.20 m and 10 cm of floor finishes, mm (a rule of this platform, not a code clause) */
export const CLEAR_UNDER_BEAM = 2300;
/**
 * The deepest a beam goes, mm, before it is made wider instead: what leaves CLEAR_UNDER_BEAM in the storey under it
 * (never under 500, the shallowest a dropped beam is built). Past it a beam is deepened only when no width carries it.
 */
export const beamDepthLimit = (storey: number): number => Math.max(500, Math.floor((storey - CLEAR_UNDER_BEAM) / 50) * 50);

/** The tallest storey, mm: the one that governs a column's slenderness and a storey's sway. */
export const tallestStorey = (inputs: Parameters<typeof storeyHeights>[0]) => Math.max(...storeyHeights(inputs));
