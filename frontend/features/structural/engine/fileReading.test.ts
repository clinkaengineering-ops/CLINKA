// What a real residential building's file showed the platform to read wrongly (P-221 … P-225): every case here is made
// up, with the least that shows the fault.
import { describe, expect, it } from "vitest";
import { findShafts } from "./archColumns";
import { columnsAgainstPlans, levelMarks, repeatedFloor, storeyDoubt, titlesAgainstLevels, withoutRoofRooms, type FloorPlan } from "./buildingFloors";
import { ECP203_RULES } from "./codes/ecp203";
import { applySlabEdges, fitBeamsToEdges } from "./slabEdges";
import { DEFAULT_INPUTS, PRESETS, designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { withoutFenceLayer, withoutOuterRing } from "./fence";
import { checkGroundFloor } from "./groundCheck";
import { findLiftCars } from "./liftCar";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { designSlopedBeams } from "./slopedBeams";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, ParsedDrawing, Segment, SlabPanel, Wall } from "./types";
import { glazedFacades, offAxisWalls } from "./unread";
import { detectDoors, detectWalls } from "./walls";

const seg = (ax: number, ay: number, bx: number, by: number, layer: string): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer });
const rect = (x: number, y: number, w: number, h: number, layer: string) => [seg(x, y, x + w, y, layer), seg(x + w, y, x + w, y + h, layer), seg(x + w, y + h, x, y + h, layer), seg(x, y + h, x, y, layer)];
const drawing = (segments: Segment[], texts: ParsedDrawing["texts"] = []): ParsedDrawing => ({ segments, arcs: [], texts, layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header", bounds: { min: { x: -50000, y: -50000 }, max: { x: 200000, y: 50000 } } });
const wallH = (y: number, x0: number, x1: number, layer = "WALL") => [seg(x0, y - 125, x1, y - 125, layer), seg(x0, y + 125, x1, y + 125, layer)];
const wallV = (x: number, y0: number, y1: number, layer = "WALL") => [seg(x - 125, y0, x - 125, y1, layer), seg(x + 125, y0, x + 125, y1, layer)];
const text = (t: string, x = 0, y = 0) => ({ text: t, at: { x, y }, height: 200, layer: "TEXT" }) as ParsedDrawing["texts"][number];
const plan = (kind: FloorPlan["kind"], sheet: number, level: number | null = null): FloorPlan => ({ kind, sheet, sameAs: sheet, title: `${kind} ${sheet}`, level }) as FloorPlan;
const levels = (list: number[]) => { const heights = list.slice(1).map((v, i) => +(v - list[i]).toFixed(2)); return { levels: list, storeys: list.length - 1, heights, height: 3.2, groundHeight: heights[0] }; };
const FIVE = [plan("basement", 0), plan("ground", 1, 0), plan("upper", 2, 1), plan("upper", 3, 2), plan("upper", 4, 3), plan("upper", 5, 4), plan("roof", 6)];

describe("the storeys, against the file's own sheets (P-223)", () => {
  it("a level written with no zero before the point is read", () => {
    expect(levelMarks(drawing([], [text("+.90"), text("+4.10"), text("-2,45"), text("."), text("+")]))).toEqual(expect.arrayContaining([0.9, 4.1, -2.45]));
  });
  it("the ceiling of the rooms on the roof is no storey, where the plans name every storey", () => {
    const six = levels([0.9, 4.1, 7.3, 10.5, 13.7, 16.9, 19.5]);
    expect(withoutRoofRooms(six, FIVE)).toMatchObject({ storeys: 5, roofRooms: 19.5, height: 3.2 });
    // no roof plan, or a typical floor that may stand for any number: nothing is taken away
    expect(withoutRoofRooms(six, FIVE.slice(0, 6)).storeys).toBe(6);
    expect(withoutRoofRooms(six, [plan("ground", 1, 0), plan("typical", 2), plan("roof", 3)]).storeys).toBe(6);
  });
  it("P-248: with the site's works the storey in the yard is counted too, and the file's own storeys raise no doubt", () => {
    const six = levels([0.9, 4.1, 7.3, 10.5, 13.7, 16.8, 19.5]), entered = { floors: 7, floorHeight: 3200, storeyHeights: [3350, 3200, 3200, 3200, 3200, 3100, 2700], site: {} };
    expect(storeyDoubt(entered, six, FIVE)).toBeNull();
    // one of another height, one too many, or no site: said as before
    expect(storeyDoubt({ ...entered, storeyHeights: [3350, 3200, 3200, 3600, 3200, 3100, 2700] }, six, FIVE)).not.toBeNull();
    expect(storeyDoubt({ ...entered, floors: 8, storeyHeights: [...entered.storeyHeights, 3000] }, six, FIVE)).not.toBeNull();
    expect(storeyDoubt({ ...entered, site: undefined }, six, FIVE)).not.toBeNull();
  });
  it("a number or a height other than the file's is said, more or fewer", () => {
    const six = levels([0.9, 4.1, 7.3, 10.5, 13.7, 16.9, 19.5]);
    expect(storeyDoubt({ floors: 6, floorHeight: 3000 }, six, FIVE)).toEqual({ from: "levels", storeys: 5, height: 3.2 });
    expect(storeyDoubt({ floors: 5, floorHeight: 3000 }, six, FIVE)).toMatchObject({ storeys: 5, height: 3.2 });
    expect(storeyDoubt({ floors: 5, floorHeight: 3200 }, six, FIVE)).toBeNull();
    expect(storeyDoubt({ floors: 6, floorHeight: 3000 }, null, FIVE)).toEqual({ from: "plans", storeys: 5 });
    // a typical plan says nothing of how many
    expect(storeyDoubt({ floors: 9, floorHeight: 3000 }, null, [plan("ground", 1, 0), plan("typical", 2)])).toBeNull();
  });
  it("plans whose titles go against the levels written on them", () => {
    const sheet = (id: number) => ({ id, min: { x: id * 20000, y: 0 }, max: { x: id * 20000 + 10000, y: 9000 }, title: "", segments: 0, plan: true });
    const d = drawing([], [text("+.90", 1000, 500), text("+7.30", 21000, 500), text("+4.10", 41000, 500)]), three = levels([0.9, 4.1, 7.3]);
    const floors = [plan("ground", 0, 0), plan("upper", 1, 1), plan("upper", 2, 2)];
    expect(titlesAgainstLevels(d, [0, 1, 2].map(sheet), floors, three)).toEqual([{ below: "upper 1", above: "upper 2", levels: [7.3, 4.1] }]);
    expect(titlesAgainstLevels(d, [0, 2, 1].map(sheet), floors, three)).toEqual([]);
  });
  it("a basement's plan is not repeated for the storeys above it", () => {
    expect(repeatedFloor([plan("basement", 0), plan("ground", 1, 0), plan("upper", 2, 1)], 0)).not.toBeNull();
  });
});

describe("the plot's fence and the walls round the building (P-222, P-225)", () => {
  it("what stands on a layer named for the fence is not read, unless it is most of the drawing", () => {
    const house = [...wallH(0, 0, 9000), ...wallH(6000, 0, 9000), ...wallV(0, 0, 6000), ...wallV(9000, 0, 6000)], fence = wallH(-2000, -2000, 11000, "FNC");
    expect(withoutFenceLayer(drawing([...house, ...fence])).segments).toHaveLength(house.length);
    const only = drawing([...house.map((s) => ({ ...s, layer: "FENCE" })), ...fence.map((s) => ({ ...s, layer: "WALL" }))]);
    expect(withoutFenceLayer(only)).toBe(only);
    const none = drawing(house);
    expect(withoutFenceLayer(none)).toBe(none);
  });
  it("a column the plan does not draw, past all those it draws, stops below it however near a line passes", () => {
    const col = (x: number, y: number) => rect(x - 150, y - 150, 300, 300, "COLUMN");
    const at = [[0, 0], [5000, 0], [10000, 0], [0, 6000], [5000, 6000], [10000, 6000]];
    const floor = drawing([...wallH(0, 0, 10000), ...wallH(6000, 0, 10000), ...wallV(0, 0, 6000), ...wallV(10000, 0, 6000), ...at.flatMap(([x, y]) => col(x, y)), seg(-1000, -3000, 11000, -3000, "GARDEN")]);
    const x = [0, 5000, 10000].map((pos, i) => ({ id: "ABC"[i], axis: "X" as const, pos })), y = [-3000, 0, 6000].map((pos, i) => ({ id: `${i + 1}`, axis: "Y" as const, pos }));
    const columns = [...at.map(([cx, cy]) => [cx, cy]), [5000, -3000]].map(([cx, cy], k) => ({ id: `C${k + 1}`, xi: cx / 5000, yi: cy < 0 ? 0 : cy ? 2 : 1, at: { x: cx, y: cy }, inRoom: false, arch: { w: 300, h: 300 } }));
    const layout = { grid: { x, y }, inside: [], columns, beams: [], slabs: [], warnings: [] } as unknown as Layout;
    const c = checkGroundFloor(floor, layout, detectWalls(floor))!;
    expect(c.columns.find((k) => k.id === "C7")!.status).toBe("outside");
    expect(c.columns.filter((k) => k.id !== "C7").every((k) => k.status !== "outside")).toBe(true);
    expect(columnsAgainstPlans(layout, [{ title: "first", check: c, problems: [] } as never])).toEqual([]);
    // the one moved a metre aside is said both ways: not drawn where it stands, and drawn where none stands
    const moved = { ...c, drawn: c.drawn!.map((p) => (p.x === 10000 && p.y === 0 ? { x: 10000, y: 1000 } : p)) };
    expect(columnsAgainstPlans(layout, [{ title: "first", check: moved, problems: [] } as never])).toEqual([{ title: "first", undrawn: ["C3"], missing: [{ x: 10000, y: 1000 }] }]);
  });
  it("of two sloped walls side by side the slab ends at the building's own, not at the ring round it", () => {
    const w = (ax: number, ay: number, bx: number, by: number, orientation: "H" | "V"): Wall => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 250, orientation, layer: "WALL" });
    const columns = [{ x: 0, y: 9000 }, { x: 4500, y: 16000 }, { x: 0, y: 0 }, { x: 14000, y: 0 }, { x: 14000, y: 16000 }];
    const own = { a: { x: 0, y: 9000 }, b: { x: 4500, y: 16000 } }, ring = { a: { x: -2000, y: 9800 }, b: { x: 3300, y: 18045 } };
    const round = [w(-2000, 9800, -2000, -2000, "V"), w(3300, 18045, 16000, 18045, "H")];
    expect(withoutOuterRing([own, ring], round, columns)).toEqual([own]);
    // a balcony's parapet on short returns, or a wall with none beside it, stays
    expect(withoutOuterRing([own, ring], [w(-2000, 9800, 0, 9800, "H"), w(3300, 18045, 3300, 16000, "V")], columns)).toHaveLength(2);
    expect(withoutOuterRing([ring], round, columns)).toHaveLength(1);
  });
});

