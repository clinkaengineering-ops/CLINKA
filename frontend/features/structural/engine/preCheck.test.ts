// The file check before the design (preCheck.ts): each finding raised by a small plan drawn here, and a clean plan
// raising none. The drawings are written in code: no office's file is read.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseDxf } from "./dxfParser";
import { findSheets, plansApart } from "./sheets";
import { planDoubt } from "./planCheck";
import { readPlan } from "./planLayout";
import { sampleVillaDxf } from "./sampleVilla";
import { MAX_SIDE, MIN_SIDE, MIN_SIZE_POINTS, MIN_WALLS, PARTS_APART, WALL_PER_PERIMETER, factsOfPlan, preCheck, unitName, type PreCheckFacts, type PreCheckResult } from "./preCheck";
import type { Wall } from "./types";

const line = (x1: number, y1: number, x2: number, y2: number, layer = "A-WALL") => `0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n30\n0\n11\n${x2}\n21\n${y2}\n31\n0\n`;
const arc = (x: number, y: number, r = 900) => `0\nARC\n8\nA-DOOR\n10\n${x}\n20\n${y}\n30\n0\n40\n${r}\n50\n0\n51\n90\n`;
const text = (x: number, y: number, s: string) => `0\nTEXT\n8\nA-TEXT\n10\n${x}\n20\n${y}\n30\n0\n40\n250\n1\n${s}\n`;
const dxf = (ents: string, units: number | null = 4) => `${units === null ? "" : `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${units}\n0\nENDSEC\n`}0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`;

/** a plan as the page reads it: parsed, read by readPlan, its doubt from planCheck — then the check */
function checkOf(source: string, more: Partial<Parameters<typeof factsOfPlan>[1]> = {}): PreCheckResult {
  const loaded = readPlan("plan.dxf", "", parseDxf(source));
  return preCheck(factsOfPlan(loaded, { doubt: planDoubt(loaded.rooms, loaded.doors.length, loaded.sheetTitle), partsApart: plansApart(loaded.drawing).length, levelsKnown: true, ...more }));
}
const codes = (r: PreCheckResult, level?: string) => r.findings.filter((f) => !level || f.level === level).map((f) => f.code);
const found = (r: PreCheckResult, code: string) => r.findings.find((f) => f.code === code)!;

/** facts written by hand, for the findings that need no drawing: a sound 15 × 12 m plan unless said otherwise */
const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const BOX = [wall(0, 0, 15000, 0), wall(0, 12000, 15000, 12000), wall(0, 0, 0, 12000), wall(15000, 0, 15000, 12000), wall(5000, 0, 5000, 12000), wall(0, 7000, 15000, 7000)];
const sound = (more: Partial<PreCheckFacts> = {}): PreCheckFacts => ({
  title: "الدور المتكرر", walls: BOX, doors: [{ x: 2000, y: 7000 }, { x: 7000, y: 7000 }, { x: 5000, y: 3000 }, { x: 11000, y: 7000 }], archColumns: [{ x: 0, y: 0 }, { x: 15000, y: 0 }, { x: 0, y: 12000 }, { x: 15000, y: 12000 }],
  axes: 6, stairs: 1, windows: 0, drawing: { unitScale: 1, unitSource: "header" }, doubt: null, levelsKnown: true, ...more,
});

