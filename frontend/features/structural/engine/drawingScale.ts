// Is the drawing drawn at the building's own size? (P-319)
//
// The unit of a file (mm, cm, m) is read from its header and from what is drawn (dxfParser.ts). That is not the whole
// of it: an office draws a plan twice its size and sets the dimensions' factor to a half, so that every dimension still
// shows the true length. The walls then look like 25 cm walls (they are 12), the doors swing 1.5 m, and the building
// read from it has four times its floor area — designed, drawn and scheduled with no word, as a real plan was.
//
// Three things in the file say how large the building is, apart from the unit:
//   1. the dimensions the architect placed: each keeps the number it shows beside the length it spans;
//   2. the header's dimension factor ($DIMLFAC);
//   3. the doors: a door leaf is 0.55 to 1.3 m, whatever the building.
// A factor is APPLIED only when the file's own dimensions (1 or 2) give it and the doors do not speak against it. Doors
// alone never change the drawing: they raise a DOUBT, which the engineer settles before anything is designed.
//
// This file reads numbers. It changes no drawing by itself.

/** a door leaf, mm: the swing's radius */
export const DOOR = { min: 550, max: 1300, usual: 900 };
/** the units a dimension's number may be shown in, mm: the metric ones, then inches and feet */
const METRIC = [1, 10, 1000], IMPERIAL = [25.4, 304.8];
/** what is drawn on a sheet is this large, mm: a detail of 3 m to a site of 3 km (P-320) */
const EXTENT = { min: 3000, max: 3_000_000 };
/** the dimensions correct what the unit alone reads by this much at most (a unit read wrongly is within it too) */
const MOST = 10;
/** the header's factor is a scale within this: beyond it, it is a unit the dimensions are shown in */
const MOST_HEADER = 5;
/** nearer 1 than this is the drawing's own inaccuracy, not a scale */
const SAME = 0.04;
/** the round factors a drawing is drawn at: 1:2, 2:1, 1:4, 4:1, 1:5, 5:1, 1:2.5, 2.5:1 */
const ROUND = [0.2, 0.25, 0.4, 0.5, 2, 2.5, 4, 5];

export interface ScaleEvidence {
  /** mm for one drawing unit, as the unit was read */
  unitScale: number;
  /** for each dimension: the number it shows ÷ the length it spans, in drawing units */
  dimRatios: number[];
  /** the header's $DIMLFAC; null when the file has none */
  dimFactor: number | null;
  /** the door leaves as the unit alone reads them, mm */
  doors: number[];
  /** the larger side of all that is drawn, in drawing units; absent: not known */
  extent?: number;
}

export interface DrawnScale {
  /** real length ÷ length as the unit alone reads it: 0.5 for a plan drawn twice its size; 1: as drawn */
  factor: number;
  /** what gave it: the dimensions placed on the drawing, the header's factor; absent when the factor is 1 */
  from?: "dimensions" | "header";
  /**
   * The size cannot be trusted: the doors are not door-sized and the file's dimensions do not settle why. `door`: a
   * leaf as read, mm; `factor`: the factor that would make the doors door-sized, when there is one.
   */
  doubt?: { door: number; factor?: number };
  /** a door leaf as it is after the factor, mm; absent with fewer than three doors */
  door?: number;
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const isDoor = (mm: number) => mm >= DOOR.min && mm <= DOOR.max;
const near = (a: number, b: number, tol = SAME) => Math.abs(Math.log(a / b)) <= tol;
const far = (f: number) => Math.abs(Math.log(f));

/**
 * What the placed dimensions say one drawing unit is, against what the unit alone read: the factors that would make
 * them agree, nearest 1 first. A dimension's number is in a unit of its own (a plan drawn in mm is often dimensioned in
 * metres), so each unit a number may be shown in gives one factor. Empty: too few dimensions, or they do not agree
 * with one another.
 */
export function factorsFromDimensions(ratios: number[], unitScale: number, extent?: number): number[] {
  const good = ratios.filter((r) => Number.isFinite(r) && r > 0);
  if (good.length < 3) return [];
  const mid = median(good);
  // the dimensions of one drawing agree: four in five within 2 % of the middle one
  if (good.filter((r) => near(r, mid, 0.02)).length < 0.8 * good.length) return [];
  const of = (units: number[]) => units.map((u) => Math.round(((u * mid) / unitScale) * 1000) / 1000).sort((a, b) => far(a) - far(b));
  const all = [...of(METRIC), ...of(IMPERIAL)];
  // the unit as read is one the dimensions may be shown in: they say the drawing is at its size
  const same = all.find((f) => near(f, 1));
  if (same !== undefined) return [1];
  if (!extent || !(extent > 0)) return all.filter((f) => f >= 1 / MOST && f <= MOST).sort((a, b) => far(a) - far(b));
  // The size of what is drawn says which unit the numbers are in: a sheet of axes with no wall on it, read in mm from
  // its header, is 45 mm across at a factor of a half and 45 m at five hundred (P-320). Metric before inches and feet.
  const sized = (f: number) => { const mm = extent * unitScale * f; return mm >= EXTENT.min && mm <= EXTENT.max; };
  const metric = of(METRIC).filter(sized);
  return metric.length ? metric : of(IMPERIAL).filter(sized);
}

/** The size the drawing is drawn at, from all the file says of it. */
export function drawnScale(e: ScaleEvidence): DrawnScale {
  const door = e.doors.length >= 3 ? median(e.doors) : null;
  const leaf = (f: number) => (door !== null ? { door: Math.round(door * f) } : {});
  const said = (factor: number, from: NonNullable<DrawnScale["from"]>): DrawnScale => (near(factor, 1) ? { factor: 1, ...leaf(1) } : { factor, from, ...leaf(factor) });
  // 1. the dimensions placed on the drawing: the factor nearest 1 — with doors on the drawing, the nearest that leaves them door-sized
  const byDims = factorsFromDimensions(e.dimRatios, e.unitScale, e.extent);
  // (they say it is at its size: the architect's word, and no door's size is asked against it — P-320)
  if (byDims.length === 1 && byDims[0] === 1) return { factor: 1, ...leaf(1) };
  if (byDims.length) {
    const fit = door === null ? byDims[0] : byDims.find((f) => isDoor(door * f));
    if (fit !== undefined) return said(fit, "dimensions");
    // (they give a size at which the doors are no doors: neither is believed over the other)
    return { factor: 1, doubt: { door: Math.round(door!), ...(near(byDims[0], 1) ? {} : { factor: byDims[0] }) }, ...leaf(1) };
  }
  // 2. the header's factor, where the doors need it: as read they are no doors, and with it they are
  const lf = e.dimFactor;
  if (lf !== null && Number.isFinite(lf) && lf >= 1 / MOST_HEADER && lf <= MOST_HEADER && !near(lf, 1) && door !== null && !isDoor(door) && isDoor(door * lf)) return said(lf, "header");
  // 3. the doors alone: nothing is changed, the doubt is raised
  if (door !== null && e.doors.length >= 4 && !isDoor(door)) {
    const would = ROUND.filter((f) => isDoor(door * f)).sort((a, b) => Math.abs(door * a - DOOR.usual) - Math.abs(door * b - DOOR.usual))[0];
    return { factor: 1, doubt: { door: Math.round(door), ...(would ? { factor: would } : {}) }, ...leaf(1) };
  }
  return { factor: 1, ...leaf(1) };
}
