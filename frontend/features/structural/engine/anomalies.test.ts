import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { ANOMALY, columnSizeOf, findAnomalies } from "./anomalies";

const d = parseDxf(sampleVillaDxf());
const layout = proposeLayout(detectWalls(d), detectDoors(d), TEST_INPUTS);
const design = designStructure(layout, TEST_INPUTS);

describe("anomalies: the platform stops on results no engineer would believe", () => {
  it("the sample villa is ordinary: nothing to stop on", () => {
    expect(findAnomalies(layout, design, TEST_INPUTS)).toEqual([]);
  });

  it("a 110 × 180 column in a two-storey villa stops the design", () => {
    const bad = { ...design, columns: design.columns.map((c, i) => (i === 0 ? { ...c, b: 1100, t: 1800 } : c)) };
    const a = findAnomalies(layout, bad, { ...TEST_INPUTS, floors: 2 });
    const huge = a.find((x) => x.kind === "column-huge");
    expect(huge?.ids).toEqual([design.columns[0].id]);
    expect(columnSizeOf(huge!.value)).toBe("110×180");
  });

  it("a 12 m hall span is flagged as a building the platform does not design yet", () => {
    const hall = { ...layout, slabs: [{ ...layout.slabs[0], min: { x: 0, y: 0 }, max: { x: 12000, y: 15000 } }] };
    const a = findAnomalies(hall, design, TEST_INPUTS);
    expect(a.find((x) => x.kind === "long-span")?.value).toBe(12);
    expect(ANOMALY.maxSlabSpan).toBeLessThan(12);
  });

  it("P-113: a third of the floor under no slab asks the engineer; a porch does not", () => {
    const bare = (share: number) => ({ ...design, geometry: { ...design.geometry!, items: [...design.geometry!.items.filter((i) => i.id !== "slab-gaps"), { id: "slab-gaps", title: { en: "", ar: "" }, status: "review" as const, detail: "", elements: [], at: [], share }] } });
    expect(findAnomalies(layout, bare(0.33), TEST_INPUTS)).toEqual([{ kind: "floor-bare", ids: [], value: 33 }]);
    expect(findAnomalies(layout, bare(0.12), TEST_INPUTS)).toEqual([]);
  });

  it("too few columns for the floor is flagged", () => {
    const two = { ...design, columns: design.columns.slice(0, 2) };
    expect(findAnomalies(layout, two, TEST_INPUTS).some((x) => x.kind === "few-columns")).toBe(true);
  });
});

describe("a column the architect drew big is not an anomaly", () => {
  it("a 50 × 200 wall-column drawn by the architect passes; grown to 110 × 250 it stops", async () => {
    const { findAnomalies } = await import("./anomalies");
    const c0 = layout.columns[0];
    const drawnLayout = { ...layout, columns: layout.columns.map((c, i) => (i === 0 ? { ...c, arch: { w: 500, h: 2000 } } : c)) };
    const wallCol = { ...design, columns: design.columns.map((c) => (c.id === c0.id ? { ...c, b: 500, t: 2000 } : c)) };
    expect(findAnomalies(drawnLayout, wallCol, TEST_INPUTS).some((a) => a.kind === "column-huge")).toBe(false);
    const grown = { ...design, columns: design.columns.map((c) => (c.id === c0.id ? { ...c, b: 1100, t: 2500 } : c)) };
    expect(findAnomalies(drawnLayout, grown, TEST_INPUTS).some((a) => a.kind === "column-huge")).toBe(true);
  });
});