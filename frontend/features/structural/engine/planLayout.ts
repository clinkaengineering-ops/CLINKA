// One plan, read and laid out — with the engineer's edits. The page and the tests run this same path.
import { withStairTrimmers } from "./stairTrimmers";
import { checkGroundFloor } from "./groundCheck";
import { layoutOnFloor } from "./floorDesign";
import { MAX_STOREYS_ON_BEAM, pocketCorners, pocketsOnAxes, withPockets } from "./pocketCorner";
import { detectDoors, detectWalls, outlineEdges, type Door } from "./walls";
import { markWetPanels } from "./systems";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import { findArchColumns, findShafts, type ArchColumn } from "./archColumns";
import { readCores } from "./coreReading";
import type { CoreShape } from "./coreShapes";
import { removeVoidPanels } from "./openings";
import { findAxes, type FoundAxes } from "./axes";
import { namedWindows } from "./symbols";
import { windowMarks } from "./windowShapes";
import type { WindowBox } from "./columnFace";
import { boxOpening, openCorners, yardNames } from "./planFit";
import { climbingStairs, findStairs, findSteps, findUnreadStairs, groundRise, splitOutsideStairs, stairsWithin, type Stair, type Steps, type UnreadStair } from "./stairs";
import { findDomes, findMinarets, findRoundStairs, roundStairOpenings, type RoundStair } from "./specialElements";
import { findCantilevers, standingOut } from "./cantilevers";
import { applySlabEdges } from "./slabEdges";
import { glazedFacades, offAxisWalls, type OffAxisWall } from "./unread";
import { standAlong } from "./orientation";
import { withFaces } from "./columnFace";
import { sayArchApart } from "./edgeLines";
import { withStands } from "./standOut";
import { staleEdits } from "./editIdentity";
import { beamRuns } from "./slopedBeams";
import { readAxisNames, type AxisNames } from "./axisNames";
import { askedLifts, withLiftCores } from "./liftCore";
import { applyFreeOpenings, bakeFreeAxes, openingKey, resolveFreeColumns, slopedKey, type FreeElements } from "./freeElements";
import { applySlabCuts } from "./slabCuts";
import { markBareSides } from "./bareSides";
import { isEdited, type LayoutEdits } from "./edits";
import { applySystemChoices, choiceOf, proposeWithSystems } from "./systemChoice";
import { columnsOfPartOnly } from "./autoColumns";
import { lessFence, withoutFenceLayer, withoutOuterRing } from "./fence";
import { gridOfLayout, mergeEdits, onGrid, staleFloorEdits } from "./floorEdits";
import { storeyHeights } from "./storeys";
import type { LayoutOptions } from "./layout";
import type { DesignInputs, Layout, ParsedDrawing, Wall } from "./types";

export interface Loaded {
  name: string;
  sheetTitle: string;
  drawing: ParsedDrawing;
  walls: Wall[];
  doors: Door[];
  archColumns: ArchColumn[];
  /** as they were read before P-165 and P-166, when that was otherwise: a project edited on that reading keeps it */
  archBefore?: ArchColumn[];
  /** wall lines incl. slanted ones, to tell inside from outside */
  edges: ParsedDrawing["segments"];
  /** sloped and curved walls: no axis for them, their weight goes on the slab */
  offAxis: OffAxisWall[];
  /** the plot's fence, told from the building's walls and left out of `walls`, `edges` and `offAxis` (fence.ts) */
  fence?: Wall[];
  /** the walls and lines as read, fence and all: what the engineer goes back to when it is no fence */
  asRead?: Pick<Loaded, "walls" | "edges" | "offAxis">;
  /** the drawn columns are those of a part of the building only (an annex): not taken for the whole's unasked */
  partColumns?: boolean;
  /** elevator shafts / light wells drawn on the column layer */
  openings: { at: { x: number; y: number }; w: number; h: number }[];
  /** the bent concrete walls of the lifts and stairs (absent in projects saved before they were read) */
  cores?: CoreShape[];
  /** the openings and columns as read without them, for a project edited on that reading; absent when nothing differs */
  beforeCores?: Pick<Loaded, "openings" | "archColumns">;
  /** the openings as read while a lift's name was taken as proof of concrete walls, and any cross as a hole; absent when nothing differs */
  beforeAsked?: Loaded["openings"];
  /** set by withAssumedShafts */
  assumedShafts?: boolean;
  /** stairs found from their tread lines */
  stairs: Stair[];
  /** round stairs: treads fanning out of one centre */
  roundStairs: RoundStair[];
  steps?: Steps[];
  unreadStairs?: UnreadStair[];
  /** room names (decoded) — bathrooms and kitchens get solid lowered slabs */
  rooms: { at: { x: number; y: number }; text: string }[];
  /** the architect's axes: on a layer named for them, or known by their bubbles (then with their names) */
  axes: FoundAxes | null;
  /** what he calls them, whichever way they were found (axisNames.ts); absent when nothing is written */
  axisNames?: AxisNames;
  /** how many windows the architect placed as blocks he named so (symbols.ts); absent when none */
  windows?: number;
}

