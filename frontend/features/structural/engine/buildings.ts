// Plans of different buildings in one file, when nothing on the sheets says so.
//
// A file of options for a client, or of several houses, was designed as one building: its plans became floors stacked on
// each other, with columns starting in mid-air. Where the title blocks name the projects, `projects.ts` tells them
// apart; here only the plans speak. Two plans are taken for one building when any of these holds:
//   - their outlines are of one size, both ways;
//   - their walls stand on each other;
//   - they are named as floors (ground, first, typical …) and no floor is named twice: a set of named floors is one
//     building's, but two ground floors of different sizes are not.
// What is left apart may still be one building (a wide ground floor under a narrow tower), so nothing is decided here:
// the engineer is asked which plans to design. On the offices' files with two plans or more, 14 of 247 are asked.
import { floorLikeness, floorOfTitle, planParts } from "./buildingFloors";
import type { Sheet } from "./sheets";
import type { ParsedDrawing } from "./types";

/** share of the walls standing on each other from which two plans are one building's */
const LIKE = 0.45;
/** outlines this close are of one size */
const SIZE = 0.1;
/** less than this is a detail or a part of a plan: no question is asked for it */
const MIN_WALLS = 20, MIN_DOORS = 2, MIN_SIDE = 6000;

/** The plans in use, grouped by building, the largest group first; one group (or none) when there is nothing to ask. */
export function planBuildings(d: ParsedDrawing, sheets: Sheet[], planSheets: number[]): number[][] {
  if (planSheets.length < 2) return [];
  const plans = planSheets.map((i) => {
    const { walls, doors, cols } = planParts(d, sheets[i]);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const w of walls) for (const p of [w.a, w.b]) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const w = Math.max(0, x1 - x0), h = Math.max(0, y1 - y0);
    const f = floorOfTitle(sheets[i].title);
    return { i, walls, cols, w, h, floor: f.kind === "unknown" ? null : `${f.kind}:${f.level}`, whole: walls.length >= MIN_WALLS && doors >= MIN_DOORS && Math.min(w, h) >= MIN_SIDE };
  });
  type Plan = (typeof plans)[number];
  const near = (a: number, b: number) => Math.abs(a - b) <= SIZE * Math.max(a, b);
  const oneSize = (a: Plan, b: Plan) => near(a.w, b.w) && near(a.h, b.h);
  const alike = (a: Plan, b: Plan) => floorLikeness(a.walls, b.walls, a.cols, b.cols) >= LIKE;
  const whole = plans.filter((p) => p.whole);
  if (whole.length < 2) return [];
  let groups = whole.map((p) => [p]);
  // the walls are compared only between plans that the sizes leave apart
  for (const tied of [oneSize, alike]) {
    for (let k = 0; k < groups.length; k++) {
      for (let j = k + 1; j < groups.length; j++) {
        if (!groups[k].some((a) => groups[j].some((b) => tied(a, b)))) continue;
        groups[k] = [...groups[k], ...groups[j]];
        groups = groups.filter((_, n) => n !== j);
        j = k; // the larger group may reach those already passed
      }
    }
  }
  const floorsOf = groups.map((g) => [...new Set(g.flatMap((p) => p.floor ?? []))]), named = floorsOf.flat();
  if (new Set(named).size === named.length) {
    const together = groups.filter((_, k) => floorsOf[k].length > 0);
    if (together.length > 1) groups = [together.flat(), ...groups.filter((_, k) => !floorsOf[k].length)];
  }
  if (groups.length < 2) return [];
  // a part of a plan goes with the building it is like; one like none of them stays out
  for (const p of plans) {
    if (p.whole) continue;
    const home = groups.find((g) => g.some((q) => oneSize(p, q))) ?? groups.find((g) => g.some((q) => alike(p, q)));
    home?.push(p);
  }
  return groups.map((g) => g.map((p) => p.i).sort((a, b) => a - b)).sort((a, b) => b.length - a.length || a[0] - b[0]);
}
