// A pocket balcony in the corner of the upper floors, over a ground floor that is whole there (P-144).
//
// The upper floors step back in the building's corner: a yard open to the sky, and behind it a small balcony between
// the yard's wall and the façade. The building's axes are the ground floor's, so the corner was taken as one whole
// panel with a hole cut in it: a column and two beams stood round the yard on every floor, where the plan shows
// nothing, and the balcony was lost in the panel.
//
// As drawn: the corner column ends under the first upper floor. The yard's side wall gets an axis of its own, and a
// column there holds the floors' corner. It goes down to the foundations where the ground floor's front wall stands
// under it (P-153), as an engineer places it; over a door or another gap of that wall it starts on the front beam — a
// transfer beam, sized as every one is (transferBeams.ts). The balcony is a slab carried from the beam on that wall's line.
//
// Only where the platform placed the columns itself. Take that column away in the editor and the corner is whole again.
import type { ArchColumn } from "./archColumns";
import { CANTILEVER } from "./codes/active";
import type { Cantilever } from "./cantilevers";
import { cornerYards, yardNames, type CornerYard } from "./planFit";
import type { Column, Layout, ParsedDrawing, Pt, Wall } from "./types";
import type { Door } from "./walls";

export interface PocketCorner {
  /** the building's corner on its axes: the column there ends under the first upper floor */
  corner: Pt;
  /** where the column of the floors' corner stands, on the line of the yard's side wall */
  at: Pt;
  /** the ground floor's wall is under that column: it goes down to the foundations, and no transfer beam is needed */
  down?: true;
  /** the balcony's slab, from that line to the façade */
  min: Pt;
  max: Pt;
  side: Cantilever["side"];
  /** thickness of the wall on its outer side, mm */
  wall: number;
}

/** mm: the balcony's reach from its beam, its length along it, and the least left to the next column of the row */
/** mm: the ground floor's wall runs this far on each side of the column: it stands in no door */
const IN_WALL = 300;
const REACH = { min: 700, max: 1500 }, LENGTH = { min: 600, max: 2500 }, TO_NEXT = 1000;
/** a column on a beam under more storeys than this is not proposed: the engineer's decision */
export const MAX_STOREYS_ON_BEAM = 6;

const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) < 5;

/** The pockets of an upper floor, laid out on the building's axes; `design`: the ground floor, whole in that corner, and `under` what is drawn on it. */
export function pocketCorners(design: Layout, upper: Layout, walls: Wall[], drawing: Pick<ParsedDrawing, "segments"> & Partial<Pick<ParsedDrawing, "texts">>, under: { walls: Wall[]; doors: Door[] }): PocketCorner[] {
  const out: PocketCorner[] = [];
  for (const y of cornerYards(upper, walls, drawing.segments, [], yardNames({ texts: drawing.texts ?? [] }))) {
    if (!wholeBelow(design, y.hole)) continue;
    const p = pocketAlong(design, walls, y, "X") ?? pocketAlong(design, walls, y, "Y");
    if (p) out.push(wallUnder(p, under) ? { ...p, down: true } : p);
  }
  return out;
}

/** the ground floor's front wall runs on both sides of the column's place, and no door is there */
function wallUnder(p: PocketCorner, under: { walls: Wall[]; doors: Door[] }): boolean {
  const X = p.side.endsWith("X"), u = (q: Pt) => (X ? q.x : q.y), v = (q: Pt) => (X ? q.y : q.x), s = u(p.at);
  const row = under.walls.filter((w) => w.orientation === (X ? "H" : "V") && Math.abs(v(w.a) - v(p.at)) <= 250);
  const covered = (k: number) => row.some((w) => Math.min(u(w.a), u(w.b)) <= k && Math.max(u(w.a), u(w.b)) >= k);
  if (![-IN_WALL, -IN_WALL / 2, 0, IN_WALL / 2, IN_WALL].every((k) => covered(s + k))) return false;
  return !under.doors.some((d) => Math.abs(v(d.c) - v(p.at)) <= 400 && Math.abs(u(d.c) - s) < d.r + IN_WALL);
}

