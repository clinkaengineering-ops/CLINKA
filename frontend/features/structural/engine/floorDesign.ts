// A floor that differs from the design floor, on the SAME columns.
//
// Columns run through the building, so a different floor does not get its own
// columns: it keeps the design floor's axes and columns (less the ones it does
// not reach — a set-back), and its beams, slabs and wall loads come from its
// own plan. The designer then counts it among the floor slabs instead of the
// design floor (design.ts → otherFloors).
import { openEntrances } from "./entrances";
import { withStairTrimmers } from "./stairTrimmers";
import { MAX_WELL, type Opening } from "./openings";
import { pocketBalconies, pocketCells, standingPockets, wholeBelow } from "./pocketCorner";
import type { DesignInputs, Layout, ParsedDrawing, Pt, Segment, Wall } from "./types";
import { levelMarks, placedLevels } from "./buildingFloors";
import { sayPanelLevels } from "./panelLevels";
import { sayYardCover } from "./yardCover";
import { sayUnread } from "./edgeLines";
import { standFor, standSlabs } from "./standOut";
import type { GroundCheck } from "./groundCheck";
import { detectDoors, outlineEdges } from "./walls";
import { noSlabBeside } from "./beamSelf";
import { glazedFacades, offAxisWalls, type OffAxisWall } from "./unread";
import { applySlabEdges } from "./slabEdges";
import { applySystemChoices, proposeWithSystems } from "./systemChoice";
import type { LayoutEdits } from "./edits";
import { applyFreeOpenings } from "./freeElements";
import { asShafts, askedLifts } from "./liftCore";
import { applySlabCuts } from "./slabCuts";
import { markBareSides } from "./bareSides";
import { isPerimeterBeam, markWetPanels } from "./systems";
import { removeVoidPanels } from "./openings";
import { findShafts } from "./archColumns";
import { withoutFence, withoutFenceLayer } from "./fence";
import { readCores } from "./coreReading";
import { climbingStairs, findStairs, findSteps, findUnreadStairs, stairsWithin } from "./stairs";
import { ROOF } from "./codes/active";
import { boxOpening, openCorners, yardNames } from "./planFit";
import { storeyHeights } from "./storeys";
import { findRoundStairs, roundStairOpenings } from "./specialElements";
import { findCantilevers, findProjections, standingOut, type Cantilever, type FloorPast } from "./cantilevers";
import { bareTerraces, findTerraceBands, tipPosts } from "./terraceBands";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";

/** A different floor ready for the designer. */
/**
 * The floor slabs F1 … F(n−1) of the building, bottom to top: which different floor each one is (its index), or null
 * for the design floor's own plan. The different floors that sit below the design floor, the design floor's own
 * slabs, then the ones above.
 */
export function floorSequence(n: number, others: { count: number; below?: boolean; levels?: number[] }[]): (number | null)[] {
  // floors the engineer edited one by one say which slabs they are (floorEdits.ts)
  if (others.some((f) => f.levels)) {
    const at: (number | null)[] = Array.from({ length: Math.max(0, n - 1) }, () => null);
    others.forEach((f, k) => { for (const l of f.levels ?? []) if (l >= 1 && l < n) at[l - 1] = k; });
    return at;
  }
  const seq: (number | null)[] = [];
  const total = others.reduce((a, f) => a + f.count, 0);
  others.forEach((f, k) => { if (f.below) for (let q = 0; q < f.count; q++) seq.push(k); });
  for (let q = 0; q < n - 1 - total; q++) seq.push(null);
  others.forEach((f, k) => { if (!f.below) for (let q = 0; q < f.count; q++) seq.push(k); });
  seq.length = Math.min(seq.length, Math.max(0, n - 1));
  return seq;
}

/** A column is held at a floor when a beam of that floor reaches it, or a slab panel of it stands round it. */
/**
 * A column with no slab and no beam of the floor within a metre of it: read from something drawn beside the building, or a
 * post of its own. The floor does not move it, so the building's earthquake is not its business. (Real mosque: one 28 m
 * away was tied to the slab, and the building's twist gave it 227 kN·m on a load of 38 kN.)
 */
export function standsApart(lay: Layout, at: { x: number; y: number }): boolean {
  const near = 1000;
  if (lay.slabs.some((s) => at.x > s.min.x - near && at.x < s.max.x + near && at.y > s.min.y - near && at.y < s.max.y + near)) return false;
  return ![...lay.beams, ...(lay.freeBeams ?? [])].some(({ a, b }) => {
    const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / Math.max(1, dx * dx + dy * dy)));
    return Math.hypot(a.x + t * dx - at.x, a.y + t * dy - at.y) < near;
  });
}

/**
 * The columns of whatever is built beside the building on the same plan (a guard room, a gate): the slabs, beams and
 * columns of all the floors are gathered into groups that touch, and every group but the one with the most floor is
 * apart. Two parts on either side of an expansion joint stand closer than a metre, and are one group. A column with
 * neither slab nor beam is standsApart's.
 */
