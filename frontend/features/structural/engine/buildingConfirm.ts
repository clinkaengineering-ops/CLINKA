// What the file's plans show of the building that the design must not go past in silence (P-316): a basement, a pool on
// the roof, storeys whose titles and levels disagree. Each is put to the engineer once, before the design; none is
// answered by the platform. A basement drawn in the file used to meet the question "is there a basement?" with "none"
// already chosen, and a pool drawn on the roof met no question at all.
//
// This file asks. It designs nothing.
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import type { FloorPlan } from "./buildingFloors";
import { roofPlan } from "./roofRooms";
import { cropToSheet, type Sheet } from "./sheets";
import { readPool } from "./siteRead";
import { poolOf, type PoolInput } from "./siteWorks";
import type { StoreyMap } from "./storeyMap";
import type { DesignInputs, Layout, ParsedDrawing, Wall } from "./types";

export type BuildingQuestion =
  /** the drawing's size cannot be trusted: its doors are not door-sized, and the engineer has not said what size it is drawn at (drawingScale.ts) */
  | "drawing-scale"
  /** the plans' titles put the storeys one way and the levels written on them another */
  | "storey-order"
  /** a basement is drawn, and the engineer has not said whether the building has one */
  | "basement"
  /** a pool is drawn on the roof, and is neither in the design nor left out by the engineer's word */
  | "pool";

/** what was read from the file, beside the answers */
export interface BuildingRead {
  map: StoreyMap | null;
  /** the ground floor has a plan of its own, and the columns start from the plan of another floor: the slab over a basement is made from that plan of its own (P-317) */
  groundApart: boolean;
  /** the pool drawn on the roof's plan: its sides, mm */
  pool: { lx: number; ly: number } | null;
  /** the drawing's size is in doubt (ParsedDrawing.scaleDoubt), and whether the engineer has said what it is */
  scale?: { doubt: boolean; said: boolean };
}

/** The ground floor's own plan is not the one the columns start from, nor the same floor as it. */
export function groundApart(floors: Pick<FloorPlan, "kind" | "sameAs" | "repeats">[], design: number): boolean {
  const ground = floors.find((f) => f.kind === "ground" && f.repeats === undefined);
  return !!ground && design >= 0 && !!floors[design] && ground.sameAs !== floors[design].sameAs;
}

/** The pool drawn on the roof's own sheet, wherever the columns start from: its sides, mm. Null: none is drawn. */
export function poolOnRoof(d: ParsedDrawing, roof: Pick<Sheet, "min" | "max">): { lx: number; ly: number } | null {
  const crop = cropToSheet(d, roof), kc = fileUsesKeyCodedArabic(crop.texts);
  const pool = readPool(crop, crop.texts.map((x) => ({ at: x.at, text: decodeArabic(x.text, kc) })));
  return pool ? { lx: Math.round(pool.max.x - pool.min.x), ly: Math.round(pool.max.y - pool.min.y) } : null;
}

/**
 * That pool where it stands on the building: the roof's plan laid over the plan the columns start from. `depth`: the
 * water's, mm, as the engineer gave it. Null: the two plans could not be laid over each other — the pool cannot be
 * placed, and the design must not go on without it.
 */
export function placedPool(layout: Layout, walls: Wall[], roof: ParsedDrawing, inputs: DesignInputs, depth: number): PoolInput | null {
  const plan = roofPlan(layout, walls, roof, inputs), pool = plan && readPool(plan.check.drawing, plan.names);
  return pool ? { ...pool, depth, depthSaid: true } : null;
}

/** What the engineer has still to say of the building before it is designed, in the order it is asked. */
export function buildingQuestions(read: BuildingRead, inputs: DesignInputs): BuildingQuestion[] {
  const open: BuildingQuestion[] = [];
  // first of all: a building of the wrong size is wrong in everything that follows
  if (read.scale?.doubt && !read.scale.said) open.push("drawing-scale");
  if (read.map?.askOrder && !inputs.storeyOrder) open.push("storey-order");
  // (with the site's works the lowest storey is a storey in its yard: the question is answered by them)
  if (read.map?.basement && !inputs.basement && !inputs.site && inputs.basementSaid === undefined) open.push("basement");
  if (read.pool && !poolOf(inputs) && inputs.poolSaid === undefined) open.push("pool");
  return open;
}

/** the storey height a drawn basement gives: from its own level to the ground floor's, mm; null when either is not written */
export function basementHeight(map: StoreyMap): number | null {
  const ground = map.plans.find((p) => p.kind === "ground" && p.level !== null)?.level ?? null, low = map.basement?.level ?? null;
  const h = ground !== null && low !== null ? Math.round((ground - low) * 1000) : null;
  return h !== null && h >= 2200 && h <= 6000 ? h : null;
}
