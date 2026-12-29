// A building whose lowest storey stands in an open yard inside a boundary wall: reading that wall, the ramp and the
// entrances, and designing them. The drawing here is made up; the hand sums beside each figure are the check.
import { describe, expect, it } from "vitest";
import { buildDrawingSet } from "./drawings";
import { drawingSetDxf } from "./sheetRender";
import { parseDxf } from "./dxfParser";
import { barSchedule } from "./bbs";
import { columnLevels } from "./levels";
import { designStructure } from "./design";
import { columnsThroughFloors, storeysUnderRoof } from "./buildingFloors";
import { byLevel, eachStoreyOnce, layoutOnFloor } from "./floorDesign";
import { buildModel } from "./buildingModel";
import { concreteSolids, floorDetail } from "./solids";
import { realFloors, storeyName } from "./floorSet";
import { proposeLayout } from "./layout";
import { withSite, withoutSite } from "./siteInputs";
import { readPool, readSite, withoutPlotWall } from "./siteRead";
import { designSite, rampFlat, rampInner, rampOfLength, siteConcrete, type SiteInputs } from "./siteWorks";
import { yardCover } from "./yardCover";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing, Pt, Segment } from "./types";
import { detectDoors, detectWalls } from "./walls";

const INPUTS: DesignInputs = { ...TEST_INPUTS, floors: 3, floorHeight: 3200 };
const seg = (x1: number, y1: number, x2: number, y2: number, layer = "WALL"): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer }) as Segment;
const ring = (x0: number, y0: number, x1: number, y1: number, layer = "WALL") => [seg(x0, y0, x1, y0, layer), seg(x1, y0, x1, y1, layer), seg(x1, y1, x0, y1, layer), seg(x0, y1, x0, y0, layer)];
const wall = (x0: number, y0: number, x1: number, y1: number) => ring(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1));

/** a building of 10 × 12 m in a plot of 16 × 18 m, its wall 250 mm thick, a ramp on the right */
function plan(plot = true): ParsedDrawing {
  const segments = [
    ...wall(0, 0, 10000, 250), ...wall(0, 11750, 10000, 12000), ...wall(0, 0, 250, 12000), ...wall(9750, 0, 10000, 12000), ...wall(0, 5875, 10000, 6125), ...wall(4875, 0, 5125, 12000),
    ...(plot ? [...ring(-2500, -3000, 13500, 15000), ...ring(-2250, -2750, 13250, 14750), seg(10250, 2750, 11750, 14750, "RAMP"), seg(13250, 2750, 11750, 14750, "RAMP"), seg(10250, 2750, 13250, 2750, "RAMP"), seg(10250, 2750, 10250, 14750, "RAMP")] : []),
  ];
  const all = segments.flatMap((s) => [s.a, s.b]), xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  return { segments, arcs: [], circles: [], texts: [], polylines: [], inserts: [], layers: ["WALL", "RAMP"], unitScale: 1, bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } }, min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } as unknown as ParsedDrawing;
}
const COLUMNS: Pt[] = [125, 5000, 9875].flatMap((x) => [125, 6000, 11875].map((y) => ({ x, y })));
const layoutOf = () => { const d = plan(false); return proposeLayout(detectWalls(d), detectDoors(d), INPUTS); };
const design1 = (l: ReturnType<typeof layoutOf>, s: SiteInputs) => designSite(l, { ...INPUTS, site: s })!;
const site = (): SiteInputs => ({ ...readSite(plan(), COLUMNS, [-2.4, 0.9])!, ground: 900 });

