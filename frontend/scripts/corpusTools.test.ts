// The register of real drawings and the comparison of a walk with the kept one: a drawing keeps its split for ever, a
// blind drawing is never listed, and a change for the worse is called a regression whatever else got better.
import { describe, expect, it } from "vitest";
import { bucket, buildRegistry, compareRuns, complexityOf, parseCsv, projectOf, report, splitOf } from "./corpus/corpus.mjs";
import { dashboardData, dashboardHtml, failuresOf, groupRuns, movedParts, parseAccepted, runSummary, whatAr } from "./corpus/dashboard.mjs";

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

describe("the dashboard of every walk", () => {
  const registry = [
    ...["A", "B", "C", "D"].map((id) => ({ id, split: "val", format: "dwg", sizeKB: 100, project: "p", regression: id === "A" ? ["P-321"] : [], truth: null })),
    ...["M", "N"].map((id) => ({ id, split: "dev", format: "dwg", sizeKB: 100, project: "q", regression: [], truth: null })),
    { id: "S", split: "blind", format: "dwg", sizeKB: 100, project: "secret project", regression: [], truth: null },
  ];
  const row = (id: string, more: Record<string, unknown> = {}) => ({ id, name: `folder\\${id}.dwg`, status: "PASS", stage: "done", walls: 100, columns: 30, beams: 50, slabs: 20, fail: "", category: "", nature: "", moved: "", ...more });
  const map = (rows: ReturnType<typeof row>[]) => new Map(rows.map((r) => [r.id, r]));
  const soft = { status: "FAIL", stage: "layout", category: "geometry-extraction", nature: "software", moved: undefined };
  const kept = map([row("A", { moved: "1km: walls 100>104 columns 30>28" }), row("B", { status: "REVIEW", fail: "issue-beamEnd", category: "connectivity", nature: "engineering", moved: "137mm: slabArea 300>301" }), row("C"), row("D", { status: "UNSUPPORTED", stage: "plan", category: "semantic-interpretation", nature: "not-supported", moved: undefined }), row("S")]);
  const runs = [
    { name: "val-2", at: "2027-01-01T10:00:00.000Z", rows: map([row("A"), row("B"), row("C", soft), row("D", { status: "UNSUPPORTED", stage: "plan", category: "semantic-interpretation", nature: "not-supported", moved: undefined }), row("S", soft)]) },
    { name: "dev-1", at: "2027-01-01T09:00:00.000Z", rows: map([row("M", { moved: "1km: beams 50>49 | 137mm: slabs 20>19" }), row("N")]) },
    { name: "val-1", at: "2026-12-31T10:00:00.000Z", rows: new Map(kept) },
  ];
  const data = dashboardData({ registry, kept, runs, cases: { A: ["P-321"] }, accepted: parseAccepted("2026-12-31T19:36:30.071Z\tval-1\t5 drawings\tfirst kept results\tthe owner\n") });
  const html = dashboardHtml(data, "2027-01-01T12:00:00.000Z");
  const text = html.replace(/<style>[\s\S]*?<\/style>/, "");

  it("tells which elements changed when a drawing was moved; the area of slabs is not the slabs", () => {
    expect([...movedParts("1km: walls 273>277 columns 49>44 | 137mm: slabArea 1146>1147")]).toEqual(["walls", "columns", "slabArea"]);
    expect(movedParts("").size).toBe(0);
    expect(movedParts(undefined).size).toBe(0);
  });

  it("walks of the same drawings are one trend in the order of time; walks of other drawings are never mixed in", () => {
    const groups = groupRuns(runs);
    expect(groups.map((g) => g.runs.map((r) => r.name))).toEqual([["val-1", "val-2"], ["dev-1"]]);
    expect(data.groups.map((g) => g.runs.map((r) => r.name))).toEqual([["val-1", "val-2"], ["dev-1"]]);
    // one drawing more or less in ten is still the same set; a half is not
    const many = (n: number, from = 0) => map(Array.from({ length: n }, (_, k) => row(`X${from + k}`)));
    expect(groupRuns([{ name: "a", at: "1", rows: many(20) }, { name: "b", at: "2", rows: many(19) }, { name: "c", at: "3", rows: many(20, 10) }]).map((g) => g.runs.length)).toEqual([2, 1]);
  });

  it("counts each status on its own, and the blind drawings apart as totals", () => {
    const [v1, v2] = data.groups[0].runs;
    expect(v1.status).toEqual({ PASS: 2, REVIEW: 1, FAIL: 0, BLOCKED: 0, UNSUPPORTED: 1 });
    expect(v2.status).toEqual({ PASS: 2, REVIEW: 0, FAIL: 1, BLOCKED: 0, UNSUPPORTED: 1 });
    expect(v2.open).toBe(4);
    expect(v2.blind).toEqual({ drawings: 1, status: { PASS: 0, REVIEW: 0, FAIL: 1, BLOCKED: 0, UNSUPPORTED: 0 } });
    expect(data.groups[0].splits).toEqual({ dev: 0, val: 4, blind: 1 });
  });

  it("counts what changes when moved only on drawings whose design finished, element by element", () => {
    const [v1, v2] = data.groups[0].runs, d1 = data.groups[1].runs[0];
    expect([v1.tried, v1.moved, v1.parts, v1.movedOther]).toEqual([3, 2, { walls: 1, columns: 1, beams: 0, slabs: 0 }, 1]);
    expect([v2.tried, v2.moved, v2.movedOther]).toEqual([2, 0, 0]);
    expect([d1.tried, d1.moved, d1.parts]).toEqual([2, 1, { walls: 0, columns: 0, beams: 1, slabs: 1 }]);
    // a drawing that stopped before design is not among those tried, even if it carries the text
    expect(runSummary(new Map(), new Map(), { name: "x", at: "", rows: map([row("Q", { stage: "layout", moved: "1km: walls 1>2" })]) }).tried).toBe(0);
  });

  it("sets the latest walk against the kept results with the comparison the tool already has; a blind drawing is counted, never listed", () => {
    const c = data.groups[0].cmp!;
    expect([c.run, c.compared, c.same]).toEqual(["val-2", 5, 2]);
    expect(c.regressions.map((r) => r.id)).toEqual(["C"]);
    expect(c.regressions[0].what).toContain("status PASS -> FAIL");
    expect(c.regressions[0].name).toBe("C.dwg");
    expect(c.improvements.map((r) => r.id)).toEqual(["B"]);
    expect(c.blind).toEqual({ regressions: 1, improvements: 0, changes: 0 });
    expect(data.groups[0].runs[1].against).toMatchObject({ regressions: 2, improvements: 1 });
    expect(data.groups[0].runs[0].against).toMatchObject({ same: 5, regressions: 0, improvements: 0 });
    // no drawing of the dev walk is in the kept results: nothing to compare, and it is said
    expect(data.groups[1].cmp).toBeNull();
    expect(text).toContain("لا توجد رسومات مشتركة");
  });

  it("splits the failures into software, asked of the engineer and not supported, without the blind ones", () => {
    const f = data.groups[0].failures;
    expect(f.rows).toEqual([{ category: "geometry-extraction", software: 1, engineering: 0, "not-supported": 0 }, { category: "semantic-interpretation", software: 0, engineering: 0, "not-supported": 1 }]);
    expect(f.total).toMatchObject({ software: 1, engineering: 0, "not-supported": 1 });
    expect(failuresOf([]).rows).toEqual([]);
  });

  it("gives each permanent regression case its status in the latest walk that holds it", () => {
    expect(data.cases).toEqual([{ id: "A", defects: ["P-321"], kept: "PASS", run: "val-2", status: "PASS", stage: "done", fail: "", moved: "" }]);
    expect(dashboardData({ registry, kept, runs: [], cases: { N: ["P-9"] } }).cases.find((c) => c.id === "N")).toMatchObject({ id: "N", run: null, status: null, moved: null });
  });

  it("the register: the blind part is a count, and no drawing has confirmed ground truth", () => {
    expect(data.registry).toEqual({ drawings: 7, splits: { dev: 2, val: 4, blind: 1 }, projects: 2, truth: 0, cases: 1 });
    expect(data.accepted).toEqual([{ at: "2026-12-31T19:36:30.071Z", name: "val-1", drawings: "5 drawings", summary: "first kept results", by: "the owner" }]);
  });

  it("puts a comparison line in Arabic and leaves the names of checks and the figures as they are", () => {
    expect(whatAr("status PASS -> FAIL")).toBe('الحالة: <bdi dir="ltr">PASS → FAIL</bdi>');
    expect(whatAr("columns 30 -> 28")).toBe('الأعمدة: <bdi dir="ltr">30 → 28</bdi>');
    expect(whatAr("checks now failing: floor-covered,val-slabs")).toContain("floor-covered, val-slabs");
    expect(whatAr("now a software failure (geometry-extraction)")).toContain("عطلًا برمجيًا");
    expect(whatAr("<b>odd</b>")).not.toContain("<b>");
  });

  it("the page is one file: right to left, nothing fetched, nothing run, and no single overall figure", () => {
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).not.toMatch(/<script|<link|<img|https?:\/\/|url\(|@import/i);
    expect(html).toContain("<svg");
    expect(text).not.toMatch(/\d\s?%/);
    expect(text).not.toMatch(/نسبة (النجاح|الدقة)|accuracy/i);
    expect(text).toContain("ولا تقيس صحة التصميم الهندسي");
    expect(text).toContain("<b>0</b> من 7");
    expect(text).toContain("عطل برمجي");
    expect(text).toContain("P-321");
  });

  it("never lists a blind drawing, its file or its project", () => {
    expect(text).not.toMatch(/>S</);
    expect(text).not.toContain("S.dwg");
    expect(text).not.toContain("secret project");
    expect(text).toContain("C.dwg");
  });

  it("a text read from a walk cannot break the page", () => {
    const odd = dashboardHtml(dashboardData({ registry, kept, runs: [{ name: "<i>x</i>", at: "2027", rows: map([row("A", { status: "REVIEW", fail: "<script>alert(1)</script>" })]) }], cases: {} }));
    expect(odd).not.toContain("<script>");
    expect(odd).not.toContain("<i>x</i>");
  });
});