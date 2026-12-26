// The buildings whose results are kept (baseline.json) and compared at every change: what the engine gave for them the
// last time an engineer accepted it. They are made up, none is a client's. Used by tests only.
import { buildDrawingSet } from "../drawings";
import { designStructure } from "../design";
import { parseDxf } from "../dxfParser";
import { NO_EDITS, onOldPlacing, type LayoutEdits } from "../edits";
import { addAxisAt } from "../editOps";
import { gridOfLayout } from "../floorEdits";
import { planFit, settledColumns } from "../planFit";
import { finishLayout, layoutWithEdits, readPlan } from "../planLayout";
import { sampleVillaDxf } from "../sampleVilla";
import { proposeWithSystems } from "../systemChoice";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs, Layout, ParsedDrawing, Pt, Segment } from "../types";
import { runQuality } from "./run";

export type Row = Record<string, number | string>;
type Line = [number, number, number, number];

/** a wall as a CAD file draws it: its two faces and its ends */
function faces([x0, y0, x1, y1]: Line, t: number): Segment[] {
  const len = Math.hypot(x1 - x0, y1 - y0), nx = (-(y1 - y0) / len) * (t / 2), ny = ((x1 - x0) / len) * (t / 2);
  const p: Pt[] = [{ x: x0 + nx, y: y0 + ny }, { x: x1 + nx, y: y1 + ny }, { x: x1 - nx, y: y1 - ny }, { x: x0 - nx, y: y0 - ny }];
  return p.map((a, i) => ({ a, b: p[(i + 1) % 4], layer: "A-WALL" }));
}
function drawingOf(lines: Line[], t: number): ParsedDrawing {
  const segments = lines.flatMap((l) => faces(l, t)), xs = segments.map((s) => s.a.x), ys = segments.map((s) => s.a.y);
  return { segments, arcs: [], texts: [], layers: ["A-WALL"], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } } as ParsedDrawing;
}

const PLANS: Record<string, () => ParsedDrawing> = {
  villa: () => parseDxf(sampleVillaDxf()),
  // straight and regular: what every change must leave alone
  regular: () => drawingOf([[0, 0, 15000, 0], [0, 5000, 15000, 5000], [0, 10000, 15000, 10000], [0, 0, 0, 10000], [5000, 0, 5000, 10000], [10000, 0, 10000, 10000], [15000, 0, 15000, 10000]], 250),
  lshape: () => drawingOf([[0, 0, 14000, 0], [0, 5000, 14000, 5000], [0, 10000, 9000, 10000], [0, 0, 0, 10000], [4500, 0, 4500, 10000], [9000, 0, 9000, 10000], [14000, 0, 14000, 5000]], 250),
  // a corner cut by a sloped wall
  sloped: () => drawingOf([[0, 0, 12000, 0], [0, 5000, 16000, 5000], [0, 10000, 16000, 10000], [0, 0, 0, 10000], [4000, 0, 4000, 10000], [8000, 0, 8000, 10000], [12000, 0, 12000, 10000], [16000, 5000, 16000, 10000], [12000, 0, 16000, 5000]], 250),
  // the back is narrower than the front and divided elsewhere (P-135)
  setback: () => drawingOf([[0, 0, 8900, 0], [0, 3000, 8900, 3000], [0, 6100, 8900, 6100], [0, 10300, 8900, 10300], [0, 15600, 8400, 15600], [0, 19900, 8400, 19900], [0, 0, 0, 19900], [4800, 0, 4800, 10300], [8900, 0, 8900, 10300], [3700, 10300, 3700, 19900], [8400, 10300, 8400, 19900]], 120),
};

