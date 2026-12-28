// The stamp on every output knows of every check: a sheet once said "passed" beside the one that says the raft is not adequate.
import { describe, expect, it } from "vitest";
import { barSchedule } from "../bbs";
import { checkStatus } from "../checkStatus";
import { designStructure } from "../design";
import { buildDrawingSet, columnBarLayout, restamp, type DrawingSheet } from "../drawings";
import { proposeLayout } from "../layout";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs, Segment, Wall } from "../types";
import { stampChecks } from "./designChecks";
import { biaxialShare, independentChecks } from "./independent";
import { swayUse } from "../columnSway";
import { noteChecks } from "../checkStatus";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
const texts = (s: DrawingSheet) => s.items.flatMap((i) => (i.k === "text" ? [i.en] : []));
const make = (more: Partial<DesignInputs>) => {
  const inputs = { ...TEST_INPUTS, floors: 3, ...more } as DesignInputs, layout = proposeLayout(walls, [], inputs, { edges }), design = designStructure(layout, inputs);
  return { inputs, layout, design, set: buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" }) };
};

describe("P-214: no output says the checks passed while one of them has not", () => {
  it("a raft the soil cannot carry: every sheet says so, and none says PASSED", () => {
    const { set, design } = make({ soilBearing: 30, foundation: "raft" });
    expect(set.warnings.some((w) => w.startsWith("piles-needed"))).toBe(true);
    expect(checkStatus(design).status).toBe("fail");
    for (const s of set.sheets) { expect(texts(s).some((t) => /AUTOMATED CHECKS: .*FAILED/.test(t)), s.no).toBe(true); expect(texts(s).some((t) => /AUTOMATED CHECKS: PASSED/.test(t)), s.no).toBe(false); }
  });

  it("a check that could not be made is not a pass, and its number is on the stamp", () => {
    const d = {};
    noteChecks(d, [{ title: { en: "a", ar: "أ" }, status: "pass" }, { title: { en: "b", ar: "ب" }, status: "not-run" }]);
    const s = checkStatus(d);
    expect(s.status).toBe("review");
    expect(s.line.en).toBe("AUTOMATED CHECKS: 1 NOT MADE");
    expect(s.notMade).toHaveLength(1);
  });

  it("stamped again with what is found later: the new verdict, once, and nothing else of the sheet changed", () => {
    const { set, design } = make({}), was = set.sheets.map((s) => s.items.length), first = checkStatus(design).line.en;
    noteChecks(design, [{ title: { en: "a wall is not drawn", ar: "حائط غير مرسوم" }, status: "fail" }]);
    restamp(set, design);
    set.sheets.forEach((s, k) => {
      expect(texts(s).filter((t) => t.startsWith("AUTOMATED CHECKS"))).toEqual(["AUTOMATED CHECKS: 1 FAILED"]);
      expect(Math.abs(s.items.length - was[k])).toBeLessThanOrEqual(1); // the second frame of a failed one
    });
    expect(first).not.toContain("1 FAILED");
  });

  it("what is said elsewhere is not counted twice: the approval, the notices, the two lists", () => {
    const { layout, design, inputs, set } = make({});
    const ids = stampChecks(independentChecks({ layout, design, inputs, set })).map((c) => c.title.en);
    expect(ids).not.toContain("The engineer approved the model as it is now");
    expect(ids).toContain("The soil under the foundations is within its allowable pressure");
  });
});

describe("P-216: the schedule's check names what the schedule leaves out", () => {
  it("a flat slab's top mesh; and a solid slab building has nothing left out", () => {
    const of = (m: ReturnType<typeof make>, leave = (_: { bar: string }) => true) => {
      const bbs = barSchedule(m.layout, m.design, m.inputs, m.set.levels, { footings: m.set.raft ? [] : m.set.footings, ties: m.set.ties, raft: m.set.raft });
      return independentChecks({ ...m, bbs: { ...bbs, rows: bbs.rows.filter(leave) } }).find((c) => c.id === "rf-schedule")!;
    };
    // the schedule has these bars since P-232: taken out of it, the check must say so
    const building = make({ system: "flat" }), flat = of(building, (r) => r.bar !== "top-x" && r.bar !== "top-y");
    expect(of(building).verdict).toBe("pass");
    expect(flat.verdict).toBe("review");
    expect(flat.detail).toContain("top mesh");
    expect(of(make({ system: "solid" })).verdict).toBe("pass");
  });
});

describe("P-215: two ways of cutting a column's section agree", () => {
  it("a narrow column's bars are counted where the sheet draws them: on its long faces", () => {
    // 200 × 600, 10Φ16: cut in fine fibres by hand, 182 kN·m under 851 kN is 1.026 of its strength (it was taken as 0.91)
    const bars = { count: 10, area: 2010.6 }, q = { n: 851.4, strong: 182.2, weak: 0 };
    expect(columnBarLayout(10, 200, 600)).toEqual({ along: 5, across: 2 });
    expect(biaxialShare(200, 600, bars, 25, 360, q)).toBeCloseTo(1.026, 1);
    expect(swayUse(200, 600, bars.area, q, 25, 360)).toBeGreaterThan(0.99);
  });
  it("within a few per cent, one way and both", () => {
    for (const [b, t, count, dia] of [[250, 600, 12, 16], [300, 300, 8, 18], [300, 700, 14, 18]]) {
      const area = (count * Math.PI * dia * dia) / 4;
      for (const n of [50, 400, 900]) for (const [strong, weak] of [[80, 0], [0, 40], [80, 25], [40, 40]]) {
        const a = biaxialShare(b, t, { count, area }, 25, 420, { n, strong, weak }), c = swayUse(b, t, area, { n, strong, weak }, 25, 420);
        expect(Math.abs(a / c - 1), `${b}×${t} n${n} ${strong}/${weak}: ${a.toFixed(3)} ${c.toFixed(3)}`).toBeLessThan(0.1);
      }
    }
  });
});