describe("the file check before the design", () => {
  it("a clean plan raises no warning, and says what was understood", () => {
    const r = checkOf(sampleVillaDxf());
    expect(codes(r, "warn")).toEqual([]);
    expect(codes(r, "stop")).toEqual([]);
    expect(r.level).toBe("ok");
    expect(r.summary).toMatchObject({ doors: 4, unit: "mm", unitSource: "header", sheets: 1, plans: 1, archColumns: 0, axes: 0 });
    expect(r.summary.walls).toBeGreaterThanOrEqual(9);
    expect(r.summary.widthM).toBeGreaterThan(14);
    expect(r.summary.widthM).toBeLessThan(16);
    expect(r.summary.heightM).toBeGreaterThan(11);
    expect(r.summary.heightM).toBeLessThan(13);
    // neither axes nor columns drawn: said as information, never as a fault
    expect(found(r, "no-axes-no-columns").level).toBe("ok");
    expect(preCheck(sound()).findings).toEqual([]);
  });

  it("not an architectural plan: a stop, whatever the sheet is taken for", () => {
    for (const doubt of ["reinforcement", "structural", "elevation", "levels"] as const) {
      const r = preCheck(sound({ doubt }));
      expect(r.level).toBe("stop");
      expect(found(r, "not-architectural")).toMatchObject({ level: "stop", numbers: { kind: doubt } });
    }
    // read from a drawing: a sheet of beams' reinforcement, with walls-like pairs of lines on it
    const sheet = dxf(line(0, 0, 8000, 0) + line(0, 250, 8000, 250) + line(0, 3000, 8000, 3000) + line(0, 3250, 8000, 3250) + line(0, 0, 0, 3250) + line(250, 0, 250, 3250) + line(8000, 0, 8000, 3250) + line(7750, 0, 7750, 3250)
      + ["5Φ16", "3Φ12", "Φ8@200", "4Φ18", "2Φ12", "Φ10@150", "6Φ16", "5Φ12", "Φ8@100", "3Φ16"].map((s, i) => text(500 + 700 * i, 1500, s)).join(""));
    const read = checkOf(sheet);
    expect(read.level).toBe("stop");
    expect(found(read, "not-architectural").numbers.kind).toBe("reinforcement");
    // the engineer's own confirmation is kept: the doubt stays on the card, no longer as a stop
    const confirmed = preCheck(sound({ doubt: "elevation", planConfirmed: true }));
    expect(confirmed.level).toBe("warn");
    expect(found(confirmed, "not-architectural").level).toBe("warn");
  });

  it("nothing says it is a floor plan, or no door was read: a warning, and the engineer goes on", () => {
    expect(found(preCheck(sound({ doubt: "unknown", doors: [] })), "plan-unproven").level).toBe("warn");
    expect(found(preCheck(sound({ doubt: "no-doors", doors: [] })), "no-doors").level).toBe("warn");
    expect(preCheck(sound({ doubt: "unknown" })).level).toBe("warn");
  });

  it("walls drawn as single lines: too few wall pairs for the size of what is drawn", () => {
    // the same house with one line for each wall: doors and room names are there, the walls are not read as pairs
    const single = dxf(line(0, 0, 15000, 0) + line(0, 12000, 15000, 12000) + line(0, 0, 0, 12000) + line(15000, 0, 15000, 12000) + line(5000, 0, 5000, 12000) + line(0, 7000, 15000, 7000)
      // one short piece of a real wall, so that something is read
      + line(9000, 3000, 12000, 3000) + line(9000, 3250, 12000, 3250)
      + arc(2000, 7000) + arc(7000, 7000) + arc(11000, 7000) + arc(5000, 3000) + arc(14000, 11000) + text(2000, 9500, "LIVING") + text(8000, 2000, "KITCHEN"));
    const r = checkOf(single);
    const f = found(r, "walls-few");
    expect(f.level).toBe("warn");
    expect(f.numbers.walls).toBeLessThan(MIN_WALLS);
    expect(Number(f.numbers.wallM)).toBeLessThan(WALL_PER_PERIMETER * Number(f.numbers.perimeterM));
    expect(r.level).toBe("warn");
    // many walls read, but far less than the building the doors are spread over
    const short = preCheck(sound({ walls: [wall(0, 0, 3000, 0), wall(0, 0, 0, 3000), wall(3000, 0, 3000, 3000), wall(0, 3000, 3000, 3000)], doors: [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 30000 }], archColumns: [] }));
    expect(found(short, "walls-few").numbers).toMatchObject({ walls: 4, wallM: 12, perimeterM: 140 });
    // with too few doors and columns there is no size to go by: nothing is said of a small plan with no doors
    expect(MIN_SIZE_POINTS).toBe(3);
    expect(codes(preCheck(sound({ walls: BOX.slice(0, 4), doors: [{ x: 90000, y: 90000 }], archColumns: [] })))).not.toContain("walls-few");
  });

  it("several buildings on one sheet: asked, until the engineer answers", () => {
    // two houses side by side on one sheet, 30 m apart, no title on either
    const house = (dx: number) => sampleVillaDxf().split("ENTITIES\n")[1].split("0\nENDSEC")[0].replace(/\n10\n(-?[\d.]+)/g, (_, x) => `\n10\n${Number(x) + dx}`).replace(/\n11\n(-?[\d.]+)/g, (_, x) => `\n11\n${Number(x) + dx}`);
    const two = parseDxf(dxf(house(0) + house(45000)));
    const parts = findSheets(two).length > 1 ? findSheets(two).length : plansApart(two).length;
    expect(parts).toBeGreaterThanOrEqual(PARTS_APART);
    const r = checkOf(dxf(house(0) + house(45000)), { partsApart: parts });
    expect(found(r, "several-buildings")).toMatchObject({ level: "warn", numbers: { parts } });
    expect(codes(checkOf(dxf(house(0) + house(45000)), { partsApart: parts, partsAnswered: true }))).not.toContain("several-buildings");
    expect(codes(checkOf(sampleVillaDxf()))).not.toContain("several-buildings");
  });

  it("the unit or the scale in doubt: said with its numbers, and nothing is changed", () => {
    // no unit in the header and nothing drawn settles it
    const guessed = preCheck(sound({ drawing: { unitScale: 1, unitSource: "guessed" } }));
    expect(found(guessed, "unit-guessed")).toMatchObject({ level: "warn", numbers: { unit: "mm", widthM: 15, heightM: 12 } });
    // doors that are no doors as read
    const doubt = preCheck(sound({ drawing: { unitScale: 1, unitSource: "header", scaleDoubt: { door: 1800, factor: 0.5 } } }));
    expect(found(doubt, "scale-doubt")).toMatchObject({ level: "warn", numbers: { door: 1800, factor: 0.5 } });
    expect(codes(preCheck(sound({ scaleSaid: true, drawing: { unitScale: 1, unitSource: "header", scaleDoubt: { door: 1800 } } })))).not.toContain("scale-doubt");
    // a factor the file's own dimensions gave: information, with where it came from
    const applied = preCheck(sound({ drawing: { unitScale: 0.5, unitSource: "header", drawnScale: 0.5, scaleFrom: "dimensions" } }));
    expect(found(applied, "scale-applied")).toMatchObject({ level: "ok", numbers: { factor: 0.5, from: "dimensions" } });
    expect(unitName({ unitScale: 0.5, drawnScale: 0.5 })).toBe("mm");
    expect(unitName({ unitScale: 1000 })).toBe("m");
    // a plan in centimetres read as metres is a hundred times its size; one read too small is less than a room
    const huge = preCheck(sound({ walls: BOX.map((w) => wall(w.a.x * 100, w.a.y * 100, w.b.x * 100, w.b.y * 100)), doors: [], archColumns: [] }));
    expect(found(huge, "size-implausible").numbers).toMatchObject({ sideM: 1500, limitM: MAX_SIDE / 1000 });
    const tiny = preCheck(sound({ walls: BOX.map((w) => wall(w.a.x / 10, w.a.y / 10, w.b.x / 10, w.b.y / 10)), doors: [], archColumns: [] }));
    expect(found(tiny, "size-implausible").numbers).toMatchObject({ sideM: 1.5, limitM: MIN_SIDE / 1000 });
    // read from a drawing with no header: the unit's source is said as it was read
    const bare = checkOf(dxf(sampleVillaDxf().split("ENTITIES\n")[1].split("0\nENDSEC")[0], null));
    expect(bare.summary.unitSource).not.toBe("header");
    expect(codes(bare).includes("unit-guessed")).toBe(bare.summary.unitSource === "guessed");
  });

  it("several sheets: the design floor picked without a title, sheets not told apart, floors without names", () => {
    const sheets = { found: 6, plans: 3, unsure: 2, unnamed: 3 };
    const r = preCheck(sound({ sheets, pick: { reason: "most-walls", confident: false } }));
    expect(found(r, "design-floor-unsure")).toMatchObject({ level: "warn", numbers: { sheets: 6, plans: 3, reason: "most-walls" } });
    expect(found(r, "sheets-unsure")).toMatchObject({ level: "warn", numbers: { unsure: 2, sheets: 6 } });
    expect(found(r, "floors-unnamed")).toMatchObject({ level: "warn", numbers: { unnamed: 3, plans: 3 } });
    expect(r.summary).toMatchObject({ sheets: 6, plans: 3 });
    // a title said which floor, every sheet is known and named: nothing to say
    expect(codes(preCheck(sound({ sheets: { found: 6, plans: 3, unsure: 0, unnamed: 0 }, pick: { reason: "typical-title", confident: true } })))).toEqual([]);
    // the engineer chose the sheet himself: his choice is not doubted
    expect(codes(preCheck(sound({ sheets: { found: 6, plans: 3, unsure: 0, unnamed: 0 }, pick: null })))).toEqual([]);
  });

  it("no axes and no architect's columns, no elevation: information only", () => {
    const r = preCheck(sound({ axes: 0, archColumns: [], levelsKnown: false }));
    expect(codes(r, "ok")).toEqual(["no-axes-no-columns", "storeys-not-drawn"]);
    expect(r.level).toBe("ok");
    expect(codes(preCheck(sound({ axes: 0 })))).toEqual([]);
  });

  it("every finding says what was found and what to do, in Arabic and in English, with its numbers", () => {
    const all = [
      ...(["reinforcement", "structural", "elevation", "levels", "unknown", "no-doors"] as const).flatMap((doubt) => [preCheck(sound({ doubt })), preCheck(sound({ doubt, planConfirmed: true }))]),
      preCheck(sound({ walls: BOX.slice(0, 2), partsApart: 3, axes: 0, archColumns: [], levelsKnown: false, drawing: { unitScale: 10, unitSource: "guessed", scaleDoubt: { door: 300 }, drawnScale: 2, scaleFrom: "header" }, sheets: { found: 4, plans: 2, unsure: 1, unnamed: 1 }, pick: { reason: "upper-floor", confident: false } })),
      preCheck(sound({ walls: BOX.map((w) => wall(w.a.x * 100, w.a.y * 100, w.b.x * 100, w.b.y * 100)) })),
    ].flatMap((r) => r.findings);
    expect(new Set(all.map((f) => f.code)).size).toBe(14);
    for (const f of all) {
      expect(f.message, f.code).toMatch(/[\u0600-\u06FF]/);
      expect(f.message.length, f.code).toBeGreaterThan(40);
      expect(f.messageEn, f.code).toMatch(/^[A-Z0-9]/);
      // (the sheet's own title is quoted as the file has it)
      expect(f.messageEn.replace("الدور المتكرر", ""), f.code).not.toMatch(/[\u0600-\u06FF]/);
      // no finding promises a result fit for construction
      expect(f.message + f.messageEn, f.code).not.toMatch(/جاهز للتنفيذ|construction[- ]ready|ready for construction/i);
    }
  });

  it("no rule names a project or a file, and every threshold is a named constant", () => {
    const src = readFileSync("features/structural/engine/preCheck.ts", "utf8");
    expect(src).not.toMatch(/\.dwg|\.dxf|\.pdf/i);
    for (const name of ["MIN_WALLS", "WALL_PER_PERIMETER", "MIN_SIZE_POINTS", "MAX_SIDE", "MIN_SIDE", "PARTS_APART"]) expect(src, name).toMatch(new RegExp(`\\*/\\s*\\nexport const ${name} = `));
    expect([MIN_WALLS, WALL_PER_PERIMETER, MAX_SIDE, MIN_SIDE, PARTS_APART]).toEqual([4, 0.5, 150_000, 3000, 2]);
  });

  it("the check changes nothing it is given", () => {
    const loaded = readPlan("plan.dxf", "", parseDxf(sampleVillaDxf()));
    const before = JSON.stringify({ walls: loaded.walls, doors: loaded.doors, unit: loaded.drawing.unitScale, segments: loaded.drawing.segments.length });
    const facts = factsOfPlan(loaded, { doubt: null });
    Object.freeze(facts); Object.freeze(facts.walls); Object.freeze(facts.doors);
    preCheck(facts);
    expect(JSON.stringify({ walls: loaded.walls, doors: loaded.doors, unit: loaded.drawing.unitScale, segments: loaded.drawing.segments.length })).toBe(before);
  });
});
