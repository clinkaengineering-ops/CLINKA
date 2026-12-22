// What the platform does NOT read on a plan — said to the engineer before the design.
//
// The layout is built on axes at right angles: walls within 3° of the drawing's
// X or Y. A wall drawn at an angle, a curved wall or a circular stair is not a
// wall to it. Rather than design the rest in silence, this counts them:
//  · sloped walls (two parallel lines 6–45 cm apart, more than 8° off the axes);
//  · curved walls (two concentric arcs 6–45 cm apart, radius ≥ 1.5 m);
//  · round stairs (many short lines fanning out of one centre);
// and tells when most of the plan is turned by one angle (a building set to a
// street or to the qibla), which the engineer can fix by rotating the drawing.
import type { ParsedDrawing, Segment } from "./types";

const IGNORE_LAYER = /furn|fixt|equip|dim|text|txt|anno|hatch|pattern|door|grid|axis|axes|محور|tree|land|plant|title|frame|border|defpoints|car|sanit|elec|تكسي|فرش|ابعاد|أبعاد/i;
const MIN_WALL = 60, MAX_WALL = 450; // mm, as in walls.ts
const OFF_AXIS = (8 * Math.PI) / 180;
const READ_TOL = (3 * Math.PI) / 180; // walls.ts reads a wall within this of X or Y

/** a wall off the grid's axes: its centre line and thickness (mm) */
export interface OffAxisWall { a: { x: number; y: number }; b: { x: number; y: number }; thickness: number; /** a chord of a curved wall */ curved?: boolean }

export interface UnreadGeometry {
  /** sloped walls: how many, their total length (m), and the angle most of them share (degrees from X, 0–90) */
  sloped: { count: number; length: number; angle: number | null };
  /** walls the platform can read (along X or Y), total length in m — to compare with */
  straightLength: number;
  /** most of the plan's walls are turned by one angle: the whole drawing is rotated by it (degrees) */
  rotatedBy: number | null;
  /** curved walls (pairs of concentric arcs) */
  curved: number;
  /** round or winding stairs (fans of treads round a centre) */
  roundStairs: number;
}

interface Line { s: Segment; len: number; ang: number; nx: number; ny: number; off: number; lo: number; hi: number }

/** pairs of parallel lines a wall's thickness apart, overlapping at least 30 cm: total length of the pairs */
function pairs(lines: Line[]): { count: number; length: number; byAngle: Map<number, number>; pieces: OffAxisWall[] } {
  let count = 0, length = 0;
  const byAngle = new Map<number, number>();
  const pieces: OffAxisWall[] = [];
  const used = new Set<number>();
  // by angle bucket (1°), so that only near-parallel lines are compared
  const buckets = new Map<number, number[]>();
  lines.forEach((l, i) => {
    const k = Math.round((l.ang * 180) / Math.PI);
    buckets.set(k, [...(buckets.get(k) ?? []), i]);
  });
  for (const [k, idx] of buckets) {
    const near = [...idx, ...(buckets.get(k + 1) ?? [])];
    for (let a = 0; a < idx.length; a++) {
      const i = idx[a];
      if (used.has(i)) continue;
      for (const j of near) {
        if (j === i || used.has(j)) continue;
        const A = lines[i], B = lines[j];
        const gap = Math.abs(A.off - (B.s.a.x * A.nx + B.s.a.y * A.ny));
        if (gap < MIN_WALL || gap > MAX_WALL) continue;
        // B's extent along A's direction
        const ux = A.ny, uy = -A.nx; // A's own direction (its normal turned back)
        const b0 = B.s.a.x * ux + B.s.a.y * uy, b1 = B.s.b.x * ux + B.s.b.y * uy;
        const over = Math.min(A.hi, Math.max(b0, b1)) - Math.max(A.lo, Math.min(b0, b1));
        if (over < 300) continue;
        used.add(i); used.add(j);
        count++; length += over;
        byAngle.set(k, (byAngle.get(k) ?? 0) + over);
        {
          // the wall's centre line: the overlap, midway between the two faces
          const t0 = Math.max(A.lo, Math.min(b0, b1)), t1 = Math.min(A.hi, Math.max(b0, b1));
          const mid = (A.off + (B.s.a.x * A.nx + B.s.a.y * A.ny)) / 2;
          pieces.push({ a: { x: ux * t0 + A.nx * mid, y: uy * t0 + A.ny * mid }, b: { x: ux * t1 + A.nx * mid, y: uy * t1 + A.ny * mid }, thickness: gap });
        }
        break;
      }
    }
  }
  return { count, length, byAngle, pieces };
}

