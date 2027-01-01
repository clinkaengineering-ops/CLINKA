// The quality system: every check finds the fault it is there for, a check not made is never a pass, and the register
// keeps a fault from one design to the next.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { barSchedule } from "../bbs";
import { buildModel } from "../buildingModel";
import { columnFyd, columnStressBlock } from "../codes/active";
import { DEFAULT_INPUTS, PRESETS, designStructure } from "../design";
import { buildDrawingSet } from "../drawings";
import { parseDxf } from "../dxfParser";
import { NO_EDITS, type LayoutEdits } from "../edits";
import { finishLayout, readPlan } from "../planLayout";
import { sampleVillaDxf } from "../sampleVilla";
import { concreteSolids, edgePieces, floorDetail } from "../solids";
import { proposeWithSystems } from "../systemChoice";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs } from "../types";
import { CHECK_CAUSES, ISSUE_CAUSES } from "./causes";
import { safeCorrections } from "./corrections";
import { findings, metrics, recurring, updateDefects } from "./defects";
import { gateStatus, overallStatus, runGates } from "./gates";
import { RULES, drawnShare, fibreMoment, independentChecks, type QualityContext } from "./independent";
import { KNOWN_DEFECTS } from "./knownDefects";
import { ISSUE_NAMES } from "./names";
import { runQuality, type QualityRun } from "./run";
import type { CheckVerdict, QualityCheck } from "./types";
import { addVersion, changedStages, invalidated, stageHashes, type Version } from "./versions";

const inputs = { ...DEFAULT_INPUTS, ...PRESETS.villa, ...TEST_INPUTS, buildingType: "villa", system: "solid", floors: 3 } as DesignInputs;
const loaded = readPlan("villa.dxf", "الدور الأرضي", parseDxf(sampleVillaDxf()));
const layout = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, { edges: loaded.edges, offAxisWalls: loaded.offAxis, archAxes: loaded.axes ?? undefined }), loaded, inputs);
const design = designStructure(layout, inputs);
const set = buildDrawingSet(layout, design, loaded.walls, inputs, { project: "t", date: "-" });
const bbs = barSchedule(layout, design, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft });
const solids = concreteSolids(buildModel(layout, design, inputs), set.footings, set.raft, layout.openings ?? [], (f) => edgePieces(layout, design, f), floorDetail(layout, design, inputs));
const withColumns = { ...layout, columns: layout.columns.map((c, i) => (i ? c : { ...c, arch: true })) } as typeof layout;
const sound: QualityContext = {
  layout: withColumns, design, inputs, set, bbs, solids,
  read: { drawing: loaded.drawing, walls: loaded.walls, doors: [{ r: 900 }, { r: 800 }, { r: 900 }], archColumns: [{ at: layout.columns[0].at }], file: { storeys: null, told: true, titles: [], columns: [], compared: 2 } },
  openAsks: 0, openNotices: 0, approved: true,
};
const of = (c: QualityContext, id: string): CheckVerdict => independentChecks(c).find((x) => x.id === id)!.verdict;
const m3 = design.model3d!, st = m3.stability!;
const in3d = (m: object): QualityContext => ({ ...sound, design: { ...design, model3d: { ...m3, ...m } } });
const inSet = (s: object): QualityContext => ({ ...sound, set: { ...set, ...s } });