export function blocksApart(plans: Layout[], near = 1000): string[][] {
  type Box = { x0: number; y0: number; x1: number; y1: number; area: number };
  const boxes: Box[] = plans.flatMap((l) => [
    ...l.slabs.map((s) => ({ x0: s.min.x, y0: s.min.y, x1: s.max.x, y1: s.max.y, area: (s.max.x - s.min.x) * (s.max.y - s.min.y) })),
    ...[...l.beams, ...(l.freeBeams ?? [])].map(({ a, b }) => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y), area: 0 })),
  ]);
  const of = boxes.map((_, i) => i), root = (i: number): number => (of[i] === i ? i : (of[i] = root(of[i])));
  const touch = (p: Box, q: Box) => p.x0 < q.x1 + near && q.x0 < p.x1 + near && p.y0 < q.y1 + near && q.y0 < p.y1 + near;
  for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) if (root(i) !== root(j) && touch(boxes[i], boxes[j])) of[root(i)] = root(j);
  const area = new Map<number, number>();
  boxes.forEach((b, i) => area.set(root(i), (area.get(root(i)) ?? 0) + b.area));
  if (area.size < 2) return [];
  const main = [...area].sort((p, q) => q[1] - p[1])[0][0], out = new Map<number, string[]>();
  for (const c of plans[0].columns) {
    const at = { x0: c.at.x, y0: c.at.y, x1: c.at.x, y1: c.at.y, area: 0 };
    const groups = new Set(boxes.flatMap((b, i) => (touch(at, b) ? [root(i)] : [])));
    if (!groups.size || groups.has(main)) continue;
    const g = [...groups][0];
    out.set(g, [...(out.get(g) ?? []), c.id]);
  }
  return [...out.values()];
}

export function heldAt(lay: Layout, at: { x: number; y: number }): boolean {
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(at.x - (a.x + t * dx), at.y - (a.y + t * dy)) <= 150;
  };
  if (lay.beams.some((b) => near(b.a, b.b))) return true;
  if ((lay.freeBeams ?? []).some((b) => near(b.a, b.b)) || (lay.slopedWalls ?? []).some((b) => near(b.a, b.b))) return true;
  return lay.slabs.some((p) => at.x >= p.min.x - 150 && at.x <= p.max.x + 150 && at.y >= p.min.y - 150 && at.y <= p.max.y + 150);
}

/**
 * The columns that pass a floor unheld, and the height each is unbraced over, mm (the storeys together, between the
 * floors that do hold it). Only columns whose unbraced height is more than one storey are listed.
 * `others`: the different floors with their layouts and the map of their column ids to the building's.
 */
export function unbracedHeights(columns: { id: string }[], heights: number[], others: { count: number; below?: boolean; levels?: number[]; layout: Layout; ids: Record<string, string> }[]): Map<string, number> {
  const n = heights.length;
  const seq = floorSequence(n, others);
  const out = new Map<string, number>();
  if (!seq.some((s) => s !== null)) return out;
  // the building's column id → that column on each different floor
  const on = others.map((o) => { const m = new Map<string, { x: number; y: number }>(); for (const c of o.layout.columns) { const id = o.ids[c.id]; if (id) m.set(id, c.at); } return m; });
  for (const c of columns) {
    let run = 0, worst = 0;
    for (let k = 1; k <= n; k++) {
      run += heights[k - 1];
      const of = k < n ? seq[k - 1] : null;
      // the roof, the design floor's own slabs, and a floor the column does not reach: the run ends there
      const at = of === null ? null : on[of].get(c.id);
      // (a floor that does not reach the column does not hold it, when the building goes on above it: under a gallery the
      // roof is the building's own, so the column is still there)
      const passes = of !== null && !at && galleryFloor(others[of].layout);
      const held = of === null || (!at && !passes) || (!!at && heldAt(others[of].layout, at));
      if (held) { worst = Math.max(worst, run); run = 0; }
    }
    if (worst > Math.max(...heights) + 1) out.set(c.id, worst);
  }
  return out;
}

/** a floor with a hall open to the floor below: one of its openings is beyond a well's size both ways (openings.ts) */
export const galleryFloor = (lay: Layout): boolean => (lay.openings ?? []).some((o) => o.w > MAX_WELL && o.h > MAX_WELL);

export interface OtherFloorLayout {
  title: string;
  /** how many floor slabs of the building have this plan */
  count: number;
  /** this floor sits below the design floor in the building (else above it) */
  below?: boolean;
  /** the slabs of the building it is, when they are said one by one (1 = the ceiling of the ground floor) */
  levels?: number[];
  layout: Layout;
  /** this floor's column id → the building's (design floor's) column id */
  ids: Record<string, string>;
  /** columns of the building this floor does not reach */
  ended: string[];
  /**
   * What stands on this slab, when that is less than the slab: the slab also roofs the rooms of the floor below that
   * this floor does not cover (a terrace), and the roof of the building is over this floor's own rooms only.
   */
  top?: { layout: Layout; ids: Record<string, string>; ended: string[] };
  /** the slab is whole over a room of the floor below where this floor's corner is open to the sky */
  closedYard?: boolean;
  /** the slab over the rooms of the floor below that this floor's own plan does not cover, m² */
  terrace?: number;
}

