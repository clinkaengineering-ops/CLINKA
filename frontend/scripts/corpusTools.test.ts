// The register of real drawings and the comparison of a walk with the kept one: a drawing keeps its split for ever, a
// blind drawing is never listed, and a change for the worse is called a regression whatever else got better.
import { describe, expect, it } from "vitest";
import { bucket, buildRegistry, compareRuns, complexityOf, parseCsv, projectOf, report, splitOf } from "./corpus/corpus.mjs";

const sha = (n: number) => (n * 2654435761 >>> 0).toString(16).padStart(8, "0").toUpperCase() + "0".repeat(32);
const inv = (n: number, more: Record<string, string> = {}) => ({ id: `F${n}`, kind: "cad", ext: ".dwg", sizeKB: "400", sha1: sha(n), copyOf: "", path: `project ${n % 7}\\ART\\plan ${n}.dwg`, ...more });

describe("the inventory as it is written", () => {
  it("quoted fields, commas and doubled quotes inside them, a BOM in front", () => {
    const rows = parseCsv('\uFEFF"id","path","sizeKB"\r\n"F1","a, b\\c ""d"".dwg","12"\r\n"F2","x.dxf","3"\r\n');
    expect(rows).toEqual([{ id: "F1", path: 'a, b\\c "d".dwg', sizeKB: "12" }, { id: "F2", path: "x.dxf", sizeKB: "3" }]);
  });
});

describe("the split of a drawing", () => {
  it("is told by the file's own bytes: the same file is always in the same split", () => {
    for (let n = 1; n < 50; n++) {
      expect(splitOf(sha(n), true)).toBe(splitOf(sha(n), true));
      expect(bucket(sha(n))).toBeGreaterThanOrEqual(0);
      expect(bucket(sha(n))).toBeLessThan(100);
    }
  });

  it("a drawing already seen while repairing is never blind; an unseen one is blind about three times in four", () => {
    const seen = Array.from({ length: 2000 }, (_, n) => splitOf(sha(n + 1), true)), unseen = Array.from({ length: 2000 }, (_, n) => splitOf(sha(n + 1), false));
    expect(seen).not.toContain("blind");
    expect(seen.filter((s) => s === "dev").length / 2000).toBeGreaterThan(0.6);
    expect(seen.filter((s) => s === "dev").length / 2000).toBeLessThan(0.8);
    expect(unseen).not.toContain("dev");
    expect(unseen.filter((s) => s === "blind").length / 2000).toBeGreaterThan(0.63);
    expect(unseen.filter((s) => s === "blind").length / 2000).toBeLessThan(0.83);
  });
});

describe("the register", () => {
  const inventory = [...Array.from({ length: 40 }, (_, n) => inv(n + 1)), inv(41, { copyOf: "F1" }), inv(42, { kind: "pdf", ext: ".pdf" }), inv(43, { sha1: "UNREADABLE" })];
  const seen = new Set(Array.from({ length: 20 }, (_, n) => `F${n + 1}`));
  const first = buildRegistry(inventory, seen, { F3: ["P-321"] });

  it("holds every unique drawing once: copies, other kinds of file and unreadable ones are left out", () => {
    expect(first).toHaveLength(40);
    expect(first.map((r) => r.id)).not.toContain("F41");
    expect(first.find((r) => r.id === "F3")!.regression).toEqual(["P-321"]);
    expect(first.every((r) => r.truth === null)).toBe(true);
    expect(projectOf("project 3\\ART\\plan 3.dwg")).toBe("project 3/ART");
  });

  it("built again after the blind drawings were walked, each drawing is where it was: no blind drawing becomes a development one", () => {
    const everything = new Set(inventory.map((f) => f.id));
    const again = buildRegistry(inventory, everything, {}, new Map(first.map((r) => [r.id, r])));
    for (const r of again) expect(r.split, r.id).toBe(first.find((o) => o.id === r.id)!.split);
    expect(again.find((r) => r.id === "F3")!.regression).toEqual(["P-321"]);
    expect(first.filter((r) => r.split === "blind").length).toBeGreaterThan(5);
    expect(first.filter((r) => seen.has(r.id)).map((r) => r.split)).not.toContain("blind");
  });

  it("how much is drawn is told by the lines read, or by the file's weight where none were", () => {
    expect([complexityOf({ segments: 500 }), complexityOf({ segments: 5000 }), complexityOf({ segments: 50000 })]).toEqual(["simple", "medium", "complex"]);
    expect([complexityOf({ sizeKB: 100 }), complexityOf({ sizeKB: 900 }), complexityOf({ sizeKB: 9000 })]).toEqual(["simple", "medium", "complex"]);
  });
});