describe("reading the works round a building in an open yard", () => {
  it("takes the boundary wall as the plot's, not the building's (P-235)", () => {
    const s = readSite(plan(), COLUMNS, [-2.4, 0.9])!;
    expect(s.t).toBe(250);
    expect(s.yard).toBe(2400);
    expect(s.outer).toHaveLength(4);
    expect(Math.min(...s.outer.map((p) => p.x))).toBeCloseTo(-2500, 0);
    const left = withoutPlotWall(plan(), s).segments;
    expect(left.some((q) => q.a.x === -2500 && q.b.x === -2500)).toBe(false);
    expect(left.filter((q) => q.layer === "WALL").length).toBe(plan(false).segments.length);
  });
  it("is not lost for one proposed column past the boundary, and is for two of eleven", () => {
    const many = [...COLUMNS, { x: 2500, y: 125 }], past = { x: 13700, y: 6000 };
    expect(readSite(plan(), [...many, past], [-2.4])?.t).toBe(250);
    expect(readSite(plan(), [...COLUMNS, past, { x: -2700, y: 6000 }], [-2.4])).toBeNull();
  });
  it("reads nothing where there is no wall round the plot, or no sunken yard", () => {
    expect(readSite(plan(false), COLUMNS, [-2.4])).toBeNull();
    expect(readSite(plan(), COLUMNS, [0, 0.9])).toBeNull();
  });
});

