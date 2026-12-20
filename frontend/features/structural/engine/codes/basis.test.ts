import { describe, expect, it } from "vitest";
import { parseDxf } from "../dxfParser";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { DEFAULT_INPUTS, designStructure } from "../design";
import { sampleVillaDxf } from "../sampleVilla";
import { TEST_INPUTS } from "../testInputs";
import { MissingDataError, checkDesignInputs } from "./basis";
import { ruleById } from "./index";

const d = parseDxf(sampleVillaDxf());
const layout = proposeLayout(detectWalls(d), detectDoors(d), TEST_INPUTS);

describe("input gate: essential data is never assumed", () => {
  it("the app's starting values alone cannot produce a design", () => {
    const { missing } = checkDesignInputs(DEFAULT_INPUTS);
    // the number of floors too: a building type only suggests it
    expect(missing.map((m) => m.key).sort()).toEqual(["floors", "materials", "profile", "seismicZone", "soil"]);
    expect(() => designStructure(layout, DEFAULT_INPUTS)).toThrow(MissingDataError);
  });

  it.each([
    ["profile", { profile: undefined }],
    ["seismicZone", { seismicZone: undefined }],
    ["soil", { soilSource: undefined }],
    ["materials", { materialsConfirmed: false }],
  ] as const)("stops when %s is missing", (key, change) => {
    try {
      designStructure(layout, { ...TEST_INPUTS, ...change });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MissingDataError);
      expect((e as MissingDataError).missing.map((m) => m.key)).toEqual([key]);
    }
  });

  it("a soil report needs the pressure typed from the report", () => {
    expect(checkDesignInputs({ ...TEST_INPUTS, soilSource: "report" }).missing.map((m) => m.key)).toEqual(["soilBearing"]);
    expect(checkDesignInputs({ ...TEST_INPUTS, soilSource: "report", soilBearing: 180, soilBearingFromReport: true }).missing).toEqual([]);
  });

  it("codes not built yet cannot be chosen", () => {
    expect(checkDesignInputs({ ...TEST_INPUTS, profile: "US", ss: 0.3, s1: 0.1, windSpeed: 45 }).missing.map((m) => m.key)).toEqual(["profile-unavailable"]);
  });

  it("the Saudi profile asks for the site's SS, S1 and wind speed instead of an Egyptian zone", () => {
    const sa = { ...TEST_INPUTS, profile: "SA" as const, seismicZone: undefined, windSpeed: undefined };
    expect(checkDesignInputs(sa).missing.map((m) => m.key)).toEqual(["seismicSite", "windSpeed"]);
    expect(checkDesignInputs({ ...sa, ss: 0.3, s1: 0.1, windSpeed: 45 }).missing).toEqual([]);
    expect(checkDesignInputs({ ...sa, ss: 0.3, s1: 0.1, windSpeed: 45 }).assumptions.map((a) => a.key)).toContain("siteClass");
  });

  it("using a code from outside the profile needs a written reason", () => {
    const bad = { ...TEST_INPUTS, codeOverrides: [{ role: "concrete" as const, code: "ACI 318", reason: "" }] };
    expect(checkDesignInputs(bad).missing.map((m) => m.key)).toEqual(["code-mixing"]);
  });

  it("secondary values are used but listed as assumptions", () => {
    const { assumptions } = checkDesignInputs(TEST_INPUTS);
    expect(assumptions.map((a) => a.key)).toContain("windSpeed");
    expect(assumptions.map((a) => a.key)).toContain("soilBearingTypical");
    expect(checkDesignInputs({ ...TEST_INPUTS, windSpeed: 36 }).assumptions.map((a) => a.key)).not.toContain("windSpeed");
  });
});

describe("drawings are never issued as final", () => {
  it("every sheet says draft — not for construction, even for a simple building", async () => {
    const { buildDrawingSet } = await import("../drawings");
    const { detectWalls: dw } = await import("../walls");
    const r = designStructure(layout, TEST_INPUTS);
    const set = buildDrawingSet(layout, r, dw(d), TEST_INPUTS, { project: "x", date: "-" });
    for (const s of set.sheets) {
      expect(s.items.some((i) => i.k === "text" && i.en === "NOT FOR CONSTRUCTION")).toBe(true);
      expect(s.items.some((i) => i.k === "text" && i.en === "DRAFT FOR REVIEW")).toBe(true);
    }
  });
});

describe("calculation records", () => {
  it("every record points to a known code rule", () => {
    const r = designStructure(layout, TEST_INPUTS);
    expect(r.records!.length).toBeGreaterThan(5);
    for (const rec of r.records!) expect(ruleById(rec.rule), rec.rule).toBeDefined();
    const col = r.records!.find((x) => x.rule === "ECP203.columns.axial")!;
    expect(col.check!.ok).toBe(true);
    expect(col.check!.capacity).toBeGreaterThanOrEqual(col.check!.demand);
  });
});
