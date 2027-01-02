// From the plans as read to the whole building as designed: the steps the page takes, in one place, so that a building
// designed to be compared (systemCompare.ts) is the very building the page would design.
import type { ParsedDrawing, DesignInputs, DesignResult, Layout, Wall } from "./types";
import { columnsThroughFloors, repeatedFloor, type FloorPlan } from "./buildingFloors";
import { cropToSheet, type Sheet } from "./sheets";
import { applyAnswers, type Answers } from "./readingReview";
import { byLevel, layoutOnFloor, storeysOfSite, type FloorMore } from "./floorDesign";
import { applyFloorEdits, type EditedFloors, type FloorSource } from "./floorEdits";
import { openHall } from "./openHalls";
import { outlineEdges } from "./walls";
import { roofOverRooms, roofPlan, withRoofPosts } from "./roofRooms";
import { finishLayout, layoutWithEdits, optionsWithPockets, type Loaded } from "./planLayout";
import { proposeWithSystems } from "./systemChoice";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSet } from "./drawings";
import { barSchedule, type BarSchedule } from "./bbs";
import type { GroundCheck } from "./groundCheck";
import type { LayoutEdits } from "./edits";
import type { LayoutOptions } from "./layout";

type Opening = NonNullable<Layout["openings"]>[number];

/** the plans of the building, as read and as the engineer answered about them */
export interface BuildingPlans {
  loaded: Loaded;
  /** the whole file, when it has more than one sheet */
  raw: { drawing: ParsedDrawing; sheets: Sheet[] } | null;
  floors: FloorPlan[];
  /** which of `floors` the design starts from; −1: the file has one plan */
  designFloor: number;
  answers: Record<string, Answers>;
  /** how many storeys each plan stands for, by sheet, where the engineer said */
  floorCounts: Record<number, number>;
  /** the mezzanine halls the engineer said have a slab, by sheet */
  hallSlab: Record<number, boolean>;
}

/** the options with the balcony set into a corner of the floors above, when they all have one plan (pocketCorner.ts) */
export function withFloorPockets(p: Pick<BuildingPlans, "raw" | "floors" | "designFloor" | "answers"> & { loaded: Loaded | null }, plain: LayoutOptions, inputs: DesignInputs): LayoutOptions {
  const { raw, loaded, floors, designFloor, answers } = p;
  const own = designFloor >= 0 && floors[designFloor].kind === "ground" ? floors.filter((f, i) => f.sameAs === i && i !== floors[designFloor].sameAs && f.kind !== "roof") : [];
  if (!raw || !loaded || !plain.settled || own.length !== 1 || !["upper", "typical"].includes(own[0].kind)) return plain;
  return optionsWithPockets(loaded, applyAnswers(cropToSheet(raw.drawing, raw.sheets[own[0].sheet]), answers[String(own[0].sheet)]), inputs, plain);
}

/** the floors laid over the design floor (the roof plan is not a floor to check) */
export const checkedFloorsOf = (floors: FloorPlan[]) => floors.filter((f) => f.kind !== "roof");

/** the layout with the corners of the rooms on its roof, where the building has a storey for them (roofRooms.ts) */
export function withRoomPosts(p: BuildingPlans, plain: Layout, inputs: DesignInputs): Layout {
  const top = inputs.site?.rooms ? p.floors.find((f) => f.kind === "roof") : undefined;
  return top && p.raw ? withRoofPosts(plain, p.loaded.walls, cropToSheet(p.raw.drawing, p.raw.sheets[top.sheet]), inputs) : plain;
}