/** What the floor under a slab was read from: its walls' lines, for the edge of the slab over its rooms. */
export interface FloorUnder {
  walls: Wall[];
  edges: Segment[];
  offAxis: OffAxisWall[];
}

function roomNames(d: ParsedDrawing) {
  const kc = fileUsesKeyCodedArabic(d.texts);
  return d.texts.map((x) => ({ at: x.at, text: decodeArabic(x.text, kc) }));
}

/** the level written on each storey's own plan, m: the one its rooms repeat; on a tie the highest */
function ownLevels(list: { check: GroundCheck }[]): Map<GroundCheck, number> {
  const marks = new Map<GroundCheck, number>();
  for (const { check } of list) {
    if (marks.has(check)) continue;
    const count = new Map<number, number>();
    for (const v of levelMarks(check.drawing)) count.set(v, (count.get(v) ?? 0) + 1);
    const best = [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    if (best) marks.set(check, best[0]);
  }
  return marks;
}

/**
 * The storeys in the order of the levels written on their own plans; a plan with no level keeps its place among
 * them. Two plans with one level are one storey drawn twice when they stand next to each other (they stay so); apart, the
 * levels do not tell the storeys and nothing is moved. Two titles swapped in the title blocks ("first" on the plan of the second) no longer swap the storeys (P-238).
 */
export function byLevel<T extends { check: GroundCheck }>(list: T[]): T[] {
  const marks = ownLevels(list);
  const at = list.filter((f) => marks.has(f.check)).map((f) => marks.get(f.check)!);
  if (at.some((v, i) => at.indexOf(v) < i && at[i - 1] !== v)) return list;
  const known = list.filter((f) => marks.has(f.check)).sort((a, b) => marks.get(a.check)! - marks.get(b.check)!);
  return list.map((f) => (marks.has(f.check) ? known.shift()! : f));
}

/**
 * One slab for one storey: of two neighbouring plans with one level (the ground floor's plan, and the same floor drawn
 * again on the site's layout) the first one named by a title stays. Both were built, and every storey over them stood
 * one storey too high, with its terraces and its stairs' openings (P-250).
 */
export function eachStoreyOnce<T extends { check: GroundCheck; title: string }>(list: T[]): T[] {
  const marks = ownLevels(list), out: T[] = [];
  for (const f of list) {
    const was = out[out.length - 1], lv = marks.get(f.check);
    if (!was || was.check === f.check || lv === undefined || marks.get(was.check) !== lv) { out.push(f); continue; }
    if (!was.title.trim() && f.title.trim()) out[out.length - 1] = f;
  }
  return out;
}

/** what a storey's slab is laid out with besides its own plan */
export interface FloorMore {
  /** the plan of the storey that stands on this slab */
  above?: GroundCheck;
  /** the plan of the storey under this slab: a stair drawn here and not there starts here, and opens nothing in this slab */
  below?: ParsedDrawing;
  /** the plan that stands on the slab, where another one gives its shape: the roof's, over the last storey's rooms */
  standing?: { drawing: ParsedDrawing; walls: Wall[] };
  /** the cells it covers */
  cells?: boolean[][];
  /** the lowest slab of a building in a sunken yard: the entrances' steps come up through it (entrances.ts) */
  lowest?: boolean;
}

/**
 * The slabs of a building in a sunken yard, bottom to top: each storey once, in the order of its level, each on the plan
 * drawn at its own level. Under rooms on the roof the last of them is the roof's terrace: the shape of the last storey
 * it covers (its terraces too), with the roof plan's own stair, shafts and walls. `low`: the lowest storey's plan.
 */
export function storeysOfSite<T extends { count: number; title: string; sheet: number; check: GroundCheck; voids: Opening[]; under: { drawing: ParsedDrawing; walls: Wall[] }; lay: ReturnType<typeof layoutOnFloor>; make(e?: LayoutEdits, more?: FloorMore): ReturnType<typeof layoutOnFloor> }>(
  design: Layout, list: T[], inputs: DesignInputs, low: ParsedDrawing, roof?: { check: GroundCheck; sheet: number; title: string; rooms: boolean[][] | null } | null,
  /** the engineer said the titles are right, and the levels written on the plans are not */ byTitles = false,
): T[] {
  const each = eachStoreyOnce(byTitles ? list : byLevel(list)), last = each[each.length - 1], total = each.reduce((s, f) => s + f.count, 0);
  const out = underRoomsAbove(design, each, inputs, low);
  if (!last || !roof?.rooms || !inputs.site?.rooms || total >= inputs.floors - 1) return out;
  const cells = out[out.length - 1].lay.layout.inside, X = design.grid.x.map((g) => g.pos), Y = design.grid.y.map((g) => g.pos), REACH = 400;
  // (a deck's boards and a pergola's bars are drawn like walls: only what stands round the rooms is one)
  const by = (p: Pt) => roof.rooms!.some((r, i) => r.some((v, j) => v && p.x > X[i] - REACH && p.x < X[i + 1] + REACH && p.y > Y[j] - REACH && p.y < Y[j + 1] + REACH));
  const more: FloorMore = { cells, below: last.check.drawing, standing: { drawing: roof.check.drawing, walls: roof.check.walls.filter((w) => by({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 })) } };
  const make = (e?: LayoutEdits) => layoutOnFloor(design, last.check, inputs, { ...more, edits: e });
  return [...out, { ...last, sheet: roof.sheet, title: roof.title, count: 1, voids: [], under: more.standing!, make, lay: make() }];
}

/** The storeys bottom to top, each slab covering what the storey over it needs covered (P-237); each storey of its own only. */
export function underRoomsAbove<T extends { count: number; lay: ReturnType<typeof layoutOnFloor>; make(e?: LayoutEdits, more?: FloorMore): ReturnType<typeof layoutOnFloor>; check: GroundCheck; voids: Opening[] }>(design: Layout, list: T[], inputs: DesignInputs, /** the lowest storey's plan: with it, a stair opens only the slabs it comes up through */ low?: ParsedDrawing): T[] {
  return list.map((f, i) => {
    const up = list[i + 1], below = low ? (i ? list[i - 1].check.drawing : low) : undefined;
    if (!up || up.check === f.check || f.count !== 1 || f.lay.closedYard || f.lay.terrace) {
      if (!below) return f;
      const again = (e?: LayoutEdits) => f.make(e, { below, lowest: i === 0 });
      return { ...f, make: again, lay: again() };
    }
    const make = (edits?: LayoutEdits) => layoutOnFloor(design, f.check, inputs, { voids: f.voids, edits, above: up.check, below, lowest: !!low && i === 0 });
    return { ...f, make, lay: make() };
  });
}

/**
 * The layout of another floor on the design floor's axes and columns.
 * `check`: that floor laid over the design floor (columnsThroughFloors), with
 * each column's status on it; a column the floor does not reach is left out.
 *
 * `under`: the design floor is the storey right under this slab, and what it was read from. The slab is then the
 * ceiling of that storey too: every room of it is covered, those this floor's own walls do not enclose included
 * (a mosque's side rooms beside its mezzanine: a terrace). Without it they were left with beams and no slab.
 * `voids`: halls of this floor open to the floor below that its drawing does not cross (openHalls.ts).
 */
export function layoutOnFloor(design: Layout, check: GroundCheck, inputs: DesignInputs, more: { under?: FloorUnder; voids?: Opening[]; edits?: LayoutEdits } & FloorMore = {}): Omit<OtherFloorLayout, "title" | "count" | "below" | "levels"> {
  const at = { below: more.below, standing: more.standing, lowest: more.lowest };
  const whole = layoutOfFloor(design, check, inputs, { voids: more.voids, edits: more.edits, cells: more.cells, ...at });
  const own = (more.cells ? null : setBack(design, whole, (cells, past) => layoutOfFloor(design, check, inputs, { voids: more.voids, edits: more.edits, cells, past, ...at }))) ?? whole;
  if (!more.under && more.above) {
    // a recess of this floor under a room of the next is covered by that room's floor (the entrance under the dressing
    // room was left a hole, and the beam beside it held by nothing: P-237)
    const up = layoutOfFloor(design, more.above, inputs, {}).layout.inside, also = own.layout.inside.map((r, i) => r.map((v, j) => !v && !!up[i]?.[j]));
    if (also.some((r) => r.some(Boolean))) return layoutOfFloor(design, check, inputs, { voids: more.voids, edits: more.edits, also, cells: own.layout.inside.map((r, i) => r.map((v, j) => v || also[i][j])), closeYards: true, ...at });
  }
  if (!more.under) return own;
  // a yard in this floor's corner opens no hole in the ceiling of a room under it (P-145)
  const closed = own.yards.some((o) => wholeBelow(design, o));
  // the cells with a slab on the design floor, enclosed there and not here
  const slabCell = (i: number, j: number) => design.slabs.some((p) => i >= p.xi && i < p.xi2 && j >= p.yi && j < p.yi2);
  const also = design.inside.map((r, i) => r.map((v, j) => v && !own.layout.inside[i]?.[j] && slabCell(i, j)));
  if (!also.some((r) => r.some(Boolean))) return closed ? { ...layoutOfFloor(design, check, inputs, { voids: more.voids, edits: more.edits, closeYards: true, ...at }), top: own, closedYard: true } : own;
  // The floor is the cells this floor's own walls enclose, and those. They are not read a second time with the lines of
  // both floors together: the walls below then stand open here and there, the reading of what is outside is not heard,
  // and the open steps of the entrances became floor (on a mosque: 40 m² of slab, and a 9.5 m beam held by a bracket).
  const cells = withRailedCells(design, own.layout.inside.map((r, i) => r.map((v, j) => v || also[i][j])), also, check.drawing);
  const full = layoutOfFloor(design, check, inputs, { voids: more.voids, also, cells, under: more.under, edits: more.edits, closeYards: true, ...at });
  const xs = design.grid.x.map((g) => g.pos), ys = design.grid.y.map((g) => g.pos);
  let terrace = 0;
  for (const p of full.layout.slabs) if (also[p.xi]?.[p.yi]) terrace += p.area ?? ((xs[p.xi2] - xs[p.xi]) * (ys[p.yi2] - ys[p.yi])) / 1e6;
  // the roof is over this floor's own rooms; a hall open to the floor below has its roof there too
  const top = own.layout.openings?.some((o) => o.w > MAX_WELL && o.h > MAX_WELL) ? layoutOfFloor(design, check, inputs, { noHalls: true, edits: more.edits }) : own;
  return { ...full, top: withoutTerraceColumns(top, full.layout.slabs.filter((p) => also[p.xi]?.[p.yi]), more.edits?.columns), terrace: Math.round(terrace * 10) / 10 };
}

/**
 * A floor set back from the one under it, its outer wall between two axes: the columns of the outer axis stop below it,
 * and the slab ran on to that axis all the same, its beams ending on nothing (8 of 45 real files of several floors).
 * Such a floor ends on the last axis that has columns, and what it has past that stands out from there to its own wall
 * (findProjections). Null where nothing hangs, or where nothing was found to stand out: then it stays as it was, and the
 * beams that hang are told of (issues.ts).
 */
function setBack<F extends ReturnType<typeof layoutOfFloor>>(design: Layout, f: F, again: (cells: boolean[][], past: FloorPast[]) => F): F | null {
  if (design.assumedShafts) return null; // (a project edited before: its floors keep their cells)
  const { inside, columns } = f.layout, cells = inside.map((r) => [...r]);
  const stands = new Set(columns.map((c) => `${c.xi},${c.yi}`)), col = (i: number, j: number) => stands.has(`${i},${j}`);
  const gone: FloorPast[] = [];
  const xs = design.grid.x.map((g) => g.pos), ys = design.grid.y.map((g) => g.pos);
  for (const X of [true, false]) for (const out of [-1, 1] as const) {
    // X: the sides to the left and the right, cells (a, b) with a across the side and b along it
    const A = (X ? xs : ys).length - 1, B = (X ? ys : xs).length - 1, pos = X ? ys : xs;
    const cell = (a: number, b: number) => !!(X ? inside[a]?.[b] : inside[b]?.[a]), at = (a: number, b: number) => (X ? col(a, b) : col(b, a));
    // a beam along the inner axis runs from column to column past this side of the cell
    const carried = (a: number, b: number) => { let lo = false, hi = false; for (let k = 0; k <= B; k++) if (at(a, k)) { if (k <= b) lo = true; if (k > b) hi = true; } return lo && hi; };
    for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) {
      const outer = out < 0 ? a : a + 1, inner = out < 0 ? a + 1 : a;
      if (!cell(a, b) || cell(a + out, b) || !cell(a - out, b)) continue;
      if (at(outer, b) || at(outer, b + 1) || !carried(inner, b)) continue;
      if (X) cells[a][b] = false; else cells[b][a] = false;
      gone.push({ side: `${out < 0 ? "-" : "+"}${X ? "X" : "Y"}` as Cantilever["side"], from: pos[b], to: pos[b + 1] });
    }
  }
  if (!gone.length) return null;
  const next = again(cells, gone);
  const held = gone.every((g) => (next.layout.cantilevers ?? []).filter((c) => c.side === g.side).reduce((s, c) => {
    const [lo, hi] = g.side.endsWith("X") ? [c.min.y, c.max.y] : [c.min.x, c.max.x];
    return s + Math.max(0, Math.min(hi, g.to) - Math.max(lo, g.from));
  }, 0) >= 0.6 * (g.to - g.from));
  return held ? next : null;
}

