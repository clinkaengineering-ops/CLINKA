// The engine's benchmark: every kind of building the upgrade set out to carry, taken through the whole
// chain — layout, design, 3-D analysis, checks — and held to engineering invariants, not to numbers
// copied from a previous run:
//
//   geometry      the model's shapes are sound (no failure of the geometry check)
//   area          the slabs' areas are the floor's area inside the walls (two methods that share nothing)
//   load path     what the floor weighs reaches the columns (85–125 % with the design's allowances)
//   equilibrium   every load pattern and every storey of the 3-D analysis balances
//   stability     the second-order check has a verdict, and it is not "unstable"
//   strength      no independent validation item fails, no calculation record fails
//
// A case that cannot be carried says so in its own test (what is reported, to whom) instead of being left out.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { detectWalls, outlineEdges } from "./walls";
import { offAxisWalls } from "./unread";
import { levelDrawing } from "./level";
import { findWings, wingDrawing, withoutWings } from "./wings";
import { removeVoidPanels } from "./openings";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult, Layout, ParsedDrawing, Pt, Segment, Wall } from "./types";
import type { OffAxisWall } from "./unread";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const sloped = (x0: number, y0: number, x1: number, y1: number) => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250 }) as OffAxisWall;

/** a building from its walls: layout, slab edges, design */
function build(walls: Wall[], off: OffAxisWall[] = [], inputs: DesignInputs = { ...TEST_INPUTS, floors: 3 }, more: (l: Layout) => Layout = (l) => l) {
  const edges = [...walls.map(seg), ...off.map(seg)];
  const L = more(applySlabEdges(proposeLayout(walls, [], inputs, { edges, offAxisWalls: off }), off, edges, inputs));
  return { L, r: designStructure(L, inputs), inputs };
}
// a wall drawn as its two faces, and a drawing of such walls (what a CAD file gives)
function faces(a: Pt, b: Pt, t = 250): Segment[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y), nx = (-(b.y - a.y) / len) * (t / 2), ny = ((b.x - a.x) / len) * (t / 2);
  return [{ a: { x: a.x + nx, y: a.y + ny }, b: { x: b.x + nx, y: b.y + ny }, layer: "WALL" }, { a: { x: a.x - nx, y: a.y - ny }, b: { x: b.x - nx, y: b.y - ny }, layer: "WALL" }];
}
function block(o: Pt, a: number, b: number, deg: number): Segment[] {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  const P = (x: number, y: number): Pt => ({ x: o.x + x * c - y * s, y: o.y + x * s + y * c });
  return [...faces(P(0, 0), P(a, 0)), ...faces(P(a, 0), P(a, b)), ...faces(P(a, b), P(0, b)), ...faces(P(0, b), P(0, 0)), ...faces(P(a / 3, 0), P(a / 3, b)), ...faces(P((2 * a) / 3, 0), P((2 * a) / 3, b)), ...faces(P(0, b / 2), P(a, b / 2))];
}
function drawing(segments: Segment[]): ParsedDrawing {
  const xs = segments.flatMap((g) => [g.a.x, g.b.x]), ys = segments.flatMap((g) => [g.a.y, g.b.y]);
  return { segments, arcs: [], texts: [], layers: ["WALL"], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } } as ParsedDrawing;
}
/** a building from a drawing, as the page reads one */
function fromDrawing(d: ParsedDrawing, inputs: DesignInputs = { ...TEST_INPUTS, floors: 3 }) {
  const walls = detectWalls(d), off = offAxisWalls(d), edges = outlineEdges(d);
  const L = applySlabEdges(proposeLayout(walls, [], inputs, { edges, offAxisWalls: off }), off, edges, inputs);
  return { L, r: designStructure(L, inputs), inputs, walls };
}

