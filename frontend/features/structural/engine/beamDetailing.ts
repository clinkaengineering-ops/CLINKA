// Detailing of beams that is by rule, not by the member's forces — kept in ONE place, so that the schedule on the
// sheets, the typical sections and the bar schedule say the same thing.
import type { BarSet } from "./types";

/** hanger bars: the two top bars that run the whole beam and hold the stirrups */
export const BEAM_HANGERS = { count: 2, dia: 12, label: "2Φ12" } as const;

/** beams deeper than this get side (skin) bars */
export const SIDE_BARS_FROM = 700;
const SIDE_DIA = 10, SIDE_EVERY = 300;

/**
 * Side bars of a deep beam: a pair (one each face) for every 30 cm of depth between the top and bottom steel.
 * null for a beam of 70 cm or less.
 */
export function sideBarsOf(h: number, asked?: Pick<BarSet, "count" | "dia" | "label">): Pick<BarSet, "count" | "dia" | "label"> | null {
  // the bars a design asked for (a beam in torsion), at the two faces
  if (asked) return asked;
  if (h <= SIDE_BARS_FROM) return null;
  const pairs = Math.max(1, Math.floor((h - 200) / SIDE_EVERY));
  return { count: 2 * pairs, dia: SIDE_DIA, label: `${2 * pairs}Φ${SIDE_DIA}` };
}