/** a line this near a cell's side closes it, mm */
const RAIL_REACH = 600;
/**
 * The terrace over the rooms below may run on past their wall to its own parapet or railing: a cell beside it that
 * this floor's own lines close on every other side is floor too (on a mosque, 1.5 m to the building's front). Not the
 * landing of an entrance's steps, whose handrails close it the same way.
 */
export function withRailedCells(design: Pick<Layout, "grid">, cells: boolean[][], terrace: boolean[][], d: ParsedDrawing): boolean[][] {
  const xs = design.grid.x.map((g) => g.pos), ys = design.grid.y.map((g) => g.pos);
  const steps = findSteps(d);
  // a railing is drawn on whatever layer the office uses: every long line but the ones that are no thing standing there
  const lines = d.segments.filter((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) >= 900 && !/cen|center|centre|axis|axes|grid|dim|text|hatch|furn|stair|محور|ابعاد|أبعاد|سلم|فرش/i.test(s.layer));
  const out = cells.map((r) => [...r]), more = terrace.map((r) => [...r]);
  /** a line of this floor crosses the way from the cell's middle to just past its side */
  const closed = (c: Pt, dx: number, dy: number, reach: number) => lines.some((s) => {
    const [p, q, u, v] = dx ? [s.a.y - c.y, s.b.y - c.y, s.a.x - c.x, s.b.x - c.x] : [s.a.x - c.x, s.b.x - c.x, s.a.y - c.y, s.b.y - c.y];
    if (p * q > 0 || p === q) return false;
    const at = (u + ((v - u) * p) / (p - q)) * (dx || dy);
    return at > 0 && at <= reach + RAIL_REACH;
  });
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) {
      if (out[i]?.[j] !== false) continue;
      const w = xs[i + 1] - xs[i], h = ys[j + 1] - ys[j], c = { x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 };
      const sides = [[1, 0, w / 2], [-1, 0, w / 2], [0, 1, h / 2], [0, -1, h / 2]];
      const open = sides.filter(([dx, dy, r]) => !out[i + dx]?.[j + dy] && !closed(c, dx, dy, r));
      const beside = sides.some(([dx, dy, r]) => more[i + dx]?.[j + dy] && !closed(c, dx, dy, r));
      const onSteps = steps.some((s) => s.max.x > xs[i] && s.min.x < xs[i + 1] && s.max.y > ys[j] && s.min.y < ys[j + 1]);
      if (open.length || !beside || onSteps) continue;
      out[i][j] = more[i][j] = changed = true;
    }
  }
  return out;
}
/**
 * The columns that only carry the terrace stop at it. The floor's plan often shows them (the parapet over the wall
 * they stand in), so they are known by what is over them: at a corner of the terrace, no slab of this floor and no beam.
 */