const RESIDENTIAL: Partial<DesignInputs> = { floors: 3, floorHeight: 3000, buildingType: "residential" };
/** each code with the site it asks for */
const CODES: Record<string, Partial<DesignInputs>> = {
  EG: { profile: "EG" },
  SA: { profile: "SA", fcu: 28, fy: 420, ss: 0.2, s1: 0.08, siteClass: "D", windSpeed: 45 },
  US: { profile: "US", fcu: 28, fy: 420, sds: 0.21, sd1: 0.13, windSpeed: 45 },
  UK: { profile: "UK", fcu: 30, fy: 500, agR: 0.04, groundType: "C", windSpeed: 25 },
};
const DESIGNS: [string, keyof typeof PLANS, Partial<DesignInputs>][] = [
  ...Object.entries(CODES).map(([profile, more]): [string, string, Partial<DesignInputs>] => [`villa ${profile}`, "villa", { floors: 3, ...more }]),
  ["regular 3 floors", "regular", RESIDENTIAL],
  ["regular 9 floors", "regular", { ...RESIDENTIAL, floors: 9 }],
  ["regular hourdi", "regular", { ...RESIDENTIAL, system: "hourdi" }],
  ["L-shaped", "lshape", RESIDENTIAL],
  ["sloped corner", "sloped", RESIDENTIAL],
  ["narrower back", "setback", RESIDENTIAL],
];

/** the plan read, and its automatic layout as the page makes it (`old`: the columns left on the straight axes, P-140) */
function propose(plan: string, more: Partial<DesignInputs>) {
  const inputs = { ...TEST_INPUTS, ...more } as DesignInputs, ld = readPlan(`${plan}.dxf`, "", PLANS[plan]());
  const base = { edges: ld.edges, steps: ld.steps, offAxisWalls: ld.offAxis, archAxes: ld.axes ?? undefined };
  const fit = settledColumns(ld.walls, ld.doors, inputs, base, ld.openings);
  const make = (old: boolean) => {
    const opts = fit && !old ? { ...base, ...fit } : { ...base, ...(fit ? { keptPlaces: fit.settled.moved } : {}) };
    return { opts, layout: finishLayout(proposeWithSystems(ld.walls, ld.doors, inputs, opts), ld, inputs) };
  };
  return { inputs, ld, make };
}

const at = (l: Layout) => l.columns.map((c) => `${(c.at.x / 1000).toFixed(2)},${(c.at.y / 1000).toFixed(2)}`).sort().join(" ");
const shape = (l: Layout): Row => ({ columns: l.columns.length, "columns at (m)": at(l), beams: l.beams.length, slabs: l.slabs.length, warnings: l.warnings.map((w) => w.split(":")[0]).sort().join(" ") });
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

function designRow(plan: string, more: Partial<DesignInputs>): Row {
  const { inputs, ld, make } = propose(plan, more), { layout } = make(false), d = designStructure(layout, inputs);
  const set = buildDrawingSet(layout, d, ld.walls, inputs, { project: "t", date: "-" }), lat = d.lateral, fit = planFit(layout, ld.walls);
  const checks = runQuality({ layout, design: d, inputs, set }).report.checks;
  return {
    ...shape(layout),
    "faults against the plan": fit.off.length + fit.across.length + fit.beyond.length,
    "slab thickness (mm)": d.slabThickness,
    "slab bottom steel (mm²/m)": Math.max(...d.slabs.map((s) => s.bottomShort.area)),
    "beam sections": [...new Set(d.beams.map((b) => `${b.b}x${b.h}`))].sort().join(" "),
    "beam moment, largest (kN·m)": Math.max(...d.beams.map((b) => b.mPos)),
    "beam top moment, largest (kN·m)": Math.max(...d.beams.map((b) => Math.abs(b.mNeg))),
    "beam shear, largest (kN)": Math.max(...d.beams.map((b) => b.vu)),
    "beam steel, all (mm²)": sum(d.beams.map((b) => b.bottom.area + b.top.area)),
    "column sections": [...new Set(d.columns.map((c) => `${c.b}x${c.t}`))].sort().join(" "),
    "column loads, all (kN)": sum(d.columns.map((c) => c.pu)),
    "column steel, all (mm²)": sum(d.columns.map((c) => c.bars.area)),
    "earthquake base shear (kN)": lat?.baseShearSeismic ?? "-",
    "building weight in the earthquake (kN)": lat?.weight ?? "-",
    "foundation": set.raft ? "raft" : `${set.footings.length} footings`,
    "concrete of a floor (m³)": d.quantities.concrete,
    "steel of a floor (t)": d.quantities.steel,
    "checks not passed": checks.filter((c) => c.verdict !== "pass").map((c) => `${c.id}=${c.verdict}`).sort().join(" "),
  };
}