/** for every check: the building with the one fault it is there to find */
const bareFloor = (share: number): QualityContext => ({ ...sound, design: { ...design, geometry: { ...design.geometry!, items: design.geometry!.items.map((i) => (i.id === "slab-gaps" ? { ...i, share } : i)) } } });
const BROKEN: Record<string, QualityContext> = {
  "floor-covered": bareFloor(0.4),
  "rooms-covered": { ...sound, layout: { ...withColumns, slabs: withColumns.slabs.slice(1) }, read: { ...sound.read!, rooms: [{ at: { x: (layout.slabs[0].min.x + layout.slabs[0].max.x) / 2, y: (layout.slabs[0].min.y + layout.slabs[0].max.y) / 2 }, text: "مكتب" }] } },
  "storeys-file": { ...sound, read: { ...sound.read!, file: { ...sound.read!.file!, storeys: { from: "levels", storeys: 5, height: 3.2 } } } },
  "columns-floors": { ...sound, read: { ...sound.read!, file: { ...sound.read!.file!, columns: [{ title: "first", missing: [{ x: 0, y: 0 }], undrawn: ["C1"] }] } } },
  "plan-fit": { ...sound, layout: { ...withColumns, openings: [{ at: { x: (layout.beams[0].a.x + layout.beams[0].b.x) / 2, y: (layout.beams[0].a.y + layout.beams[0].b.y) / 2 }, w: 1500, h: 1500 }] } },
  "stair-well": { ...sound, solids: [...solids.filter((s) => s.kind !== "stair"), ...solids.filter((s) => s.kind === "slab" && s.storey === 0).slice(0, 1).map((s) => ({ ...s, kind: "stair" as const, label: "ST9 150 mm", sx: 2, sy: 3, poly: undefined, holes: undefined }))] },
  "in-plan": { ...sound, doubt: "elevation" },
  "in-scale": { ...sound, read: { ...sound.read!, doors: [{ r: 90 }, { r: 90 }, { r: 80 }] } },
  "rec-walls": { ...sound, read: { ...sound.read!, walls: loaded.walls.map((w) => ({ ...w, a: { x: w.a.x + 230, y: w.a.y + 310 }, b: { x: w.b.x + 230, y: w.b.y + 310 } })) } },
  "rec-columns": { ...sound, read: { ...sound.read!, archColumns: [{ at: { x: -9e4, y: 0 } }] } },
  "rec-asks": { ...sound, openAsks: 2 },
  "an-made": in3d({ equilibrium: 0.9 }),
  "an-balance": in3d({ stability: { ...st, patterns: st.patterns.map((p, i) => (i ? p : { ...p, reacted: p.applied * 0.8 })) } }),
  "an-sway": in3d({ stability: { ...st, verdict: "unstable" } }),
  "an-members": in3d({ failed: ["B1"] }),
  "ds-column-moment": { ...sound, design: { ...design, columns: design.columns.map((c) => ({ ...c, bars: { ...c.bars, area: c.bars.area / 20 }, gravity: c.gravity && { ...c.gravity, dX: c.gravity.dX + 400 } })) } },
  "ds-foundation-all": inSet({ footings: set.footings.slice(1) }),
  "ds-soil": { ...sound, inputs: { ...inputs, soilBearing: inputs.soilBearing / 3 } },
  "ds-headroom": { ...sound, design: { ...design, beams: design.beams.map((b) => ({ ...b, h: 1000 })) } },
  "ds-punching": inSet({ footings: set.footings.map((f) => ({ ...f, h: 160 })) }),
  "ds-column-axial": inSet({ footings: set.footings.map((f) => ({ ...f, pWork: f.pWork / 2 })) }),
  "an-column-sway": { ...sound, design: { ...design, lateral: { ...design.lateral!, columnCases: Object.fromEntries(Object.entries(design.lateral!.columnCases!).map(([id, fs]) => [id, fs.map((q) => q.map((x) => ({ ...x, strong: 900 })))])) } } },
  "ds-apart": { ...sound, design: { ...design, special: { truss: { ok: false } as never } } },
  "ds-minaret-base": { ...sound, design: { ...design, special: { minaret: { ok: true, weight: 1900, wind: { moment: 2000 }, quake: { moment: 9000 }, foundation: { B: 6.25, t: 800 } } as never } } },
  "ds-notes": inSet({ warnings: ["piles-needed:33/30"] }),
  "rf-schedule": { ...sound, bbs: { ...bbs, rows: bbs.rows.filter((r) => !r.mark.startsWith(design.columns[0].type)) } },
  "rf-weight": { ...sound, bbs: { ...bbs, totalKg: bbs.totalKg * 1.1 } },
  "rf-fits": { ...sound, design: { ...design, beams: design.beams.map((b) => ({ ...b, bottom: { ...b.bottom, count: 30 } })) } },
  "dr-current": { ...sound, stale: true },
  "dr-clean": inSet({ sheets: set.sheets.map((s, i) => (i ? s : { ...s, items: [...s.items, { k: "text", at: { x: NaN, y: 0 }, en: "x", h: 1 }] })) }),
  "dr-members": inSet({ sheets: set.sheets.slice(0, 1).map((s) => ({ ...s, items: [] })) }),
  "dr-bars": inSet({ sheets: set.sheets.map((s) => ({ ...s, concrete: s.concrete?.map((r) => (Array.isArray(r) ? r.map(() => ({ x: 0, y: 0 })) : Object.fromEntries(Object.keys(r).map((k) => [k, 0])))) })) }),
  "dr-volume": { ...sound, solids: solids.filter((s) => s.kind !== "column") },
  "rv-notices": { ...sound, openNotices: 1 },
  "rv-approved": { ...sound, approved: false },
};

