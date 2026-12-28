// Where the typical floor's columns land on the ground floor plan.
//
// The ground floor is where columns cause trouble: shops and entrances take
// the walls away, and a column that hides in a wall upstairs can stand in the
// middle of a shop or a door downstairs. Engineers lay the typical columns
// over the ground plan and check each one; the platform does the same:
//
//   1. put the two plans on top of each other — columns run through the
//      floors, so the shift that makes the most of the architect's columns
//      meet is the right one (else the outlines are lined up);
//   2. for each column: on an architect's column, hidden in a wall, at a door,
//      in open space (shop / lobby), or outside the ground floor.
import { moveSymbols } from "./symbols";
import type { Layout, ParsedDrawing, Pt, Wall } from "./types";
import { findArchColumns } from "./archColumns";
import { detectDoors, detectWalls, distToWall, outlineEdges, type Door } from "./walls";
import { findFence, withoutFence, withoutFenceLayer } from "./fence";

export type GroundStatus = "column" | "wall" | "facade" | "door" | "space" | "outside";

export interface GroundColumnCheck {
  id: string;
  /** where it is, in the typical floor's coordinates, mm */
  at: Pt;
  status: GroundStatus;
}

export interface GroundCheck {
  /** shift that puts the ground plan on the typical one, mm */
  dx: number;
  dy: number;
  /** how the plans were lined up, and how many architect's columns met */
  method: "columns" | "outline";
  matched: number;
  columns: GroundColumnCheck[];
  /** the ground plan moved onto the typical floor (for drawing) */
  drawing: ParsedDrawing;
  walls: Wall[];
  /** the columns drawn on this floor, moved onto the design floor */
  drawn?: Pt[];
  /** the plot's fence, read from its shape: none of the walls */
  fence?: Wall[];
}

const MEET = 350; // mm: an architect's column this close is the same column
/** a column this far past all the columns drawn on a floor is beyond it, mm */
const BEYOND = 600;
const BIN = 100; // mm: shifts voted in bins of this size

export function shiftDrawing(d: ParsedDrawing, dx: number, dy: number): ParsedDrawing {
  const s = (p: Pt) => ({ x: p.x + dx, y: p.y + dy });
  return {
    ...d,
    segments: d.segments.map((g) => ({ ...g, a: s(g.a), b: s(g.b) })),
    arcs: d.arcs.map((a) => ({ ...a, c: s(a.c) })),
    texts: d.texts.map((t) => ({ ...t, at: s(t.at) })),
    fills: d.fills?.map((f) => ({ ...f, pts: f.pts.map(s) })),
    ...(d.dims ? { dims: d.dims.map((m) => ({ ...m, a: s(m.a), b: s(m.b) })) } : {}),
    ...(d.symbols ? { symbols: moveSymbols(d.symbols, s) } : {}),
    bounds: { min: s(d.bounds.min), max: s(d.bounds.max) },
  };
}

