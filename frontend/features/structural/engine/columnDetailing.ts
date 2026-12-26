// Detailing of columns that is by rule — in ONE place, so that the detail sheets and the bar schedule agree.
import { barCentre, unheldClear } from "./codes/active";

/**
 * The ties of one storey of a column. At both ends of the storey — above the slab and under the beams, where the
 * column bends most and its bars are spliced — the ties are at half the spacing, over a length Lo: the larger of a
 * sixth of the storey, the column's long side and 50 cm. Between the two they are at the full spacing.
 */
export interface TieZones {
  /** length of each end zone, mm */
  lo: number;
  /** spacing in the end zones and between them, mm */
  sEnd: number;
  s: number;
  /** tie sets in the two end zones together, and between them */
  nEnd: number;
  nMid: number;
  total: number;
}
export function tieZones(storeyH: number, longSide: number, spacing: number): TieZones {
  const lo = Math.min(storeyH / 2, Math.ceil(Math.max(storeyH / 6, longSide, 500) / 50) * 50);
  const sEnd = Math.max(50, Math.floor(spacing / 2 / 25) * 25);
  const nEnd = 2 * (Math.ceil(lo / sEnd) + 1);
  const nMid = Math.max(0, Math.ceil((storeyH - 2 * lo) / spacing) - 1);
  return { lo, sEnd, s: spacing, nEnd, nMid, total: nEnd + nMid };
}

/**
 * Bars a storey has more than the one below it (a top storey under a hall's long beams). They have no bar to lap
 * with: they start a full lap length below the floor, inside the column under it.
 */
export function extraBars(upper: { count: number }, below: { count: number } | null | undefined): number {
  return below ? Math.max(0, upper.count - below.count) : 0;
}

/**
 * Cross-ties in one tie set. The corner bars are held by the tie itself; of the bars between them on a face, every
 * other one — starting with the first — is held by a cross-tie to the bar opposite, so that no bar is more than one
 * bar away from a held bar. `along` and `across` are the bars on each long and each short face, corners included.
 */
export function crossTies(along: number, across: number, faces?: { long: number; short: number; dia: number }): { long: number; short: number } {
  return { long: crossTieAt(along, faces && { side: faces.long, dia: faces.dia }).length, short: crossTieAt(across, faces && { side: faces.short, dia: faces.dia }).length };
}
/**
 * Which of the bars on a face (0 … bars − 1) carry a cross-tie. With the face's length and the bars' diameter (mm):
 * all of them where the bars stand farther apart than the code lets one go unheld (ACI 318 25.7.2.3: 150 mm clear).
 */
export const crossTieAt = (bars: number, face?: { side: number; dia: number }): number[] => {
  const all = !!face && bars > 2 && (face.side - 2 * barCentre()) / (bars - 1) - face.dia > unheldClear();
  return Array.from({ length: Math.max(0, bars - 2) }, (_, k) => k + 1).filter((q) => all || q % 2 === 1);
};
