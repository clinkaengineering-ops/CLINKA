// A drawn line as numbers: what the platform's own model looks at to say whether
// the line is the face of a wall — for the drawings whose layers do not tell
// (everything on one layer, or walls and furniture drawn together).
//
// Nothing here looks at a layer's name: only at the line and what is drawn
// around it. Lengths are in millimetres, as walls have real sizes (a 12 or 25 cm
// wall, a 90 cm door) whatever the building. The list and its order are the
// model's input: a number added or moved means training again (LINE_FEATURES).
import type { ParsedDrawing, Segment } from "./types";

export const LINE_FEATURES = [
  "logLen", "lenShare", "gapNear", "gapOther", "overlapNear", "lenRatio", "endDiff",
  "besideWall", "beside1m", "gapCommon", "mutual", "gapBeyond",
  "endsTouched", "endsCapped", "endsCorner", "crossings", "tees", "joined", "opening",
  "arcsNear", "swingsNear", "textsNear", "edge", "pairedAll", "commonGap",
  // the same of the line beside it (a wall has two faces: what holds for one holds for the other)
  "p_lenShare", "p_gapOther", "p_endsTouched", "p_endsCapped", "p_endsCorner", "p_crossings", "p_tees", "p_joined", "p_opening",
  "p_arcsNear", "p_textsNear", "p_gapBeyond",
] as const;
/** the columns of a line's own numbers repeated for the line beside it, in the order of the p_ names */
const OF_PARTNER = [1, 3, 12, 13, 14, 15, 16, 17, 18, 19, 21, 11];

const TOL = (3 * Math.PI) / 180;
/** the wall faces' own limits (walls.ts): a pair this far apart may be a wall */
const MIN_WALL = 60, MAX_WALL = 450;

interface Line { c: number; lo: number; hi: number; s: Segment; i: number }

/** the first index in a list sorted by c whose c is not below v */
function lowerBound(list: Line[], v: number): number {
  let a = 0, b = list.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (list[m].c < v) a = m + 1;
    else b = m;
  }
  return a;
}

export interface LineFeatures {
  /** the straight lines along the axes, 15 cm or longer: the ones a wall is read from */
  lines: Segment[];
  /** for each of them, its numbers in the order of LINE_FEATURES */
  x: number[][];
  /** for each of them, the line beside it (the nearest parallel line within a metre), or -1 */
  partner: Int32Array;
}