const onlyPart = (cols: ArchColumn[], walls: Wall[]) => cols.length >= 4 && columnsOfPartOnly(cols, walls);
/** They stand in a corner of what is drawn: a sheet of two plans side by side, the columns filled in one of them alone (P-166) */
const inOneCorner = (cols: ArchColumn[], walls: Wall[]) => {
  const run = (v: number[]) => v.reduce((m, x) => Math.max(m, x), -Infinity) - v.reduce((m, x) => Math.min(m, x), Infinity);
  return cols.length >= 4 && (["x", "y"] as const).some((k) => run(cols.map((c) => c.at[k])) < 0.6 * run(walls.flatMap((w) => [w.a[k], w.b[k]])));
};
/** Everything read on one plan. */
export function readPlan(name: string, sheetTitle: string, drawing: ParsedDrawing): Loaded {
  // every stair the plan shows: those between floors, round ones, steps up to an entrance — and what stands on
  // the architect's stairs layer that is none of them
  const stairs = findStairs(drawing), roundStairs = findRoundStairs(drawing), steps = findSteps(drawing);
  const allColumns = findArchColumns(drawing), before = findArchColumns(drawing, true);
  const core = readCores(drawing, [...stairs, ...roundStairs], allColumns), archColumns = core.archColumns, older = readCores(drawing, [...stairs, ...roundStairs], allColumns, true).openings;
  // none of them was read before P-166: found in one corner of the sheet (what was read then may have been the seats of a table)
  const onlyNow = archColumns.every((c) => !before.some((o) => Math.hypot(o.at.x - c.at.x, o.at.y - c.at.y) < 100));
  const house = withoutFenceLayer(drawing);
  const walls = detectWalls(house), at = archColumns.map((c) => c.at), sloped = withoutOuterRing(offAxisWalls(house), walls, at), read = { walls, edges: outlineEdges(house), offAxis: [...sloped, ...glazedFacades(house, at, walls, sloped)] };
  const plot = lessFence(read, archColumns.map((c) => c.at)), windows = namedWindows(drawing).length, axisNames = readAxisNames(drawing);
  return {
    name, sheetTitle, drawing,
    ...read,
    ...(plot ? { ...plot, asRead: read } : {}),
    doors: detectDoors(drawing),
    archColumns,
    ...(before.length !== archColumns.length || (before.length && onlyNow) ? { archBefore: before } : {}),
    partColumns: onlyPart(archColumns, plot?.walls ?? read.walls) || (onlyNow && inOneCorner(archColumns, plot?.walls ?? read.walls)),
    openings: askedLifts(core.openings, core.cores),
    ...(core.openings.some((o) => o.kind === "shaft") || older.length !== core.openings.length ? { beforeAsked: older } : {}),
    cores: core.cores,
    ...(core.cores.length ? { beforeCores: { openings: findShafts(drawing, true), archColumns: allColumns } } : {}),
    stairs, roundStairs, steps, unreadStairs: findUnreadStairs(drawing, [...stairs, ...roundStairs, ...steps]),
    rooms: roomNames(drawing),
    axes: findAxes(drawing),
    ...(axisNames ? { axisNames } : {}),
    ...(windows ? { windows } : {}),
  };
}
/** The plan as it was read before the bent concrete walls were: for a project edited on that reading (P-169). */
export function withoutCores(l: Loaded): Loaded {
  return { ...l, ...l.beforeCores, cores: undefined };
}
/** …and as it was read while a lift's name was taken as proof of concrete walls. */
export function withAssumedShafts(l: Loaded): Loaded {
  return { ...l, openings: l.beforeAsked ?? l.openings, assumedShafts: true };
}
/** Room names from the plan, decoded from old Arabic CAD fonts. */
function roomNames(drawing: ParsedDrawing) {
  const kc = fileUsesKeyCodedArabic(drawing.texts);
  return drawing.texts.map((x) => ({ at: x.at, text: decodeArabic(x.text, kc) }));
}

