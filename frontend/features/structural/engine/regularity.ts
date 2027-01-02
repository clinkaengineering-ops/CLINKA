// Is the building regular? ECP 201-2011 allows the simplified (equivalent static) method only for a building that meets
// both lists: in plan (8-6-3-2, pp. 129-130) and in elevation (8-6-3-3, pp. 130-131); p. 136, 8-7-3-2-1. Nothing asked it,
// and the report said "within the equivalent static method" of stepped buildings, open ground storeys and L-shapes (AN-04).
//
// What is checked here, storey by storey:
//   plan       a part set back from the floor's outline not over 5 % of the floor; length / width not over 4
//              (the distance between the centres of mass and stiffness, 15 %, is lateral.ts's own check)
//   elevation  the columns go down to the foundation; a storey's sideways stiffness not under 75 % of the one before it;
//              its mass within 50 % of the one before it; the set-backs' sizes
// Not checked: the floor's own stiffness in its plane, and the symmetry of masses and stiffness beyond that 15 %. A single
// set-back low in the building (p. 130, 3-b) is allowed by the code with a check of its own that is not made here: it is
// reported like the others.
import { concreteE } from "./codes/active";
import { pointInPolygon } from "./polygon";
import type { Layout, Pt } from "./types";

/** ECP 201-2011, 8-6-3-2 and 8-6-3-3 */
export const REGULAR = { setBackArea: 0.05, aspect: 4, stiffness: 0.75, mass: 0.5, setBackEven: 0.2, setBackUneven: 0.1, setBackUnevenAll: 0.3 };

export type Irregularity = "plan-shape" | "plan-long" | "planted" | "soft-storey" | "mass-jump" | "set-back";

const rect = (min: Pt, max: Pt): Pt[] => [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }];

/** the floor's pieces: its slabs, and the wells, stairs and shafts in it (a hole in a floor is not a set-back of its outline) */
function pieces(l: Layout): Pt[][] {
  const xs = l.grid.x.map((g) => g.pos), ys = l.grid.y.map((g) => g.pos), out: Pt[][] = [];
  for (const p of l.slabs) if (p.poly || !p.irregular) out.push(p.poly ?? rect(p.min, p.max));
  if (l.slabs.some((p) => p.irregular && !p.poly))
    for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) if (l.inside[i]?.[j]) out.push(rect({ x: xs[i], y: ys[j] }, { x: xs[i + 1], y: ys[j + 1] }));
  for (const o of l.openings ?? []) out.push(rect({ x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 }, { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 }));
  for (const s of l.stairs ?? []) out.push(rect(s.min, s.max));
  for (const c of l.cores ?? []) out.push(rect(c.min, c.max));
  return out;
}

/** the outline drawn tight round the points, corner to corner */
function hull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: Pt[]) => {
    const h: Pt[] = [];
    for (const q of list) {
      while (h.length > 1) { const a = h[h.length - 2], b = h[h.length - 1]; if ((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) > 0) break; h.pop(); }
      h.push(q);
    }
    return h.slice(0, -1);
  };
  return [...half(p), ...half(p.reverse())];
}

/** the largest part set back from the floor's outline ÷ the floor's area (a hole inside the floor is not one) */
export function largestSetBack(l: Layout): number {
  const parts = pieces(l);
  if (!l.slabs.length) return 0;
  const all = parts.flat(), round = hull(all), x0 = Math.min(...all.map((q) => q.x)), x1 = Math.max(...all.map((q) => q.x)), y0 = Math.min(...all.map((q) => q.y)), y1 = Math.max(...all.map((q) => q.y));
  const step = Math.max(200, Math.max(x1 - x0, y1 - y0) / 120), nx = Math.ceil((x1 - x0) / step), ny = Math.ceil((y1 - y0) / step);
  // 0: outside the tight outline; 1: floor; 2: set back (or a hole)
  const kind = new Uint8Array(nx * ny);
  let floor = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const q = { x: x0 + (i + 0.5) * step, y: y0 + (j + 0.5) * step };
    if (!pointInPolygon(q, round)) continue;
    const on = parts.some((p) => pointInPolygon(q, p));
    kind[j * nx + i] = on ? 1 : 2;
    if (on) floor++;
  }
  let most = 0;
  for (let s = 0; s < kind.length; s++) {
    if (kind[s] !== 2) continue;
    const todo = [s];
    let n = 0, open = false;
    kind[s] = 3;
    while (todo.length) {
      const k = todo.pop()!, i = k % nx, j = (k - i) / nx;
      n++;
      for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
        if (a < 0 || b < 0 || a >= nx || b >= ny || kind[b * nx + a] === 0) { open = true; continue; }
        if (kind[b * nx + a] === 2) { kind[b * nx + a] = 3; todo.push(b * nx + a); }
      }
    }
    if (open) most = Math.max(most, n);
  }
  return floor ? most / floor : 0;
}