/** the floor below has a slab over all of this place: enclosed there, and no opening of its own */
export function wholeBelow(design: Layout, o: { at: Pt; w: number; h: number }): boolean {
  const xs = design.grid.x.map((g) => g.pos), ys = design.grid.y.map((g) => g.pos);
  const i = xs.findIndex((x, k) => o.at.x >= x && o.at.x < xs[k + 1]), j = ys.findIndex((v, k) => o.at.y >= v && o.at.y < ys[k + 1]);
  return !!design.inside[i]?.[j] && !(design.openings ?? []).some((q) => Math.abs(q.at.x - o.at.x) < (q.w + o.w) / 2 && Math.abs(q.at.y - o.at.y) < (q.h + o.h) / 2);
}

/** `row`: the way the façade runs whose beam takes the column */
function pocketAlong(design: Layout, walls: Wall[], yard: CornerYard, row: "X" | "Y"): PocketCorner | null {
  const X = row === "X", { i, j } = yard;
  const xs = design.grid.x.map((g) => g.pos), ys = design.grid.y.map((g) => g.pos);
  const own = design.columns.find((c) => c.xi === i && c.yi === j);
  /** the nearest column on the corner's axis along X or Y, into the building (an axis may cross with none) */
  const along = (d: "X" | "Y") => design.columns.filter((c) => (d === "X" ? c.yi === j && (c.xi - i) * yard.sx > 0 : c.xi === i && (c.yi - j) * yard.sy > 0))
    .sort((a, b) => Math.abs(a.xi - i) + Math.abs(a.yi - j) - Math.abs(b.xi - i) - Math.abs(b.yi - j))[0];
  const next = along(row), back = along(X ? "Y" : "X");
  if (!own || !next || !back) return null;
  // u: along the row, from the corner into the building; v: into its depth
  const u = (p: Pt) => (X ? (p.x - xs[i]) * yard.sx : (p.y - ys[j]) * yard.sy), v = (p: Pt) => (X ? (p.y - ys[j]) * yard.sy : (p.x - xs[i]) * yard.sx);
  const [side, front] = X ? [yard.v, yard.h] : [yard.h, yard.v];
  const reach = u(side.a), from = v(front.a), to = v(back.at);
  if (reach < REACH.min || reach > REACH.max || to - from < LENGTH.min || to - from > LENGTH.max || u(next.at) - reach < TO_NEXT) return null;
  // the side wall runs on past the yard, beside the balcony, and the façade's wall closes the balcony's outer side
  if (Math.max(v(side.a), v(side.b)) < from + LENGTH.min) return null;
  const outer = walls.filter((w) => w.orientation === side.orientation && Math.abs(u(w.a)) <= 200);
  const closed = outer.reduce((s, w) => s + Math.max(0, Math.min(Math.max(v(w.a), v(w.b)), to) - Math.max(Math.min(v(w.a), v(w.b)), from)), 0);
  if (closed < 0.5 * (to - from)) return null;
  const point = (a: number, b: number): Pt => (X ? { x: xs[i] + a * yard.sx, y: ys[j] + b * yard.sy } : { x: xs[i] + b * yard.sx, y: ys[j] + a * yard.sy });
  const p = point(0, from), q = point(reach, to);
  return {
    corner: own.at, at: point(reach, 0),
    min: { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, max: { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) },
    side: X ? (yard.sx > 0 ? "-X" : "+X") : yard.sy > 0 ? "-Y" : "+Y",
    wall: Math.max(...outer.map((w) => w.thickness)),
  };
}