describe("designing them", () => {
  it("a free wall stands as a cantilever under earth at rest and the street's load", () => {
    const w = design1(layoutOf(), site()).walls.find((q) => q.kind === "free")!;
    // the earth alone: 1.6 × ½ × K0 18 H² × H/3, K0 0.5, H = 2.5 m → 37.5 kN·m/m; the street and the fence add to it
    expect(w.H).toBe(2500);
    expect(w.m).toBeGreaterThan(37.5);
    expect(w.m).toBeLessThan(110);
    // d ≈ 250 − 50 − 8: As ≥ M / (0.87 fy × 0.95 d)
    expect(w.earth.area).toBeGreaterThan((w.m * 1e6) / (0.87 * 360 * 0.95 * 192) * 0.95);
    expect(w.crack).toBeLessThanOrEqual(0.3);
    expect(w.ok).toBe(true);
  });
  it("says a ramp is too steep, and how long it should be", () => {
    const s = site(), d = design1(layoutOf(), { ...s, ramp: { min: { x: 10250, y: 4750 }, max: { x: 13250, y: 14750 }, high: "N", drop: 2400 } });
    expect(d.ramp!.slope).toBeCloseTo(0.24, 3);
    expect(d.ramp!.steep).toBe(true);
    expect(d.ramp!.need[0]).toBeCloseTo(2400 / 0.18, -1);
    expect(d.notes.some((n) => n.startsWith("site-ramp-steep:24"))).toBe(true);
  });
  it("carries an entrance on a beam of its own between two columns", () => {
    const d = design1(layoutOf(), { ...site(), bridges: [{ a: { x: 1000, y: 14750 }, b: { x: 4000, y: 14750 }, span: 2000 }] }), b = d.bridges[0];
    expect(b.steps).toBe(5);
    expect(b.beam?.span).toBeGreaterThan(4000);
    expect(b.beam?.ok).toBe(true);
  });
  it("never gives a column a load that is no number, wherever the pool is put", () => {
    const l = layoutOf();
    for (const [x0, y0, x1, y1] of [[600, 4800, 4400, 6300], [600, 6300, 4400, 7600], [600, 600, 4400, 700], [-3000, 600, 4400, 4600]]) {
      const p = design1(l, { ...site(), pool: { min: { x: x0, y: y0 }, max: { x: x1, y: y1 }, depth: 1200 } }).pool!, loads = Object.values(p.perColumn);
      expect(loads.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
      expect(loads.reduce((a, b) => a + b, 0)).toBeGreaterThan(0.9 * p.weight);
    }
  });
  it("tells the ceiling of the rooms on the roof by the level on the roof's plan", () => {
    const l = { levels: [0.9, 4.1, 7.3, 10, 12.7], heights: [3.2, 3.2, 2.7, 2.7], storeys: 4, height: 3.2, groundHeight: 3.2 };
    expect(storeysUnderRoof(l, [10, 10.1])).toMatchObject({ levels: [0.9, 4.1, 7.3, 10], heights: [3.2, 3.2, 2.7], storeys: 3, roofRooms: 12.7 });
    expect(storeysUnderRoof(l, [])).toBe(l);
    expect(storeysUnderRoof(l, [12.7])).toBe(l);
  });
  it("puts all of a roof pool's weight on the columns", () => {
    const l = layoutOf(), d = design1(l, { ...site(), pool: { min: { x: 600, y: 600 }, max: { x: 4400, y: 4600 }, depth: 1200 } });
    // 1.6 × water 10 × 1.2 × 3.8 × 4.0 = 292 kN, and its concrete over it
    const sum = Object.values(d.pool!.perColumn).reduce((a, b) => a + b, 0);
    expect(sum).toBeGreaterThan(292 + 1.4 * 25 * 0.2 * 4.2 * 4.4);
    expect(sum).toBeLessThan(1200);
    // its floor: the water with 1.6, not 1.4, and the bars for a cover of 40 mm
    const b = d.pool!.base, wu = 1.4 * ((b.t / 1000) * 25 + 1.5) + 1.6 * 12;
    expect(Math.abs(b.wu - wu)).toBeLessThan(0.1);
    expect(b.main.area).toBeGreaterThanOrEqual((b.mu * 1e6) / ((360 / 1.15) * 0.97 * (b.t - 46)));
  });
});

describe("in the building's design", () => {
  it("keeps the raft inside the plot, and draws, schedules and counts what was designed (P-236)", () => {
    const s = { ...site(), bridges: [{ a: { x: 1000, y: 14750 }, b: { x: 4000, y: 14750 }, span: 2000 }] }, inputs: DesignInputs = { ...INPUTS, foundation: "raft", site: s }, layout = layoutOf(), design = designStructure(layout, inputs);
    const set = buildDrawingSet(layout, design, detectWalls(plan(false)), inputs, { project: "T" } as never);
    expect(set.raft!.projection).toBe(0);
    expect(set.raft!.area).toBeCloseTo(16 * 18, 0);
    const titles = set.sheets.map((q) => q.title.en);
    for (const want of ["SITE WORKS PLAN", "BOUNDARY RETAINING WALLS", "ENTRANCE SLABS"]) expect(titles).toContain(want);
    const marks = new Set(barSchedule(layout, design, inputs, columnLevels(layout, design, inputs), { footings: set.footings, ties: [], raft: set.raft }).rows.map((r) => r.mark));
    for (const want of ["RW1", "EB1", "DB1"]) expect(marks.has(want)).toBe(true);
    expect(siteConcrete(design.site)[0]).toBeGreaterThan((68 * 2.5 * 0.25) * 0.8);
  });

  it("P-289: the boundary wall's long bars are bars of 12 m at most, lapped — never one bar the wall's length", () => {
    const inputs: DesignInputs = { ...INPUTS, foundation: "raft", site: site() }, layout = layoutOf(), design = designStructure(layout, inputs);
    const set = buildDrawingSet(layout, design, detectWalls(plan(false)), inputs, { project: "T" } as never);
    const rows = barSchedule(layout, design, inputs, columnLevels(layout, design, inputs), { footings: set.footings, ties: [], raft: set.raft }).rows;
    expect(rows.filter((r) => r.length > 12 + 1e-6).map((r) => `${r.mark} ${r.bar} ${r.length}`)).toEqual([]);
    // a wall longer than 12 m: its horizontal bars in more pieces than there are bars up the wall, and all of its length there
    const w = design.site!.walls.find((q) => q.length > 12)!, h = rows.find((r) => r.element === "wall" && r.mark === w.mark && r.bar === "bottom-x")!;
    const upTheWall = 2 * (Math.ceil((w.horizontal.count * w.Hw) / 1000) + 1), pieces = h.perMember / upTheWall;
    expect(pieces).toBeGreaterThan(1);
    expect(Number.isInteger(pieces)).toBe(true);
    // the pieces laid end to end, less their laps, are the wall's length (the schedule's length is to the centimetre)
    const lap = (65 * w.horizontal.dia) / 1000;
    expect(pieces * h.length - (pieces - 1) * lap).toBeCloseTo(w.length, 0);
  });
  it("changes nothing of a project that does not ask for it", () => {
    const layout = layoutOf(), a = designStructure(layout, INPUTS);
    expect(a.site).toBeUndefined();
    expect(a.floorStairs).toBeUndefined();
  });
  it("turns on and off, giving the project back as it was", () => {
    const was: DesignInputs = { ...INPUTS, floors: 5, basement: { height: 3350, groundLive: 5, water: false } as never }, on = withSite(was, site(), true);
    expect(on.floors).toBe(7);
    expect(on.storeyHeights).toEqual([3350, 3200, 3200, 3200, 3200, 3200, 3000]);
    expect(on.basement).toBeUndefined();
    // the sections' levels, when they are written, over a count that took the rooms on the roof for a storey
    const drawn = withSite({ ...was, floors: 6 }, site(), true, { levels: [0.9, 4.1, 7.3, 10.5, 13.7, 16.8], heights: [3.2, 3.2, 3.2, 3.2, 3.1], roofRooms: 19.5 });
    expect(drawn.storeyHeights).toEqual([3300, 3200, 3200, 3200, 3200, 3100, 2700]);
    expect(drawn.floors).toBe(7);
    expect(withoutSite(on)).toEqual({ ...was, storeyHeights: undefined, foundation: undefined });
  });
  it("gives the levels from the street, and names the storeys from the ground floor (P-239)", () => {
    const layout = layoutOf(), plain = realFloors(layout, designStructure(layout, INPUTS), INPUTS);
    const inputs: DesignInputs = { ...INPUTS, foundation: "raft", site: { ...site(), rooms: true } }, on = realFloors(layout, designStructure(layout, inputs), inputs);
    expect(on[0].levels[0]).toBeCloseTo(plain[0].levels[0] - 2.4, 2);
    expect([1, 2, 3].map((k) => storeyName(k, inputs).en)).toEqual(["basement", "ground floor", "rooms on the roof"]);
    expect([1, 2, 3].map((k) => storeyName(k, INPUTS).en)).toEqual(["ground floor", "first floor", "second floor"]);
  });
  it("covers a recess that has rooms of the storey above over it (P-237)", () => {
    // this storey stands back at one corner, the one above does not
    const back = plan(false);
    back.segments = [
      ...wall(0, 0, 10000, 250), ...wall(0, 11750, 5125, 12000), ...wall(0, 0, 250, 12000), ...wall(9750, 0, 10000, 6125), ...wall(0, 5875, 10000, 6125), ...wall(4875, 0, 5125, 12000),
    ];
    const layout = layoutOf(), inputs: DesignInputs = { ...INPUTS, site: site() }, checks = columnsThroughFloors(layout, detectWalls(plan(false)), [back, plan(false)].map((drawing, i) => ({ title: String(i), drawing, same: false })), inputs.site).floors.map((q) => q.check!);
    const covered = (l: { layout: { inside: boolean[][] } }) => l.layout.inside.flat().filter(Boolean).length;
    const alone = layoutOnFloor(layout, checks[0], inputs), under = layoutOnFloor(layout, checks[0], inputs, { above: checks[1] });
    expect(covered(alone)).toBeLessThan(layout.inside.flat().filter(Boolean).length);
    expect(covered(under)).toBe(layout.inside.flat().filter(Boolean).length);
  });
  it("puts the storeys in the order of their own levels when two titles are swapped (P-238)", () => {
    const at = (m: string) => ({ drawing: { ...plan(false), texts: [1, 2].map(() => ({ at: { x: 0, y: 0 }, text: m, height: 200 })) } }) as never;
    const list = [{ n: "first", check: at("+7.30") }, { n: "second", check: at("+4.10") }];
    expect(byLevel(list).map((q) => q.n)).toEqual(["second", "first"]);
    expect(byLevel([list[0], { n: "?", check: at("room") }, list[1]]).map((q) => q.n)).toEqual(["second", "?", "first"]);
  });
  it("one storey drawn twice does not stop the others from being put in their order", () => {
    const at = (m: string) => ({ drawing: { ...plan(false), texts: [1, 2].map(() => ({ at: { x: 0, y: 0 }, text: m, height: 200 })) } }) as never;
    const g = ["ground", "ground again"].map((n) => ({ n, check: at("+0.90") })), first = { n: "first", check: at("+7.30") }, second = { n: "second", check: at("+4.10") };
    expect(byLevel([...g, first, second]).map((q) => q.n)).toEqual(["ground", "ground again", "second", "first"]);
    // the same level on two plans that are not neighbours: it tells nothing
    expect(byLevel([g[0], first, second, g[1]]).map((q) => q.n)).toEqual(["ground", "first", "second", "ground again"]);
  });
  it("P-250: a floor drawn again on the site's layout is one storey, the titled plan's", () => {
    const at = (m: string) => ({ drawing: { ...plan(false), texts: [1, 2].map(() => ({ at: { x: 0, y: 0 }, text: m, height: 200 })) } }) as never;
    const list = [{ title: "", check: at("+0.90") }, { title: "GROUND FLOOR", check: at("+0.90") }, { title: "FIRST FLOOR", check: at("+4.10") }];
    expect(eachStoreyOnce(list).map((q) => q.title)).toEqual(["GROUND FLOOR", "FIRST FLOOR"]);
    // two plans with no level written are two storeys: nothing says they are one
    expect(eachStoreyOnce([{ title: "A", check: at("room") }, { title: "B", check: at("room") }])).toHaveLength(2);
  });
  it("P-252: the 3D shows the works round the building, inside the plot and up to the street", () => {
    const s: SiteInputs = { ...site(), bridges: [{ a: { x: 1000, y: 14750 }, b: { x: 4000, y: 14750 }, span: 2000 }], pool: { min: { x: 600, y: 600 }, max: { x: 4400, y: 4600 }, depth: 1200 } };
    const inputs: DesignInputs = { ...INPUTS, foundation: "raft", storeyHeights: [3300, 3200, 3200], site: s }, layout = layoutOf(), design = designStructure(layout, inputs);
    const set = buildDrawingSet(layout, design, detectWalls(plan(false)), inputs, { project: "T" } as never);
    const solids = concreteSolids(buildModel(layout, design, inputs), [], set.raft, layout.openings, undefined, floorDetail(layout, design, inputs), layout), works = solids.filter((q) => q.kind === "site");
    const walls = works.filter((q) => q.label.startsWith("RW"));
    expect(walls).toHaveLength(4);
    for (const w of walls) {
      // from the raft (0) to the street: 3.3 m less the 0.9 m the ground floor stands over it
      expect(w.cz - w.sz / 2).toBeCloseTo(0, 3);
      expect(w.cz + w.sz / 2).toBeCloseTo(2.4, 3);
      expect(Math.abs(w.cx - 5.5)).toBeLessThanOrEqual(8);
      expect(Math.abs(w.cy - 6)).toBeLessThanOrEqual(9);
    }
    const ramp = works.filter((q) => q.label.startsWith("ramp"));
    // it goes up to the street at its high end, and starts on the raft
    expect(Math.max(...ramp.map((q) => q.cz + q.sz / 2))).toBeGreaterThan(2.3);
    expect(Math.min(...ramp.map((q) => q.cz - q.sz / 2))).toBeCloseTo(0, 3);
    expect(works.some((q) => q.label.startsWith("EB1"))).toBe(true);
    expect(works.filter((q) => q.label.startsWith("pool wall")).every((q) => q.storey === 2 && q.cz > 9.7)).toBe(true);
    // and nothing of it in a building without them
    const plain = designStructure(layout, INPUTS);
    expect(concreteSolids(buildModel(layout, plain, INPUTS), [], null, layout.openings, undefined, floorDetail(layout, plain, INPUTS), layout).some((q) => q.kind === "site")).toBe(false);
  });
  it("P-282: the pool's sheet draws its columns where they go on above the roof slab, with their own bars and ties", () => {
    const s: SiteInputs = { ...site(), pool: { min: { x: 600, y: 600 }, max: { x: 4400, y: 4600 }, depth: 1200 } };
    const inputs: DesignInputs = { ...INPUTS, foundation: "raft", storeyHeights: [3300, 3200, 3200], site: s }, layout = layoutOf(), design = designStructure(layout, inputs);
    const set = buildDrawingSet(layout, design, detectWalls(plan(false)), inputs, { project: "T" } as never), sheet = set.sheets.find((q) => q.title.en === "ROOF SWIMMING POOL")!;
    const texts = sheet.items.flatMap((i) => (i.k === "text" ? [i.en] : [])), pool = design.site!.pool!, held = Object.keys(pool.perColumn);
    expect(held.length).toBeGreaterThan(1);
    expect(texts).toContain("COLUMNS UNDER THE POOL, ABOVE THE ROOF SLAB");
    // every column that holds it, with the bars and ties the schedule gives it under the roof — none of them new
    for (const id of held) {
      const type = design.columns.find((c) => c.id === id)!.type, top = [...set.levels.find((q) => q.type === type)!.levels].sort((x, y) => y.toFloor - x.toFloor)[0];
      expect(texts, id).toContain(id);
      expect(texts, id).toContain(top.bars.label);
      expect(texts, id).toContain(top.ties);
    }
    // they rise by the depth of the pool's deepest beam: to the underside of its base
    expect(texts).toContain(String(Math.max(...pool.beams.map((b) => b.h))));
    expect(texts.some((x) => /ABOVE THE ROOF SLAB {2}1:20$/.test(x))).toBe(true);
  });
  it("P-283: the details of the site works are their true size in the CAD file, and the file is read back", () => {
    const s: SiteInputs = { ...site(), pool: { min: { x: 600, y: 600 }, max: { x: 4400, y: 4600 }, depth: 1200 } };
    const inputs: DesignInputs = { ...INPUTS, foundation: "raft", storeyHeights: [3300, 3200, 3200], site: s }, layout = layoutOf(), design = designStructure(layout, inputs);
    const set = buildDrawingSet(layout, design, detectWalls(plan(false)), inputs, { project: "T", date: "2026-12-30" }), sheet = set.sheets.find((q) => q.title.en === "ROOF SWIMMING POOL")!, pool = design.site!.pool!;
    const dxf = drawingSetDxf([sheet], { lang: "en" });
    const flat = [...dxf.matchAll(/\nLINE\n8\n(\w+)\n10\n(-?[\d.]+)\n20\n(-?[\d.]+)\n30\n0\n11\n(-?[\d.]+)\n21\n(-?[\d.]+)/g)].filter((m) => Math.abs(+m[3] - +m[5]) < 0.2).map((m) => ({ layer: m[1], l: Math.abs(+m[4] - +m[2]) }));
    const has = (layer: string, want: number) => flat.some((q) => q.layer === layer && Math.abs(q.l - want) <= 1);
    // the section through the pool (drawn 1:25 on a 1:50 sheet): its base from wall to wall
    expect(has("COLUMN", pool.lx + 2 * pool.wall.t)).toBe(true);
    // a beam's section (1:20): its own width
    for (const b of pool.beams) expect(has("COLUMN", b.b), b.mark).toBe(true);
    // the column above the roof slab (1:20): the long side of the widest of them
    const widest = Math.max(...Object.keys(pool.perColumn).map((id) => { const type = design.columns.find((c) => c.id === id)!.type, top = [...set.levels.find((q) => q.type === type)!.levels].sort((x, y) => y.toFloor - x.toFloor)[0]; return Math.max(top.b, top.t); }));
    expect(has("COLUMN", widest)).toBe(true);
    // the whole set as a file is read back: its lines and its texts are there
    const whole = drawingSetDxf(set.sheets, { lang: "en" }), back = parseDxf(whole);
    expect(back.segments.length).toBeGreaterThan(1000);
    expect(back.texts.some((q) => q.text.includes("ROOF SWIMMING POOL"))).toBe(true);
    expect(back.bounds.max.x - back.bounds.min.x).toBeGreaterThan(set.sheets.length * 800 * 50 * 0.5);
  });
  it("P-253: the pool drawn on the roof is read, by the rectangle round its name", () => {
    const d = plan(false), named = (text: string) => ({ ...d, segments: [...d.segments, ...ring(500, 500, 4700, 4900), ...ring(700, 700, 4500, 4700), seg(2600, -5000, 2600, 20000, "AXIS"), seg(3000, 200, 3000, 5200)], texts: [{ at: { x: 2500, y: 2500 }, text, height: 200 }] }) as unknown as ParsedDrawing;
    expect(readPool(named("s.pool"), [])).toEqual({ min: { x: 700, y: 700 }, max: { x: 4500, y: 4700 }, depth: 1200 });
    expect(readPool(named("terrace"), [{ at: { x: 2500, y: 2500 }, text: "حمام سباحة" }])).not.toBeNull();
    expect(readPool(named("terrace"), [])).toBeNull();
  });
  it("P-271: between the ramp's head and the plot's wall there is a slab at the street's level, and the ramp's inner wall stands on the building's side", () => {
    const s0 = site(), head = s0.ramp!.max.y, short: SiteInputs = { ...s0, ramp: { ...s0.ramp!, high: "N", max: { ...s0.ramp!.max, y: head - 800 } } };
    expect(rampFlat(s0)).toBeNull();
    expect(rampFlat(short)!.run).toBeCloseTo(800, -1);
    expect(rampInner(short)).toEqual({ face: short.ramp!.min.x, out: -1 });
    const mirrored: SiteInputs = { ...short, outer: short.outer.map((p) => ({ x: -p.x, y: p.y })), ramp: { ...short.ramp!, min: { x: -short.ramp!.max.x, y: short.ramp!.min.y }, max: { x: -short.ramp!.min.x, y: short.ramp!.max.y } } };
    expect(rampInner(mirrored)).toEqual({ face: -short.ramp!.min.x, out: 1 });
    const inputs: DesignInputs = { ...INPUTS, foundation: "raft", storeyHeights: [3300, 3200, 3200], site: short }, layout = layoutOf(), design = designStructure(layout, inputs);
    expect(design.site!.ramp!.flat).toBeCloseTo(800, -1);
    const works = concreteSolids(buildModel(layout, design, inputs), [], null, layout.openings, undefined, floorDetail(layout, design, inputs), layout).filter((q) => q.kind === "site");
    // the flat's top is the street, 2.4 m over the raft, and reaches the plot wall's inner face
    const flat = works.filter((q) => /^ramp \d/.test(q.label)).sort((a, b) => b.cy + b.sy / 2 - (a.cy + a.sy / 2))[0];
    expect(flat.cz + flat.sz / 2).toBeCloseTo(2.4, 3);
    expect(flat.cy + flat.sy / 2).toBeCloseTo(14.75, 2);
    const inner = works.filter((q) => q.label.startsWith("ramp wall"));
    expect(inner.length).toBeGreaterThan(4);
    for (const q of inner) expect(q.cx + q.sx / 2 <= short.ramp!.min.x / 1000 + 0.001 || q.cx + q.sy / 2 <= short.ramp!.min.x / 1000 + 0.001).toBe(true);
  });
  it("P-277: the ramp is one slope from the raft to the street, not a flight of level strips", () => {
    const s0 = site(), inputs: DesignInputs = { ...INPUTS, foundation: "raft", storeyHeights: [3300, 3200, 3200], site: s0 }, layout = layoutOf(), design = designStructure(layout, inputs);
    const strips = concreteSolids(buildModel(layout, design, inputs), [], null, layout.openings, undefined, floorDetail(layout, design, inputs), layout).filter((q) => /^ramp \d/.test(q.label) && q.rise);
    const r = s0.ramp!, V = r.high === "N" || r.high === "S", len = V ? r.max.y - r.min.y : r.max.x - r.min.x, slope = r.drop / len;
    expect(strips.length).toBeGreaterThan(10);
    for (const q of strips) {
      expect(q.rise!.axis).toBe(V ? "y" : "x");
      expect(Math.abs(Math.tan(q.rise!.angle))).toBeCloseTo(slope, 9);
    }
    // their middles lie on that one slope (but the lowest, which rest on the raft)
    const along = (q: (typeof strips)[number]) => (V ? q.cy : q.cx), free = strips.filter((q) => q.cz > q.sz / 2 + 1e-6).sort((a, b) => along(a) - along(b));
    for (let i = 1; i < free.length; i++) expect(Math.abs(free[i].cz - free[i - 1].cz) / Math.abs(along(free[i]) - along(free[i - 1]))).toBeCloseTo(slope, 6);
  });
  it("P-280: a ramp made longer keeps its head at the gate and is less steep, in the design and in 3D", () => {
    const s0 = site(), r = s0.ramp!, V = r.high === "N" || r.high === "S", len = V ? r.max.y - r.min.y : r.max.x - r.min.x, longer = rampOfLength(r, len + 2000);
    const head = (q: typeof r) => (r.high === "N" ? q.max.y : r.high === "S" ? q.min.y : r.high === "E" ? q.max.x : q.min.x);
    expect(head(longer)).toBe(head(r));
    expect(V ? longer.max.y - longer.min.y : longer.max.x - longer.min.x).toBe(len + 2000);
    expect(V ? [longer.min.x, longer.max.x] : [longer.min.y, longer.max.y]).toEqual(V ? [r.min.x, r.max.x] : [r.min.y, r.max.y]);
    const inputs: DesignInputs = { ...INPUTS, foundation: "raft", storeyHeights: [3300, 3200, 3200], site: { ...s0, ramp: longer } }, layout = layoutOf(), design = designStructure(layout, inputs);
    expect(design.site!.ramp!.slope).toBeCloseTo(r.drop / (len + 2000), 9);
    const strips = concreteSolids(buildModel(layout, design, inputs), [], null, layout.openings, undefined, floorDetail(layout, design, inputs), layout).filter((q) => /^ramp \d/.test(q.label) && q.rise);
    for (const q of strips) expect(Math.abs(Math.tan(q.rise!.angle))).toBeCloseTo(r.drop / (len + 2000), 9);
    // never a ramp of no length
    const short = rampOfLength(r, 300);
    expect(V ? short.max.y - short.min.y : short.max.x - short.min.x).toBe(2000);
  });
  it("P-270: the covering of the yard beside the ground floor is named; a room of the floor is not", () => {
    const s = site(), slab = (id: string, x0: number, y0: number, x1: number, y1: number) => ({ id, min: { x: x0, y: y0 }, max: { x: x1, y: y1 } });
    const layout = { slabs: [slab("S1", 0, -2900, 5000, 0), slab("S2", 5000, -2900, 10000, 0), slab("S3", 0, 0, 5000, 6000)] } as never, walls = detectWalls(plan(false));
    expect(yardCover(layout, walls, [], s)).toEqual(["S1", "S2"]);
    // with a room's name in it, it is a room; and without the site works nothing is said
    expect(yardCover(layout, walls, [{ at: { x: 2000, y: -1500 } }], s)).toEqual(["S2"]);
    expect(yardCover(layout, walls, [], undefined)).toEqual([]);
  });
});
