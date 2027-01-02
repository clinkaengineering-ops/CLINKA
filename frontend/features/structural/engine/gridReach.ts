// Rooms that stand out past the last line of the architect's columns (RD-13).
//
// With four drawn columns or more the grid is the columns' own lines, and a floor beyond the last of them had no cell: no
// slab, no beam, and the check that stops the design was all that said so (half the floor of one drawing). As far as a
// cantilever goes the slab is carried out from the outer beam (findProjections); farther than that the building needs a
// line of its own there, as it gets where no columns are drawn.
//
// A yard between two party walls is closed by walls too, and a fence goes all round. What tells rooms from them is a wall
// across: one that leaves the building somewhere between its two sides and reaches the outer wall. And that wall ends
// where it turns back: no farther out than the building goes, or into the outer wall of the rooms round the corner.
import type { Pt, Wall } from "./types";

/** the walls of one line of a façade, with its windows, doors and garage openings between them, mm */
const RUN_GAP = 7000;
/** the two are one line, mm */
const SAME = 150;
/** the part of a wall across that has to stand: its doors are openings in it */
const DRAWN = 0.5;
/** a wall this near to the building's side is that side, mm */
const SIDE = 900;

interface Outer { X: boolean; sign: 1 | -1; off: number; pos: number; a: number; b: number; turns: [boolean, boolean] }

/** the new outer line on each side of a grid whose rooms go on past it, mm; `least`: nearer than this it is a cantilever, `most`: farther than this one line is not enough */
export function linesBeyond(walls: Wall[], xs: number[], ys: number[], least: number, most: number): { x: number[]; y: number[] } {
  if (xs.length < 2 || ys.length < 2) return { x: [], y: [] };
  const all = [true, false].flatMap((X) => ([-1, 1] as const).flatMap((sign) => outerWalls(walls, X, sign, xs, ys, least, most)));
  const ends = (o: Outer) => [o.a, o.b].every((at, k) => {
    const other = o.X ? ys : xs, lo = other[0], hi = other[other.length - 1];
    if (at >= lo - 300 && at <= hi + 300) return o.turns[k];
    return all.some((q) => q.X !== o.X && q.sign === (at < lo ? -1 : 1) && Math.abs(q.pos - at) <= 600);
  });
  const good = all.filter(ends);
  const of = (X: boolean) => ([-1, 1] as const).flatMap((sign) => good.filter((o) => o.X === X && o.sign === sign).sort((p, q) => q.b - q.a - (p.b - p.a) || q.off - p.off).slice(0, 1).map((o) => o.pos));
  return { x: of(true), y: of(false) };
}

/** the walls outside one side of the grid that a wall across joins to the building */
function outerWalls(walls: Wall[], X: boolean, sign: 1 | -1, xs: number[], ys: number[], least: number, most: number): Outer[] {
  const lines = X ? xs : ys, other = X ? ys : xs, line = sign > 0 ? lines[lines.length - 1] : lines[0], lo = other[0], hi = other[other.length - 1];
  const over = (p: Pt) => ((X ? p.x : p.y) - line) * sign, along = (p: Pt) => (X ? p.y : p.x);
  const outer = walls.filter((w) => w.orientation === (X ? "V" : "H")).map((w) => ({ off: over(w.a), a: Math.min(along(w.a), along(w.b)), b: Math.max(along(w.a), along(w.b)) }))
    .filter((w) => w.off > least && w.off <= most).sort((p, q) => p.a - q.a);
  const runs: typeof outer = [];
  for (const w of outer) {
    const r = runs.find((q) => Math.abs(q.off - w.off) < SAME && w.a - q.b <= RUN_GAP);
    if (r) r.b = Math.max(r.b, w.b);
    else runs.push({ ...w });
  }
  const cross = walls.filter((w) => w.orientation === (X ? "H" : "V")).map((w) => ({ at: along(w.a), from: Math.min(over(w.a), over(w.b)), to: Math.max(over(w.a), over(w.b)) }));
  const joins = (r: { off: number; a: number; b: number }) => cross.some((c) => {
    if (c.to < r.off - 300 || c.at < Math.max(r.a - 300, lo + SIDE) || c.at > Math.min(r.b + 300, hi - SIDE)) return false;
    const own = cross.filter((q) => Math.abs(q.at - c.at) < SAME).map((q): [number, number] => [Math.max(0, q.from), Math.min(r.off, q.to)]).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
    let reach = 0, drawn = 0;
    for (const [a, b] of own) { drawn += Math.max(0, b - Math.max(a, reach)); reach = Math.max(reach, b); }
    return own.length > 0 && own[0][0] <= 400 && drawn >= DRAWN * r.off;
  });
  const turns = (r: { off: number }, at: number) => cross.some((c) => Math.abs(c.at - at) <= 300 && c.from < r.off - 300 && c.to >= r.off - 300 && c.to <= r.off + 300);
  return runs.filter((r) => r.b - r.a >= 1000 && joins(r)).map((r) => ({ X, sign, off: r.off, pos: Math.round(line + sign * r.off), a: r.a, b: r.b, turns: [turns(r, r.a), turns(r, r.b)] }));
}