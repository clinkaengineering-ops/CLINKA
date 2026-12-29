// Which end of a dog-leg stair is the floor's, and which the landing's half way up. The plan draws both ends alike; the
// building tells them apart: the landing stands against the outer wall, the floor's end opens on the floor.
import { outsideMap } from "./outside";
import type { Layout, Pt } from "./types";
import type { Stair } from "./stairs";

/** the landing's end is this near the building's edge at most, in widths of a flight */
const AT_WALL = 1.6;
/** but leaves room for a landing: steps that start right at the wall have their foot there */
const LANDING_ROOM = 0.8;
/** and the other end has this much more floor beyond it, mm */
const MORE_FLOOR = 1000;

type On = Pick<Layout, "grid" | "inside" | "floorLines">;

/** the flights of a stair whose flights all run one way, two or more; null for any other */
export function parallelFlights(s: Stair): { along: "x" | "y"; lo: number; hi: number; width: number } | null {
  if (s.angle || s.flights.length < 2 || s.flights.some((f) => f.angle !== undefined || f.dir !== s.flights[0].dir)) return null;
  const along = s.flights[0].dir === "X" ? "x" : "y";
  return { along, lo: Math.min(...s.flights.map((f) => f.min[along])), hi: Math.max(...s.flights.map((f) => f.max[along])), width: Math.max(...s.flights.map((f) => f.width)) };
}

/** "lo": the flights leave and reach the floor at their end of smaller coordinate, "hi": the other; null: not known. */
export function floorEnd(s: Stair, layout: On): "lo" | "hi" | null {
  const f = parallelFlights(s);
  if (!f || !layout.inside?.length) return null;
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos), outline = layout.floorLines?.length ? outsideMap(layout.floorLines) : null;
  const cell = (v: number, axis: number[]) => { for (let k = 0; k + 1 < axis.length; k++) if (v >= axis[k] && v <= axis[k + 1]) return k; return -1; };
  const isIn = (p: Pt) => { const i = cell(p.x, xs), j = cell(p.y, ys); return (i >= 0 && j >= 0 && !!layout.inside[i]?.[j]) || !!outline?.inside(p); };
  const v = f.along === "x" ? (s.min.y + s.max.y) / 2 : (s.min.x + s.max.x) / 2;
  const beyond = (from: number, step: number) => { let d = 0; while (d < 12000 && isIn(f.along === "x" ? { x: from + step * (d + 100), y: v } : { x: v, y: from + step * (d + 100) })) d += 100; return d; };
  const lo = beyond(f.lo, -1), hi = beyond(f.hi, 1);
  const near = Math.min(lo, hi);
  if (near > AT_WALL * f.width || near < LANDING_ROOM * f.width || Math.abs(hi - lo) < MORE_FLOOR) return null;
  return lo > hi ? "lo" : "hi";
}

/** The hole a stair needs in the floor: its box, less the floor's own landing where that end is known. */
export function stairWell(s: Stair, end: "lo" | "hi" | null): { min: Pt; max: Pt } {
  const f = parallelFlights(s);
  if (!f || !end) return { min: s.min, max: s.max };
  return end === "lo" ? { min: { ...s.min, [f.along]: Math.max(s.min[f.along], f.lo) }, max: s.max } : { min: s.min, max: { ...s.max, [f.along]: Math.min(s.max[f.along], f.hi) } };
}

/** The stair with its two flights in the order most of the building's plans list them where it stands (one climbs in the same lane on every storey). */
export function sameLanes(s: Stair, all: Stair[]): Stair {
  const f = parallelFlights(s);
  if (!f || s.flights.length !== 2) return s;
  const v = f.along === "x" ? "y" : "x", rising = (q: Stair) => q.flights[0].min[v] < q.flights[1].min[v];
  const here = all.filter((q) => q.flights.length === 2 && q.flights[0].dir === s.flights[0].dir && parallelFlights(q) && Math.hypot(q.min.x + q.max.x - s.min.x - s.max.x, q.min.y + q.max.y - s.min.y - s.max.y) < 2 * f.width);
  const up = here.filter(rising).length, down = here.length - up;
  return up === down || rising(s) === up > down ? s : { ...s, flights: [s.flights[1], s.flights[0]] };
}
