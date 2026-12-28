// What the platform does NOT read on a plan — said to the engineer before the design.
//
// The layout is built on axes at right angles: walls within 3° of the drawing's
// X or Y. A wall drawn at an angle, a curved wall or a circular stair is not a
// wall to it. Rather than design the rest in silence, this counts them:
//  · sloped walls (two parallel lines 6–45 cm apart, more than 8° off the axes);
//  · curved walls (two concentric arcs 6–45 cm apart, radius ≥ 1.5 m);
//  · round stairs (treads fanning out of one centre — found by specialElements.ts, which leaves a hole for them);
// and tells when most of the plan is turned by one angle (a building set to a
// street or to the qibla), which the engineer can fix by rotating the drawing.
import { NOT_WALL } from "./walls";
import type { ParsedDrawing, Segment } from "./types";
import { findRoundStairs } from "./specialElements";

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
function pairs(lines: Line[], minOver = 300): { count: number; length: number; byAngle: Map<number, number>; pieces: OffAxisWall[] } {
  let count = 0, length = 0;
  const byAngle = new Map<number, number>();
  const pieces: OffAxisWall[] = [];
  const used = new Set<number>();
  const covered = new Float64Array(lines.length);
  const met = new Set<number>(); // pairs already taken, either way round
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
        if (j === i || used.has(j) || met.has(i < j ? i * lines.length + j : j * lines.length + i)) continue;
        const A = lines[i], B = lines[j];
        const gap = Math.abs(A.off - (B.s.a.x * A.nx + B.s.a.y * A.ny));
        if (gap < MIN_WALL || gap > MAX_WALL) continue;
        // B's extent along A's direction
        const ux = A.ny, uy = -A.nx; // A's own direction (its normal turned back)
        const b0 = B.s.a.x * ux + B.s.a.y * uy, b1 = B.s.b.x * ux + B.s.b.y * uy;
        const over = Math.min(A.hi, Math.max(b0, b1)) - Math.max(A.lo, Math.min(b0, b1));
        if (over < minOver) continue;
        met.add(i < j ? i * lines.length + j : j * lines.length + i);
        // A face is done with once most of it has found its other face. A long face whose other face is
        // drawn in pieces — broken at every window — stays, to pair with the next piece: marked used at its
        // first piece, a 13 m sloped wall of a mosque was read for its first 4 m only.
        if (over >= 0.8 * B.len) used.add(j);
        covered[i] += over;
        if (covered[i] >= 0.8 * A.len && A.len - covered[i] < 600) used.add(i); // (a long face with a metre and a half left still has a piece to pair)
        count++; length += over;
        byAngle.set(k, (byAngle.get(k) ?? 0) + over);
        {
          // the wall's centre line: the overlap, midway between the two faces
          const t0 = Math.max(A.lo, Math.min(b0, b1)), t1 = Math.min(A.hi, Math.max(b0, b1));
          const mid = (A.off + (B.s.a.x * A.nx + B.s.a.y * A.ny)) / 2;
          pieces.push({ a: { x: ux * t0 + A.nx * mid, y: uy * t0 + A.ny * mid }, b: { x: ux * t1 + A.nx * mid, y: uy * t1 + A.ny * mid }, thickness: gap });
        }
        if (used.has(i)) break;
      }
    }
  }
  return { count, length, byAngle, pieces };
}

