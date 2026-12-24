// Detailing of foundations that is by rule — in ONE place, so that the detail sheets and the bar schedule agree.
import type { BarSet } from "./types";

/**
 * Starter bars (أشاير) of a column in its footing: as many as the column's bars and of their diameter. Each stands
 * on the bottom mesh with a horizontal leg, rises through the footing and projects above it by the lap length, where
 * the column's own bars are spliced to it.
 */
export interface Starters {
  count: number;
  dia: number;
  /** projection above the top of the footing, mm: the lap length */
  above: number;
  /** horizontal leg on the mesh, mm */
  leg: number;
  /** cut length of one bar, mm */
  length: number;
}
/** cover from the bottom of the footing to the mesh the starters stand on, mm */
export const FOOTING_COVER = 70;
export function starterBars(column: Pick<BarSet, "count" | "dia">, footingH: number, lapDiameters: number): Starters {
  const above = Math.ceil((lapDiameters * column.dia) / 50) * 50;
  const leg = Math.max(300, 12 * column.dia);
  return { count: column.count, dia: column.dia, above, leg, length: above + Math.max(0, footingH - FOOTING_COVER) + leg };
}

/** how many bars of a mesh given per metre lie across a width (mm): one at each end */
export const barsAcross = (perMetre: number, width: number) => Math.ceil((perMetre * width) / 1000) + 1;
