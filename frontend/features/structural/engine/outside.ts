// Inside and outside of a building, from its drawn outline.
//
// The layout asks of each grid cell whether it lies inside the building. Looking
// from the cell's centre for a wall in each of the four directions (layout.ts)
// says yes too easily: a strip in front of the façade with the entrance steps
// before it, or the corner cut off by a sloped wall, has "a wall" on every side.
// Measured against an office's own design of a mosque, that put 29 columns
// outside the walls.
//
// Here the drawing is laid on a fine raster and the outside is poured in from
// the border, as water: it stops at the walls. Doors and windows left open in
// the outer walls would let it in, so the walls are first thickened by a metre
// and a quarter (closing gaps up to two and a half), and the water's edge is
// then moved back as far. What it never reached is inside.
import type { Pt, Segment } from "./types";

/** gaps in the outline up to twice this are closed, mm */
const CLOSE = 1250;
const MAX_CELLS = 1_500_000;

export interface OutsideMap {
  /** the share (0…1) of a rectangle that lies inside the building */
  insideShare: (min: Pt, max: Pt) => number;
  /** is this point inside the building? */
  inside: (p: Pt) => boolean;
  /** the share of the whole raster that is inside: near zero when the outline leaks */
  share: number;
}

const CACHE = new WeakMap<Segment[], OutsideMap | null>();

/** The inside of the outline drawn by these lines, or null when there is nothing to pour round. */
export function outsideMap(edges: Segment[]): OutsideMap | null {
  const known = CACHE.get(edges);
  if (known !== undefined) return known;
  const made = build(edges);
  CACHE.set(edges, made);
  return made;
}

function build(edges: Segment[]): OutsideMap | null {
  if (edges.length < 4) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of edges) for (const p of [s.a, s.b]) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  if (!(x1 > x0) || !(y1 > y0)) return null;
  // a cell of 20 cm, coarser for a very large drawing
  let cell = 200;
  const pad = CLOSE + 3 * cell;
  while (((x1 - x0 + 2 * pad) / cell) * ((y1 - y0 + 2 * pad) / cell) > MAX_CELLS) cell *= 1.5;
  const ox = x0 - pad, oy = y0 - pad;
  const W = Math.ceil((x1 - x0 + 2 * pad) / cell) + 1, H = Math.ceil((y1 - y0 + 2 * pad) / cell) + 1;
  const N = W * H;
  // 1. the outline on the raster
  const wall = new Uint8Array(N);
  for (const s of edges) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y), steps = Math.max(1, Math.ceil(len / (cell / 2)));
    for (let k = 0; k <= steps; k++) {
      const x = s.a.x + ((s.b.x - s.a.x) * k) / steps, y = s.a.y + ((s.b.y - s.a.y) * k) / steps;
      wall[Math.floor((y - oy) / cell) * W + Math.floor((x - ox) / cell)] = 1;
    }
  }
  // cells within `reach` steps of the marked ones (a diamond: close enough to a circle for closing gaps)
  const grow = (from: Uint8Array, reach: number): Uint8Array => {
    const dist = new Int16Array(N).fill(-1);
    let queue: number[] = [];
    for (let i = 0; i < N; i++) if (from[i]) { dist[i] = 0; queue.push(i); }
    for (let d = 1; d <= reach && queue.length; d++) {
      const next: number[] = [];
      for (const i of queue) {
        const x = i % W;
        for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
          if (j < 0 || j >= N || dist[j] >= 0) continue;
          dist[j] = d;
          next.push(j);
        }
      }
      queue = next;
    }
    const out = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (dist[i] >= 0) out[i] = 1;
    return out;
  };
  const reach = Math.max(1, Math.round(CLOSE / cell));
  // 2. the outline thickened, and the outside poured in from the border
  const thick = grow(wall, reach);
  const wet = new Uint8Array(N);
  const stack: number[] = [0];
  wet[0] = 1; // the corner lies in the padding: always outside
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
      if (j < 0 || j >= N || wet[j] || thick[j]) continue;
      wet[j] = 1;
      stack.push(j);
    }
  }
  // 3. the water's edge moved back onto the outline
  const out = grow(wet, reach);
  let insideCells = 0;
  for (let i = 0; i < N; i++) if (!out[i]) insideCells++;
  const at = (x: number, y: number) => {
    const cx = Math.floor((x - ox) / cell), cy = Math.floor((y - oy) / cell);
    return cx < 0 || cy < 0 || cx >= W || cy >= H ? 1 : out[cy * W + cx];
  };
  return {
    share: insideCells / N,
    inside: (p) => !at(p.x, p.y),
    insideShare: (min, max) => {
      const cx0 = Math.floor((min.x - ox) / cell), cx1 = Math.floor((max.x - ox) / cell), cy0 = Math.floor((min.y - oy) / cell), cy1 = Math.floor((max.y - oy) / cell);
      let all = 0, dry = 0;
      for (let cy = cy0; cy <= cy1; cy++)
        for (let cx = cx0; cx <= cx1; cx++) {
          all++;
          if (cx >= 0 && cy >= 0 && cx < W && cy < H && !out[cy * W + cx]) dry++;
        }
      return all ? dry / all : 0;
    },
  };
}
