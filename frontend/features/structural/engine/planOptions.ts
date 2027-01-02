// From a plan as read to what its layout starts from — one path for the page and for the walks over real drawings. The
// walk had its own, written by hand: it took every drawn column however few, never moved a column into its wall and did
// not turn a plan drawn at an angle, so its figures were not those of the page (VR-02).
import type { ArchColumn } from "./archColumns";
import type { LayoutOptions } from "./layout";
import { levelDrawing } from "./level";
import { settledColumns } from "./planFit";
import { readPlan, type Loaded } from "./planLayout";
import type { DesignInputs, ParsedDrawing } from "./types";

/** the architect's own columns are the building's, unasked: four of them at least, and not those of a part of it only */
export const usesArchitectsColumns = (plan: Loaded) => plan.archColumns.length >= 4 && !plan.partColumns;

/** a new drawing's plan, turned onto the axes and read */
export const openPlan = (name: string, title: string, sheet: ParsedDrawing): Loaded => readPlan(name, title, levelDrawing(sheet));

/** what a project edited on an older reading keeps */
export interface Kept { archAxes?: LayoutOptions["archAxes"]; keptAxes?: boolean; oldAxes?: boolean; oldFloor?: boolean; oldSloped?: boolean }
const walls = (l: Loaded, k: Kept): LayoutOptions => ({
  edges: l.edges, offAxisWalls: l.offAxis, steps: l.steps, archAxes: k.archAxes,
  ...(l.axisNames ? { axisNames: l.axisNames } : {}), ...(l.assumedShafts ? {} : { reachWalls: true }),
  ...(k.oldFloor ? { oldFloor: true } : {}), ...(k.oldSloped ? { oldSloped: true } : {}),
});

/** columns on straight axes that would stand in a corridor, moved into the walls (planFit.ts); null when none is */
export const settledOn = (l: Loaded, inputs: DesignInputs, kept: Kept) => settledColumns(l.walls, l.doors, inputs, walls(l, kept), l.openings);

/** the options of the automatic proposal, with the columns it starts from */
export function proposalOptions(l: Loaded, kept: Kept, from: { archColumns?: ArchColumn[]; settled?: LayoutOptions["settled"]; keptPlaces?: number }): LayoutOptions {
  return {
    archColumns: from.archColumns,
    ...(from.settled ? { settled: from.settled } : {}), ...(from.keptPlaces ? { keptPlaces: from.keptPlaces } : {}),
    ...walls(l, kept), ...(kept.keptAxes ? { keptAxes: true } : {}), ...(kept.oldAxes ? { oldAxes: true } : {}),
  };
}

/** the same for a drawing opened for the first time, with nothing answered or edited */
export function firstOptions(l: Loaded, inputs: DesignInputs): LayoutOptions {
  const kept: Kept = { archAxes: l.axes ?? undefined };
  if (usesArchitectsColumns(l)) return proposalOptions(l, kept, { archColumns: l.archColumns });
  const s = settledOn(l, inputs, kept);
  return proposalOptions(l, kept, { archColumns: s?.archColumns, settled: s?.settled });
}