const WINDOWS = new WeakMap<ParsedDrawing, WindowBox[]>();
/** the places of the plan drawn as windows, read once for a drawing (windowShapes.ts) */
function windowsOf(ld: Loaded): WindowBox[] {
  let w = WINDOWS.get(ld.drawing);
  if (!w) WINDOWS.set(ld.drawing, (w = windowMarks(ld.drawing, ld.walls, ld.doors).map(({ min, max }) => ({ min, max }))));
  return w;
}

/** Shafts become slab openings; bathrooms and kitchens get solid lowered slabs. */
export function finishLayout(l: Layout, ld: Loaded, inputs: DesignInputs, free?: FreeElements, keepBeams?: Record<string, boolean>): Layout {
  // steps outside the building's floor (an entrance) stand on the ground: not a stair between floors
  // …and neither are the entrance's steps inside it, too few to climb a storey
  const climb = climbingStairs(ld.stairs, Math.min(...storeyHeights(inputs)));
  const st = splitOutsideStairs(climb.stairs, l), steps = [...(ld.steps ?? []), ...climb.steps];
  // a round stair inside the building leaves a hole in the floor; a tight one in a mosque or a hall is a minaret's
  const round = splitOutsideStairs(ld.roundStairs ?? [], l).inside;
  const minarets = findMinarets(ld.drawing, ld.roundStairs ?? [], inputs.buildingType === "assembly");
  const domes = findDomes(ld.drawing, inputs.buildingType === "assembly");
  const corners = openCorners(l, ld.walls, ld.drawing.segments, [...ld.openings, ...st.inside.map(boxOpening)], yardNames(ld.drawing));
  const raised = groundRise({ stairs: st.inside, steps }, inputs);
  const apart = sayArchApart(l, ld.archColumns);
  const warnings = [...l.warnings, ...(apart ? [apart] : []), ...(raised ? [`ground-raised:${(raised.rise / 1000).toFixed(2)}`] : []), ...(corners.length ? [`open-corner:${corners.length}`] : []), ...(round.length ? [`round-stairs:${round.length}`] : []), ...(minarets.length ? [`minarets:${minarets.length}`] : []), ...(domes.length ? [`domes:${domes.length}`] : []), ...(st.outside.length ? [`stairs-outside:${st.outside.length}`] : []), ...(steps.length ? [`steps-found:${steps.length}`] : []), ...(ld.unreadStairs?.length ? [`stairs-unread:${ld.unreadStairs.length}`] : []), ...(st.inside.some((s) => s.angle !== undefined) ? [`stair-at-angle:${st.inside.filter((s) => s.angle !== undefined).map((s) => s.id).join(",")}`] : []), ...(ld.drawing.leveledBy !== undefined ? [`plan-leveled:${ld.drawing.leveledBy}`] : [])];
  const lift = withLiftCores(applyFreeOpenings([...ld.openings, ...roundStairOpenings(round), ...corners], free), ld.cores, free?.cores);
  if (lift.lost) warnings.push("lift-core-lost");
  // …and where rooms stand out past the last of the architect's columns, no farther than a slab is carried (RD-13)
  const found = findCantilevers(ld.drawing, l), out = ld.archColumns.length >= 4 && !ld.assumedShafts ? standingOut(ld.walls, l, inputs.floorHeight, found) : { balconies: found, rooms: [] };
  const done = removeVoidPanels(markWetPanels({ ...l, warnings, openings: lift.openings, roundStairs: round, minarets, ...(lift.cores ? { cores: lift.cores } : {}), ...(lift.coresUnread ? { coresUnread: true } : {}), ...(ld.assumedShafts ? { assumedShafts: true } : {}), ...(domes.length ? { domes } : {}), stairs: stairsWithin(st.inside, l), steps, unreadStairs: ld.unreadStairs, cantilevers: withStands(l, [...out.balconies, ...out.rooms].map((c, k) => ({ ...c, id: `K${k + 1}` })), free?.stands) }, ld.rooms));
  // where a sloped wall is the slab's edge: the pieces outside the grid and the panels it cuts
  // …and the pieces the engineer cut out of the slabs, out of the outlines that leaves (slabCuts.ts)
  return { ...markBareSides(withStairTrimmers(withFaces(standAlong(applySlabCuts(applySlabEdges(done, ld.offAxis, ld.edges, inputs, ld.walls, keepBeams), free?.cuts), ld.walls), ld.walls, inputs, windowsOf(ld)), inputs.system), inputs.system), drawingUnits: { source: ld.drawing.unitSource, scale: ld.drawing.unitScale } };
}


/**
 * The proposal's options with the pocket balconies of the floor above in them (pocketCorner.ts); `above`: that floor's
 * drawing — the one plan every floor above the ground floor has. The same options back when there is none.
 */
