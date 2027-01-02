// One drawing through the whole workflow, stage by stage, as the page takes it: read, sheets, the plan, columns and beams,
// the design, the platform's own checks, the sheets, the DXF written and read back, the analysis model.
//
// It answers with one flat row of figures — what was read, what was laid out, what was designed, what failed, and the
// stage where it stopped — so that the same drawing walked after a change can be compared with itself before it.
// Nothing here judges whether the design is right: a row says what the platform DID with the drawing.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { parseDxf } from "../dxfParser";
import { cropToSheet, findSheets } from "../sheets";
import { classifySheets, listFloors, openedFloor } from "../buildingFloors";
import { pickDesignFloor } from "../groundFirst";
import { finishLayout } from "../planLayout";
import { firstOptions, openPlan, usesArchitectsColumns } from "../planOptions";
import { proposeWithSystems } from "../systemChoice";
import { NO_EDITS } from "../edits";
import { designWhole, withFloorPockets, type BuildingPlans } from "../wholeBuilding";
import { drawingSetDxf } from "../sheetRender";
import { buildModel } from "../buildingModel";
import { runQuality } from "../quality/run";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs, ParsedDrawing } from "../types";
import { classify } from "./classify";

/** the same inputs for every drawing of the corpus: a walk compares the platform with itself, not buildings with each other */
export const CORPUS_INPUTS: DesignInputs = { ...TEST_INPUTS, floors: 4, floorHeight: 3000, buildingType: "residential" } as DesignInputs;
/** more drawn lines than this are not walked: a sheet of many drawings, hours of work */
export const MAX_SEGMENTS = 350_000;
/** more columns than this are not one building */
export const MAX_COLUMNS = 160;

export type WalkRow = Record<string, string | number | boolean | null>;

const clean = (s: unknown) => String(s).replace(/[\t\r\n]+/g, " ").slice(0, 140);

/**
 * The row of one drawing. `move`: the drawing is first moved bodily by this much (mm), for the check that a drawing
 * read in another place is read the same. `only`: stop after the layout (the reading and the columns alone).
 */
