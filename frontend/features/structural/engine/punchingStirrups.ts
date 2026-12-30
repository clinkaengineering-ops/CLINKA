// Flat slab: stirrups that carry punching at a column (ECP 203-2025 §4-2-2-3, pp. 4-26 to 4-31, read on its pages).
//
// The cages run out from the column's faces like a cross (Figures 4-14-a and 4-14-b): closed stirrups in rows, no more
// than d/2 apart, two rows at least. Three checks:
//  1. at d/2 from the column: the stress is never over 0.45 √(fcu/γc) (Eq. 4-47-c), whatever the steel;
//  2. at the same place: 0.12 λs √(fcu/γc) of the cracked concrete and Ast·fy/(s·b0·γs) of the stirrups carry it
//     (Eq. 4-47-a, 4-47-b; fy not over 350);
//  3. at d/2 outside the last stirrups, on the figure's eight-sided line: the concrete alone (Eq. 4-46).
// The cages reach a sixth of the longer bay from the column's axis at least, and never past a quarter of the shortest
// bay: where the third check asks for more than that, stirrups are not an answer and `null` says so.
//
// Only a slab of 250 mm or more may have them, and only the Egyptian code's rules are written: codes/active.ts says
// null for the others.
import { punchingQcup, punchingSteel, stirrupFyd } from "./codes/active";
import { stirrupGrade } from "./stirrups";

type Side = "left" | "right" | "up" | "down";
export interface StirrupArm {
  side: Side;
  /** from the column's middle to its face, and to the last row, mm */
  face: number;
  reach: number;
  /** width of the cage out to out, mm */
  width: number;
  /** legs across it (always pairs: closed stirrups) */
  legs: number;
  rows: number;
}
export interface PunchingStirrups {
  /** the column's middle on the plan, mm */
  at: { x: number; y: number };
  dia: number;
  /** between the rows, mm; the first row is half of it from the column's face */
  s: number;
  /** height of the stirrups, mm */
  h: number;
  arms: StirrupArm[];
  /** stress at d/2 from the column, and the most the code allows with any steel, N/mm² */
  q: number;
  qMax: number;
  /** what concrete and stirrups carry there, N/mm² */
  qu: number;
  /** legs that cross that section */
  crossing: number;
  /** punching outside the last row: stress / strength */
  outside: number;
}

/** cover of the stirrups, mm */
const COVER = 20;
/** the platform's: legs of a row no closer than this, rows no closer than that, mm */
const LEG_GAP = 100, ROW_GAP = 100;
/** the bars that hold the cages: one at each corner of every closed stirrup */
export const HANGER = 10;
const bar = (d: number) => (Math.PI * d * d) / 4;

export interface StirrupAsk {
  /** half the column along x and along y, mm */
  half: { x: number; y: number };
  at: { x: number; y: number };
  /** thickness and depth where the stirrups are (with the drop, where there is one), mm */
  t: number;
  d: number;
  /** at d/2 from the column: stress (N/mm²), force with its moment (kN), perimeter (mm) */
  q: number;
  vu: number;
  b0: number;
  alpha: number;
  fcu: number;
  /** clear of the slab's edge and of openings: is this point of a perimeter (from the column's middle) counted */
  counted: (p: { x: number; y: number }) => boolean;
  /** may a cage stand on this box (from the column's middle) */
  free: (box: { x0: number; x1: number; y0: number; y1: number }) => boolean;
  /** the sides with a slab, and the bay on each, mm (0: no column that way) */
  sides: Record<Side, boolean>;
  bays: Record<Side, number>;
  /** the cages and the section outside them must stay in this (a drop panel), from the column's middle, mm */
  within?: Record<Side, number>;
}

const SIDES: Side[] = ["right", "up", "left", "down"];
const alongX = (s: Side) => s === "left" || s === "right";
/** a point `out` from the column's middle on a side, `off` across it */
const spot = (s: Side, out: number, off: number) =>
  s === "right" ? { x: out, y: off } : s === "left" ? { x: -out, y: -off } : s === "up" ? { x: -off, y: out } : { x: off, y: -out };