describe("the independent checks", () => {
  it("a sound building passes every one of them that can be made", () => {
    const bad = independentChecks(sound).filter((c) => c.verdict === "fail" || c.verdict === "review");
    expect(bad.map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
  });

  it.each(RULES.map((r) => r.id))("%s finds the fault it is there for", (id) => {
    expect(BROKEN[id], `no broken building for ${id}`).toBeDefined();
    expect(["fail", "review"]).toContain(of(BROKEN[id], id));
  });

  it("P-137: an L-shaped panel that goes round a stair does not cover it; the same panel with its corner filled does", () => {
    const slab = solids.find((s) => s.kind === "slab" && s.storey === 0)!;
    const L = { ...slab, cx: 5, cy: 5, sx: 10, sy: 10, holes: undefined, poly: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 4, y: 10 }, { x: 4, y: 5 }, { x: 0, y: 5 }] };
    const step = { ...slab, kind: "stair" as const, label: "ST9 150 mm", cx: 2, cy: 7.5, sx: 3.5, sy: 4.5, poly: undefined, holes: undefined };
    expect(of({ ...sound, solids: [L, step] }, "stair-well")).toBe("pass");
    expect(of({ ...sound, solids: [{ ...L, poly: undefined }, step] }, "stair-well")).toBe("review");
  });

  it("P-113: a large part of the floor under no slab stops the geometry gate until the engineer says it is meant", () => {
    expect(of(bareFloor(0.4), "floor-covered")).toBe("fail");
    expect(of({ ...bareFloor(0.4), bareFloorMeant: true }, "floor-covered")).toBe("review"); // his word: still there to be seen
    expect(of(bareFloor(0.12), "floor-covered")).toBe("pass"); // a porch, steps, a parapet: the geometry check's own review
    expect(runQuality(bareFloor(0.4)).report.gates.find((g) => g.id === "geometry")!.status).toBe("blocked");
  });

  it("with nothing to look at, a check says it was not made: never a pass", () => {
    const bare = independentChecks({ layout, design: { ...design, model3d: undefined }, inputs });
    for (const id of ["in-plan", "rec-walls", "an-made", "ds-soil", "rf-weight", "dr-members", "rec-asks"]) expect(bare.find((c) => c.id === id)!.verdict, id).toBe("not-run");
  });

  it("asks for the sloped beams of the slabs that are built, and not for those of a plan that is none", () => {
    const beam = { id: "SB9", bottom: { label: "9Φ19" }, top: { label: "2Φ12" }, supports: [], a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } }, one = { ...inputs, floors: 1 };
    const of = (d: object, i = one) => independentChecks({ ...sound, inputs: i, design: { ...design, otherFloors: undefined, roof: undefined, basement: undefined, ...d } as never }).find((x) => x.id === "dr-members")!;
    expect(of({ slopedBeams: [beam] }).elements).toContain("SB9"); // built, and on no sheet
    const ids = Object.fromEntries(layout.columns.map((c) => [c.id, c.id])), two = { ...inputs, floors: 2 };
    const real = designStructure(layout, two, { otherFloors: [{ title: "u", count: 1, layout, ids, ended: [] }] }), upper = { ...real.otherFloors![0], slopedBeams: [] as unknown[] };
    const roof = real.roof && { ...real.roof, floor: 0 }, up = (d: object) => of({ ...real, ...d }, two);
    const idle = up({ slopedBeams: [beam], otherFloors: [upper], roof });
    expect(idle.detail).not.toContain("stopped");
    expect(idle.elements ?? []).not.toContain("SB9");
    expect(up({ slopedBeams: [], otherFloors: [{ ...upper, slopedBeams: [beam] }], roof }).elements).toContain("SB9");
  });

  it("a check that breaks is a check not made", () => {
    const c = independentChecks({ ...sound, set: {} as never }).find((x) => x.id === "dr-members")!;
    expect(c.verdict).toBe("not-run");
    expect(c.detail).toContain("stopped");
  });

  it("the section cut into strips, against the balanced point worked out by hand", () => {
    // 300 × 600, 4 bars of 16 in the corners, 50 mm in: the tension steel just yields as the concrete reaches 0.003
    const b = 300, h = 600, d = 550, As = 402, fc = columnStressBlock(25), fs = columnFyd(360), c = (d * 600) / (600 + fs);
    const N = fc * b * 0.8 * c, M = N * (h / 2 - 0.4 * c) + As * fs * (d - 50); // both layers at yield, one each way
    expect(fibreMoment(b, h, { count: 4, area: 2 * As }, 25, 360, N / 1000)! / (M / 1e6)).toBeCloseTo(1, 2);
    expect(fibreMoment(b, h, { count: 4, area: 2 * As }, 25, 360, 20000)).toBeNull();
  });
  it("a drawing at half or twice its scale is caught by its doors; a row of toilet doors does not hide the rooms'", () => {
    const at = (rs: number[]) => of({ ...sound, read: { ...sound.read!, doors: rs.map((r) => ({ r })) } }, "in-scale");
    const real = [550, 550, 550, 550, 550, 800, 900, 900];
    expect(at(real)).toBe("pass");
    expect(at(real.map((r) => r / 2))).toBe("review");
    expect(at(real.map((r) => r * 2))).toBe("review");
  });

  it("a wall is measured on both of its faces", () => {
    const w = { a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thickness: 200, orientation: "H" as const };
    const face = (y: number) => ({ a: { x: 0, y }, b: { x: 4000, y } });
    expect(drawnShare([w], [face(100), face(-100)])).toEqual([1]);
    expect(drawnShare([w], [face(100)])).toEqual([0.5]);
    expect(drawnShare([w], [face(700)])).toEqual([0]);
  });
});

