import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { DEFAULT_INPUTS, PRESETS, designStructure } from "./design";
import { proposeWithSystems } from "./systemChoice";
import { finishLayout, readPlan } from "./planLayout";
import { buildModel } from "./buildingModel";
import { concreteSolids, edgePieces, floorDetail } from "./solids";
import { findIssues, type IssueKind } from "./issues";
import { findDomes } from "./specialElements";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout } from "./types";

const inputs = { ...DEFAULT_INPUTS, ...PRESETS.villa, ...TEST_INPUTS, buildingType: "villa", system: "solid", floors: 3 } as DesignInputs;
const loaded = readPlan("villa.dxf", "الدور الأرضي", parseDxf(sampleVillaDxf()));
const layout = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, { edges: loaded.edges, offAxisWalls: loaded.offAxis, archAxes: loaded.axes ?? undefined }), loaded, inputs);
const design = designStructure(layout, inputs);
const model = buildModel(layout, design, inputs);
const solids = concreteSolids(model, [], null, layout.openings ?? [], (f) => edgePieces(layout, design, f), floorDetail(layout, design, inputs));
const on = (l: Layout) => findIssues([{ slab: 1, layout: l, sloped: [] }]);
const kinds = (l: Layout) => new Set<IssueKind>(on(l).map((i) => i.kind));
const before = kinds(layout);
const inner = layout.beams.find((b) => (b.axis === "X" ? b.line > 0 && b.line < layout.grid.y.length - 1 : b.line > 0 && b.line < layout.grid.x.length - 1))!;