/** Every axis-aligned line of the drawing with its numbers. */
export function lineFeatures(d: ParsedDrawing): LineFeatures {
  const H: Line[] = [], V: Line[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of d.segments) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    if (Math.hypot(dx, dy) < 150) continue;
    const ang = Math.atan2(Math.abs(dy), Math.abs(dx));
    if (ang < TOL) H.push({ c: (s.a.y + s.b.y) / 2, lo: Math.min(s.a.x, s.b.x), hi: Math.max(s.a.x, s.b.x), s, i: 0 });
    else if (Math.PI / 2 - ang < TOL) V.push({ c: (s.a.x + s.b.x) / 2, lo: Math.min(s.a.y, s.b.y), hi: Math.max(s.a.y, s.b.y), s, i: 0 });
    else continue;
    for (const p of [s.a, s.b]) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  H.sort((p, q) => p.c - q.c);
  V.sort((p, q) => p.c - q.c);
  const all = [...H, ...V];
  all.forEach((l, i) => (l.i = i));
  const n = all.length;
  const extent = Math.max(1, x1 - x0, y1 - y0);
  const F = LINE_FEATURES.length;
  const x: number[][] = all.map(() => new Array<number>(F).fill(0));
  const gapNear = new Float64Array(n).fill(-1);
  const partner = new Int32Array(n).fill(-1);

  // beside each line: the parallel lines within a metre, the lines in line with it
  const beside = (list: Line[]) => {
    for (let k = 0; k < list.length; k++) {
      const A = list[k], L = A.hi - A.lo, need = Math.min(300, 0.5 * L);
      const near: { gap: number; j: number; ov: number }[] = [null!, null!]; // below, above
      let wall = 0, metre = 0, joined = 0, opening = 0;
      const ends = [false, false, false, false]; // joined lo, joined hi, opening lo, opening hi
      for (const dir of [-1, 1]) {
        const side = dir < 0 ? 0 : 1;
        let beyond = -1;
        for (let j = k + dir, steps = 0; j >= 0 && j < list.length && steps < 80; j += dir, steps++) {
          const B = list[j], gap = Math.abs(B.c - A.c);
          if (gap > 1000) break;
          if (gap < 20) {
            // in line with it: joined end to end, or across an opening the width of a door or a window
            const after = B.lo - A.hi, before = A.lo - B.hi;
            if (after >= -20 && after <= 60) ends[1] = true;
            else if (after >= 600 && after <= 2500) ends[3] = true;
            if (before >= -20 && before <= 60) ends[0] = true;
            else if (before >= 600 && before <= 2500) ends[2] = true;
            continue;
          }
          const ov = Math.min(A.hi, B.hi) - Math.max(A.lo, B.lo);
          if (ov < need) continue;
          if (metre < 10) metre++;
          if (gap >= MIN_WALL && gap <= MAX_WALL && wall < 6) wall++;
          if (!near[side]) near[side] = { gap, j, ov };
          else if (beyond < 0) beyond = gap - near[side].gap;
        }
        if (near[side]) (near[side] as { beyond?: number }).beyond = beyond;
      }
      joined = (ends[0] ? 1 : 0) + (ends[1] ? 1 : 0);
      opening = (ends[2] ? 1 : 0) + (ends[3] ? 1 : 0);
      const first = near[0] && near[1] ? (near[0].gap <= near[1].gap ? 0 : 1) : near[0] ? 0 : near[1] ? 1 : -1;
      const row = x[A.i];
      row[0] = Math.log10(L);
      row[1] = L / extent;
      row[7] = wall;
      row[8] = metre;
      row[17] = joined;
      row[18] = opening;
      if (first < 0) {
        row[2] = 3;
        row[3] = 3;
        row[11] = 3;
        continue;
      }
      const N = near[first], O = near[1 - first], B = list[N.j];
      gapNear[A.i] = N.gap;
      partner[A.i] = B.i;
      row[2] = Math.min(2.3, N.gap / MAX_WALL);
      row[3] = O ? Math.min(2.3, O.gap / MAX_WALL) : 3;
      row[4] = Math.min(1, N.ov / L);
      row[5] = Math.min(5, (B.hi - B.lo) / L);
      row[6] = Math.min(6, (Math.abs(A.lo - B.lo) + Math.abs(A.hi - B.hi)) / N.gap);
      const beyond = (N as { beyond?: number }).beyond ?? -1;
      row[11] = beyond < 0 ? 3 : Math.min(2.3, beyond / MAX_WALL);
    }
  };
  beside(H);
  beside(V);

  // how usual each line's gap is in this drawing: walls keep to one or two thicknesses
  const bins = new Map<number, number>();
  let paired = 0;
  for (let i = 0; i < n; i++) {
    const g = gapNear[i];
    if (g < MIN_WALL || g > MAX_WALL) continue;
    paired++;
    const b = Math.round(g / 10);
    bins.set(b, (bins.get(b) ?? 0) + 1);
  }
  let common = 0, commonCount = 0;
  for (const [b, c] of bins) if (c > commonCount) { commonCount = c; common = b * 10; }
  for (let i = 0; i < n; i++) {
    const g = gapNear[i], row = x[i];
    if (g >= MIN_WALL && g <= MAX_WALL) {
      const b = Math.round(g / 10);
      row[9] = ((bins.get(b - 1) ?? 0) + (bins.get(b) ?? 0) + (bins.get(b + 1) ?? 0)) / Math.max(1, paired);
    }
    row[10] = partner[i] >= 0 && partner[partner[i]] === i ? 1 : 0;
    row[23] = paired / Math.max(1, n);
    row[24] = common / MAX_WALL;
  }

  // across each line: what touches its ends, what crosses it, what stops on it
  const across = (list: Line[], other: Line[]) => {
    for (const A of list) {
      const L = A.hi - A.lo;
      let touched = 0, capped = 0, corner = 0, crossings = 0, tees = 0;
      const end = [0, 0]; // the longest line across found at each end
      for (let j = lowerBound(other, A.lo - 30), steps = 0; j < other.length && steps < 600; j++, steps++) {
        const B = other[j];
        if (B.c > A.hi + 30) break;
        if (A.c < B.lo - 30 || A.c > B.hi + 30) continue;
        const atLo = Math.abs(B.c - A.lo) <= 30, atHi = Math.abs(B.c - A.hi) <= 30;
        if (atLo || atHi) {
          const k = atLo ? 0 : 1;
          end[k] = Math.max(end[k], B.hi - B.lo);
        } else if (A.c - B.lo > 30 && B.hi - A.c > 30) crossings++;
        else tees++;
      }
      for (const e of end) {
        if (e <= 0) continue;
        touched++;
        if (e > MAX_WALL) corner++;
        else if (e >= MIN_WALL) capped++;
      }
      const row = x[A.i], m = Math.max(0.5, L / 1000);
      row[12] = touched;
      row[13] = capped;
      row[14] = corner;
      row[15] = Math.min(10, crossings / m);
      row[16] = Math.min(10, tees / m);
      row[22] = Math.max(0, Math.min(A.c - (list === H ? y0 : x0), (list === H ? y1 : x1) - A.c, A.lo - (list === H ? x0 : y0), (list === H ? x1 : y1) - A.hi)) / extent;
    }
  };
  across(H, V);
  across(V, H);

  // around each line: door swings and other curves, and written text
  const around = (px: number, py: number, reach: number, col: number, cap: number) => {
    for (const [list, c, t] of [[H, py, px], [V, px, py]] as [Line[], number, number][]) {
      for (let j = lowerBound(list, c - reach), steps = 0; j < list.length && steps < 400; j++, steps++) {
        const A = list[j];
        if (A.c > c + reach) break;
        if (t < A.lo - reach || t > A.hi + reach) continue;
        const row = x[A.i];
        if (row[col] < cap) row[col]++;
      }
    }
  };
  for (const a of d.arcs) {
    around(a.c.x, a.c.y, 300, 19, 5);
    let sweep = (a.end - a.start) % 360;
    if (sweep <= 0) sweep += 360;
    if (a.r >= 550 && a.r <= 1300 && sweep >= 60 && sweep <= 120) around(a.c.x, a.c.y, 300, 20, 3);
  }
  for (const t of d.texts) around(t.at.x, t.at.y, 600, 21, 6);

  const own = F - OF_PARTNER.length;
  for (let i = 0; i < n; i++) {
    const j = partner[i];
    OF_PARTNER.forEach((col, k) => (x[i][own + k] = j >= 0 ? x[j][col] : -1));
  }

  return { lines: all.map((l) => l.s), x, partner };
}