describe("a walk against the kept one", () => {
  const row = (id: string, more: Record<string, unknown> = {}) => ({ id, name: id, status: "PASS", stage: "done", walls: 100, columns: 30, beams: 50, slabs: 20, rc: 100, slabArea: 300, fail: "", category: "", nature: "", ...more });
  const map = (rows: ReturnType<typeof row>[]) => new Map(rows.map((r) => [r.id, r]));
  const kept = map([row("A"), row("B"), row("C", { status: "REVIEW", fail: "issue-beamEnd" }), row("D"), row("E"), row("G")]);

  it("the same figures are the same; a quantity within two in a hundred is not a change", () => {
    const c = compareRuns(kept, map([row("A"), row("B", { rc: 101.5 })]));
    expect(c.same).toBe(2);
    expect(c.regressions).toEqual([]);
  });

  it("a status that fell, a check that now fails, or a software failure is a regression — whatever else got better", () => {
    const c = compareRuns(kept, map([row("A", { status: "REVIEW", fail: "floor-covered" }), row("B", { status: "FAIL", stage: "layout", nature: "software", category: "geometry-extraction" }), row("C", { status: "REVIEW", fail: "val-slabs" })]));
    expect(c.regressions.map((r) => r.id)).toEqual(["A", "B", "C"]);
    expect(c.regressions[0].what.join(";")).toContain("status PASS -> REVIEW");
    expect(c.regressions[0].what.join(";")).toContain("checks now failing: floor-covered");
    expect(c.regressions[2].what.join(";")).toContain("checks now failing: val-slabs");
  });

  it("a check that no longer fails is an improvement; a count or a quantity that moved is a change to be looked at", () => {
    const c = compareRuns(kept, map([row("C"), row("D", { columns: 28 }), row("E", { rc: 80 })]));
    expect(c.improvements.map((r) => r.id)).toEqual(["C"]);
    expect(c.changes.map((r) => r.id)).toEqual(["D", "E"]);
    expect(c.changes[0].what[0]).toBe("columns 30 -> 28");
    expect(c.changes[1].what[0]).toContain("rc 100 -> 80 (-20.0%)");
  });

  it("a drawing new to the walk and one left out of it are both said", () => {
    const c = compareRuns(kept, map([row("A"), row("Z")]));
    expect(c.fresh.map((r) => r.id)).toEqual(["Z"]);
    expect(c.missing).toEqual(["B", "C", "D", "E", "G"]);
  });
});

describe("the report", () => {
  const registry = [{ id: "A", split: "dev", format: "dwg", sizeKB: 100, project: "p", regression: ["P-321"], truth: null }, { id: "B", split: "val", format: "dxf", sizeKB: 100, project: "p", regression: [], truth: null }, { id: "S", split: "blind", format: "dwg", sizeKB: 100, project: "q", regression: [], truth: null }];
  const rows = new Map([
    ["A", { id: "A", status: "REVIEW", stage: "done", fail: "issue-beamEnd", category: "connectivity", nature: "engineering", segments: 900, moved: "1km: columns 30>28" }],
    ["B", { id: "B", status: "PASS", stage: "done", fail: "", category: "", nature: "", segments: 40000, moved: "" }],
    ["S", { id: "S", status: "FAIL", stage: "layout", fail: "", category: "geometry-extraction", nature: "software", segments: 900 }],
  ]);
  const md = report(registry, rows, { same: 1, regressions: [{ id: "S", name: "S", what: ["status PASS -> FAIL"] }, { id: "A", name: "A", what: ["checks now failing: issue-beamEnd"] }], improvements: [], changes: [], fresh: [], missing: [] }, "trial");

  it("gives the counts it is made of — by split, kind of failure, size and format — and no single percentage", () => {
    expect(md).toContain("| dev | 1 | 1 |");
    expect(md).toContain("| connectivity | 0 | 1 | 0 |");
    expect(md).toContain("| issue-beamEnd | 1 |");
    expect(md).toContain("| simple | 1 | 0 | 1 | 0 | 0 | 0 |");
    expect(md).toContain("| 2 | 1 | 1 |"); // read the same in another place: tried, the same, different
    expect(md).toContain("| A | P-321 | REVIEW | done |");
    expect(md).not.toMatch(/\d+(\.\d+)?\s?%\s+(pass|accuracy|success)/i);
    expect(md).toContain("not a proof that the design is right");
  });

  it("a blind drawing is counted, and never listed: nothing is repaired on what it shows", () => {
    expect(md).toContain("Blind set (totals only");
    expect(md).toContain("- A: checks now failing: issue-beamEnd");
    expect(md).not.toContain("- S:");
    expect(md).not.toContain("| S |");
  });
});
