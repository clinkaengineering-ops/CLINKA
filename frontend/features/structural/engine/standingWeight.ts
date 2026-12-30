// What a building weighs on its foundations, all of it at one time, and where that weight stands.
//
// A column's own load is the largest it can ever have: the larger of its share of the floors and of the 3-D analysis,
// under the arrangement of the live load that is worst for it. That is what a column, and the raft round it, are designed
// for; but the columns are not all at their largest together, and their sum is more than the building (8 to 10 % in Unit 1),
// with its centre moved towards the columns that gain most. The soil under a raft carries the building: its pressure is
// from the loads themselves, as they lie in the 3-D model (P-309).
import { DEAD_FACTOR, LIVE_FACTOR } from "./codes/active";
import type { BuildingModel, Pattern } from "./buildingModel";
import type { DesignResult, Layout } from "./types";

export interface StandingWeight {
  /** dead and live, unfactored, kN */
  dead: number;
  live: number;
  /** the centre of the two together on the plan, mm */
  x: number;
  y: number;
  /** the lifts' and stairs' concrete walls are in it */
  walls: boolean;
}

export function standingWeight(model: BuildingModel, layout: Layout, design: DesignResult): StandingWeight {
  let dead = 0, live = 0, x = 0, y = 0;
  const add = (p: Pattern, w: number, ax: number, ay: number) => { if (p === "LIVE") live += w; else dead += w; x += w * ax; y += w * ay; };
  for (const p of ["DEAD", "SDL", "LIVE"] as Pattern[]) {
    model.loads[p].strips.forEach((list, k) => {
      const m = model.members[k], a = model.nodes[m.i], b = model.nodes[m.j], L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
      for (const q of list) {
        const w = ((q.wa + q.wb) / 2) * (q.b - q.a);
        if (!w) continue;
        // the middle of the strip's own shape (a trapezium's, not its length's)
        const t = (q.a + ((q.b - q.a) * (q.wa + 2 * q.wb)) / (3 * (q.wa + q.wb))) / L;
        add(p, w, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
      }
    });
    model.loads[p].nodal.forEach((v, n) => { if (v[2]) add(p, -v[2], model.nodes[n].x, model.nodes[n].y); });
  }
  // the roof's pool is in the model by its beams' ultimate reactions: here by what it weighs full, shared the same way
  const pool = design.site?.pool, given = Object.entries(pool?.perColumn ?? {}), sum = given.reduce((s, [, v]) => s + v, 0);
  if (pool && sum > 0) for (const [id, v] of given) {
    const c = layout.columns.find((k) => k.id === id);
    if (c) add("SDL", (pool.mass * v) / sum - (model.notes.includes(`pool-not-modelled:${id}`) ? 0 : v / DEAD_FACTOR), c.at.x / 1000, c.at.y / 1000);
  }
  const all = dead + live || 1;
  return { dead, live, x: (x / all) * 1000, y: (y / all) * 1000, walls: model.members.some((m) => m.kind === "wall") };
}

export const ultimateWeight = (w: StandingWeight) => DEAD_FACTOR * w.dead + LIVE_FACTOR * w.live;

/** the columns' own loads can be more than the building, not a third more: then the model has not all of it, and is not used */
const LEAST = 0.75;
export const weightIsWhole = (w: StandingWeight | undefined, columns: number): w is StandingWeight => !!w && ultimateWeight(w) >= LEAST * columns;

type Rect = { x0: number; y0: number; x1: number; y1: number };
export interface PlanSection { area: number; x: number; y: number; ixx: number; iyy: number; ixy: number }
/** Area (m²), centroid (mm) and second moments about it (m⁴) of rectangles that may lie over each other. */
export function planSection(rects: Rect[]): PlanSection {
  const X = [...new Set(rects.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b), Y = [...new Set(rects.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const ox = X[0] ?? 0, oy = Y[0] ?? 0; // (near its own corner: plans lie far from their drawing's origin)
  let area = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
  for (let i = 0; i + 1 < X.length; i++) for (let j = 0; j + 1 < Y.length; j++) {
    if (!rects.some((r) => X[i] >= r.x0 && X[i + 1] <= r.x1 && Y[j] >= r.y0 && Y[j + 1] <= r.y1)) continue;
    const w = (X[i + 1] - X[i]) / 1000, h = (Y[j + 1] - Y[j]) / 1000, a = w * h, cx = (X[i] + X[i + 1] - 2 * ox) / 2000, cy = (Y[j] + Y[j + 1] - 2 * oy) / 2000;
    area += a; sx += a * cx; sy += a * cy; yy += a * (cx * cx + (w * w) / 12); xx += a * (cy * cy + (h * h) / 12); xy += a * cx * cy;
  }
  const x = area ? sx / area : 0, y = area ? sy / area : 0;
  return { area, x: ox + x * 1000, y: oy + y * 1000, ixx: xx - area * y * y, iyy: yy - area * x * x, ixy: xy - area * x * y };
}

/** kN/m² that moments `mx` (of the loads' arms along X) and `my` (along Y), kN·m, add at a point of the plan, mm */
export function bendingPressure(s: PlanSection, mx: number, my: number, p: { x: number; y: number }): number {
  const D = s.ixx * s.iyy - s.ixy * s.ixy;
  if (!(D > 0)) return 0;
  return ((mx * s.ixx - my * s.ixy) * ((p.x - s.x) / 1000) + (my * s.iyy - mx * s.ixy) * ((p.y - s.y) / 1000)) / D;
}