describe("a sloped façade with a window in it is one beam (P-225)", () => {
  const k = Math.SQRT1_2, at = (s: number, o: number) => ({ x: s * k - o * k, y: s * k + o * k });
  const line = (s0: number, s1: number, o: number, layer: string): Segment => ({ a: at(s0, o), b: at(s1, o), layer });
  const pieces = [line(0, 2000, -125, "WALL"), line(0, 2000, 125, "WALL"), line(6000, 8000, -125, "WALL"), line(6000, 8000, 125, "WALL")];
  it("the two pieces of its wall are one, where the window is drawn from the one to the other", () => {
    const one = offAxisWalls(drawing([...pieces, line(2000, 6000, 0, "WIN"), line(2000, 6000, 60, "WIN")])).filter((w) => w.thickness > 200);
    expect(one).toHaveLength(1);
    expect(Math.hypot(one[0].b.x - one[0].a.x, one[0].b.y - one[0].a.y)).toBeCloseTo(8000, -2);
    // an open gap is two walls still
    expect(offAxisWalls(drawing(pieces)).filter((w) => w.thickness > 200)).toHaveLength(2);
  });
  it("a façade of glass alone, from column to column across the building's corner, is the slab's edge too", () => {
    const columns = [{ x: 0, y: 9000 }, { x: 4500, y: 16000 }, { x: 0, y: 0 }, { x: 14000, y: 0 }, { x: 14000, y: 16000 }], n = { x: -7000 / 8322, y: 4500 / 8322 };
    const glass = [0, 40, 80, 120, 160].map((o) => seg(300 + n.x * o, 9467 + n.y * o, 4200 + n.x * o, 15533 + n.y * o, "WIN"));
    expect(glazedFacades(drawing(glass), columns, [], [])).toEqual([{ a: columns[0], b: columns[1], thickness: 120 }]);
    // with walls built out to the corner, or lines along half of it only, it is none
    expect(glazedFacades(drawing(glass), columns, [{ a: { x: 0, y: 9000 }, b: { x: 0, y: 16000 } }], [])).toEqual([]);
    expect(glazedFacades(drawing(glass.map((s) => ({ ...s, b: { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 } }))), columns, [], [])).toEqual([]);
    // and never twice over a wall already read there
    expect(glazedFacades(drawing(glass), columns, [], [{ a: columns[0], b: columns[1], thickness: 250 }])).toEqual([]);
  });
  it("from one of the architect's columns to the next it is one span, with no support put in the window", () => {
    const end = at(8000, 0), inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 2, maxSpan: 6000 };
    const lay = (arch: boolean) => ({ grid: { x: [], y: [] }, inside: [], beams: [], warnings: [], slabs: [{ id: "S1", min: { x: -10000, y: -10000 }, max: { x: 20000, y: 20000 } } as SlabPanel], columns: [{ id: "C1", at: { x: 0, y: 0 } }, { id: "C2", at: end }].map((c) => ({ ...c, xi: 0, yi: 0, inRoom: false, ...(arch ? { arch: { w: 300, h: 600 } } : {}) })) }) as unknown as Layout;
    const wall = [{ a: { x: 0, y: 0 }, b: end, thickness: 250 }];
    const [own] = designSlopedBeams(lay(true), 150, inputs, wall);
    expect([own.spans, own.ok, own.supports.map((s) => s.ref)]).toEqual([1, true, ["C1", "C2"]]);
    // where the platform placed the columns itself, a support in between is still its to propose
    expect(designSlopedBeams(lay(false), 150, inputs, wall)[0].spans).toBe(2);
  });
});

