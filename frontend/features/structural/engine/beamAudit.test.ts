// Faults an audit of every beam of a real mosque found, each on a floor small enough to check by hand.
import { describe, expect, it } from "vitest";
import { analyzeGravityFrames } from "./frameAnalysis";
import { noSlabBeside, webDepth } from "./beamSelf";
import { designBeams, designStructure } from "./design";
import { withRailedCells, yieldToDrawn } from "./floorDesign";
import { proposeLayout } from "./layout";
import { removeVoidPanels } from "./openings";
import { applySlabEdges } from "./slabEdges";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, ParsedDrawing, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (x0: number, y0: number, x1: number, y1: number, layer = "WALL"): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer });
const drawing = (segments: Segment[]) => ({ segments, arcs: [], texts: [], layers: [], unitScale: 1, unitSource: "content" }) as unknown as ParsedDrawing;
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 1, system: "solid", maxSpan: 5500 } as DesignInputs;
const mid = (b: { a: Pt; b: Pt }) => ({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 });

describe("a bracket carries what stands at its tip", () => {
  const xs = [0, 2000, 7000], ys = [0, 5000];
  const walls = [wall(0, 0, 7000, 0), wall(0, 5000, 7000, 5000), wall(0, 0, 0, 5000), wall(7000, 0, 7000, 5000)];
  const base = proposeLayout(walls, [], inputs, { edges: walls.map((w) => seg(w.a.x, w.a.y, w.b.x, w.b.y)), gridX: xs, gridY: ys, columnOverrides: { "0,0": false, "1,0": true } });
  const arm = base.beams.find((b) => b.axis === "X" && b.line === 0 && b.from === 0)!;
  const lay: Layout = { ...base, beams: base.beams.map((b) => (b === arm ? { ...b, onSloped: { a: "holds" as const } } : b)) };
  const t = 140, beams = designBeams(lay, t, inputs), columns = designStructure(base, inputs).columns;
  const root = (at?: number) => {
    const f = analyzeGravityFrames(lay, beams, columns, t, inputs, at === undefined ? {} : { extraPoints: new Map([[arm.id, [{ at, P: 70, from: "SB1" }]]]) }).beams.get(arm.id)!;
    return { m: Math.max(f.mNegStart, f.mNegEnd), v: f.vu };
  };
  it("its root takes P × L, though the load's line meets the bracket's a few centimetres past the tip", () => {
    expect(arm.to).toBe(1);
    const bare = root();
    for (const at of [0, -0.05, 0.02]) {
      expect(root(at).m - bare.m).toBeGreaterThan(0.95 * 70 * 2);
      expect(root(at).m - bare.m).toBeLessThan(1.05 * 70 * 2);
      expect(root(at).v - bare.v).toBeCloseTo(70, 0);
    }
  });
  it("a load well beyond the tip is not on it", () => expect(root(-2).m).toBeCloseTo(root().m, 6));
});

// a 5 × 3 bay floor: the gallery's strip on the left, the hall over the 3 bays in the middle, a tower's well on the right
const xs = [0, 5000, 10000, 15000, 20000, 23000], ys = [0, 5000, 10000, 15000];
const walls = [wall(0, 0, 23000, 0), wall(0, 15000, 23000, 15000), wall(0, 0, 0, 15000), wall(23000, 0, 23000, 15000), wall(5000, 0, 5000, 15000), wall(20000, 0, 20000, 15000)];
const base = proposeLayout(walls, [], inputs, { edges: walls.map((w) => seg(w.a.x, w.a.y, w.b.x, w.b.y)), gridX: xs, gridY: ys });
const hall = { at: { x: 12500, y: 7500 }, w: 15000, h: 15000, kind: "well" as const };
const tower = { at: { x: 21500, y: 7500 }, w: 3000, h: 15000, kind: "well" as const };