/** the figure's line round the cages: a straight piece at the end of every arm, joined by the diagonals */
export function outerPerimeter(half: { x: number; y: number }, ends: Record<Side, number>, counted: StirrupAsk["counted"]): number {
  const pts = SIDES.flatMap((s) => { const w = alongX(s) ? half.y : half.x; return [spot(s, ends[s], -w), spot(s, ends[s], w)]; });
  const N = 80;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], piece = Math.hypot(b.x - a.x, b.y - a.y) / N;
    for (let k = 0; k < N; k++) { const u = (k + 0.5) / N; if (counted({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u })) sum += piece; }
  }
  return sum;
}

/** The lightest stirrups that carry the punching at a column, or null where the code's rules leave none. */
export function punchingStirrups(k: StirrupAsk): PunchingStirrups | null {
  const rule = punchingSteel;
  if (!rule || k.t < rule.minThickness || !(k.b0 > 0)) return null;
  const qMax = rule.qMax(k.fcu), fy = stirrupFyd(Math.min(stirrupGrade(), rule.maxYield));
  if (k.q > qMax) return null;
  const need = Math.max(0, k.q - rule.qCracked(k.fcu, k.d));
  const bays = SIDES.filter((s) => k.sides[s] && k.bays[s] > 0).map((s) => k.bays[s]);
  if (!bays.length) return null;
  const most = Math.min(...bays) * rule.reachMost;
  const longest = (s: Side) => Math.max(...(alongX(s) ? (["left", "right"] as const) : (["up", "down"] as const)).map((o) => (k.sides[o] ? k.bays[o] : 0))) || Math.max(...bays);
  const faceOf = (s: Side) => (alongX(s) ? k.half.x : k.half.y), widthOf = (s: Side) => 2 * (alongX(s) ? k.half.y : k.half.x) - 2 * COVER;
  const small = Math.min(2 * k.half.x, 2 * k.half.y), large = Math.max(2 * k.half.x, 2 * k.half.y);

  // the sides an opening takes whole, or past the slab's edge, need none
  const arms = SIDES.filter((side) => k.sides[side] && Array.from({ length: 21 }, (_, i) => spot(side, faceOf(side) + k.d / 2, (widthOf(side) / 2) * (i / 10 - 1))).some(k.counted));

  let best: { set: PunchingStirrups; steel: number } | null = null;
  for (let s = Math.floor(k.d * rule.rowGap / 25) * 25; s >= ROW_GAP; s -= 25) {
    const reachOf = (side: Side, rows: number) => faceOf(side) + s / 2 + (rows - 1) * s;
    const room = (side: Side, rows: number) => {
      const r = reachOf(side, rows), w = widthOf(side) / 2, a = spot(side, faceOf(side), -w), b = spot(side, r + COVER, w);
      return r <= most + 1e-6 && (!k.within || r + k.d / 2 <= k.within[side] + 1e-6)
        && k.free({ x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) });
    };
    const start = (side: Side) => Math.max(rule.minRows, Math.ceil((longest(side) * rule.reachLeast - faceOf(side) - s / 2) / s - 1e-9) + 1);
    // every side with slab in the section has its cage: a side left bare would be counted as if it were reinforced.
    // The cages go out together until the concrete alone is enough.
    if (!arms.length || !arms.every((side) => room(side, start(side)))) continue;
    let rows: Record<Side, number> | null = null, outside = Infinity;
    for (let more = 0; more < 60; more++) {
      const now = Object.fromEntries(SIDES.map((side) => [side, arms.includes(side) ? start(side) + more : 0])) as Record<Side, number>;
      if (!arms.every((side) => room(side, now[side]))) break;
      const ends = Object.fromEntries(SIDES.map((side) => [side, (now[side] ? reachOf(side, now[side]) : faceOf(side)) + k.d / 2])) as Record<Side, number>;
      const b0 = outerPerimeter(k.half, ends, k.counted);
      outside = b0 > 0 ? (k.vu * 1000) / (b0 * k.d) / punchingQcup(k.fcu, small, large, k.alpha, k.d, b0) : Infinity;
      if (outside <= 1) { rows = now; break; }
    }
    if (!rows) continue;
    // the legs of one row: from the fewest the code's figure allows (no more than 2d apart) to what the face has room for
    const fewest = (side: Side) => 2 * Math.ceil(Math.max(2, widthOf(side) / (rule.legGap * k.d) + 1) / 2);
    const room2 = (side: Side) => Math.max(fewest(side), 2 * Math.floor((widthOf(side) / LEG_GAP + 1) / 2));
    for (let extra = 0; extra <= 20; extra += 2) {
      const legs = arms.map((side) => Math.min(room2(side), fewest(side) + extra));
      const crossing = arms.reduce((sum, side, i) => {
        const w = widthOf(side);
        return sum + Array.from({ length: legs[i] }, (_, j) => spot(side, faceOf(side) + k.d / 2, -w / 2 + (w * j) / (legs[i] - 1))).filter(k.counted).length;
      }, 0);
      for (const dia of [8, 10, 12]) {
        const qs = (crossing * bar(dia) * fy) / (s * k.b0);
        if (qs < need) continue;
        const steel = arms.reduce((sum, side, i) => sum + legs[i] * rows![side] * bar(dia), 0);
        if (best && steel >= best.steel * 0.999) continue;
        best = {
          steel,
          set: {
            at: k.at, dia, s, h: k.t - 2 * COVER, q: k.q, qMax, qu: Math.min(qMax, rule.qCracked(k.fcu, k.d) + qs), crossing, outside,
            arms: arms.map((side, i) => ({ side, face: faceOf(side), reach: reachOf(side, rows![side]), width: widthOf(side), legs: legs[i], rows: rows![side] })),
          },
        };
      }
      if (arms.every((side, i) => legs[i] === room2(side))) break;
    }
  }
  return best?.set ?? null;
}