const extent = (l: Layout) => {
  const q = l.slabs.flatMap((p) => [p.min, p.max]);
  return q.length ? { x0: Math.min(...q.map((a) => a.x)), x1: Math.max(...q.map((a) => a.x)), y0: Math.min(...q.map((a) => a.y)), y1: Math.max(...q.map((a) => a.y)) } : null;
};

/** what one storey's frames are made of, one way: the sums of its columns' I (m⁴) and of its beams' I / L (m³) */
export interface StoreyFrame { columns: number; beams: number; height: number }

/**
 * The sideways stiffness of every storey of a frame by its own members, kN/m: its columns bend, and the beams over and under
 * them (Wilbur's formula for a storey between two like it). `ground`: the lowest storey's as it stands, its columns fixed in
 * the foundation. The two are kept apart: that fixity makes the lowest storey of every plain frame more than a third stiffer
 * than the next (3-D analysis: 819 and 371 MN/m with the same columns), which is no change in the building.
 */
export function storeyStiffness(frames: StoreyFrame[], fcu: number): { own: number[]; ground: number } {
  const E = concreteE(fcu) * 1000, k = (f: StoreyFrame, top: number, under: number) => (f.columns > 0 && f.beams > 0 ? (48 * E) / (f.height * ((4 * f.height * f.height) / f.columns + top + under)) : 0);
  const own = frames.map((f, i) => k(f, (2 * f.height) / f.beams, (2 * f.height) / Math.max(1e-12, (frames[i - 1] ?? f).beams)));
  const g = frames[0];
  return { own, ground: g ? k(g, (g.height + (frames[1]?.height ?? 0)) / (g.beams + g.columns / g.height / 12), 0) : 0 };
}

export function irregularities(b: {
  /** the floor over each storey, from the lowest up */
  floors: Layout[];
  /** its weight, kN */
  weights: number[];
  /** a column that stands on a beam, not on a foundation */
  planted: boolean;
  /** the storeys' sideways stiffness, along X and along Y; absent: not known (concrete walls, or a slab without beams) */
  stiffness?: ReturnType<typeof storeyStiffness>[];
}): Irregularity[] {
  const out = new Set<Irregularity>(), R = REGULAR, seen = new Set<Layout>();
  for (const l of b.floors) {
    if (seen.has(l)) continue;
    seen.add(l);
    if (largestSetBack(l) > R.setBackArea) out.add("plan-shape");
    const e = extent(l);
    if (e && Math.max((e.x1 - e.x0) / (e.y1 - e.y0), (e.y1 - e.y0) / (e.x1 - e.x0)) > R.aspect) out.add("plan-long");
  }
  if (b.planted) out.add("planted");
  // a storey softer than the one under it; and the lowest one, softer than the one over it (an open, tall ground floor)
  for (const { own: k, ground } of b.stiffness ?? [])
    for (let i = 1; i < k.length; i++) if (k[i] > 0 && k[i - 1] > 0 && (k[i] / k[i - 1] < R.stiffness || (i === 1 && ground / k[1] < R.stiffness))) out.add("soft-storey");
  for (let i = 1; i < b.weights.length; i++) if (Math.abs(b.weights[i] / b.weights[i - 1] - 1) > R.mass) out.add("mass-jump");
  const e = b.floors.map(extent);
  for (const [lo, hi] of [["x0", "x1"], ["y0", "y1"]] as const) {
    const first = e[0] ? e[0][hi] - e[0][lo] : 0;
    for (let i = 1; i < e.length; i++) {
      const p = e[i - 1], q = e[i];
      if (!p || !q) continue;
      const size = p[hi] - p[lo], left = Math.max(0, q[lo] - p[lo]), right = Math.max(0, p[hi] - q[hi]), back = left + right;
      if (back < 1) continue;
      const even = Math.abs(left - right) <= 0.05 * size;
      if (back > (even ? R.setBackEven : R.setBackUneven) * size || (!even && first - (q[hi] - q[lo]) > R.setBackUnevenAll * first)) out.add("set-back");
    }
  }
  return [...out];
}