describe("the corner a sloped façade cuts off (P-225)", () => {
  // a 14 × 16 m building; its façade runs from the column at (0, 9) to the one at (4.5, 16)
  const façade = { a: { x: 0, y: 9000 }, b: { x: 4500, y: 16000 }, thickness: 120 };
  const w = (ax: number, ay: number, bx: number, by: number): Wall => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 250, orientation: ay === by ? "H" : "V", layer: "WALL" });
  const walls = [w(0, 0, 14000, 0), w(14000, 0, 14000, 16000), w(4500, 16000, 14000, 16000), w(0, 0, 0, 9000), w(9000, 0, 9000, 16000), w(9000, 12000, 14000, 12000), w(0, 5000, 14000, 5000)];
  const edges = [...walls.map((q) => seg(q.a.x, q.a.y, q.b.x, q.b.y, "WALL")), seg(0, 9000, 4500, 16000, "WIN"), seg(-3000, -3000, -3000, 19000, "PLOT"), seg(-3000, 19000, 17000, 19000, "PLOT")];
  const spots: [number, number][] = [[0, 0], [4500, 0], [9000, 0], [14000, 0], [0, 5000], [4500, 5000], [9000, 5000], [14000, 5000], [0, 9000], [9000, 12000], [14000, 12000], [4500, 16000], [9000, 16000], [14000, 16000]];
  const archColumns = spots.map(([x, y]) => ({ at: { x, y }, w: 250, h: 500 }));
  it("keeps its floor behind the façade, and none before it", () => {
    const inputs = { ...TEST_INPUTS, buildingType: "villa", floors: 2 } as DesignInputs;
    const l = applySlabEdges(proposeLayout(walls, [], inputs, { edges, offAxisWalls: [façade], archColumns } as never), [façade], edges, inputs, walls);
    const on = (x: number, y: number) => l.slabs.some((s) => { const p = s.poly ?? [s.min, { x: s.max.x, y: s.min.y }, s.max, { x: s.min.x, y: s.max.y }]; let q = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i].y > y !== p[j].y > y && x < ((p[j].x - p[i].x) * (y - p[i].y)) / (p[j].y - p[i].y) + p[i].x) q = !q; return q; });
    expect([on(3800, 13500), on(4200, 14800), on(700, 15000), on(1500, 14000)]).toEqual([true, true, false, false]);
    // no beam is left out in the corner that was cut off
    expect(l.beams.filter((b) => Math.min(b.a.x, b.b.x) < 100 && Math.max(b.a.y, b.b.y) > 9500 && !b.onSloped)).toEqual([]);
  });
  it("is told by the columns and the missing walls where the rooms are open to each other", () => {
    const pos = { x: [0, 4500, 9000], y: [5000, 16000] }, slab = (i: number) => ({ id: `S${i}`, xi: i, yi: 0, xi2: i + 1, yi2: 1, min: { x: pos.x[i], y: 5000 }, max: { x: pos.x[i + 1], y: 16000 }, cont: {} }) as never as SlabPanel;
    const lay = (at: [number, number][]) => ({ grid: { x: pos.x.map((p) => ({ id: `${p}`, pos: p })), y: pos.y.map((p) => ({ id: `${p}`, pos: p })) }, inside: [[true], [true]], columns: at.map(([x, y], i) => ({ id: `C${i}`, at: { x, y }, xi: 0, yi: 0, arch: { w: 250, h: 500 } })), beams: [], slabs: [slab(0), slab(1)], warnings: [] }) as never as Layout;
    const box = rect(-3000, -3000, 20000, 22000, "PLOT"), front = [w(0, 0, 0, 9000)];
    const cut = applySlabEdges(lay([[0, 5000], [0, 9000], [4500, 16000], [9000, 16000]]), [façade], box, TEST_INPUTS as DesignInputs, front);
    expect(cut.edgeCells).toHaveLength(1);
    expect(cut.edgeCells![0]).toMatchObject({ inside: true, cut: 15.75 });
    // with a column of the architect's at that corner the line is a partition, and nothing is cut
    expect(applySlabEdges(lay([[0, 5000], [0, 9000], [4500, 16000], [9000, 16000], [0, 16000]]), [façade], box, TEST_INPUTS as DesignInputs, front).edgeCells).toBeUndefined();
  });
  it("a partition ending in the middle of a room does not draw a beam out to it", () => {
    const beam = (id: string, ax: number, ay: number, bx: number, by: number) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, axis: ay === by ? "X" : "Y", line: 0, from: 0, to: 1, length: Math.hypot(bx - ax, by - ay) }) as never as Layout["beams"][number];
    const lay = { columns: [{ id: "C1", at: { x: 10000, y: 5000 } }], beams: [beam("B1", 6000, 5000, 10000, 5000)], slabs: [{ id: "S1", min: { x: 0, y: 0 }, max: { x: 10000, y: 10000 } }], warnings: [] } as never as Layout;
    expect(fitBeamsToEdges(lay, [{ a: { x: 2000, y: 8000 }, b: { x: 5500, y: 5050 } }]).fitted).toEqual([]);
    // at the building's edge, where the sloped beam ends with no column, it still is
    const edge = { ...lay, slabs: [{ id: "S1", min: { x: 5600, y: 0 }, max: { x: 10000, y: 10000 } }] } as never as Layout;
    expect(fitBeamsToEdges(edge, [{ a: { x: 2000, y: 8000 }, b: { x: 5500, y: 5050 } }]).fitted).toEqual(["B1"]);
  });
});