const check = (gate: QualityCheck["gate"], verdict: CheckVerdict): QualityCheck => ({ id: `${gate}-${verdict}`, gate, verdict, title: { en: "", ar: "" }, detail: "", elements: [], at: [], floor: 0, by: "independent" });

describe("the gates", () => {
  it("nothing checked is not validated, and a check left out keeps a gate from a clean pass", () => {
    expect(gateStatus([])).toBe("not-validated");
    expect(gateStatus([check("input", "not-run")])).toBe("not-validated");
    expect(gateStatus([check("input", "pass"), check("input", "not-run")])).toBe("warn");
    expect(gateStatus([check("input", "pass")])).toBe("pass");
  });

  it("what is made from a blocked stage is not validated, however well it does by itself", () => {
    const g = runGates([check("input", "pass"), check("recognition", "pass"), check("geometry", "fail"), check("model", "pass"), check("design", "review"), check("drawings", "fail")]);
    expect(Object.fromEntries(g.map((x) => [x.id, x.status]))).toMatchObject({ input: "pass", recognition: "pass", geometry: "blocked", model: "not-validated", design: "not-validated", drawings: "blocked" });
    expect(g.find((x) => x.id === "model")!.heldBy).toBe("geometry");
    expect(overallStatus(g)).toBe("blocked");
  });
});

const whole = runQuality(sound);

describe("the report of a design", () => {
  it("changes nothing in the design it looks at", () => {
    const before = JSON.stringify([layout, design]);
    runQuality(sound);
    expect(JSON.stringify([layout, design])).toBe(before);
  });

  it("a column taken from under a beam blocks the model, and nothing after it is called valid", () => {
    const c = layout.columns.find((x) => layout.beams.filter((b) => [b.a, b.b].some((p) => Math.hypot(p.x - x.at.x, p.y - x.at.y) < 5)).length === 2)!;
    const r = runQuality({ ...sound, layout: { ...withColumns, columns: withColumns.columns.filter((x) => x.id !== c.id) } }).report;
    expect(r.gates.find((g) => g.id === "model")!.status).toBe("blocked");
    for (const id of ["analysis", "design", "reinforcement", "drawings", "review"]) expect(["not-validated", "blocked"]).toContain(r.gates.find((g) => g.id === id)!.status);
    expect(r.overall).toBe("blocked");
  });

  it("every fault that can be found has its cause, and its name is the page's", () => {
    for (const c of independentChecks(sound).filter((x) => x.gate !== "review")) expect(CHECK_CAUSES[c.id], c.id).toBeDefined();
    const ar = JSON.parse(readFileSync("i18n/ar.json", "utf8")), en = JSON.parse(readFileSync("i18n/en.json", "utf8"));
    for (const k of Object.keys(ISSUE_CAUSES) as (keyof typeof ISSUE_CAUSES)[]) expect(ISSUE_NAMES[k]).toEqual({ ar: ar[`st.is.k.${k}`], en: en[`st.is.k.${k}`] });
  });
});

