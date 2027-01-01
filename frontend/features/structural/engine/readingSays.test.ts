// Where the reading used to decide in silence (audit of January 2027: RD-02, RD-04, RD-05, RD-12, RD-15).
import { describe, expect, it } from "vitest";
import { listFloors, openedFloor, repeatsThatDiffer, type FloorPlan } from "./buildingFloors";
import { parseDxf } from "./dxfParser";
import { joinedTo, proposeLayout } from "./layout";
import { finishLayout, readPlan } from "./planLayout";
import { factsOfPlan, preCheck } from "./preCheck";
import { proposeWithSystems } from "./systemChoice";
import { uncoveredRooms, type QualityContext } from "./quality/independent";
import { sampleVillaDxf } from "./sampleVilla";
import type { Sheet } from "./sheets";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing, Segment, Wall } from "./types";
import type { OffAxisWall } from "./unread";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 200, orientation: y0 === y1 ? "H" : "V" }) as Wall;
const line = (w: { a: { x: number; y: number }; b: { x: number; y: number } }): Segment => ({ a: w.a, b: w.b, layer: "LINES" });

describe("RD-12: a sloped line closes a room only when it is a wall of the building", () => {
  // a house of 12 × 10 m with the architect's columns, and beside it a yard open to the street, with the four columns of a shade
  const house = [wall(0, 0, 12000, 0), wall(0, 5000, 12000, 5000), wall(0, 10000, 12000, 10000), wall(0, 0, 0, 10000), wall(6000, 0, 6000, 10000), wall(12000, 0, 12000, 10000)];
  const yard = [wall(12000, 0, 24000, 0), wall(12000, 10000, 24000, 10000)], all = [...house, ...yard];
  const archColumns = [0, 6000, 12000, 18000, 24000].flatMap((x) => [0, 5000, 10000].map((y) => ({ at: { x, y }, w: 300, h: 300 })));
  const kerb = (x: number): OffAxisWall[] => [{ a: { x, y: -20000 }, b: { x: x + 3000, y: 30000 }, thickness: 200 }];
  const area = (offAxisWalls: OffAxisWall[]) => proposeLayout(all.map((w) => ({ ...w })), [], TEST_INPUTS, { edges: all.map(line), offAxisWalls, archColumns } as never).slabs.reduce((s, p) => s + ((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6, 0);
  it.each([26000, 40000, 80000])("a kerb %d mm away leaves the yard a yard", (x) => {
    expect(area([])).toBeCloseTo(120, 0); // the house alone
    expect(area(kerb(x))).toBeCloseTo(120, 0);
    expect(joinedTo(all, kerb(x))).toEqual([]);
  });
  it("a sloped wall that runs from one of its walls to another closes the yard", () => {
    const facade: OffAxisWall[] = [{ a: { x: 24000, y: 0 }, b: { x: 26000, y: 5000 }, thickness: 200 }, { a: { x: 26000, y: 5000 }, b: { x: 24000, y: 10000 }, thickness: 200 }];
    expect(joinedTo(all, facade)).toEqual(facade);
    expect(area(facade)).toBeGreaterThan(area([]) + 50);
  });
  it("a chain of chords is joined end to end, and a ring by itself is not", () => {
    const chain = [0, 1, 2, 3].map((k): OffAxisWall => ({ a: { x: 24000 + 2000 * k, y: 1500 * k }, b: { x: 26000 + 2000 * k, y: 1500 * (k + 1) }, thickness: 200 }));
    const far = chain.map((w) => ({ ...w, a: { x: w.a.x + 50000, y: w.a.y }, b: { x: w.b.x + 50000, y: w.b.y } }));
    expect(joinedTo(all, [...far, ...chain].reverse())).toHaveLength(4);
  });
});

describe("RD-04: what the CAD program does not show is counted, and said", () => {
  const villa = sampleVillaDxf(), lines = Array.from({ length: 30 }, (_, k) => `0\nLINE\n8\nOLD-WALLS\n10\n${1000 + k}\n20\n0\n11\n${1000 + k}\n21\n5000\n`).join("");
  const file = (flags: string) => `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n0\nLAYER\n2\nOLD-WALLS\n${flags}0\nENDTAB\n0\nENDSEC\n${villa.replace(/(0\r?\nSECTION\r?\n2\r?\nENTITIES\r?\n)/, (m) => m + lines)}`;
  const says = (flags: string) => preCheck(factsOfPlan(readPlan("v.dxf", "", parseDxf(file(flags))), { doubt: null })).findings.find((f) => f.code === "hidden-drawn");
  it("a frozen layer, and one switched off", () => {
    for (const flags of ["70\n1\n62\n7\n", "70\n0\n62\n-7\n"]) expect(says(flags)?.numbers).toMatchObject({ layers: "OLD-WALLS" });
    expect(Number(says("70\n1\n62\n7\n")!.numbers.lines)).toBeGreaterThanOrEqual(30);
    expect(says("70\n0\n62\n7\n")).toBeUndefined();
  });
  it("invisible entities and those of a paper sheet", () => {
    const d = parseDxf(villa.replace(/(0\r?\nSECTION\r?\n2\r?\nENTITIES\r?\n)/, (m) => m + "0\nLINE\n8\nA\n60\n1\n10\n0\n20\n0\n11\n9\n21\n9\n0\nLINE\n8\nA\n67\n1\n10\n0\n20\n0\n11\n9\n21\n9\n"));
    expect(d.hidden).toEqual({ layers: [], entities: 2 });
    expect(parseDxf(villa).hidden).toBeUndefined();
  });
});

describe("RD-15: a building of several storeys with no stair read", () => {
  const facts = factsOfPlan(readPlan("v.dxf", "", parseDxf(sampleVillaDxf())), { doubt: null }), of = (more: object) => preCheck({ ...facts, ...more }).findings.map((f) => f.code);
  it("is asked about, and not when there is one, or one storey", () => {
    expect(of({ stairs: 0, storeys: 5 })).toContain("no-stairs");
    expect(of({ stairs: 1, storeys: 5 })).not.toContain("no-stairs");
    expect(of({ stairs: 0, storeys: 5, stairsElsewhere: true })).not.toContain("no-stairs");
    expect(of({ stairs: 0, storeys: 1 })).not.toContain("no-stairs");
  });
});

describe("RD-01: the floor designed is the sheet that was opened", () => {
  const plan = (sheet: number, title: string) => ({ sheet, title, sameAs: sheet }) as FloorPlan;
  it("with one title on two plans, with none on either, and in a project saved before the number was kept", () => {
    for (const title of ["FLOOR PLAN", ""]) {
      const floors = [plan(0, title), plan(3, title), plan(5, title)];
      expect(openedFloor(floors, "3", title)).toBe(1);
      expect(openedFloor(floors, "5", title)).toBe(2);
      expect(openedFloor(floors, undefined, title)).toBe(0);
    }
    expect(openedFloor([plan(0, "a")], "7", "a")).toBe(-1);
  });
});

describe("RD-02: two storeys with the same walls", () => {
  // the villa twice on one file, the second with a crossed light well in it
  const one = parseDxf(sampleVillaDxf()), far = one.bounds.max.x - one.bounds.min.x + 20000;
  const two = (well: boolean): { d: ParsedDrawing; sheets: Sheet[] } => {
    const at = (p: { x: number; y: number }) => ({ x: p.x + far, y: p.y }), x = one.bounds.min.x + far + 1500, y = one.bounds.min.y + 1500;
    const box = [[x, y, x + 2000, y], [x + 2000, y, x + 2000, y + 2500], [x + 2000, y + 2500, x, y + 2500], [x, y + 2500, x, y], [x, y, x + 2000, y + 2500], [x + 2000, y, x, y + 2500]].map(([a, b, c, e]): Segment => ({ a: { x: a, y: b }, b: { x: c, y: e }, layer: "VOID" }));
    const d: ParsedDrawing = { ...one, segments: [...one.segments, ...one.segments.map((s) => ({ ...s, a: at(s.a), b: at(s.b) })), ...(well ? box : [])], arcs: [...one.arcs, ...one.arcs.map((a) => ({ ...a, c: at(a.c) }))], texts: [], bounds: { min: one.bounds.min, max: at(one.bounds.max) } };
    const sheet = (title: string, dx: number) => ({ title, min: { x: one.bounds.min.x + dx - 500, y: one.bounds.min.y - 500 }, max: { x: one.bounds.max.x + dx + 500, y: one.bounds.max.y + 500 } }) as Sheet;
    return { d, sheets: [sheet("first floor", 0), sheet("second floor", far)] };
  };
  it("says what is not the same in them, and nothing when all of it is", () => {
    for (const well of [true, false]) {
      const { d, sheets } = two(well), floors = listFloors(d, sheets, [0, 1]);
      expect(floors[1].sameAs).toBe(0);
      const said = repeatsThatDiffer(d, sheets, floors);
      if (well) expect(said).toMatchObject([{ title: "second floor", of: "first floor", sheet: 1 }]);
      else expect(said).toEqual([]);
    }
  });
});

describe("RD-05: a room the architect named, with no slab over it", () => {
  const loaded = readPlan("v.dxf", "", parseDxf(sampleVillaDxf())), inputs = TEST_INPUTS as DesignInputs;
  const layout = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, { edges: loaded.edges }), loaded, inputs), s = layout.slabs[0], at = { x: (s.min.x + s.max.x) / 2, y: (s.min.y + s.max.y) / 2 };
  const of = (text: string, slabs = layout.slabs.slice(1)) => uncoveredRooms({ layout: { ...layout, slabs }, inputs, design: {}, read: { rooms: [{ at, text }] } } as unknown as QualityContext).map((r) => r.text);
  it("is named; a yard, a stair, and a room under its slab are not", () => {
    const inside = layout.columns.some((c) => c.at.x < at.x) && layout.columns.some((c) => c.at.y < at.y);
    expect(inside).toBe(true);
    expect(of("غرفة نوم")).toEqual(["غرفة نوم"]);
    expect(of("منور")).toEqual([]);
    expect(of("STAIR")).toEqual([]);
    expect(of("غرفة نوم", layout.slabs)).toEqual([]);
  });
});