/** every line that could be a wall's face, with its direction */
function wallLines(d: ParsedDrawing, minLen = 600): Line[] {
  const lines: Line[] = [];
  for (const s of d.segments) {
    if (s.layer.startsWith(NOT_WALL) || IGNORE_LAYER.test(s.layer)) continue;
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy);
    if (len < minLen) continue;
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
 * The short pieces of a sloped wall: between two windows, or from the last window to the corner. Alone they are too
 * short to be told from furniture and symbols (600 mm); ON THE LINE of a sloped wall already read, and within a window's
 * reach of it, they are that wall. (A mosque's side wall was read in three, its 24–35 cm pieces dropped.)
 */
function shortPieces(d: ParsedDrawing, read: OffAxisWall[]): OffAxisWall[] {
  if (!read.length) return [];
  const lines = read.filter((w) => !w.curved).map((w) => { const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1; return { w, L, ux: (w.b.x - w.a.x) / L, uy: (w.b.y - w.a.y) / L }; });
  /** how far along the wall's line p is, and how far off it */
  const on = (q: (typeof lines)[number], p: { x: number; y: number }) => ({ s: (p.x - q.w.a.x) * q.ux + (p.y - q.w.a.y) * q.uy, o: Math.abs((p.x - q.w.a.x) * -q.uy + (p.y - q.w.a.y) * q.ux) });
  const near = wallLines(d, 200).filter((l) => offBy(l) > READ_TOL && lines.some((q) => [l.s.a, l.s.b].every((p) => { const v = on(q, p); return v.o < MAX_WALL / 2 + 80 && v.s > -SHORT_REACH && v.s < q.L + SHORT_REACH; })));
  // a solid piece has nothing drawn between its faces; a window has its frame and its glass
  const hollow = (p: OffAxisWall) => {
    const L = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) || 1, ux = (p.b.x - p.a.x) / L, uy = (p.b.y - p.a.y) / L;
    return d.segments.some((s) => {
      const l = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
      if (l < 100 || Math.abs((s.b.x - s.a.x) * uy - (s.b.y - s.a.y) * ux) / l > 0.05) return false;
      const o = (q: { x: number; y: number }) => Math.abs((q.x - p.a.x) * -uy + (q.y - p.a.y) * ux), t = (q: { x: number; y: number }) => (q.x - p.a.x) * ux + (q.y - p.a.y) * uy;
      return Math.max(o(s.a), o(s.b)) < p.thickness / 2 - 20 && Math.min(L, Math.max(t(s.a), t(s.b))) - Math.max(0, Math.min(t(s.a), t(s.b))) > 100;
    });
  };
  return pairs(near, 150).pieces.filter((p) => {
    // (a longer pair was seen by the first reading, and left out as a pattern)
    if (Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) >= 700 || hollow(p)) return false;
    const mid = { x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2 };
    const at = lines.map((q) => ({ q, v: on(q, mid) }));
    // on the line of one, as thick as it or thicker (a thinner pair on a wall's line is a window's frame: a Saudi
    // mosque's windows came in as 50 m of wall), and not a stretch already read
    return at.some(({ q, v }) => v.o <= 100 && p.thickness >= q.w.thickness - 40 && p.thickness <= q.w.thickness + 150) && !at.some(({ q, v }) => v.o <= 150 && v.s > -50 && v.s < q.L + 50);
  });
}
/** a short piece belongs to a sloped wall no farther from it than this along its line, mm: a window, or a door */
const SHORT_REACH = 3000;

/** the longest window one sloped wall runs over, mm */
const WINDOW = 6000;
/**
 * Two pieces of one sloped wall with a window drawn right across between them are one wall: the beam over the window runs
 * from the one to the other. Left apart, each got a beam of its own ending on nothing in the middle of the façade (P-225).
 */
function bridgeWindows(d: ParsedDrawing, out: OffAxisWall[]) {
  let lines: Line[] | null = null;
  for (let i = 0; i < out.length; i++) for (let j = 0; j < out.length; j++) {
    const p = out[i], q = out[j];
    if (i === j || !p || !q || p.curved || q.curved || Math.abs(p.thickness - q.thickness) > 40) continue;
    const L = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) || 1, ux = (p.b.x - p.a.x) / L, uy = (p.b.y - p.a.y) / L;
    const t = (v: { x: number; y: number }) => (v.x - p.a.x) * ux + (v.y - p.a.y) * uy, o = (v: { x: number; y: number }) => Math.abs((v.x - p.a.x) * -uy + (v.y - p.a.y) * ux);
    const [near, far] = t(q.a) < t(q.b) ? [q.a, q.b] : [q.b, q.a], gap = t(near) - L;
    if (o(q.a) > 100 || o(q.b) > 100 || gap < 600 || gap > WINDOW || Math.min(L, Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y)) < 500) continue;
    lines ??= wallLines(d, 200);
    // the lines of the window, within the wall's own thickness, from the one piece to the other
    // (each of them the window's own, no longer than the opening: a pattern's lines run on past it)
    const spans = lines.filter((l) => [l.s.a, l.s.b].every((v) => o(v) <= p.thickness / 2 + 60 && t(v) >= L - 250 && t(v) <= L + gap + 250)).map((l): [number, number] => { const a = t(l.s.a), b = t(l.s.b); return [Math.max(L, Math.min(a, b)), Math.min(L + gap, Math.max(a, b))]; }).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
    let drawn = 0, at = L;
    for (const [a, b] of spans) { drawn += Math.max(0, b - Math.max(a, at)); at = Math.max(at, b); }
    if (drawn < 0.8 * gap || spans.filter(([a, b]) => b - a >= 0.4 * gap).length < 2) continue;
    out[i] = { ...p, b: far };
    out.splice(j, 1);
    i = -1;
    break;
  }
}

/**
 * The walls the grid does not hold — sloped ones (more than 3° off the axes, where
 * walls.ts stops reading) and curved ones cut into short chords — as centre lines
 * with a thickness. The layout puts their weight on the slab they stand on.
 */
