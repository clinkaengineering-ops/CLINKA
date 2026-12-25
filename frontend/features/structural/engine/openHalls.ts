// A hall of a mezzanine open to the floor below, when its drawing does not cross it.
//
// A mezzanine is by its nature part of a storey: a gallery beside, or round, a hall whose floor is the ground floor.
// The architect usually crosses the void with an X, and then it is read (openings.ts). When the X is missing the plan
// shows an empty hall, and pouring a slab over it is the wrong thing to assume in silence: on a mosque it put a whole
// floor through the prayer hall. So on a sheet titled as a mezzanine the hall is found by its own lines — a rectangle
// of grid bays, larger than a well both ways, with walls or glazing along nearly all of its edge and nothing drawn
// across it — and taken as open. The page says so and the engineer corrects it with one click.
//
// Only a mezzanine: a large room of any other floor has a slab under it.
import { MAX_WELL, type Opening } from "./openings";
import type { Layout, Segment } from "./types";

/** the lines run along at least this share of a hall's edge */
const EDGE_CLOSED = 0.7;
/** two bays are one room when lines run along less than this share of the edge between them */
const EDGE_OPEN = 0.15;
/** mm: a line this near a grid line runs along it (a 25 cm wall, its two faces, the glazing in it) */
const ALONG = 260;

/** The hall of a mezzanine's plan taken as open to the floor below; null when none is found. `edges`: walls.ts outlineEdges. */
export function openHall(layout: Layout, edges: Segment[]): Opening | null {
  if ((layout.openings ?? []).some((o) => o.w > MAX_WELL && o.h > MAX_WELL)) return null; // crossed on the drawing
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const cell = (i: number, j: number) => !!layout.inside[i]?.[j];
  /** the share of a grid edge that lines run along */
  const covered = (vertical: boolean, at: number, lo: number, hi: number) => {
    const runs: [number, number][] = [];
    for (const s of edges) {
      const [p0, p1, q0, q1] = vertical ? [s.a.x, s.b.x, s.a.y, s.b.y] : [s.a.y, s.b.y, s.a.x, s.b.x];
      if (Math.abs(p0 - p1) > 5 || Math.abs(p0 - at) > ALONG) continue;
      const u = Math.max(lo, Math.min(q0, q1)), v = Math.min(hi, Math.max(q0, q1));
      if (v > u) runs.push([u, v]);
    }
    runs.sort((a, b) => a[0] - b[0]);
    let sum = 0, end = lo;
    for (const [u, v] of runs) if (v > end) { sum += v - Math.max(u, end); end = v; }
    return sum / (hi - lo);
  };
  // the bays joined wherever nothing runs between them
  const room = new Map<string, number>();
  let n = 0;
  const rooms: [number, number][][] = [];
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) {
      if (!cell(i, j) || room.has(`${i},${j}`)) continue;
      const list: [number, number][] = [], todo: [number, number][] = [[i, j]];
      room.set(`${i},${j}`, n);
      while (todo.length) {
        const [a, b] = todo.pop()!;
        list.push([a, b]);
        const next: [number, number, number][] = [
          [a + 1, b, covered(true, xs[a + 1], ys[b], ys[b + 1])], [a - 1, b, covered(true, xs[a], ys[b], ys[b + 1])],
          [a, b + 1, covered(false, ys[b + 1], xs[a], xs[a + 1])], [a, b - 1, covered(false, ys[b], xs[a], xs[a + 1])],
        ];
        for (const [c, d, k] of next) if (cell(c, d) && k < EDGE_OPEN && !room.has(`${c},${d}`)) { room.set(`${c},${d}`, n); todo.push([c, d]); }
      }
      rooms.push(list); n++;
    }
  let best: Opening | null = null;
  for (const list of rooms) {
    const x0 = Math.min(...list.map((c) => c[0])), x1 = Math.max(...list.map((c) => c[0])) + 1, y0 = Math.min(...list.map((c) => c[1])), y1 = Math.max(...list.map((c) => c[1])) + 1;
    if (list.length !== (x1 - x0) * (y1 - y0)) continue; // a rectangle
    const w = xs[x1] - xs[x0], h = ys[y1] - ys[y0];
    if (w <= MAX_WELL || h <= MAX_WELL) continue;
    // a mezzanine that is one hall has no gallery: something of the floor must be left
    if (list.length === [...room.keys()].length) continue;
    const closed = (covered(true, xs[x0], ys[y0], ys[y1]) * h + covered(true, xs[x1], ys[y0], ys[y1]) * h + covered(false, ys[y0], xs[x0], xs[x1]) * w + covered(false, ys[y1], xs[x0], xs[x1]) * w) / (2 * (w + h));
    if (closed < EDGE_CLOSED) continue;
    if (!best || w * h > best.w * best.h) best = { at: { x: (xs[x0] + xs[x1]) / 2, y: (ys[y0] + ys[y1]) / 2 }, w, h };
  }
  return best;
}