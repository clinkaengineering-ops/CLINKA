// Which plan do the columns start from? (P-152)
//
// The typical floor is the best plan to lay columns out on — unless it stands out past the ground floor. Then its
// façade has nothing under it: columns placed on that line start in mid-air on every one of those bays, on transfer
// beams cantilevered from the row behind. What stands out by a metre or so is a slab carried past the façade beam
// (findProjections), and the columns belong on the line that reaches the ground: the ground floor's own plan.
//
// Only what the platform picks by itself, and only at the file's first reading: a saved project keeps the plan it was
// designed from (its pick is saved with it), and the engineer's own choice is never replaced.
import { findArchColumns } from "./archColumns";
import { floorOfTitle } from "./buildingFloors";
import { findFence } from "./fence";
import { alignOutlines } from "./groundCheck";
import { cropToSheet, type Sheet } from "./sheets";
import { pickGroundFloor, pickTypicalFloor, type TypicalPick } from "./typicalFloor";
import type { ParsedDrawing, Wall } from "./types";
import { detectWalls } from "./walls";

/** mm: less is a wall's thickness or a drawing's inaccuracy; more is not carried by a slab alone */
const OUT = { min: 500, max: 1500 };
/** the share of a façade's length its outer wall must run along to be the floor's edge (not a stray wall or a sill) */
const ALONG = 0.4;

const SIDES = [["V", -1], ["V", 1], ["H", -1], ["H", 1]] as const;
type Side = (typeof SIDES)[number];
const line = (w: Wall) => (w.orientation === "V" ? w.a.x : w.a.y);
const range = (w: Wall): [number, number] => (w.orientation === "V" ? [Math.min(w.a.y, w.b.y), Math.max(w.a.y, w.b.y)] : [Math.min(w.a.x, w.b.x), Math.max(w.a.x, w.b.x)]);
/** the outermost wall of a side, however short */
const farthest = (walls: Wall[], [o, s]: Side) => Math.max(...walls.filter((w) => w.orientation === o).map((w) => line(w) * s));
/** the length of a side that has a wall within `deep` of `at` */
function covered(walls: Wall[], [o, s]: Side, at: number, deep: number): number {
  const spans = walls.filter((w) => w.orientation === o && Math.abs(line(w) * s - at) <= deep).map(range).sort((a, b) => a[0] - b[0]);
  let sum = 0, end = -Infinity;
  for (const [a, b] of spans) if (b > end) { sum += b - Math.max(a, end); end = b; }
  return sum;
}

/**
 * How far the upper floor stands out past the ground floor on its farthest side, mm; 0 when it does not, when the
 * ground floor is the larger one somewhere, or when the two plans cannot be laid over each other.
 */
export function standsOutBy(upper: Wall[], ground: Wall[]): number {
  if (upper.length < 4 || ground.length < 4) return 0;
  const shift = alignOutlines(upper, ground);
  if (!shift) return 0;
  const lower = ground.map((w) => ({ ...w, a: { x: w.a.x + shift.dx, y: w.a.y + shift.dy }, b: { x: w.b.x + shift.dx, y: w.b.y + shift.dy } }));
  let most = 0;
  for (const side of SIDES) {
    const u = farthest(upper, side), g = farthest(lower, side), across = side[0] === "V" ? "H" : "V";
    if (!Number.isFinite(u) || !Number.isFinite(g)) return 0;
    if (g - u > OUT.min || u - g > OUT.max) return 0;
    if (u - g < OUT.min) continue;
    const width = farthest(upper, [across, 1]) + farthest(upper, [across, -1]);
    if (covered(upper, side, u, 200) >= ALONG * width) most = Math.max(most, u - g);
  }
  return Math.round(most);
}

/** The plan the columns start from: the typical floor's, or the ground floor's where the typical one stands out past it. */
export function pickDesignFloor(d: ParsedDrawing, sheets: Sheet[]): TypicalPick | null {
  const pick = pickTypicalFloor(d, sheets);
  if (!pick || !["typical", "upper"].includes(floorOfTitle(pick.sheet.title).kind)) return pick;
  const ground = pickGroundFloor(d, sheets, pick.sheet);
  if (!ground || floorOfTitle(ground.title).kind !== "ground") return pick;
  const read = (s: Sheet) => {
    const crop = cropToSheet(d, s), columns = findArchColumns(crop), walls = detectWalls(crop);
    return { columns: columns.length, walls: findFence(walls, columns.map((c) => c.at))?.walls ?? walls };
  };
  const u = read(pick.sheet), g = read(ground);
  // the architect's own columns say where they stand
  if (u.columns >= 4 || g.columns >= 4 || !standsOutBy(u.walls, g.walls)) return pick;
  return { sheet: ground, reason: "ground-line", confident: pick.confident };
}
