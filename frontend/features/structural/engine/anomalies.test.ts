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

  it("too few columns for the floor is flagged", () => {
    const two = { ...design, columns: design.columns.slice(0, 2) };
    expect(findAnomalies(layout, two, TEST_INPUTS).some((x) => x.kind === "few-columns")).toBe(true);
  });
});