export function optionsWithPockets(ground: Loaded, above: ParsedDrawing, inputs: DesignInputs, opts: LayoutOptions): LayoutOptions {
  if (inputs.floors < 2 || inputs.floors - 1 > MAX_STOREYS_ON_BEAM || !opts.settled || !opts.archColumns) return opts;
  const first = finishLayout(proposeWithSystems(ground.walls, ground.doors, inputs, opts), ground, inputs);
  const check = checkGroundFloor(above, first, ground.walls);
  if (!check) return opts;
  return withPockets(opts, first, pocketCorners(first, layoutOnFloor(first, check, inputs).layout, check.walls, check.drawing, { walls: ground.walls, doors: ground.doors }));
}

/** The axes the edits' keys are read on: the proposal's, with those of the columns drawn off the axes. */
export function bakedOn(e: LayoutEdits, auto: Layout): LayoutEdits {
  const g = gridOfLayout(auto);
  return bakeFreeAxes(onGrid(e, g).edits, g.x, g.y);
}

/** The plan with the engineer's edits on the automatic proposal `auto`; `floor`: one floor's own edits on top, keyed on the edited plan's axes. */
export function layoutWithEdits(loaded: Loaded, auto: Layout, given: LayoutEdits, inputs: DesignInputs, baseOpts: LayoutOptions, floor?: LayoutEdits): Layout {
  if (!isEdited({ ...given, floors: undefined, columnTops: undefined }) && !floor) {
    const gone = staleFloorEdits(given, gridOfLayout(auto), new Set());
    return gone ? { ...auto, warnings: [...auto.warnings, `edits-stale:${gone}`] } : auto;
  }
  const grid = gridOfLayout(auto);
  const moved = onGrid(given, grid);
  let edits = moved.edits;
  if (floor) {
    edits = bakeFreeAxes(edits, grid.x, grid.y);
    edits = mergeEdits(edits, onGrid(floor, { x: edits.gridX ?? grid.x, y: edits.gridY ?? grid.y }).edits);
  }
  // columns the engineer drew off the grid get their axes first (freeElements.ts); with none drawn this changes nothing
  const drawn = resolveFreeColumns(edits, grid.x, grid.y);
  // …a column that stops under this floor stays off it, drawn or not
  if (floor) for (const [k, v] of Object.entries(floor.columns)) if (!v) { drawn.edits.columns = { ...drawn.edits.columns, [k]: false }; delete drawn.sizes[k]; }
  baseOpts = pocketsOnAxes(baseOpts, drawn.edits.gridX ?? grid.x, drawn.edits.gridY ?? grid.y);
  const editedLayout = finishLayout(
    proposeWithSystems(
      loaded.walls,
      loaded.doors,
      inputs,
      {
        ...baseOpts,
        gridX: drawn.edits.gridX ?? grid.x,
        gridY: drawn.edits.gridY ?? grid.y,
        // (the platform's own axis for a pocket balcony's column stays one that is there for it only)
        ...(drawn.edits.guests ? { guests: { x: [...(baseOpts.guests?.x ?? []), ...drawn.edits.guests.x], y: [...(baseOpts.guests?.y ?? []), ...drawn.edits.guests.y] } } : {}),
        columnOverrides: drawn.edits.columns,
        beamOverrides: drawn.edits.beams,
        ...(Object.keys(drawn.sizes).length ? { columnSizes: drawn.sizes } : {}),
        ...(edits.free?.beams?.length ? { freeBeams: edits.free.beams } : {}),
        ...(edits.free?.removedSloped?.length ? { skipSloped: edits.free.removedSloped } : {}),
        ...(edits.free?.slabs?.length ? { freeSlabs: edits.free.slabs } : {}),
      },
      auto,
    ),
    loaded,
    inputs,
    edits.free,
    drawn.edits.beams,
  );
  // the slabs whose system the engineer set (not under a flat slab: it is the whole floor)
  const out = inputs.system === "flat" ? editedLayout : applySystemChoices(editedLayout, edits.systems);
  // saved edits that point at nothing on the drawing as it is read now: said, not passed over
  const stale = staleEdits(drawn.edits, out.grid.x.length, out.grid.y.length, new Set(beamRuns(out, loaded.offAxis).map((r) => slopedKey(r))), new Set(loaded.openings.map((o) => openingKey(o)))).total + moved.lost
    + (floor ? 0 : staleFloorEdits(inputs.system === "flat" ? { ...edits, systems: undefined } : edits, gridOfLayout(out), new Set(choiceOf(editedLayout.slabs, edits.systems ?? {}).values())));
  return stale ? { ...out, warnings: [...out.warnings, `edits-stale:${stale}`] } : out;
}
