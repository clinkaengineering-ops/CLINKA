// A building with axes in more than one direction.
//
// The layout stands on ONE pair of axes. A plan turned as a whole is turned
// back (level.ts). A building with a wing at another angle is a different
// matter: its main part is on the axes and the wing is not — the wing's walls
// were read as "sloped walls", given no axes, and loaded on slabs cut every way.
//
// Engineers lay such a building out block by block: each block on its own axes,
// with a joint or a designed connection where the blocks meet. This file finds
// the blocks; each is then an ordinary plan for the rest of the platform:
//
//   · a wing is a group of sloped walls that share one direction AND its
//     perpendicular (a single chamfer or a splayed bay has one direction only),
//     standing together, long enough to be a part of the building;
//   · its zone is the box round those walls, turned to their direction;
//   · the wing's own drawing is the plan turned by the wing's angle and cut to
//     the zone — its walls are then horizontal and vertical, and it carries the
//     angle it was turned by (as a plan levelled by level.ts does);
//   · the main block's drawing is the plan without what lies in the zones.
//
// What this does not do: it does not join the blocks into one structural
// model. Where they meet the engineer provides the joint or designs the
// connection, and the lateral system of each block is checked on its own. The
// platform says so wherever a block is designed.
import { symbolAt } from "./symbols";
import type { ParsedDrawing, Pt } from "./types";
import { offAxisWalls } from "./unread";
import { rotateDrawing } from "./level";
import { pointInPolygon } from "./polygon";
import { detectWalls } from "./walls";

export interface Wing {
  /** the wing's direction, degrees from the X axis (−45…45, never near 0) */
  angle: number;
  /** the box round its walls, in the plan's coordinates (four corners) */
  zone: Pt[];
  /** sloped walls in it, and their lengths along its direction and across it, m */
  walls: number;
  along: number;
  across: number;
  /** the zone's area, m² */
  area: number;
}

const ANGLE_TOL = 2; // degrees: walls this close in direction are one direction
const NEAR = 3500; // mm: walls this near each other stand together
const MIN_EACH = 4000; // mm of wall along the direction, and across it
const MIN_TOTAL = 12000;
const MIN_WALLS = 4;
const MIN_SIDE = 3000; // mm: the zone is a part of a building, not a bay
const PAD = 400;
const MIN_READ = 7; // walls read in the wing once it is turned: the proof that it is a part of a building
// (on 335 real floor plans, groups that read 6 walls or fewer were a diagonal bay, a stair, a hatch — not a wing)

function distSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The wings of a plan: parts of the building laid out in another direction than its axes. */
export function findWings(d: ParsedDrawing): Wing[] {
  if (d.leveledBy !== undefined) return []; // a block already turned onto its own axes
  const walls = offAxisWalls(d)
    .filter((w) => !w.curved)
    .map((w) => {
      const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      const deg = (((Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x) * 180) / Math.PI) % 180 + 180) % 180;
      const m = deg % 90;
      return { ...w, len, deg, dir: m <= 45 ? m : m - 90 }; // the direction of the pair of axes it belongs to
    })
    .filter((w) => w.len >= 600);
  const wings: Wing[] = [];
  const used = new Set<number>();
  // the direction with the most wall first
  const byDir = [...walls.keys()].sort((p, q) => walls[q].len - walls[p].len);
  for (const seed of byDir) {
    if (used.has(seed)) continue;
    // every wall of that direction (or its perpendicular), to a weighted mean
    let theta = walls[seed].dir;
    let same = [...walls.keys()].filter((k) => !used.has(k) && Math.abs(walls[k].dir - theta) <= ANGLE_TOL);
    const total = same.reduce((s, k) => s + walls[k].len, 0);
    theta = same.reduce((s, k) => s + walls[k].dir * walls[k].len, 0) / Math.max(1, total);
    same = [...walls.keys()].filter((k) => !used.has(k) && Math.abs(walls[k].dir - theta) <= ANGLE_TOL);
    // those standing together with the seed
    const group = new Set<number>([seed]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const k of same) {
        if (group.has(k)) continue;
        const near = [...group].some((g) => [walls[k].a, walls[k].b].some((p) => distSeg(p, walls[g].a, walls[g].b) <= NEAR) || [walls[g].a, walls[g].b].some((p) => distSeg(p, walls[k].a, walls[k].b) <= NEAR));
        if (near) { group.add(k); grew = true; }
      }
    }
    for (const k of group) used.add(k);
    const rad = (theta * Math.PI) / 180, ux = Math.cos(rad), uy = Math.sin(rad);
    let along = 0, across = 0, s0 = Infinity, s1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    for (const k of group) {
      const w = walls[k], off = Math.abs((((w.deg - theta) % 180) + 180) % 180);
      if (off <= ANGLE_TOL || off >= 180 - ANGLE_TOL) along += w.len; else across += w.len;
      for (const p of [w.a, w.b]) {
        const s = p.x * ux + p.y * uy, n = -p.x * uy + p.y * ux;
        s0 = Math.min(s0, s); s1 = Math.max(s1, s); n0 = Math.min(n0, n); n1 = Math.max(n1, n);
      }
    }
    if (group.size < MIN_WALLS || along < MIN_EACH || across < MIN_EACH || along + across < MIN_TOTAL) continue;
    if (s1 - s0 < MIN_SIDE || n1 - n0 < MIN_SIDE || Math.abs(theta) < 5) continue;
    s0 -= PAD; s1 += PAD; n0 -= PAD; n1 += PAD;
    const at = (s: number, n: number): Pt => ({ x: s * ux - n * uy, y: s * uy + n * ux });
    const wing: Wing = {
      angle: Math.round(theta * 10) / 10,
      zone: [at(s0, n0), at(s1, n0), at(s1, n1), at(s0, n1)],
      walls: group.size, along: Math.round(along / 100) / 10, across: Math.round(across / 100) / 10,
      area: Math.round(((s1 - s0) * (n1 - n0)) / 1e4) / 100,
    };
    // the proof: turned by its angle, it reads as walls
    let read = 0;
    try { read = detectWalls(wingDrawing(d, wing)).length; } catch { read = 0; }
    if (read >= MIN_READ) wings.push(wing);
  }
  return wings.sort((p, q) => q.area - p.area);
}