describe("the ring round a hall open to the floor below", () => {
  const lay = removeVoidPanels({ ...base, openings: [hall, tower] });
  it("the beam between the hall and another void is the edge of both, and stays; those across the hall go", () => {
    expect(lay.beams.filter((b) => Math.abs(mid(b).x - 20000) < 1)).toHaveLength(3);
    expect(lay.beams.some((b) => mid(b).x > 5001 && mid(b).x < 19999 && mid(b).y > 1 && mid(b).y < 14999)).toBe(false);
  });
  it("a bay of it with no wall (the entrance) stays when the floor has a sloped edge elsewhere", () => {
    const open = { ...lay, beams: lay.beams.map((b) => (b.axis === "X" && b.line === 0 ? { ...b, carriesWall: false } : b)) };
    const cut = { a: { x: 0, y: 12000 }, b: { x: 3000, y: 15000 }, thickness: 250 } as never;
    const edged = applySlabEdges(open, [cut], [seg(0, 0, 23000, 0), seg(3000, 15000, 23000, 15000), seg(0, 0, 0, 12000), seg(23000, 0, 23000, 15000), seg(0, 12000, 3000, 15000)], inputs);
    expect(edged.edgeCells?.length).toBeGreaterThan(0);
    expect(edged.beams.filter((b) => b.axis === "X" && b.line === 0 && mid(b).x > 5000 && mid(b).x < 20000)).toHaveLength(3);
  });
  it("a beam with no slab on either side carries its whole depth as its own weight", () => {
    const b = lay.beams.find((q) => q.axis === "X" && q.line === 0 && mid(q).x > 10000 && mid(q).x < 15000)!, e = lay.beams.find((q) => q.axis === "Y" && q.line === 0)!;
    expect([noSlabBeside(lay, b.a, b.b), noSlabBeside(lay, e.a, e.b)]).toEqual([true, false]);
    const d = designBeams(lay, 140, inputs), of = (id: string) => d.find((q) => q.id === id)!;
    expect(of(b.id).bare).toBe(true);
    expect(of(e.id).bare).toBeUndefined();
    expect([webDepth({ h: 500, bare: true }, 140), webDepth({ h: 500 }, 140)]).toEqual([500, 360]);
  });
  it("where the engineer drew that beam himself, his stays, with the wall the other carried", () => {
    const b = lay.beams.find((q) => q.axis === "X" && q.line === 0 && mid(q).x > 10000 && mid(q).x < 15000)!;
    const y = yieldToDrawn({ ...lay, freeBeams: [{ uid: "u", a: b.b, b: b.a }] });
    expect(y.beams).toHaveLength(lay.beams.length - 1);
    expect(y.freeBeams![0].wall).toBe(250);
    const e = lay.beams.find((q) => q.axis === "Y" && q.line === 0)!; // beside a slab: left, and told as an issue
    expect(yieldToDrawn({ ...lay, freeBeams: [{ uid: "u", a: e.a, b: e.b }] }).beams).toHaveLength(lay.beams.length);
  });
});

describe("a terrace runs on to its own railing", () => {
  const grid = { x: [0, 5000, 10000].map((pos, i) => ({ id: "ABC"[i], pos })), y: [0, 5000, 6500].map((pos, i) => ({ id: `${i + 1}`, pos })) } as Layout["grid"];
  const none = [[false, false], [false, false]], terrace = [[true, false], [false, false]];
  const railing = [seg(0, 0, 0, 6500, "truss"), seg(0, 6500, 5000, 6500, "truss"), seg(5000, 0, 5000, 6500, "truss")];
  it("the strip its railing closes is floor, and only that", () => {
    expect(withRailedCells({ grid }, terrace, terrace, drawing(railing))).toEqual([[true, true], [false, false]]);
  });
  it("without the railing, or with a line between them, it is not", () => {
    expect(withRailedCells({ grid }, terrace, terrace, drawing(railing.slice(0, 1)))).toEqual(terrace);
    expect(withRailedCells({ grid }, terrace, terrace, drawing([...railing, seg(0, 5000, 5000, 5000)]))).toEqual(terrace);
    expect(withRailedCells({ grid }, none, none, drawing(railing))).toEqual(none);
  });
});