/** every line that could be a wall's face, with its direction */
function wallLines(d: ParsedDrawing): Line[] {
  const lines: Line[] = [];
  for (const s of d.segments) {
    if (IGNORE_LAYER.test(s.layer)) continue;
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 600) continue;
    let ang = Math.atan2(dy, dx);
    if (ang < 0) ang += Math.PI;
    if (ang >= Math.PI) ang -= Math.PI; // 0 … π
    const nx = -dy / len, ny = dx / len;
    const ux = dx / len, uy = dy / len;
    const p0 = s.a.x * ux + s.a.y * uy, p1 = s.b.x * ux + s.b.y * uy;
    lines.push({ s, len, ang, nx, ny, off: s.a.x * nx + s.a.y * ny, lo: Math.min(p0, p1), hi: Math.max(p0, p1) });
  }
  return lines;
}

/**
 * Drops the lines of a pattern: a hatch, roof tiles, parking bays or a ramp's
 * arrows are many parallel lines a wall's thickness apart, and every two of them
 * would pass for a wall. A wall's face has its other face beside it, at most a
 * plaster line or two more; a line with four or more parallel neighbours within
 * a metre is part of a pattern.
 */
function dropPatterns(lines: Line[]): Line[] {
  const buckets = new Map<number, number[]>();
  lines.forEach((l, i) => {
    const k = Math.round((l.ang * 180) / Math.PI);
    buckets.set(k, [...(buckets.get(k) ?? []), i]);
  });
  const keep: Line[] = [];
  for (const [k, idx] of buckets) {
    const near = [...idx, ...(buckets.get(k + 1) ?? []), ...(buckets.get(k - 1) ?? [])];
    for (const i of idx) {
      const A = lines[i];
      const ux = A.ny, uy = -A.nx;
      let beside = 0;
      for (const j of near) {
        if (j === i) continue;
        const B = lines[j];
        const gap = Math.abs(A.off - (B.s.a.x * A.nx + B.s.a.y * A.ny));
        if (gap < 20 || gap > 1000) continue;
        const b0 = B.s.a.x * ux + B.s.a.y * uy, b1 = B.s.b.x * ux + B.s.b.y * uy;
        if (Math.min(A.hi, Math.max(b0, b1)) - Math.max(A.lo, Math.min(b0, b1)) < 300) continue;
        if (++beside >= 4) break;
      }
      if (beside < 4) keep.push(A);
    }
  }
  return keep;
}

const offBy = (l: Line) => { const a = l.ang % (Math.PI / 2); return Math.min(a, Math.PI / 2 - a); };

function curvedPairs(d: ParsedDrawing): { c: { x: number; y: number }; r: number; start: number; sweep: number; thickness: number }[] {
  const sweepOf = (a: { start: number; end: number }) => { let sw = (a.end - a.start) % 360; if (sw <= 0) sw += 360; return sw; };
  const big = d.arcs.filter((a) => !IGNORE_LAYER.test(a.layer) && a.r >= 1500 && sweepOf(a) >= 25);
  const out: { c: { x: number; y: number }; r: number; start: number; sweep: number; thickness: number }[] = [];
  const taken = new Set<number>();
  for (let i = 0; i < big.length; i++) {
    if (taken.has(i)) continue;
    for (let j = i + 1; j < big.length; j++) {
      if (taken.has(j)) continue;
      const gap = Math.abs(big[i].r - big[j].r);
      if (gap >= MIN_WALL && gap <= MAX_WALL && Math.hypot(big[i].c.x - big[j].c.x, big[i].c.y - big[j].c.y) < 100) {
        taken.add(i); taken.add(j);
        out.push({ c: big[i].c, r: (big[i].r + big[j].r) / 2, start: big[i].start, sweep: Math.min(sweepOf(big[i]), sweepOf(big[j])), thickness: gap });
        break;
      }
    }
  }
  return out;
}

/**
 * The walls the grid does not hold — sloped ones (more than 3° off the axes, where
 * walls.ts stops reading) and curved ones cut into short chords — as centre lines
 * with a thickness. The layout puts their weight on the slab they stand on.
 */
export function offAxisWalls(d: ParsedDrawing): OffAxisWall[] {
  const out = pairs(dropPatterns(wallLines(d).filter((l) => offBy(l) > READ_TOL))).pieces;
  for (const a of curvedPairs(d)) {
    const steps = Math.max(2, Math.ceil(a.sweep / 10));
    const at = (k: number) => { const g = ((a.start + (a.sweep * k) / steps) * Math.PI) / 180; return { x: a.c.x + a.r * Math.cos(g), y: a.c.y + a.r * Math.sin(g) }; };
    for (let k = 0; k < steps; k++) out.push({ a: at(k), b: at(k + 1), thickness: a.thickness, curved: true });
  }
  return out;
}