export interface StirrupPiece { kind: "outer" | "inner" | "bar"; dia: number; count: number; /** m */ length: number; /** a closed stirrup's sides, mm */ dims?: string }
/** What is cut for a column's cages: a closed stirrup the cage's width and the inner ones in every row, and their corner bars. */
export function stirrupPieces(p: PunchingStirrups): StirrupPiece[] {
  const hook = (20 * p.dia) / 1000, out: StirrupPiece[] = [];
  for (const a of p.arms) {
    const inner = Math.round(a.width / (a.legs - 1));
    out.push({ kind: "outer", dia: p.dia, count: a.rows, length: (2 * (a.width + p.h)) / 1000 + hook, dims: `${a.width}×${p.h}` });
    if (a.legs > 2) out.push({ kind: "inner", dia: p.dia, count: a.rows * (a.legs / 2 - 1), length: (2 * (inner + p.h)) / 1000 + hook, dims: `${inner}×${p.h}` });
    // (from the column's middle to past the last row)
    out.push({ kind: "bar", dia: HANGER, count: 2 * a.legs, length: (a.reach + 100) / 1000 });
  }
  return out;
}
/** their steel, m³ */
export const stirrupVolume = (p: PunchingStirrups) => stirrupPieces(p).reduce((s, q) => s + (bar(q.dia) / 1e6) * q.count * q.length, 0);

/** "4 × 6 rows Φ10 @ 100, 4 legs" in words of the sheet: the longest arm's */
export function stirrupWords(p: PunchingStirrups): { en: string; ar: string } {
  const rows = Math.max(...p.arms.map((a) => a.rows)), legs = [...new Set(p.arms.map((a) => a.legs))].sort((a, b) => a - b).join("/"), reach = (Math.max(...p.arms.map((a) => a.reach)) / 1000).toFixed(2);
  return { en: `Φ${p.dia}@${p.s} mm, ${legs} legs, ${rows} rows, ${p.arms.length} sides, to ${reach} m`, ar: `Φ${p.dia} كل ${p.s} مم، ${legs} أفرع، ${rows} صفوف، ${p.arms.length} جهات، حتى ${reach} م` };
}