const item = (r: DesignResult, id: string) => r.validation!.items.find((i) => i.id === id);
/** the invariants every sound building must hold */
function sound(name: string, L: Layout, r: DesignResult, irregular: string[] = []) {
  const why = (s: string) => `${name}: ${s}`;
  expect(L.columns.length, why("columns")).toBeGreaterThanOrEqual(4);
  expect(L.slabs.length, why("slabs")).toBeGreaterThan(0);
  expect(r.geometry!.counts.fail, why(`geometry: ${r.geometry!.items.filter((i) => i.status === "fail").map((i) => `${i.id} ${i.detail}`).join(" | ")}`)).toBe(0);
  expect(r.validation!.items.filter((i) => i.status === "fail").map((i) => `${i.id}: ${i.detail}`), why("validation")).toEqual([]);
  expect(item(r, "load-balance")!.status, why("load balance")).toBe("pass");
  if (item(r, "slab-area")) expect(item(r, "slab-area")!.status, why(`slab area: ${item(r, "slab-area")!.detail}`)).toBe("pass");
  expect(r.model3d, why("3-D analysis ran")).toBeDefined();
  const sb = r.model3d!.stability!;
  expect(Math.abs(r.model3d!.equilibrium - 1), why("3-D equilibrium")).toBeLessThan(0.001);
  expect(sb.worstPattern, why("every load pattern balances")).toBeLessThan(0.005);
  expect(sb.worstStorey, why("every storey balances")).toBeLessThan(0.01);
  expect(sb.verdict, why(`second-order: theta ${sb.theta}`)).not.toBe("unstable");
  expect(r.slabs.every((s) => s.ok), why("slabs carry their moments")).toBe(true);
  // the code's simple earthquake method is for a regular building: one that is not is told so, and why, and nothing else fails
  expect(r.lateral!.reasons ?? [], why("irregular")).toEqual(irregular);
  expect(r.records!.filter((x) => x.check && !x.check.ok).map((x) => `${x.rule} ${x.subject.en}`), why("calculation records")).toEqual(irregular.length ? ["ECP201.seismic.staticLimits building"] : []);
}

describe("benchmark: buildings on their axes", () => {
  it("a rectangular hall on three bays", () => {
    const { L, r } = build([wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)]);
    sound("rectangle", L, r);
    expect(L.slabs.every((p) => p.poly === undefined)).toBe(true); // rectangles keep their coefficients
  });

  it("an L-shaped building: the notch is outside, the slabs cover the L and nothing else", () => {
    // 12 × 12 with the upper right 6 × 6 missing
    const { L, r } = build([wall(0, 0, 12000, 0), wall(12000, 0, 12000, 6000), wall(6000, 6000, 12000, 6000), wall(6000, 6000, 6000, 12000), wall(0, 12000, 6000, 12000), wall(0, 0, 0, 12000), wall(6000, 0, 6000, 6000), wall(0, 6000, 6000, 6000)]);
    sound("L-shape", L, r, ["plan-shape"]);
    const area = L.slabs.reduce((s, p) => s + (p.area ?? ((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6), 0);
    expect(area).toBeCloseTo(108, 0); // 144 − 36
    expect(L.columns.some((c) => c.at.x > 6500 && c.at.y > 6500)).toBe(false); // none in the notch
  });

  const hallWalls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];

  it("storeys of different heights: the model stands at the real levels and still balances", () => {
    const inputs = { ...TEST_INPUTS, floors: 4, storeyHeights: [3600, 2800, 3200, 3000] };
    const { L, r } = build(hallWalls, [], inputs);
    sound("uneven storeys", L, r, ["soft-storey"]); // 2.8 m under 3.2 m: under three quarters of its stiffness
    expect(r.lateral!.height).toBe(12.6);
    expect(r.model3d!.stability!.storeys.map((s) => s.height)).toEqual([3.6, 2.8, 3.2, 3]);
  });

  it("a tall soft ground storey is caught by the drift limit: the columns are enlarged until it is met", () => {
    const even = build(hallWalls, [], { ...TEST_INPUTS, floors: 4 });
    const soft = build(hallWalls, [], { ...TEST_INPUTS, floors: 4, storeyHeights: [5000, 2800, 3200, 3000] });
    const grown = (w: string[]) => Number(/columns-enlarged-drift:\+(\d+)/.exec(w.join(" "))?.[1] ?? 0);
    expect(grown(soft.r.warnings)).toBeGreaterThan(grown(even.r.warnings));
    // ECP 201: elastic drift × 0.7 R × ν within 0.005 of the storey — or the design says it is not met
    for (const q of [even, soft]) {
      expect(q.r.lateral!.drift.limit).toBe(0.005);
      expect(q.r.lateral!.drift.ok || q.r.lateral!.warnings.includes("drift")).toBe(true);
    }
  });

  it("many storeys on slender columns: the second-order check does not pass them, and says what to do", () => {
    // by the simple method for the columns, whose model stood some of them turned (P-217): soft enough to go past the factor
    const low = { ...TEST_INPUTS, seismicZone: 1 as const, columnsFromModel: false };
    // (seven storeys: the columns of six are stiffer since P-298)
    const four = build(hallWalls, [], { ...low, floors: 4 }), many = build(hallWalls, [], { ...low, floors: 7 });
    const a = four.r.model3d!.stability!, b = many.r.model3d!.stability!;
    expect(b.theta).toBeGreaterThan(1.5 * a.theta);
    expect(b.verdict).not.toBe("none");
    expect(item(many.r, "second-order")!.status).not.toBe("pass");
    expect(many.r.warnings.some((w) => w.startsWith("p-delta-second-order"))).toBe(true);
    // the rest of the building is still in equilibrium: it is soft, not wrongly analysed
    expect(b.worstPattern).toBeLessThan(0.005);
    expect(b.worstStorey).toBeLessThan(0.01);
    // from the 3-D analysis, the columns standing as drawn: stiffer, still not without its second order, and the factor is given
    const now = build(hallWalls, [], { ...TEST_INPUTS, seismicZone: 1, floors: 6 }).r, s = now.model3d!.stability!;
    expect(s.theta).toBeGreaterThan(s.limits.ignore);
    expect(s.verdict).not.toBe("none");
    expect(now.warnings.some((w) => w.startsWith("p-delta-applied"))).toBe(true);
    expect(Math.max(now.lateral!.secondOrder!.x, now.lateral!.secondOrder!.y)).toBeGreaterThanOrEqual(Math.round(100 / (1 - s.theta)) / 100 - 0.005);
  });
});