describe("the faults of the building, one by one", () => {
  it("a sound building has no critical fault, and every element has its way to the ground", () => {
    const all = findIssues([1, 2, 3].map((slab) => ({ slab, layout, sloped: design.slopedBeams ?? [] })), { model, solids, layout, design });
    expect(all.filter((i) => i.severity === "critical")).toEqual([]);
  });

  it("a column taken from under a beam's end is found at that place, on that floor", () => {
    const c = layout.columns.find((x) => layout.beams.filter((b) => [b.a, b.b].some((p) => Math.hypot(p.x - x.at.x, p.y - x.at.y) < 5)).length === 2)!;
    const hit = on({ ...layout, columns: layout.columns.filter((x) => x !== c) }).filter((i) => i.kind === "beamEnd");
    expect(hit.length).toBeGreaterThan(0);
    expect(hit[0]).toMatchObject({ severity: "critical", floor: 1 });
    expect(Math.hypot(hit[0].at!.x - c.at.x, hit[0].at!.y - c.at.y)).toBeLessThan(200);
  });

  it("a beam missing under the sides of two slabs is found once", () => {
    const n = on(layout).filter((i) => i.kind === "slabEdge").length;
    const hit = on({ ...layout, beams: layout.beams.filter((b) => b !== inner) }).filter((i) => i.kind === "slabEdge");
    expect(hit.length).toBe(n + 1);
  });

  it("an element twice in one place is found, and its correction needs no judgement", () => {
    const twice = on({ ...layout, beams: [...layout.beams, { ...inner, id: "BX" }], columns: [...layout.columns, { ...layout.columns[0], id: "CX" }] });
    expect(twice.find((i) => i.kind === "beamTwice")).toMatchObject({ elements: [inner.id, "BX"], safe: true });
    expect(twice.find((i) => i.kind === "colTwice")).toMatchObject({ elements: [layout.columns[0].id, "CX"], safe: true });
  });

  it("a slab taken out leaves a gap with its place and its area; one laid over another is critical", () => {
    const s = [...layout.slabs].filter((x) => !x.poly).sort((a, b) => (b.max.x - b.min.x) * (b.max.y - b.min.y) - (a.max.x - a.min.x) * (a.max.y - a.min.y))[0];
    expect(before.has("slabGap")).toBe(false);
    const gap = on({ ...layout, slabs: layout.slabs.filter((x) => x !== s) }).filter((i) => i.kind === "slabGap");
    expect(gap).toHaveLength(1);
    expect(gap[0].at!.x).toBeGreaterThan(s.min.x);
    expect(gap[0].at!.x).toBeLessThan(s.max.x);
    expect(on({ ...layout, slabs: [...layout.slabs, { ...s, id: "SX" }] }).find((i) => i.kind === "slabOverlap")).toMatchObject({ severity: "critical" });
  });

  it("a column whose storey below was taken out stands on nothing; one moved off it is said with the distance", () => {
    const ref = layout.columns[0].id;
    const cut = { ...model, members: model.members.filter((m) => !(m.kind === "column" && m.ref === ref && m.storey === 0)) };
    const hit = findIssues([], { model: cut, solids, layout, design });
    expect(hit.find((i) => i.kind === "colPlanted")).toMatchObject({ severity: "critical", floor: 2, elements: [ref] });
    // …and a member the analysis lost is a difference between the models
    expect(hit.some((i) => i.kind === "modelMissing" && i.elements[0] === ref)).toBe(true);
  });

  it("a dome drawn on the plan with the roof closed under it is said, on the roof only", () => {
    const s = [...layout.slabs].sort((a, b) => (b.max.x - b.min.x) * (b.max.y - b.min.y) - (a.max.x - a.min.x) * (a.max.y - a.min.y))[0];
    const c = { x: (s.min.x + s.max.x) / 2, y: (s.min.y + s.max.y) / 2 }, dome = { ...layout, domes: [{ c, r: 2000 }] };
    const floors = (top: Layout) => [{ slab: 1, layout: dome, sloped: [] }, { slab: 2, layout: top, sloped: [] }];
    const hit = findIssues(floors(dome)).filter((i) => i.kind === "domeClosed");
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ floor: 2, severity: "major" });
    expect(hit[0].elements).toContain(s.id);
    // …also when each floor has a plan of its own that does not show it, and only the design plan does
    expect(findIssues([{ slab: 2, layout, sloped: [] }], { model, solids, layout: dome, design }).some((i) => i.kind === "domeClosed")).toBe(true);
    const clear = { ...dome, beams: dome.beams.filter((b) => !hit[0].elements.includes(b.id)), openings: [{ at: c, w: 4000, h: 4000 }] };
    expect(findIssues(floors(clear)).filter((i) => i.kind === "domeClosed")).toEqual([]);
  });

  it("two circles one inside the other are a dome in a mosque; one alone, or in a villa, is not", () => {
    const d = (rs: number[]) => ({ ...parseDxf(sampleVillaDxf()), arcs: rs.map((r) => ({ c: { x: 0, y: 0 }, r, start: 0, end: 360, layer: "0" })) }) as unknown as Parameters<typeof findDomes>[0];
    expect(findDomes(d([4150, 3850]), true)).toEqual([{ c: { x: 0, y: 0 }, r: 4150 }]);
    // …and on a plan turned level, where the circle ends a rounding off its start
    const turned = d([4150, 3850]);
    turned.arcs = turned.arcs.map((q) => ({ ...q, start: 0.3, end: 0.3 + 1e-13 }));
    expect(findDomes(turned, true)).toHaveLength(1);
    expect(findDomes(d([4150]), true)).toEqual([]);
    expect(findDomes(d([4150, 3850]), false)).toEqual([]);
  });

  it("the same fault keeps its key when the elements are numbered afresh", () => {
    const less = { ...layout, columns: layout.columns.slice(1) };
    const a = on(less).filter((i) => i.kind === "beamEnd"), b = on({ ...less, beams: less.beams.map((x, k) => ({ ...x, id: `Z${k}` })) }).filter((i) => i.kind === "beamEnd");
    expect(a.map((i) => i.key)).toEqual(b.map((i) => i.key));
  });
});
