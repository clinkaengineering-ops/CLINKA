// A whole wall as numbers: two parallel lines a wall's thickness apart, taken
// together — what the platform's own model looks at to say whether the pair is a
// wall, for the drawings whose layers do not tell.
//
// The wall-line model (lineFeatures.ts) judges one line at a time and is wrong
// about one line in five; a wall is not one line. Here the two faces are judged
// as one thing: how thick, how well they match, what lies between and beside
// them, what each face looks like, what the line model said of each, and which
// other pairs meet this one or carry on in line with it. Nothing here looks at a
// layer's name. The list and its order are the model's input: a number added or
// moved means training again (PAIR_FEATURES).
import type { LineFeatures } from "./lineFeatures";

/** the columns of a line's own numbers (LINE_FEATURES) given for both faces, the lower then the higher */
const OF_FACE: [string, number][] = [
  ["lenShare", 1], ["endsTouched", 12], ["endsCapped", 13], ["endsCorner", 14], ["crossings", 15], ["tees", 16],
  ["joined", 17], ["opening", 18], ["arcsNear", 19], ["textsNear", 21], ["edge", 22], ["beside1m", 8],
];

export const PAIR_FEATURES = [
  "thick", "logLen", "ovLong", "ovShort", "endDiff", "inside", "beyondMin", "beyondMax", "first", "choices", "thickCommon",
  "voteMin", "voteMax",
  ...OF_FACE.flatMap(([n]) => [`mn_${n}`, `mx_${n}`]),
  "endsMet", "metAlong", "inLine", "pairedAll",
] as const;

const MIN_WALL = 60, MAX_WALL = 450, MIN_OVERLAP = 300;
/** the pairs tried for a line: the nearest few above it */
const TRIES = 5;

interface Line { c: number; lo: number; hi: number; i: number }
interface Pair { a: number; b: number; c: number; lo: number; hi: number; t: number; first: boolean }

function lowerBound<T extends { c: number }>(list: T[], v: number): number {
  let a = 0, b = list.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (list[m].c < v) a = m + 1;
    else b = m;
  }
  return a;
}

export interface PairFeatures {
  /** for each pair, its two lines: indexes into the lines of the LineFeatures given */
  a: Int32Array;
  b: Int32Array;
  /** for each pair, its numbers in the order of PAIR_FEATURES */
  x: number[][];
}

/**
 * Every pair of lines that may be a wall, with its numbers. `vote`: what the
 * wall-line model said of each line (0…1), in the order of the lines.
 */