function withoutTerraceColumns(f: Pick<OtherFloorLayout, "layout" | "ids" | "ended">, terrace: Layout["slabs"], raised: Record<string, boolean> = {}): typeof f {
  const at = (ps: Layout["slabs"], i: number, j: number) => ps.some((p) => i >= p.xi && i <= p.xi2 && j >= p.yi && j <= p.yi2);
  const under = (i: number, j: number) => at(terrace, i, j);
  const over = (i: number, j: number) => at(f.layout.slabs, i, j);
  const onBeam = (p: Pt) => f.layout.beams.some((b) => {
    const dx = b.b.x - b.a.x, dy = b.b.y - b.a.y, l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - b.a.x) * dx + (p.y - b.a.y) * dy) / l2));
    return Math.hypot(p.x - b.a.x - t * dx, p.y - b.a.y - t * dy) <= 150;
  });
  const stop = new Set(f.layout.columns.filter((c) => raised[`${c.xi},${c.yi}`] !== true && under(c.xi, c.yi) && !over(c.xi, c.yi) && !onBeam(c.at)).map((c) => c.id));
  if (!stop.size) return f;
  return {
    layout: { ...f.layout, columns: f.layout.columns.filter((c) => !stop.has(c.id)) },
    ids: Object.fromEntries(Object.entries(f.ids).filter(([id]) => !stop.has(id))),
    ended: [...f.ended, ...[...stop].map((id) => f.ids[id] ?? id)],
  };
}