describe("the register", () => {
  const faulty: QualityRun = { ...whole, issues: [{ key: "beamEnd:1:0,0", kind: "beamEnd", severity: "critical", floor: 1, elements: ["B1"], at: { x: 0, y: 0 }, v: { len: 3 }, safe: false }] };
  const clean: QualityRun = { ...whole, issues: [] };
  const blind: QualityRun = { ...clean, report: { ...clean.report, checks: clean.report.checks.map((c) => (c.id === "issues" ? { ...c, verdict: "not-run" } : c)) } };
  const only = (d: ReturnType<typeof updateDefects>) => d.find((x) => x.source === "beamEnd")!;

  it("a fault keeps its number, is resolved when it is gone, and is said to be back when it returns", () => {
    const a = updateDefects([], faulty, "p", 1), id = only(a).id;
    expect(only(a)).toMatchObject({ status: "open", cls: "B", module: "layout", first: 1 });
    const b = updateDefects(a, clean, "p", 2);
    expect(only(b)).toMatchObject({ id, status: "resolved" });
    const c = updateDefects(b, faulty, "p", 3);
    expect(only(c)).toMatchObject({ id, status: "reappeared", first: 1 });
    expect(only(c).history.map((h) => h.status)).toEqual(["open", "resolved", "reappeared"]);
    expect(metrics(c, []).reappeared).toBe(1);
  });

  it("a search that was not made resolves nothing", () => {
    expect(only(updateDefects(updateDefects([], faulty, "p", 1), blind, "p", 2)).status).toBe("open");
  });

  it("one cause in two projects is a recurring fault; in one project it is not", () => {
    const a = updateDefects([], faulty, "p", 1), b = updateDefects([], faulty, "q", 1);
    expect(recurring(a)).toEqual([]);
    expect(recurring([...a, ...b]).find((r) => r.source === "beamEnd")).toMatchObject({ projects: 2, count: 2, module: "layout" });
  });

  it("what waits for the engineer is not written down as a fault", () => {
    expect(findings(runQuality({ ...sound, approved: false, openAsks: 3, openNotices: 1, stale: true })).map((f) => f.source).filter((s) => /^(rv-|rec-asks|dr-current)/.test(s))).toEqual([]);
  });
});

describe("versions", () => {
  const h = (e: LayoutEdits, i = inputs) => stageHashes({ walls: loaded.walls, segments: 1, inputs: i, edits: e, layout, design, set });
  it("an edit makes everything after it old, and nothing before it", () => {
    const changed = changedStages(h(NO_EDITS), h({ columns: { "0,0": false } }));
    expect(changed).toEqual(["edits"]);
    expect(invalidated(changed)).toEqual(["model", "analysis", "design", "drawings"]);
    expect(invalidated(["design"])).toEqual(["drawings"]);
    expect(invalidated([])).toEqual([]);
  });
  it("the same design again is no new version; the earlier one stays when another comes", () => {
    const v = (e: LayoutEdits): Omit<Version, "n"> => ({ project: "p", at: 1, hashes: h(e), overall: "review", open: 0, edits: e, inputs });
    const one = addVersion([], v(NO_EDITS)), two = addVersion(one, v({ columns: { "0,0": false } }));
    expect(addVersion(one, v(NO_EDITS))).toBe(one);
    expect(two.map((x) => x.n)).toEqual([1, 2]);
    expect(two[0].edits).toEqual(NO_EDITS);
  });
});

describe("safe corrections", () => {
  const col = (uid: string, x: number, w = 300) => ({ uid, at: { x, y: 0 }, w, h: 600 });
  it("takes out an exact copy only, keeps the first, and leaves the edits it was given alone", () => {
    const e: LayoutEdits = { columns: {}, free: { columns: [col("a", 0), col("b", 2), col("c", 0, 400), col("d", 120)] }, floors: { "2": { columns: {}, free: { beams: [{ uid: "e", a: { x: 0, y: 0 }, b: { x: 9, y: 0 } }, { uid: "f", a: { x: 9, y: 0 }, b: { x: 0, y: 0 } }] } } } };
    const before = JSON.stringify(e), r = safeCorrections(e);
    expect(r.edits.free!.columns!.map((c) => c.uid)).toEqual(["a", "c", "d"]);
    expect(r.log).toEqual([{ kind: "column", floor: "", uid: "b", copyOf: "a" }, { kind: "beam", floor: "2", uid: "f", copyOf: "e" }]);
    expect(JSON.stringify(e)).toBe(before);
    expect(safeCorrections(r.edits).log).toEqual([]);
  });
  it("with nothing to correct, the edits are the very same object", () => {
    const e: LayoutEdits = { columns: {}, free: { columns: [col("a", 0)] } };
    expect(safeCorrections(e).edits).toBe(e);
  });
});

describe("the platform's own known faults", () => {
  it("each one put right has a test that is still there", () => {
    expect(new Set(KNOWN_DEFECTS.map((k) => k.id)).size).toBe(KNOWN_DEFECTS.length);
    for (const k of KNOWN_DEFECTS) {
      if (k.status === "open") { expect(k.test).toBeUndefined(); continue; }
      const file = `features/structural/engine/${k.test!.file}`;
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, "utf8").includes(k.test!.title), `${k.id}: ${k.test!.title}`).toBe(true);
    }
  });
});