/** each column of the design floor on every other floor's plan; null: there is one plan */
export function throughFloors(p: BuildingPlans, layout: Layout, inputs: DesignInputs) {
  const { raw, floors, designFloor } = p;
  if (!raw || floors.length < 2 || designFloor < 0) return null;
  const kind = floors[designFloor].sameAs, storeys = storeysOfPlans(p, inputs.floors);
  const through = columnsThroughFloors(
    layout,
    p.loaded.walls,
    checkedFloorsOf(floors).map((f) => {
      const same = f.sameAs === kind;
      return { title: f.title, same, drawing: same ? null : applyAnswers(cropToSheet(raw.drawing, raw.sheets[f.sheet]), p.answers[String(f.sheet)]) };
    }),
    inputs.site,
  );
  return { ...through, floors: through.floors.map((f, k) => ({ ...f, storeys: storeys[k] })) };
}

/** How many storeys each of the checked plans stands for, bottom to top: a basement none, the floor that repeats what the others leave. */
export function storeysOfPlans(p: Pick<BuildingPlans, "floors" | "designFloor" | "floorCounts">, total: number): number[] {
  const { floors, designFloor, floorCounts } = p, checked = checkedFloorsOf(floors), repeats = repeatedFloor(floors, designFloor) ?? designFloor;
  const many = (f: FloorPlan) => {
    if (f.kind === "basement" || f.repeats !== undefined) return 0;
    const first = f.sameAs, said = floorCounts[floors[first]?.sheet ?? f.sheet];
    return said === undefined ? 1 : floors.indexOf(f) === first ? said : 0; // (said for the first of the plans that are one floor)
  };
  const out = checked.map(many), k = checked.indexOf(floors[repeats]);
  if (k >= 0 && floorCounts[floors[repeats].sheet] === undefined) out[k] += Math.max(0, total - out.reduce((a, v) => a + v, 0));
  return out;
}
/**
 * The storeys built with another floor's plan because their own could not be laid over the building: each such plan once,
 * and the plan that was used. Nothing said so but a cell of the floors' table (MS-19).
 */
export function builtOnAnother(p: Pick<BuildingPlans, "floors" | "designFloor">, through: Through | null): { titles: string[]; used: string } | null {
  const { floors, designFloor } = p;
  if (!through || designFloor < 0) return null;
  const kind = floors[designFloor].sameAs;
  const titles = checkedFloorsOf(floors).filter((f, k) => f.sameAs !== kind && floors.indexOf(f) === f.sameAs && f.kind !== "basement" && f.repeats === undefined && !through.floors[k]?.check).map((f) => f.title || "—");
  return titles.length ? { titles: [...new Set(titles)], used: floors[designFloor].title || "—" } : null;
}

export type Through = NonNullable<ReturnType<typeof throughFloors>>;

export interface OtherPlan {
  check: GroundCheck; voids: Opening[]; sheet: number; title: string; count: number; below: boolean;
  lay: ReturnType<typeof layoutOnFloor>; make: FloorSource["make"];
  under: { drawing: ParsedDrawing; walls: Wall[] };
  hall: { w: number; h: number } | null;
}

/**
 * The floors designed from their own plan: the first of each kind that differs
 * from the design floor and carries a suspended slab (not the ground floor or
 * a basement, whose walls stand on the ground), and could be laid over it.
 */