export function walkDrawing(text: string, name: string, opts: { move?: { x: number; y: number }; only?: "layout"; inputs?: DesignInputs; onStage?: (s: string) => void } = {}): WalkRow {
  const row: WalkRow = { status: "", stage: "", why: "" }, inputs = opts.inputs ?? CORPUS_INPUTS;
  const end = (status: string, why = ""): WalkRow => {
    row.status = status;
    row.why = clean(why);
    const c = classify({ status, stage: String(row.stage), why: String(row.why), fail: String(row.fail ?? "") });
    row.category = c?.category ?? "";
    row.nature = c?.nature ?? "";
    return row;
  };
  let stage = "read";
  const at = (s: string) => { stage = s; opts.onStage?.(s); };
  try {
    const d = parseDxf(text) as ParsedDrawing & Record<string, any>;
    if (opts.move) moveDrawing(d, opts.move.x, opts.move.y);
    Object.assign(row, { segments: d.segments.length, unit: d.unitScale, unitFrom: d.unitSource, factor: d.drawnScale ?? 1, scaleFrom: d.scaleFrom ?? "", doubt: d.scaleDoubt ? JSON.stringify(d.scaleDoubt) : "", w: Math.round((d.bounds.max.x - d.bounds.min.x) / 1000), h: Math.round((d.bounds.max.y - d.bounds.min.y) / 1000) });
    if (d.segments.length > MAX_SEGMENTS) { row.stage = stage; return end("BLOCKED", "too many lines to walk here: " + d.segments.length); }
    at("sheets");
    const sheets = findSheets(d), infos: any[] = sheets.length > 1 ? classifySheets(d, sheets) : [];
    Object.assign(row, { sheets: sheets.length, plans: infos.filter((s) => s.role === "plan").length, unsure: infos.filter((s) => !s.sure).length });
    at("plan");
    const pick = sheets.length > 1 ? pickDesignFloor(d, sheets) : null, title = pick?.sheet.title ?? sheets[0]?.title ?? "";
    const loaded = openPlan(name, title, pick ? cropToSheet(d, pick.sheet) : d);
    Object.assign(row, { title: clean(title), walls: loaded.walls.length, doors: loaded.doors.length, archCols: loaded.archColumns.length, stairs: loaded.stairs.length, offAxis: loaded.offAxis.length });
    if (loaded.walls.length < 10) { row.stage = stage; return end("UNSUPPORTED", "no floor plan found: fewer than ten walls read"); }
    at("layout");
    // the file's other floors, as the page lists them: each is designed from its own plan
    const ref = pick ? sheets.indexOf(pick.sheet) : -1, floors = sheets.length > 1 ? listFloors(d, sheets, infos.filter((s) => s.role === "plan").map((s) => s.sheet), ref) : [];
    const plans: BuildingPlans = { loaded, raw: sheets.length > 1 ? { drawing: d, sheets } : null, floors, designFloor: openedFloor(floors, String(ref), title), answers: {}, floorCounts: {}, hallSlab: {} };
    row.floorsRead = floors.length;
    const options = withFloorPockets(plans, firstOptions(loaded, inputs), inputs);
    const layout = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, options), loaded, inputs);
    const slabArea = Math.round(layout.slabs.reduce((s, p) => s + (p.max.x - p.min.x) * (p.max.y - p.min.y), 0) / 1e6);
    Object.assign(row, { columns: layout.columns.length, beams: layout.beams.length, slabs: layout.slabs.length, slabArea, layoutWarn: layout.warnings.length });
    const tooLarge = layout.warnings.find((w) => w.startsWith("grid-too-large:"));
    if (tooLarge) { row.stage = stage; return end("REVIEW", `not one building: grid too-large (${tooLarge.split(":").slice(1, 3).join(" x ")} axes)`); }
    if (layout.warnings.includes("no-grid") || !layout.slabs.length || !layout.columns.length) { row.stage = stage; return end("FAIL", "no structural layout: " + (layout.warnings.includes("no-grid") ? "no grid" : `${layout.columns.length} columns, ${layout.slabs.length} slabs`)); }
    if (layout.columns.length > MAX_COLUMNS) { row.stage = stage; return end("REVIEW", `too many columns for one building (${layout.columns.length}): several buildings or a site plan read as one`); }
    if (opts.only === "layout") { row.stage = "layout-only"; return end("PASS"); }
    at("design");
    const whole = designWhole(plans, NO_EDITS, options, inputs);
    if (!whole) { row.stage = stage; return end("FAIL", "no structural layout: the whole building could not be laid out"); }
    const { design, set, bbs } = whole;
    Object.assign(row, { rc: design.quantities.concrete, steel: (design.quantities as any).steel ?? null, badColumns: design.columns.filter((c) => !c.ok).length, badBeams: design.beams.filter((b) => !b.ok).length, warnings: design.warnings.length, warnKinds: [...new Set(design.warnings.map((w) => w.split(":")[0]))].join(","), biggest: Math.max(...design.columns.map((c) => Math.max(c.b, c.t))), thickest: Math.max(...design.columns.map((c) => Math.min(c.b, c.t))) });
    row.sheetsOut = set.sheets.length;
    at("checks");
    const read = { drawing: loaded.drawing, walls: loaded.walls, doors: loaded.doors, archColumns: usesArchitectsColumns(loaded) ? loaded.archColumns : [], rooms: loaded.rooms };
    const checks = runQuality({ layout: whole.layout, design, inputs, set, bbs, read }).report.checks;
    Object.assign(row, { checks: checks.length, fail: checks.filter((c) => c.verdict === "fail").map((c) => c.id).join(","), review: checks.filter((c) => c.verdict === "review" || c.verdict === "warn").length, notRun: checks.filter((c) => c.verdict === "not-run").map((c) => c.id).join(",") });
    at("export");
    const dxf = drawingSetDxf(set.sheets, { lang: "en" }), back = parseDxf(dxf, { trustHeader: true });
    Object.assign(row, { dxfKB: Math.round(dxf.length / 1024), backLines: back.segments.length, backTexts: back.texts.length });
    if (back.segments.length < 100) { row.stage = stage; return end("FAIL", "the DXF written reads back nearly empty"); }
    at("model");
    row.members = buildModel(whole.layout, design, inputs).members.length;
    row.stage = "done";
    const fails = String(row.fail ?? ""), scale = !!row.doubt, bad = (row.badColumns as number) > 0;
    return end(fails || scale || bad ? "REVIEW" : "PASS", fails ? "checks not passed: " + fails : scale ? "the drawing's size is in doubt" : bad ? "columns not passing their check" : "");
  } catch (e: any) {
    row.stage = stage;
    const where = String(e?.stack ?? "").split("\n")[1]?.trim().replace(/.*engine[\\/]/, "") ?? "";
    return end("FAIL", `${e?.message ?? e} @ ${where}`);
  }
}

/** Every point of a read drawing moved by (dx, dy). A dimension's direction is no place, and stays. */
export function moveDrawing(v: unknown, dx: number, dy: number, seen = new Set<unknown>()): void {
  if (!v || typeof v !== "object" || seen.has(v)) return;
  seen.add(v);
  const o = v as Record<string, unknown>;
  if (typeof o.x === "number" && typeof o.y === "number") { o.x += dx; o.y += dy; }
  for (const k of Object.keys(o)) if (k !== "dir") moveDrawing(o[k], dx, dy, seen);
}

/** the figures of a row that must not change when the same drawing is walked again: what the comparison reads */
export const COMPARED = ["status", "stage", "sheets", "plans", "walls", "doors", "archCols", "columns", "beams", "slabs", "slabArea", "rc", "badColumns", "badBeams", "biggest", "thickest", "sheetsOut", "fail", "members", "category"] as const;