describe("benchmark: slabs that are not rectangles", () => {
  const hall = (cut: Wall[]) => [wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000), ...cut];

  it("a trapezoidal slab: a corner cut by a sloped wall", () => {
    const off = [sloped(8000, 0, 12000, 3000)];
    const { L, r } = build(hall([wall(0, 0, 8000, 0), wall(12000, 3000, 12000, 8000)]), off);
    sound("trapezoid", L, r);
    const cut = L.slabs.filter((p) => p.cutFactor !== undefined);
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.every((p) => p.poly && p.shape !== "rectangle")).toBe(true);
    expect(r.slabs.filter((s) => s.plate).length).toBe(cut.length); // designed from their own plate analysis
    expect(L.columns.some((c) => c.onSloped)).toBe(true); // the edge column stands on the wall
  });

  it("a triangular bay: two sloped walls meeting at a point", () => {
    // the right bay narrows to a point at (16, 4)
    const off = [sloped(12000, 0, 16000, 4000), sloped(16000, 4000, 12000, 8000)];
    const { L, r } = build([wall(0, 0, 12000, 0), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000), wall(12000, 0, 12000, 8000)], off);
    // the triangle beyond the last axis is a piece outside the grid: carried by the panel beside it, and said
    expect(r.geometry!.counts.fail).toBe(0);
    expect(r.validation!.items.filter((i) => i.status === "fail")).toEqual([]);
    expect(L.warnings.some((w) => w.startsWith("edge-pieces:") || w.startsWith("offaxis-"))).toBe(true);
    expect(item(r, "load-balance")!.status).toBe("pass");
  });

  it("a slab with a shaft in it: the shaft is an opening, not a gap; a panel that is mostly opening is left out", () => {
    const openings = [{ at: { x: 2000, y: 2000 }, w: 1500, h: 1500, kind: "shaft" as const }];
    const { L, r } = build([wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)], [], undefined, (l) => removeVoidPanels({ ...l, openings }));
    sound("opening", L, r);
    const net = r.geometry!.items.find((i) => i.id === "slab-net-area")!;
    expect(net.detail).toContain("openings inside slabs 2.3 m²");
    expect(r.geometry!.items.find((i) => i.id === "slab-gaps")!.status).toBe("pass");
  });
});