export function otherPlans(p: BuildingPlans, through: Through | null, layout: Layout, inputs: DesignInputs): OtherPlan[] {
  const { loaded, raw, floors, designFloor, floorCounts, hallSlab } = p, checkedFloors = checkedFloorsOf(floors);
  if (!through || designFloor < 0) return [];
  const kind = floors[designFloor].sameAs;
  const out: OtherPlan[] = [];
  // (over a basement open to a sunken yard the ground floor's slab is the first of the building's: its own plan, P-226)
  const standsOnGround = (f: { kind: string }) => f.kind === "basement" || (f.kind === "ground" && !inputs.site);
  // the columns start from the ground floor's plan: the floors above repeat the upper floor's, not the ground's
  const repeats = repeatedFloor(floors, designFloor), size = (i: number) => floorCounts[floors[i].sheet] ?? floors.filter((o) => o.sameAs === i).length;
  const rest = repeats === null ? 0 : inputs.floors - 1 - checkedFloors.reduce((a, f) => { const i = floors.indexOf(f); return a + (i !== repeats && f.sameAs === i && i !== designFloor && !standsOnGround(f) && (f.repeats === undefined || !!inputs.site) ? size(i) : 0); }, 0);
  // (in a building in its yard a storey drawn twice still takes one slab off the floor that repeats, as it did before
  // P-314: that slab is the terrace under the rooms on the roof, which storeysOfSite then makes from the roof's own plan)
  let above = false; // a different floor above the design floor was met: the next ones stand on it, not on the design floor
  checkedFloors.forEach((f, k) => {
    const index = floors.indexOf(f);
    const check = through.floors[k]?.check;
    // (a named storey drawn again on another sheet is that storey: no slab of its own, P-314)
    if (f.sameAs !== index || f.sameAs === kind || standsOnGround(f) || !check || f.repeats !== undefined) return;
    const members = floors.filter((o) => o.sameAs === index).length;
    // the floors are listed bottom to top: before the design floor means below it
    const count = floorCounts[f.sheet] ?? (index === repeats ? Math.max(members, rest) : members), below = index < designFloor;
    // a mezzanine's hall that its drawing does not cross with an X: taken open, said, and corrected with one click
    const hall = f.kind === "mezzanine" ? openHall(layoutOnFloor(layout, check, inputs).layout, outlineEdges(check.drawing)) : null;
    const voids = hall && !hallSlab[f.sheet] ? [hall] : [];
    const one = { check, voids, sheet: f.sheet, title: f.title, below, hall, under: { drawing: check.drawing, walls: check.walls } };
    // the first floor above the design floor is the ceiling of its rooms too, those beside it included
    const under = !below && !above && (inputs.site || floors[designFloor].kind !== "basement") ? { walls: loaded.walls, edges: loaded.edges, offAxis: loaded.offAxis } : undefined;
    if (!below) above = true;
    const makeWith = (u: typeof under) => (edits?: LayoutEdits, more?: FloorMore) => layoutOnFloor(layout, check, inputs, { voids, under: u, edits, ...more });
    const make = makeWith(under), lay = make();
    if ((lay.terrace || lay.closedYard) && count > 1) out.push({ ...one, count: 1, lay, make }, { ...one, count: count - 1, lay: makeWith(undefined)(), make: makeWith(undefined) });
    else out.push({ ...one, count, lay, make });
  });
  // the storeys in the order of the levels written on their own plans, where the engineer said the levels are right (P-314).
  // Not said (a project saved before the question was asked): as it was — the levels for a building in its yard, the titles otherwise.
  if (!inputs.site) return inputs.storeyOrder === "levels" ? byLevel(out) : out;
  const top = floors.find((f) => f.kind === "roof"), roof = inputs.site.rooms && top && raw ? roofPlan(layout, loaded.walls, cropToSheet(raw.drawing, raw.sheets[top.sheet]), inputs) : null;
  return storeysOfSite(layout, out, inputs, loaded.drawing, roof && top ? { ...roof, sheet: top.sheet, title: top.title } : null, inputs.storeyOrder === "titles");
}

/** the last storey is the rooms on the roof: their ceiling is the highest slab (roofRooms.ts) */
export function roomsCeiling(p: BuildingPlans, layout: Layout, inputs: DesignInputs) {
  const top = inputs.site?.rooms ? p.floors.find((f) => f.kind === "roof") : undefined, raw = p.raw;
  if (!top || !raw) return undefined;
  const make = (e?: LayoutEdits) => roofOverRooms(layout, p.loaded.walls, cropToSheet(raw.drawing, raw.sheets[top.sheet]), inputs, e), lay = make();
  return lay ? { lay, make } : undefined;
}