/** An engineer's saved edits, opened again: on the placing they were made on, each still does what it did. */
const EDITS: [string, string, (l: Layout, g: { x: number[]; y: number[] }) => LayoutEdits][] = (["regular", "setback"] as const).flatMap((plan) => {
  const last = (l: Layout) => [...l.columns].sort((p, q) => q.at.y - p.at.y || q.at.x - p.at.x)[0];
  const made: [string, (l: Layout, g: { x: number[]; y: number[] }) => LayoutEdits][] = [
    ["a column deleted", (l, on) => ({ ...NO_EDITS, on, columns: { [`${last(l).xi},${last(l).yi}`]: false } })],
    ["a beam deleted", (_, on) => ({ ...NO_EDITS, on, beams: { "X:1,0": false } })],
    ["an axis added", (l, on) => addAxisAt({ ...NO_EDITS, on }, { auto: l, layout: l, floor: "", all: true, ofDesign: true } as never, "X", (on.x[0] + on.x[1]) / 2)!],
    ["an axis moved", (_, on) => ({ ...NO_EDITS, on, gridX: on.x.map((v, i) => (i === 1 ? v + 200 : v)) })],
    ["a column drawn", (_, on) => ({ ...NO_EDITS, on, free: { columns: [{ uid: "fc-1", at: { x: (on.x[0] + on.x[1]) / 2, y: on.y[1] } }] } as LayoutEdits["free"] })],
  ];
  return made.flatMap(([name, of]) => [[`${plan}: ${name}, saved before columns were moved`, plan, of], [`${plan}: ${name}, saved now`, plan, (l: Layout, g: { x: number[]; y: number[] }) => ({ ...of(l, g), placing: 2 as const })]] as [string, string, typeof of][]);
});

function editRow(plan: string, of: (typeof EDITS)[number][2]): Row {
  const { inputs, ld, make } = propose(plan, RESIDENTIAL);
  // which placing the page takes is read from the edits themselves; they are made on that placing
  const old = onOldPlacing(of(make(true).layout, gridOfLayout(make(true).layout))), { opts, layout } = make(old);
  // (saved and read back, as the browser keeps them)
  const e = JSON.parse(JSON.stringify(of(layout, gridOfLayout(layout)))) as LayoutEdits;
  return shape(layoutWithEdits(ld, layout, e, inputs, opts));
}

export const CASES: Record<string, () => Row> = Object.fromEntries([
  ...DESIGNS.map(([name, plan, more]) => [name, () => designRow(plan, more)]),
  ...EDITS.map(([name, plan, of]) => [name, () => editRow(plan, of)]),
]);

/** How far a number may be from the kept one and still be the same result: rounding, not engineering. */
const TOLERANCE = 0.002;
export const rounded = (r: Row): Row => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" ? Number(v.toPrecision(6)) : v]));
export function differences(kept: Row, now: Row): string[] {
  const out: string[] = [];
  for (const k of new Set([...Object.keys(kept), ...Object.keys(now)])) {
    const a = kept[k], b = now[k];
    const same = typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= TOLERANCE * Math.max(Math.abs(a), Math.abs(b)) : a === b;
    if (!same) out.push(`${k}: ${a ?? "nothing"} → ${b ?? "nothing"}`);
  }
  return out;
}