export function offAxisWalls(d: ParsedDrawing): OffAxisWall[] {
  const out = pairs(dropPatterns(wallLines(d).filter((l) => offBy(l) > READ_TOL))).pieces;
  // again from what that adds: the next piece along may be a window farther on
  for (let k = 0; k < 3; k++) { const more = shortPieces(d, out); if (!more.length) break; out.push(...more); }
  bridgeWindows(d, out);
  for (const a of curvedPairs(d)) {
    const steps = Math.max(2, Math.ceil(a.sweep / 10));
    const at = (k: number) => { const g = ((a.start + (a.sweep * k) / steps) * Math.PI) / 180; return { x: a.c.x + a.r * Math.cos(g), y: a.c.y + a.r * Math.sin(g) }; };
    for (let k = 0; k < steps; k++) out.push({ a: at(k), b: at(k + 1), thickness: a.thickness, curved: true });
  }
  return out;
}

/** a glazed façade weighs on its beam no more than a wall this thick, mm */
const GLAZED = 120;
/**
 * A sloped façade that is glass from column to column: no wall is drawn along it, only the window's many lines, which
 * read as a pattern. The corner behind it was then floor, held by nothing (P-225). It is told by three things together:
 * two of the architect's columns with a sloped line between them, lines drawn along nearly all of it, and nothing — no
 * wall, no column — in the corner it cuts off.
 */
export function glazedFacades(d: ParsedDrawing, columns: { x: number; y: number }[], walls: { a: { x: number; y: number }; b: { x: number; y: number } }[], known: OffAxisWall[]): OffAxisWall[] {
  if (columns.length < 4) return [];
  const far = (p: { x: number; y: number }, w: { a: { x: number; y: number }; b: { x: number; y: number } }) => {
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / l2));
    return Math.hypot(p.x - w.a.x - t * dx, p.y - w.a.y - t * dy);
  };
  const x0 = Math.min(...columns.map((c) => c.x)), x1 = Math.max(...columns.map((c) => c.x)), y0 = Math.min(...columns.map((c) => c.y)), y1 = Math.max(...columns.map((c) => c.y));
  const out: OffAxisWall[] = [];
  let lines: Line[] | null = null;
  for (let i = 0; i < columns.length; i++) for (let j = i + 1; j < columns.length; j++) {
    const a = columns[i], b = columns[j], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
    if (L < 3000 || L > 10000 || Math.min(Math.abs(dx), Math.abs(dy)) < 1500) continue;
    // the corner of the building it cuts off, and nothing there
    const corner = [{ x: a.x, y: b.y }, { x: b.x, y: a.y }].find((p) => Math.min(Math.abs(p.x - x0), Math.abs(p.x - x1)) <= 300 && Math.min(Math.abs(p.y - y0), Math.abs(p.y - y1)) <= 300);
    if (!corner || walls.some((w) => far(corner, w) < 1000) || columns.some((c) => Math.hypot(c.x - corner.x, c.y - corner.y) < 1000)) continue;
    const ux = dx / L, uy = dy / L, along = (p: { x: number; y: number }) => (p.x - a.x) * ux + (p.y - a.y) * uy, off = (p: { x: number; y: number }) => Math.abs((p.x - a.x) * -uy + (p.y - a.y) * ux);
    // (a pier between two of its windows is no wall along it)
    if (known.filter((w) => off(w.a) < 700 && off(w.b) < 700).reduce((n, w) => n + Math.max(0, Math.min(L, Math.max(along(w.a), along(w.b))) - Math.max(0, Math.min(along(w.a), along(w.b)))), 0) >= 0.3 * L) continue;
    lines ??= wallLines(d, 300).filter((l) => offBy(l) > READ_TOL);
    const beside = lines.filter((l) => off(l.s.a) <= 500 && off(l.s.b) <= 500);
    const spans = beside.map((l): [number, number] => { const p = along(l.s.a), q = along(l.s.b); return [Math.max(0, Math.min(p, q)), Math.min(L, Math.max(p, q))]; }).filter(([p, q]) => q > p).sort((p, q) => p[0] - q[0]);
    let drawn = 0, at = 0;
    for (const [p, q] of spans) { drawn += Math.max(0, q - Math.max(p, at)); at = Math.max(at, q); }
    if (beside.length >= 4 && drawn >= 0.7 * L) out.push({ a: { ...a }, b: { ...b }, thickness: GLAZED });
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

  // round stairs: treads fanning out of one centre, half a turn or more (specialElements.ts)
  const roundStairs = findRoundStairs(d).length;

  return {
    sloped: { count: slopedPairs.count, length: Math.round(slopedPairs.length / 100) / 10, angle },
    straightLength: Math.round(straightPairs.length / 100) / 10,
    rotatedBy,
    curved,
    roundStairs,
  };
}