describe("a lift drawn by its car (P-224)", () => {
  const car = [...rect(1000, 1000, 1100, 1100, "elv"), ...rect(2200, 1000, 200, 1100, "elv")];
  const room = [...wallV(675, 500, 2600), ...wallV(2725, 500, 2600), ...wallH(575, 500, 2900)];
  it("is a hole between the walls round it, and no concrete core", () => {
    const [o] = findShafts(drawing([...car, ...room]));
    expect(o).toMatchObject({ kind: "well", lift: true, w: 1800 });
    expect(o.at.x).toBeCloseTo(1700, 0);
  });
  it("a square with no counterweight, or with no walls round it, is not one", () => {
    expect(findLiftCars(drawing([...car.slice(0, 4), ...room]))).toEqual([]);
    expect(findLiftCars(drawing(car))).toEqual([]);
    expect(findLiftCars(drawing([...car.map((s) => ({ ...s, layer: "FURNITURE" })), ...room]))).toEqual([]);
  });
});

describe("what the sheets and the calculation sheet say", () => {
  const inputs = { ...DEFAULT_INPUTS, ...PRESETS.villa, ...TEST_INPUTS, buildingType: "villa", system: "solid", floors: 3 } as DesignInputs;
  const d = parseDxf(sampleVillaDxf()), walls = detectWalls(d), layout = proposeLayout(walls, detectDoors(d), inputs);
  it("a beam no section carries fails for what stopped it, not for a shear stress of 0 (P-221)", () => {
    const heavy = designStructure({ ...layout, beams: layout.beams.map((b, i) => (i ? b : { ...b, length: 16000 })) }, { ...inputs, liveLoad: 400 });
    const bad = heavy.beams.filter((b) => b.failed && !b.ok);
    expect(bad.length).toBeGreaterThan(0);
    for (const b of bad) {
      const r = heavy.records!.filter((x) => x.subject.en.startsWith(`beam ${b.id}:`))[0];
      expect(r.rule).toBe(b.failed!.by === "shear" ? ECP203_RULES.shearQmax.id : ECP203_RULES.stressBlock.id);
      expect(r.check!.ok).toBe(false);
      expect(r.check!.demand).toBeGreaterThan(r.check!.capacity);
    }
    expect(heavy.records!.filter((x) => x.check && !x.check.ok && x.check.demand === 0)).toEqual([]);
  });
  it("no bar of the slab is drawn across the stair that climbs through part of its panel (P-224)", () => {
    const p = [...layout.slabs].sort((a, b) => (b.max.x - b.min.x) * (b.max.y - b.min.y) - (a.max.x - a.min.x) * (a.max.y - a.min.y))[0];
    const w = p.max.x - p.min.x, h = p.max.y - p.min.y, min = { x: p.min.x, y: p.min.y }, max = { x: p.min.x + 0.6 * w, y: p.min.y + 0.7 * h };
    const stair = { id: "ST1", min, max, flights: [{ dir: "X", treads: 10, going: 280, width: 1000, min, max: { x: max.x, y: min.y + 1000 } }] };
    const bars = (l: Layout) => {
      const set = buildDrawingSet(l, designStructure(l, inputs), walls, inputs, { project: "t", date: "-" });
      return JSON.stringify(set.sheets.map((s) => (s as { items?: { layer?: string }[] }).items?.filter((q) => q.layer === "SLAB-BOT")));
    };
    expect(bars({ ...layout, stairs: [stair] } as unknown as Layout)).not.toBe(bars(layout));
  });
});
