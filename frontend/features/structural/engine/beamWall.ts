// The wall a beam carries, as one thickness spread along it. A beam with a wall on half its length or more was given the
// whole wall; one with less was given nothing, and the slab beside it nothing either (its walls are those away from the
// beams) — so the walls of every façade with wide windows weighed nothing (P-255).
import type { Beam } from "./types";

/** what an outer wall weighs over a window, of what it weighs solid: the sill, the lintel, the frame and its glass */
export const WINDOW_SHARE = 0.45;
/** less wall than this along a beam is a return or a nib, not its wall, mm */
const LEAST_WALL = 300;

/** The wall of a beam not carrying a whole one, mm of thickness over its length: `covered` mm of the `length` are wall. */
export function wallPart(covered: number, length: number, thickness: number, outer: boolean): number {
  if (covered < LEAST_WALL || length <= 0) return 0;
  const solid = Math.min(1, covered / length);
  return Math.round(thickness * (outer ? solid + WINDOW_SHARE * (1 - solid) : solid));
}

/** mm: the thickness of wall whose weight this beam carries along its whole length */
export const carriedWall = (b: Pick<Beam, "carriesWall" | "wallThickness" | "wallPart">): number => (b.carriesWall ? b.wallThickness : b.wallPart ?? 0);