/** planted columns: each starts above the highest floor that does not reach it, and carries the floors from there up */
export function plantedColumns(through: Through | null, floors: number): { id: string; share: number }[] {
  return (through?.planted ?? []).map((id) => {
    let top = -1;
    through!.floors.forEach((f, k) => { if (f.problems.some((q) => q.id === id && q.issue === "planted")) top = k; });
    // the storeys it does not stand in, by what each plan stands for: the share of the plans is not the share of the storeys (MS-16)
    const under = through!.floors.slice(0, top + 1);
    if (floors > 1 && top >= 0 && under.every((f) => f.storeys !== undefined)) return { id, share: 1 - Math.min(floors - 1, Math.max(1, under.reduce((a, f) => a + f.storeys!, 0))) / floors };
    const total = Math.max(1, through!.floors.length);
    return { id, share: Math.min(1, Math.max(1 / Math.max(1, floors), 1 - (top + 1) / total)) };
  });
}

/**
 * The ground floor's own plan on the building's columns, for the slab over a buried basement (P-317): when the columns
 * start from another floor's plan, that slab is still the floor the ground storey stands on. `unlaid`: it has a plan of
 * its own that could not be laid over the building — the slab is then made from the columns' plan, and that is said.
 */
export function groundPlanOf(p: BuildingPlans, through: Through | null, layout: Layout, inputs: DesignInputs): { ground?: { title: string; layout: Layout; ids: Record<string, string>; ended: string[] }; unlaid?: boolean } {
  const { floors, designFloor } = p;
  if (!inputs.basement || inputs.site || !through || designFloor < 0) return {};
  const checked = checkedFloorsOf(floors), k = checked.findIndex((f) => f.kind === "ground" && f.repeats === undefined), f = checked[k];
  if (!f || f.sameAs === floors[designFloor].sameAs) return {};
  const check = through.floors[k]?.check;
  if (!check) return { unlaid: true };
  const lay = layoutOnFloor(layout, check, inputs, {});
  return lay.layout.slabs.length ? { ground: { title: f.title, layout: lay.layout, ids: lay.ids, ended: lay.ended } } : { unlaid: true };
}

/** what the design takes beside the layout and the inputs */
export const designExtras = (floors: EditedFloors | null, through: Through | null, storeys: number, ground: ReturnType<typeof groundPlanOf> = {}) =>
  ({ otherFloors: floors?.others ?? [], ...(floors?.roof ? { roof: floors.roof } : {}), planted: plantedColumns(through, storeys), ...(ground.ground ? { ground: ground.ground } : {}), ...(ground.unlaid ? { groundUnlaid: true } : {}) });

export interface WholeDesign { layout: Layout; design: DesignResult; set: DrawingSet; bbs: BarSchedule }

/** The whole building, from the plans to the bar schedule; null when nothing can be laid out. */
export function designWhole(p: BuildingPlans, edits: LayoutEdits, opts: LayoutOptions, inputs: DesignInputs): WholeDesign | null {
  const auto = finishLayout(proposeWithSystems(p.loaded.walls, p.loaded.doors, inputs, opts), p.loaded, inputs);
  const layout = withRoomPosts(p, layoutWithEdits(p.loaded, auto, edits, inputs, opts), inputs);
  if (!layout.slabs.length || !layout.columns.length) return null;
  const through = throughFloors(p, layout, inputs), others = otherPlans(p, through, layout, inputs);
  const floors = applyFloorEdits(inputs.floors, layout, others, edits, (e) => layoutWithEdits(p.loaded, auto, edits, inputs, opts, e), roomsCeiling(p, layout, inputs));
  const design = designStructure(layout, inputs, designExtras(floors, through, inputs.floors, groundPlanOf(p, through, layout, inputs)));
  const set = buildDrawingSet(layout, design, p.loaded.walls, inputs, { project: "", date: "" });
  return { layout, design, set, bbs: barSchedule(layout, design, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft }) };
}