function wallsBox(walls: Wall[]) {
  const xs = walls.flatMap((w) => [w.a.x, w.b.x]), ys = walls.flatMap((w) => [w.a.y, w.b.y]);
  return { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
}

/** The shift that makes the most columns of the two floors meet. */
export function alignByColumns(upper: Pt[], lower: Pt[]): { dx: number; dy: number; matched: number } | null {
  if (upper.length < 4 || lower.length < 4) return null;
  const votes = new Map<string, { n: number; sx: number; sy: number }>();
  for (const u of upper)
    for (const l of lower) {
      const dx = u.x - l.x, dy = u.y - l.y;
      const key = `${Math.round(dx / BIN)},${Math.round(dy / BIN)}`;
      const v = votes.get(key) ?? { n: 0, sx: 0, sy: 0 };
      v.n++;
      v.sx += dx;
      v.sy += dy;
      votes.set(key, v);
    }
  const best = [...votes.values()].sort((a, b) => b.n - a.n)[0];
  if (!best || best.n < 4) return null;
  const dx = best.sx / best.n, dy = best.sy / best.n;
  const matched = upper.filter((u) => lower.some((l) => Math.hypot(l.x + dx - u.x, l.y + dy - u.y) <= MEET)).length;
  return { dx, dy, matched };
}

/** Share of the typical floor's walls that meet a ground floor wall after the shift. */
function wallOverlap(typical: Wall[], ground: Wall[], dx: number, dy: number): number {
  if (!typical.length) return 0;
  const moved = ground.map((w) => ({ ...w, a: { x: w.a.x + dx, y: w.a.y + dy }, b: { x: w.b.x + dx, y: w.b.y + dy } }));
  let hit = 0;
  for (const w of typical) {
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    if (moved.some((g) => g.orientation === w.orientation && distToWall(mid, g) <= 200)) hit++;
  }
  return hit / typical.length;
}

/**
 * Shifts that put many wall lines of the lower plan on wall lines of the upper
 * one: every pair of vertical walls votes for the dx between them, every pair
 * of horizontal walls for the dy (longer walls count more). Floors of one
 * building share most of their wall lines even when their outlines differ
 * (an entrance, a set-back, a shop front), so the true shift gets the votes.
 */
export function alignByWallLines(upper: Wall[], lower: Wall[], take = 4): { dx: number; dy: number }[] {
  const len = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  const vote = (o: "H" | "V", pos: (w: Wall) => number) => {
    const a = upper.filter((w) => w.orientation === o && len(w) >= 800), b = lower.filter((w) => w.orientation === o && len(w) >= 800);
    const bins = new Map<number, { w: number; sum: number }>();
    for (const u of a)
      for (const l of b) {
        const d = pos(u) - pos(l), k = Math.round(d / BIN);
        const wt = Math.min(len(u), len(l));
        const v = bins.get(k) ?? { w: 0, sum: 0 };
        v.w += wt;
        v.sum += d * wt;
        bins.set(k, v);
      }
    // a true shift's votes spread over two neighbouring bins: count the pair
    const score = (k: number) => (bins.get(k)?.w ?? 0) + Math.max(bins.get(k - 1)?.w ?? 0, bins.get(k + 1)?.w ?? 0) / 2;
    return [...bins.keys()].sort((p, q) => score(q) - score(p)).slice(0, take).map((k) => bins.get(k)!.sum / bins.get(k)!.w);
  };
  const dxs = vote("V", (w) => w.a.x), dys = vote("H", (w) => w.a.y);
  const out: { dx: number; dy: number }[] = [];
  for (const dx of dxs) for (const dy of dys) out.push({ dx, dy });
  return out;
}

/** Below this share of matching walls the plans could not be lined up with confidence. */
const MIN_OVERLAP = 0.3;

/** The shift that lays the lower plan over the upper one by their walls; null when it cannot be told (`also`: shifts to try besides). */
export function alignOutlines(upper: Wall[], lower: Wall[], also: { dx: number; dy: number }[] = []): { dx: number; dy: number; score: number } | null {
  const a = wallsBox(upper), b = wallsBox(lower);
  const cands = [
    { dx: a.min.x - b.min.x, dy: a.min.y - b.min.y },
    { dx: a.max.x - b.max.x, dy: a.max.y - b.max.y },
    { dx: a.min.x - b.min.x, dy: a.max.y - b.max.y },
    { dx: a.max.x - b.max.x, dy: a.min.y - b.min.y },
    { dx: (a.min.x + a.max.x - b.min.x - b.max.x) / 2, dy: (a.min.y + a.max.y - b.min.y - b.max.y) / 2 },
    ...also,
    // and the shifts that put the most wall lines on each other
    ...alignByWallLines(upper, lower),
  ].map((c) => ({ ...c, score: wallOverlap(upper, lower, c.dx, c.dy) }));
  const best = cands.sort((p, q) => q.score - p.score)[0];
  return best.score < MIN_OVERLAP ? null : best; // cannot tell how the two plans sit: say so, do not guess
}

export function checkGroundFloor(ground: ParsedDrawing, layout: Layout, typicalWalls: Wall[]): GroundCheck | null {
  // the plot's fence is no wall of the floor: a column "standing in it" stood on nothing, and went up every storey
  const house = withoutFenceLayer(ground), gAll = detectWalls(house);
  const gCols0 = findArchColumns(ground).map((c) => c.at), gWalls0 = findFence(gAll, gCols0)?.walls ?? gAll;
  if (gWalls0.length < 3 || !layout.columns.length) return null;
  const upper = layout.columns.filter((c) => c.arch).map((c) => c.at);
  const byCols = alignByColumns(upper.length >= 4 ? upper : layout.columns.map((c) => c.at), gCols0);
  let dx: number, dy: number, method: GroundCheck["method"], matched: number;
  if (byCols && upper.length >= 4 && byCols.matched >= 4) {
    ({ dx, dy, matched } = byCols);
    method = "columns";
  } else {
    // no columns to go by: try lining up the outlines (each corner, the centre,
    // and the column vote) and keep the shift where most walls meet
    const best = alignOutlines(typicalWalls, gWalls0, byCols ? [{ dx: byCols.dx, dy: byCols.dy }] : []);
    if (!best) return null;
    ({ dx, dy } = best);
    method = "outline";
    matched = 0;
  }
  const drawing = shiftDrawing(ground, dx, dy);
  const bare = withoutFenceLayer(drawing), all = detectWalls(bare), plot = findFence(all, gCols0.map((p) => ({ x: p.x + dx, y: p.y + dy }))), walls = plot?.walls ?? all;
  const doors: Door[] = detectDoors(drawing);
  const gCols = gCols0.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  const edges = withoutFence(outlineEdges(bare), plot?.fence ?? []);
  const box = wallsBox(walls);
  // The architect draws this floor's columns, and nearly all of the building's are among them. One he does not draw here,
  // beyond all of those, does not stand here for a line that passes by it: the floor below runs on past this one.
  const knows = method === "columns" && upper.length >= 4 && matched >= 0.6 * upper.length;
  const beyond = (p: Pt) => knows && (["x", "y"] as const).some((k) => p[k] < Math.min(...gCols.map((c) => c[k])) - BEYOND || p[k] > Math.max(...gCols.map((c) => c[k])) + BEYOND);
  const columns = layout.columns.map((c): GroundColumnCheck => {
    const p = c.at;
    let status: GroundStatus;
    if (gCols.some((g) => Math.hypot(g.x - p.x, g.y - p.y) <= MEET)) status = "column";
    else if (walls.some((w) => distToWall(p, w) <= Math.max(150, w.thickness / 2 + 100))) status = "wall";
    else if (doors.some((d) => Math.hypot(d.c.x - p.x, d.c.y - p.y) <= d.r)) status = "door";
    // on the outline drawn as one line (shop fronts, glazing): it stands in the façade
    else if (edges.some((e) => distToWall(p, { ...e, thickness: 0, orientation: "H" } as Wall) <= 250) && !beyond(p)) status = "facade";
    else if (p.x >= box.min.x - 200 && p.x <= box.max.x + 200 && p.y >= box.min.y - 200 && p.y <= box.max.y + 200) status = "space";
    else status = "outside";
    return { id: c.id, at: p, status };
  });
  return { dx: Math.round(dx), dy: Math.round(dy), method, matched, columns, drawing, walls, drawn: gCols, ...(plot ? { fence: plot.fence } : {}) };
}