export function unreadGeometry(d: ParsedDrawing): UnreadGeometry {
  const lines = wallLines(d);
  // off the axes: more than 8° from both X and Y
  const offAxis = (l: Line) => offBy(l) > OFF_AXIS;
  const slopedPairs = pairs(dropPatterns(lines.filter(offAxis)));
  const straightPairs = pairs(lines.filter((l) => !offAxis(l)));
  // the angle most sloped walls share (folded to 0–90: a wall and the one square to it count together)
  const fold = new Map<number, number>();
  for (const [k, len] of slopedPairs.byAngle) fold.set(k % 90, (fold.get(k % 90) ?? 0) + len);
  let angle: number | null = null, best = 0;
  for (const [k] of fold) {
    const sum = (fold.get(k) ?? 0) + (fold.get((k + 1) % 90) ?? 0) + (fold.get((k + 89) % 90) ?? 0);
    if (sum > best) { best = sum; angle = k; }
  }
  // A plan turned as a whole: most of ALL its wall lines share one angle, in both
  // directions square to each other. Counted before the pattern filter — in a
  // turned plan every wall, window and step is "sloped", and the filter that
  // drops a hatch would drop its walls too. A hatch runs one way only.
  const raw = pairs(lines.filter(offAxis));
  const rawFold = new Map<number, number>();
  for (const [k, len] of raw.byAngle) rawFold.set(k % 90, (rawFold.get(k % 90) ?? 0) + len);
  let turn: number | null = null, most = 0;
  for (const [k] of rawFold) {
    const sum = (rawFold.get(k) ?? 0) + (rawFold.get((k + 1) % 90) ?? 0) + (rawFold.get((k + 89) % 90) ?? 0);
    if (sum > most) { most = sum; turn = k; }
  }
  let rotatedBy: number | null = null;
  if (turn !== null && raw.length >= 20_000 && most >= 0.6 * (raw.length + straightPairs.length)) {
    const near = (c: number) => [-1, 0, 1].reduce((s, o) => s + (raw.byAngle.get((c + o + 180) % 180) ?? 0), 0);
    if (Math.min(near(turn), near(turn + 90)) >= 0.15 * most) rotatedBy = turn;
  }

  // curved walls: two arcs round one centre, a wall's thickness apart, radius ≥ 1.5 m, sweeping ≥ 25°
  const curved = curvedPairs(d).length;

  // round stairs: at least 8 treads (lines 0.6–2 m long) whose directions pass through one point and fan out
  let roundStairs = 0;
  const treads = d.segments
    .filter((s) => !/dim|text|anno|hatch|title|frame|axis|grid/i.test(s.layer))
    .map((s) => ({ s, len: Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) }))
    .filter((t) => t.len >= 600 && t.len <= 2000);
  if (treads.length >= 8 && treads.length <= 4000) {
    // candidate centres: the centres of arcs of 0.3–3 m radius (the stair's inner and outer strings)
    const centres: { x: number; y: number }[] = [];
    for (const a of d.arcs) {
      if (a.r < 300 || a.r > 3500) continue;
      if (!centres.some((c) => Math.hypot(c.x - a.c.x, c.y - a.c.y) < 300)) centres.push(a.c);
    }
    for (const c of centres.slice(0, 200)) {
      const dirs = new Set<number>();
      for (const t of treads) {
        // the tread points at the centre: the centre lies on its line, beyond its nearer end
        const dx = (t.s.b.x - t.s.a.x) / t.len, dy = (t.s.b.y - t.s.a.y) / t.len;
        const px = c.x - t.s.a.x, py = c.y - t.s.a.y;
        const across = Math.abs(px * -dy + py * dx);
        const along = px * dx + py * dy;
        const dist = Math.min(Math.hypot(px, py), Math.hypot(c.x - t.s.b.x, c.y - t.s.b.y));
        if (across < 120 && (along < 0 || along > t.len) && dist < 3500) dirs.add(Math.round((Math.atan2(dy, dx) * 180) / Math.PI / 6));
      }
      if (dirs.size >= 8) roundStairs++;
    }
  }

  return {
    sloped: { count: slopedPairs.count, length: Math.round(slopedPairs.length / 100) / 10, angle },
    straightLength: Math.round(straightPairs.length / 100) / 10,
    rotatedBy,
    curved,
    roundStairs,
  };
}