describe("benchmark: buildings off the axes", () => {
  it("a building drawn turned as a whole is turned back and designed as any other", () => {
    // (a plan is turned back only on proof: turned, it must read as eight walls or more)
    const c = Math.cos((25 * Math.PI) / 180), s = Math.sin((25 * Math.PI) / 180);
    const Q = (x: number, y: number): Pt => ({ x: x * c - y * s, y: x * s + y * c });
    const d = levelDrawing(drawing([...block({ x: 0, y: 0 }, 15000, 9000, 25), ...faces(Q(2500, 0), Q(2500, 9000)), ...faces(Q(7500, 0), Q(7500, 9000)), ...faces(Q(12500, 0), Q(12500, 9000))]));
    expect(d.leveledBy).toBeCloseTo(25, 0);
    const { L, r } = fromDrawing(d);
    sound("turned building", L, r);
    expect(L.beams.every((b) => !b.skew)).toBe(true); // on its own axes nothing is sloped
  });

  it("a building with a wing in another direction: each block designed on its own axes", () => {
    const d = drawing([...block({ x: 0, y: 0 }, 15000, 9000, 0), ...block({ x: 19000, y: 1000 }, 15000, 9000, 30)]);
    const wings = findWings(d);
    expect(wings).toHaveLength(1);
    const main = fromDrawing(withoutWings(d, wings)), wing = fromDrawing(wingDrawing(d, wings[0]));
    sound("main block", main.L, main.r);
    sound("wing", wing.L, wing.r);
    // the two blocks are separate models: nothing of one stands in the other
    expect(main.walls.length).toBe(wing.walls.length);
  });
});

describe("benchmark: what is wrong must be said", () => {
  const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];

  it("a column that does not reach the foundations: a transfer beam is sized, and the engineer is told", () => {
    const base = build(walls, [], { ...TEST_INPUTS, floors: 4 });
    const planted = base.L.columns.find((c) => c.at.x === 4000 && c.at.y === 0)!;
    const r = designStructure(base.L, base.inputs, { planted: [{ id: planted.id, share: 0.75 }] });
    expect(r.transfers).toHaveLength(1);
    expect(r.transfers![0].ok).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("transfer-beams:"))).toBe(true);
    expect(r.records!.some((x) => x.rule.includes("beams.transfer"))).toBe(true);
  });

  it("a column taken away under a beam's end: the geometry check names the beam, never a silent pass", () => {
    const inputs = { ...TEST_INPUTS, floors: 3 };
    const edges = walls.map(seg);
    const first = proposeLayout(walls, [], inputs, { edges });
    const corner = first.columns.find((c) => c.at.x === 12000 && c.at.y === 0)!;
    const L = proposeLayout(walls, [], inputs, { edges, columnOverrides: { [`${corner.xi},${corner.yi}`]: false } });
    const r = designStructure(L, inputs);
    const beams = r.geometry!.items.find((i) => i.id === "beam-supports")!;
    expect(beams.status).not.toBe("pass");
    expect(beams.elements.length).toBeGreaterThan(0);
    expect(beams.fix).toBeDefined();
    expect(L.warnings.some((w) => w.startsWith("edge-without-column:"))).toBe(true);
  });

  it("a slab drawn twice: the geometry check fails, the model is kept out of the 3-D analysis, every output says so", () => {
    const { L, inputs } = build(walls);
    const r = designStructure({ ...L, slabs: [...L.slabs, { ...L.slabs[0], id: "S99" }] }, inputs);
    expect(r.geometry!.ok).toBe(false);
    expect(r.model3d).toBeUndefined();
    expect(item(r, "model-3d")!.status).toBe("fail"); // not analysed is a failing item, not a missing one
  });
});