/**
 * The wing as a plan of its own: the drawing turned by the wing's angle (its walls become horizontal and
 * vertical) and cut to the wing's zone. It carries `leveledBy`, so its sheets say by how much it was turned.
 */
export function wingDrawing(d: ParsedDrawing, wing: Wing): ParsedDrawing {
  const turned = rotateDrawing(d, wing.angle);
  // the zone, turned the same way (about the middle of the plan's bounds, as rotateDrawing turns)
  const c = Math.cos((-wing.angle * Math.PI) / 180), s = Math.sin((-wing.angle * Math.PI) / 180);
  const ox = (d.bounds.min.x + d.bounds.max.x) / 2, oy = (d.bounds.min.y + d.bounds.max.y) / 2;
  const z = wing.zone.map((p) => ({ x: ox + (p.x - ox) * c - (p.y - oy) * s, y: oy + (p.x - ox) * s + (p.y - oy) * c }));
  const min = { x: Math.min(...z.map((p) => p.x)) - 200, y: Math.min(...z.map((p) => p.y)) - 200 };
  const max = { x: Math.max(...z.map((p) => p.x)) + 200, y: Math.max(...z.map((p) => p.y)) + 200 };
  const inside = (p: Pt) => p.x >= min.x && p.x <= max.x && p.y >= min.y && p.y <= max.y;
  return {
    ...turned,
    segments: turned.segments.filter((g) => inside(g.a) && inside(g.b)),
    arcs: turned.arcs.filter((a) => inside(a.c)),
    texts: turned.texts.filter((t) => inside(t.at)),
    fills: turned.fills?.filter((f) => f.pts.every(inside)),
    ...(turned.dims ? { dims: turned.dims.filter((m) => inside(m.a) && inside(m.b)) } : {}),
    ...(turned.symbols ? { symbols: turned.symbols.filter((m) => inside(symbolAt(m))) } : {}),
    bounds: { min, max },
  };
}

/** The main block: the plan without what lies in the wings' zones. */
export function withoutWings(d: ParsedDrawing, wings: Wing[]): ParsedDrawing {
  if (!wings.length) return d;
  const inWing = (p: Pt) => wings.some((w) => pointInPolygon(p, w.zone));
  return {
    ...d,
    segments: d.segments.filter((g) => !inWing({ x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 })),
    arcs: d.arcs.filter((a) => !inWing(a.c)),
    texts: d.texts.filter((t) => !inWing(t.at)),
    fills: d.fills?.filter((f) => !f.pts.every(inWing)),
    ...(d.dims ? { dims: d.dims.filter((m) => !(inWing(m.a) && inWing(m.b))) } : {}),
    ...(d.symbols ? { symbols: d.symbols.filter((m) => !inWing(symbolAt(m))) } : {}),
  };
}