/** The proposal's options with the pockets' columns, each on an axis that is there for it only (guestAxes.ts). */
export function withPockets<T extends { archColumns?: ArchColumn[] }>(opts: T, l: Layout, pockets: PocketCorner[]): T {
  if (!pockets.length || !opts.archColumns) return opts;
  const add = (lines: number[], at: number[]) => {
    const more = [...new Set(at)].filter((p) => !lines.some((q) => Math.abs(q - p) < 300));
    return { lines: [...lines, ...more].sort((a, b) => a - b), more };
  };
  const x = add(l.grid.x.map((g) => g.pos), pockets.map((p) => p.at.x)), y = add(l.grid.y.map((g) => g.pos), pockets.map((p) => p.at.y));
  return { ...opts, archColumns: [...opts.archColumns, ...pockets.map((p) => ({ at: p.at, w: p.side.endsWith("X") ? 250 : 500, h: p.side.endsWith("X") ? 500 : 250 }))], gridX: x.lines, gridY: y.lines, guests: { x: x.more, y: y.more }, pockets };
}

/** The options without the pockets where the axes saved with the engineer's edits have no place for their columns. */
export function pocketsOnAxes<T extends { archColumns?: ArchColumn[]; pockets?: PocketCorner[] }>(opts: T, x: number[], y: number[]): T {
  const on = (lines: number[], v: number) => lines.some((q) => Math.abs(q - v) < 300);
  if (!opts.pockets?.length || opts.pockets.every((p) => on(x, p.at.x) && on(y, p.at.y))) return opts;
  const of = new Set(opts.pockets.map((p) => p.at));
  return { ...opts, archColumns: opts.archColumns?.filter((c) => !of.has(c.at)), guests: undefined, pockets: undefined };
}

/** The pockets that stand: their column and the building's corner column are both there (the engineer may have taken one away). */
export function standingPockets(l: Pick<Layout, "columns" | "pockets">): (PocketCorner & { column: Column; ends: Column })[] {
  return (l.pockets ?? []).flatMap((p) => {
    const column = l.columns.find((c) => near(c.at, p.at)), ends = l.columns.find((c) => near(c.at, p.corner));
    return column && ends ? [{ ...p, column, ends }] : [];
  });
}

/** the grid cells between the façade and the yard's side wall, as deep as the first bay: no panel of the upper floors */
export function pocketCells(l: Layout): boolean[][] | null {
  const ps = standingPockets(l);
  if (!ps.length) return null;
  const mid = (g: { pos: number }[], k: number) => (g[k].pos + g[k + 1].pos) / 2;
  return l.inside.map((r, i) => r.map((_, j) => ps.some((p) => {
    const x = mid(l.grid.x, i), y = mid(l.grid.y, j), xs = [p.corner.x, p.min.x, p.max.x], ys = [p.corner.y, p.min.y, p.max.y];
    return x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys);
  })));
}

/** The pockets' balconies on a floor laid out without those cells. */
export function pocketBalconies(design: Layout, floor: Layout, storey: number): Cantilever[] {
  return standingPockets(design).flatMap((p) => {
    const X = p.side.endsWith("X"), mid = X ? (p.min.y + p.max.y) / 2 : (p.min.x + p.max.x) / 2;
    const beam = floor.beams.find((b) => b.axis === (X ? "Y" : "X") && Math.abs(X ? b.a.x - p.at.x : b.a.y - p.at.y) < 5
      && mid > Math.min(X ? b.a.y : b.a.x, X ? b.b.y : b.b.x) && mid < Math.max(X ? b.a.y : b.a.x, X ? b.b.y : b.b.x));
    if (!beam) return [];
    const projection = Math.round(X ? p.max.x - p.min.x : p.max.y - p.min.y);
    return projection > CANTILEVER.maxProjection ? [] : [{ id: "", beamId: beam.id, side: p.side, min: p.min, max: p.max, projection, length: Math.round(X ? p.max.y - p.min.y : p.max.x - p.min.x), projects: true, wall: { t: p.wall, h: storey } }];
  });
}