/**
 * The engineer drew a beam where the platform puts one of its own with no slab beside it (the ring round a hall):
 * his is the one that stays, and it takes the wall the other carried. (Beside a slab the two are told as an issue:
 * the slab's panels are made from the grid's beams.)
 */
export function yieldToDrawn(layout: Layout): Layout {
  const free = layout.freeBeams ?? [];
  if (!free.length) return layout;
  const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) <= 300;
  const wall = new Map<string, number>(), out = new Set<string>();
  for (const b of layout.beams) {
    const f = free.find((q) => (near(q.a, b.a) && near(q.b, b.b)) || (near(q.a, b.b) && near(q.b, b.a)));
    if (!f || !noSlabBeside(layout, b.a, b.b)) continue;
    out.add(b.id);
    if (b.carriesWall && f.wall === undefined) wall.set(f.uid, b.wallThickness);
  }
  if (!out.size) return layout;
  return { ...layout, beams: layout.beams.filter((b) => !out.has(b.id)), freeBeams: free.map((f) => (wall.has(f.uid) ? { ...f, wall: wall.get(f.uid) } : f)) };
}
export function layoutOfFloor(design: Layout, check: GroundCheck, inputs: DesignInputs, more: { voids?: Opening[]; also?: boolean[][]; cells?: boolean[][]; /** where the floor goes on past those cells (setBack) */ past?: FloorPast[]; under?: FloorUnder; noHalls?: boolean; edits?: LayoutEdits; closeYards?: boolean; /** the slab is these cells only: the rooms on a roof (roofRooms.ts) */ only?: boolean[][] } & Pick<FloorMore, "below" | "standing" | "lowest">): Pick<OtherFloorLayout, "layout" | "ids" | "ended"> & { yards: { at: Pt; w: number; h: number }[] } {
  const gridX = design.grid.x.map((g) => g.pos), gridY = design.grid.y.map((g) => g.pos);
  const status = new Map(check.columns.map((c) => [c.id, c.status]));
  const at = new Map(design.columns.map((c) => [`${c.xi},${c.yi}`, c]));
  // exactly the building's columns that reach this floor — and none of its own
  const columnOverrides: Record<string, boolean> = {};
  const ended: string[] = [];
  // a pocket balcony in the corner: over the ceiling of the ground floor the corner's column is gone and its cell is no panel
  const pocket = more.also ? null : pocketCells(design), gone = new Set(pocket ? standingPockets(design).map((p) => p.ends.id) : []);
  for (let i = 0; i < gridX.length; i++)
    for (let j = 0; j < gridY.length; j++) {
      const c = at.get(`${i},${j}`);
      // (a column at a corner of the slab over the floor below carries that slab, and ends there)
      const corner = [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]].some(([a, b]) => more.also?.[a]?.[b]);
      const roomed = !more.only || [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]].some(([a, b]) => more.only![a]?.[b]);
      const here = !!c && roomed && (!c.roofPost || !!more.only) && more.edits?.columns[`${i},${j}`] !== false && (more.edits?.columns[`${i},${j}`] === true || corner || (status.get(c.id) !== "outside" && !gone.has(c.id)));
      columnOverrides[`${i},${j}`] = here;
      if (c && !here && !c.roofPost) ended.push(c.id);
    }
  const d = withoutFenceLayer(check.drawing); // already moved onto the design floor
  // Laid out the way the design floor was: when its columns are the architect's
  // (beams run column to column, panels between them), this floor's are too —
  // else every grid cell would become its own slab with a beam on every line.
  const archMode = design.columns.some((c) => c.arch);
  const archColumns = archMode
    ? design.columns.filter((c) => columnOverrides[`${c.xi},${c.yi}`]).map((c) => ({ at: c.at, w: c.arch?.w ?? 300, h: c.arch?.h ?? 300 }))
    : undefined;
  const plot = check.fence ?? [];
  let edges = more.only ? [] : withoutFence(outlineEdges(d), plot), offAxis = more.only ? [] : withoutFence(offAxisWalls(d), plot), walls = check.walls;
  if (!more.only) offAxis = [...offAxis, ...glazedFacades(d, check.drawn ?? [], walls, offAxis)];
  if (more.also && more.under) {
    // the edge of the slab over the rooms below is those rooms' own walls — the lines of theirs that run there, less
    // the ones this floor draws again on the same line (a terrace's parapet over the wall)
    const at = (p: Pt) => { for (let i = 0; i + 1 < gridX.length; i++) for (let j = 0; j + 1 < gridY.length; j++) if (more.also![i]?.[j] && p.x > gridX[i] - 300 && p.x < gridX[i + 1] + 300 && p.y > gridY[j] - 300 && p.y < gridY[j + 1] + 300) return true; return false; };
    const mid = (s: { a: Pt; b: Pt }) => ({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });
    const again = (s: { a: Pt; b: Pt }) => offAxis.some((o) => [s.a, s.b, mid(s)].every((p) => {
      const dx = o.b.x - o.a.x, dy = o.b.y - o.a.y, l = Math.hypot(dx, dy) || 1;
      const t = ((p.x - o.a.x) * dx + (p.y - o.a.y) * dy) / l;
      return t > -600 && t < l + 600 && Math.abs((p.x - o.a.x) * dy - (p.y - o.a.y) * dx) / l < 400;
    }));
    const theirs = more.under.offAxis.filter((o) => at(mid(o)) && !again(o));
    offAxis = [...offAxis, ...theirs];
    edges = [...edges, ...more.under.edges.filter((s) => at(mid(s)))];
    walls = [...walls, ...more.under.walls.filter((w) => at(mid(w)) && !walls.some((v) => v.orientation === w.orientation && Math.hypot(mid(v).x - mid(w).x, mid(v).y - mid(w).y) < 300))];
  }
  const free = more.edits?.free;
  const base0 = proposeWithSystems(more.standing?.walls ?? check.walls, detectDoors(d), inputs, { gridX, gridY, ...(design.guests ? { guests: design.guests } : {}), ...(design.settled ? { settled: design.settled } : {}), ...(design.axisNames ? { axisNames: design.axisNames } : {}), columnOverrides, edges, archColumns, offAxisWalls: offAxis, steps: findSteps(d), alsoInside: more.also, ...(pocket && !more.only ? { notInside: pocket } : {}), ...(more.only ?? more.cells ? { cells: more.only ?? more.cells } : {}),
    // the engineer's edits of this floor (floorEdits.ts)
    ...(more.edits?.beams && Object.keys(more.edits.beams).length ? { beamOverrides: more.edits.beams } : {}),
    ...(free?.beams?.length ? { freeBeams: free.beams } : {}),
    ...(free?.removedSloped?.length ? { skipSloped: free.removedSloped } : {}),
    ...(free?.slabs?.length ? { freeSlabs: free.slabs } : {}),
  });
  // (on a terrace the outline carries a parapet where no room's wall stands)
  const base = more.standing ? { ...base0, beams: base0.beams.map((b) => (!b.carriesWall && isPerimeterBeam(base0, b) ? { ...b, carriesWall: true, wallThickness: ROOF.parapetThickness } : b)) } : base0;
  // what goes up through the slab is read on the plan that stands on it
  const on = more.standing?.drawing ?? d;
  // read the way the design floor was: its bent concrete walls are walls here too
  const own = design.cores && !design.coresUnread ? readCores(on, [...findStairs(on), ...findRoundStairs(on)], undefined, design.assumedShafts) : { openings: findShafts(on, design.assumedShafts), cores: undefined };
  const shafts = design.assumedShafts ? own.openings : askedLifts(own.openings, own.cores);
  const climbs = more.only ? [] : climbingStairs(findStairs(on), Math.min(...storeyHeights(inputs))).stairs, from = more.below && climbs.length ? [...findStairs(more.below), ...findSteps(more.below), ...findUnreadStairs(more.below, [])] : null;
  const ownStairs = from ? climbs.filter((s) => from.some((q) => q.min.x < s.max.x && q.max.x > s.min.x && q.min.y < s.max.y && q.max.y > s.min.y)) : climbs;
  const yards = more.only ? [] : openCorners(base, check.walls, d.segments, [...shafts, ...ownStairs.map(boxOpening)], yardNames(on));
  const corners = more.closeYards ? yards.filter((o) => !wholeBelow(design, o)) : yards;
  // (over the rooms on a roof nothing goes on up: the stair and the lift end under this slab)
  const openings = more.only ? [] : asShafts(applyFreeOpenings([...shafts, ...roundStairOpenings(findRoundStairs(on)), ...corners, ...(more.voids ?? [])].filter((o) => !more.noHalls || !(o.w > MAX_WELL && o.h > MAX_WELL)), free), design.cores);
  // its balconies, and where it stands out past the building's last axis: a slab carried beyond the façade beam
  const pockets = pocket && !more.only ? pocketBalconies(design, base, inputs.floorHeight) : [];
  const found = more.only ? [] : [...pockets, ...findCantilevers(d, base).filter((c) => !pockets.some((p) => p.beamId === c.beamId && p.side === c.side))];
  const { balconies, rooms: projections } = more.only ? { balconies: [], rooms: [] } : design.assumedShafts ? { balconies: found, rooms: findProjections(check.walls, base, inputs.floorHeight, found) } : standingOut(check.walls, base, inputs.floorHeight, found, more.past);
  // …and what the engineer said is a slab standing out (standOut.ts)
  const cantilevers = more.only ? [] : [...balconies, ...projections, ...standSlabs(base, free?.stands, [...balconies, ...projections])].map((c, k) => ({ ...c, id: `K${k + 1}` }));
  const edged = applySlabEdges(
    removeVoidPanels(markWetPanels({ ...base, ...(corners.length ? { warnings: [...base.warnings, `open-corner:${corners.length}`] } : {}), openings, ...(design.minarets?.length ? { minarets: design.minarets } : {}), stairs: stairsWithin(ownStairs, base), cantilevers }, roomNames(on))),
    offAxis, edges, inputs, walls, more.edits?.beams,
  );
  // a terrace that goes on round the building, along a sloped façade too, and the posts at the terraces' tips
  if (inputs.site && !more.only) {
    const list = [...(edged.cantilevers ?? []), ...findTerraceBands(d, edged, edged.cantilevers ?? [])];
    edged.cantilevers = list.map((c, k) => { const posts = c.projects ? [] : tipPosts(on, c); return { ...c, id: `K${k + 1}`, ...(posts.length ? { posts: posts.map((q) => ({ ...q, high: more.standing ? 1200 : inputs.floorHeight })) } : {}) }; });
    const bare = bareTerraces(d, edged).length;
    if (bare) edged.warnings = [...edged.warnings, `terrace-bare:${bare}`];
  }
  const cut = free?.cuts?.length || free?.slabs?.length ? applySlabCuts(edged, free.cuts) : edged, cutOut = more.lowest && !more.only ? openEntrances(cut, inputs.site) : cut;
  const layout0 = markBareSides(withStairTrimmers(yieldToDrawn(more.edits?.systems && inputs.system !== "flat" ? applySystemChoices(cutOut, more.edits.systems) : cutOut), inputs.system), inputs.system), layout1 = more.only || more.standing ? layout0 : sayPanelLevels(layout0, placedLevels(d)), layout2 = more.lowest && !more.only ? sayYardCover(layout1, check.walls, roomNames(on), inputs.site) : layout1, layout = more.only || more.standing ? layout2 : sayUnread(layout2, d, inputs, plot, free?.stands?.length ? (l) => !!standFor(l, free.stands) : undefined);
  const ids: Record<string, string> = {};
  for (const c of layout.columns) {
    const b = at.get(`${c.xi},${c.yi}`);
    if (b) ids[c.id] = b.id;
  }
  // the building's own columns, held by the same face on every floor (columnFace.ts)
  const held = new Map(design.columns.map((c) => [c.id, c.face])), faced = design.columns.some((c) => c.face) ? { ...layout, columns: layout.columns.map((c) => { const face = held.get(ids[c.id] ?? ""); return { ...c, face }; }) } : layout;
  return { layout: faced, ids, ended, yards };
}

/**
 * How many floor slabs have each plan. The building has `storeys` storeys, so
 * `storeys − 1` floor slabs and a roof; the other floors take their counts
 * first (never more than there are), the design floor takes the rest.
 */
export function shareFloorSlabs(storeys: number, counts: number[]): { others: number[]; design: number } {
  let left = Math.max(0, Math.floor(storeys) - 1);
  const others = counts.map((c) => {
    const n = Math.min(left, Math.max(0, Math.floor(c) || 0));
    left -= n;
    return n;
  });
  return { others, design: left };
}