export function pairFeatures(lf: LineFeatures, vote: ArrayLike<number>): PairFeatures {
  const H: Line[] = [], V: Line[] = [];
  lf.lines.forEach((s, i) => {
    if (Math.abs(s.b.x - s.a.x) >= Math.abs(s.b.y - s.a.y)) H.push({ c: (s.a.y + s.b.y) / 2, lo: Math.min(s.a.x, s.b.x), hi: Math.max(s.a.x, s.b.x), i });
    else V.push({ c: (s.a.x + s.b.x) / 2, lo: Math.min(s.a.y, s.b.y), hi: Math.max(s.a.y, s.b.y), i });
  });
  // (the lines come sorted by their place within each direction; sorted again to be safe)
  H.sort((p, q) => p.c - q.c);
  V.sort((p, q) => p.c - q.c);

  const rows: { p: Pair; list: Line[]; ka: number; kb: number; inside: number; choices: number; axis: 0 | 1 }[] = [];
  const pairsOf = (list: Line[], axis: 0 | 1) => {
    const out: Pair[] = [];
    for (let k = 0; k < list.length; k++) {
      const A = list[k];
      let tries = 0, between = 0;
      const start = rows.length;
      for (let j = k + 1; j < list.length && tries < TRIES; j++) {
        const B = list[j], gap = B.c - A.c;
        if (gap > MAX_WALL) break;
        const ov = Math.min(A.hi, B.hi) - Math.max(A.lo, B.lo);
        if (gap < MIN_WALL) { if (gap >= 20 && ov >= MIN_OVERLAP) between++; continue; }
        if (ov < MIN_OVERLAP) continue;
        const p: Pair = { a: A.i, b: B.i, c: (A.c + B.c) / 2, lo: Math.max(A.lo, B.lo), hi: Math.min(A.hi, B.hi), t: gap, first: tries === 0 };
        rows.push({ p, list, ka: k, kb: j, inside: between + tries, choices: 0, axis });
        out.push(p);
        tries++;
      }
      for (let r = start; r < rows.length; r++) rows[r].choices = tries;
    }
    return out;
  };
  const pairsH = pairsOf(H, 0), pairsV = pairsOf(V, 1);
  const firstH = pairsH.filter((p) => p.first).sort((p, q) => p.c - q.c), firstV = pairsV.filter((p) => p.first).sort((p, q) => p.c - q.c);

  // how usual each thickness is here, by length: walls keep to one or two thicknesses
  const bins = new Map<number, number>();
  let paired = 0, pairedLines = 0;
  for (const p of [...firstH, ...firstV]) {
    const b = Math.round(p.t / 10), len = p.hi - p.lo;
    bins.set(b, (bins.get(b) ?? 0) + len);
    paired += len;
    pairedLines++;
  }

  const F = PAIR_FEATURES.length, n = rows.length;
  const x: number[][] = new Array(n);
  const a = new Int32Array(n), b = new Int32Array(n);
  for (let r = 0; r < n; r++) {
    const { p, list, ka, kb, inside, choices, axis } = rows[r];
    const A = list[ka], B = list[kb], len = p.hi - p.lo, la = A.hi - A.lo, lb = B.hi - B.lo;
    const row = new Array<number>(F).fill(0);
    a[r] = p.a;
    b[r] = p.b;
    row[0] = p.t / MAX_WALL;
    row[1] = Math.log10(len);
    row[2] = len / Math.max(la, lb);
    row[3] = len / Math.min(la, lb);
    row[4] = Math.min(6, (Math.abs(A.lo - B.lo) + Math.abs(A.hi - B.hi)) / p.t);
    row[5] = Math.min(6, inside);
    // what runs beside the pair, outside it: a wall stands clear, a pattern goes on
    const beyond = [3, 3];
    for (const [side, from, dir] of [[0, ka, -1], [1, kb, 1]] as const) {
      const at = list[from].c;
      for (let j = from + dir, steps = 0; j >= 0 && j < list.length && steps < 60; j += dir, steps++) {
        const gap = Math.abs(list[j].c - at);
        if (gap > 1000) break;
        if (gap < 20) continue;
        if (Math.min(p.hi, list[j].hi) - Math.max(p.lo, list[j].lo) < 0.5 * len) continue;
        beyond[side] = Math.min(2.3, gap / MAX_WALL);
        break;
      }
    }
    row[6] = Math.min(beyond[0], beyond[1]);
    row[7] = Math.max(beyond[0], beyond[1]);
    row[8] = p.first ? 1 : 0;
    row[9] = choices;
    const bin = Math.round(p.t / 10);
    row[10] = ((bins.get(bin - 1) ?? 0) + (bins.get(bin) ?? 0) + (bins.get(bin + 1) ?? 0)) / Math.max(1, paired);
    const va = vote[p.a] ?? 0.5, vb = vote[p.b] ?? 0.5;
    row[11] = Math.min(va, vb);
    row[12] = Math.max(va, vb);
    let col = 13;
    for (const [, c] of OF_FACE) {
      const fa = lf.x[p.a][c], fb = lf.x[p.b][c];
      row[col++] = Math.min(fa, fb);
      row[col++] = Math.max(fa, fb);
    }
    // the pairs across: one closing an end (a corner, a T), others met along the way
    const across = axis === 0 ? firstV : firstH;
    let ends = 0, along = 0;
    const end = [false, false];
    for (let j = lowerBound(across, p.lo - MAX_WALL), steps = 0; j < across.length && steps < 400; j++, steps++) {
      const Q = across[j];
      if (Q.c > p.hi + MAX_WALL) break;
      // the pair across must reach this one's strip
      if (p.c < Q.lo - (p.t / 2 + 60) || p.c > Q.hi + (p.t / 2 + 60)) continue;
      const reach = Q.t / 2 + 60;
      if (Math.abs(Q.c - p.lo) <= reach) end[0] = true;
      else if (Math.abs(Q.c - p.hi) <= reach) end[1] = true;
      else if (Q.c > p.lo && Q.c < p.hi) along++;
    }
    ends = (end[0] ? 1 : 0) + (end[1] ? 1 : 0);
    row[col++] = ends;
    row[col++] = Math.min(5, along);
    // the pairs in line: the same wall carrying on past a door or a window
    const same = axis === 0 ? firstH : firstV;
    const on = [false, false];
    for (let j = lowerBound(same, p.c - 40), steps = 0; j < same.length && steps < 200; j++, steps++) {
      const Q = same[j];
      if (Q.c > p.c + 40) break;
      if (Q === p || Math.abs(Q.t - p.t) > 40) continue;
      if (Q.lo - p.hi >= -60 && Q.lo - p.hi <= 2500) on[1] = true;
      if (p.lo - Q.hi >= -60 && p.lo - Q.hi <= 2500) on[0] = true;
    }
    row[col++] = (on[0] ? 1 : 0) + (on[1] ? 1 : 0);
    row[col++] = pairedLines / Math.max(1, lf.lines.length);
    x[r] = row;
  }
  return { a, b, x };
}
