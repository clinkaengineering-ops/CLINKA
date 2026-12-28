import { describe, expect, it } from "vitest";
import { checkStatus, statusLines } from "./checkStatus";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { schedulesCsv } from "./schedules";
import { barSchedule, barScheduleCsv } from "./bbs";
import { buildCalcReport } from "./codes/report";
import { buildModel } from "./buildingModel";
import { toE2k, toS2k } from "./modelExport";
import { columnLevels } from "./levels";
import { TEST_INPUTS } from "./testInputs";
import type { DesignResult, Segment, Wall } from "./types";

const item = (id: string, status: "pass" | "review" | "fail") => ({ id, title: { en: `check ${id}`, ar: `فحص ${id}` }, status, detail: "" });
const report = (list: ReturnType<typeof item>[]) => ({ items: list, counts: { pass: 0, review: 0, fail: 0 } });

describe("one verdict of the two checks", () => {
  it("the worst of them, counted over both", () => {
    const s = checkStatus({
      geometry: { ...report([item("g1", "pass"), item("g2", "review")]), elementsOf: undefined, ok: true, notChecked: [] } as unknown as DesignResult["geometry"],
      validation: report([item("v1", "pass"), item("v2", "fail")]) as DesignResult["validation"],
    });
    expect(s.status).toBe("fail");
    expect(s.counts).toEqual({ pass: 2, review: 1, fail: 1 });
    expect(s.line.en).toBe("AUTOMATED CHECKS: 1 FAILED");
    expect(s.failed.map((f) => f.en)).toEqual(["check v2"]);
  });
  it("items for review make it a review; nothing checked is said, not passed", () => {
    expect(checkStatus({ validation: report([item("v1", "pass"), item("v2", "review")]) as DesignResult["validation"] }).status).toBe("review");
    expect(checkStatus({}).status).toBe("not-run");
    expect(checkStatus({}).line.en).toContain("NOT RUN");
  });
  it("a pass is still not an approval, and says so — as every verdict does", () => {
    const pass = checkStatus({ validation: report([item("v1", "pass")]) as DesignResult["validation"] });
    expect(pass.status).toBe("pass");
    for (const s of [pass, checkStatus({}), checkStatus({ validation: report([item("v", "fail")]) as DesignResult["validation"] })]) {
      expect(statusLines(s).en).toContain("NOT AN ENGINEERING APPROVAL");
      expect(statusLines(s).ar).toContain("ليس اعتماداً هندسياً");
    }
    expect(pass.note.en).toContain("REVIEWED BY THE ENGINEER");
  });
});

describe("every output of a design carries the verdict", () => {
  const inputs = { ...TEST_INPUTS, floors: 2 };
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
  const L = proposeLayout(walls, [], inputs, { edges });
  const sound = designStructure(L, inputs);
  // the same building with a slab drawn twice: the geometry check fails
  const Lbad = { ...L, slabs: [...L.slabs, { ...L.slabs[0], id: "S99" }] };
  const broken = designStructure(Lbad, inputs);
  const label = (k: string) => k;

  it("the two designs differ in their verdict", () => {
    expect(checkStatus(sound).status).not.toBe("fail");
    expect(checkStatus(broken).status).toBe("fail");
  });

  it("every sheet: the verdict in its title block, with the words that it is not an approval", () => {
    for (const [d, lay] of [[sound, L], [broken, Lbad]] as const) {
      const set = buildDrawingSet(lay, d, walls, inputs, { project: "test", date: "-" }), want = checkStatus(d).line.en; // the sheets' own checks are in it
      expect(set.sheets.length).toBeGreaterThan(3);
      for (const s of set.sheets) {
        const texts = s.items.filter((i) => i.k === "text").map((i) => (i as { en: string }).en);
        expect(texts).toContain(want);
        expect(texts).toContain("NOT AN ENGINEERING APPROVAL");
        expect(texts).toContain("NOT FOR CONSTRUCTION"); // the draft stamp stays
      }
    }
  });

  it("the schedules and the bar schedule: in their first rows", () => {
    const csv = schedulesCsv(broken, label).split("\r\n");
    expect(csv[0]).toContain("غير سليم");
    expect(csv[1]).toContain("FAILED");
    expect(csv[1]).toContain("NOT AN ENGINEERING APPROVAL");
    const bars = barScheduleCsv(barSchedule(Lbad, broken, inputs, columnLevels(Lbad, broken, inputs)), label, inputs.floors, checkStatus(broken)).split("\r\n");
    expect(bars[1]).toContain("FAILED");
  });

  it("the calculation report: under its draft banner, with the geometry check's table", () => {
    const html = buildCalcReport(broken, inputs, { project: "test", date: "-" }, { warnings: [], assumptions: [] }, "en");
    expect(html).toContain(checkStatus(broken).line.en);
    expect(html).toContain("NOT AN ENGINEERING APPROVAL");
    expect(html).toContain("Geometry check before the analysis");
    expect(html).toContain("Slabs do not overlap");
  });

  it("the model files: in their head", () => {
    const model = buildModel(L, sound, inputs);
    const line = statusLines(checkStatus(sound)).en;
    expect(toE2k(model, "test", line).split("\n").slice(0, 3).join("\n")).toContain("NOT AN ENGINEERING APPROVAL");
    expect(toS2k(model, "test", line).split("\n")[0]).toContain("AUTOMATED CHECKS");
  });
});
