import { describe, expect, it } from "vitest";
import { dragGrip, gripsOf, removeCorner, type GripTarget } from "./grips";
import { polygonArea } from "./polygon";
import type { FreeBeam, FreeColumn, FreeOpening } from "./freeElements";
import type { SlabCut } from "./slabCuts";

const beam: FreeBeam = { uid: "fb-1", a: { x: 0, y: 0 }, b: { x: 4000, y: 3000 }, width: 250, depth: 600, wall: 120, src: { layer: "A-WALL" } };
const column: FreeColumn = { uid: "fc-1", at: { x: 1000, y: 2000 }, w: 300, h: 600, angle: 90 };
const opening: FreeOpening = { uid: "fo-1", at: { x: 5000, y: 5000 }, w: 2000, h: 1000 };
const cut: SlabCut = { uid: "sc-1", poly: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 0, y: 2000 }] };

describe("a drawn beam's grips", () => {
  const g: GripTarget = { t: "beam", f: beam };
  it("its two ends and the point that moves it", () => {
    expect(gripsOf(g).map((x) => `${x.id}:${x.kind}`)).toEqual(["a:end", "b:end", "m:move"]);
  });
  it("an end dragged: that end only moves, and all else it was given stays", () => {
    const m = dragGrip(g, "b", { x: 6000.4, y: 0 })!;
    expect(m.next.f).toEqual({ ...beam, b: { x: 6000, y: 0 } });
    expect(m.outline).toEqual([beam.a, { x: 6000, y: 0 }]);
    expect(m.closed).toBe(false);
  });
  it("moved by its middle: the same length and direction", () => {
    const f = dragGrip(g, "m", { x: 3000, y: 2500 })!.next.f as FreeBeam;
    expect(f.a).toEqual({ x: 1000, y: 1000 });
    expect(f.b).toEqual({ x: 5000, y: 4000 });
  });
  it("an end dropped on the other end: not a beam", () => {
    expect(dragGrip(g, "b", { x: 100, y: 100 })).toBeNull();
    expect(dragGrip(g, "zz", { x: 0, y: 0 })).toBeNull();
  });
});

describe("a drawn column's grip", () => {
  const g: GripTarget = { t: "column", f: column };
  it("moves it, with its size and angle; the preview is its turned outline", () => {
    expect(gripsOf(g)).toEqual([{ id: "m", at: column.at, kind: "move" }]);
    const m = dragGrip(g, "m", { x: 3000, y: 3000 })!;
    expect(m.next.f).toEqual({ ...column, at: { x: 3000, y: 3000 } });
    // turned 90°: 600 along X, 300 along Y
    const xs = m.outline.map((q) => Math.round(q.x)), ys = m.outline.map((q) => Math.round(q.y));
    expect(Math.max(...xs) - Math.min(...xs)).toBe(600);
    expect(Math.max(...ys) - Math.min(...ys)).toBe(300);
  });
});

describe("a drawn opening's grips", () => {
  const g: GripTarget = { t: "opening", f: opening };
  it("four corners and the point that moves it", () => {
    expect(gripsOf(g).map((x) => x.kind)).toEqual(["corner", "corner", "corner", "corner", "move"]);
  });
  it("a corner dragged: the corner across stays", () => {
    // c2 is the top right (6000, 5500); the one across is (4000, 4500)
    const f = dragGrip(g, "c2", { x: 7000, y: 6500 })!.next.f as FreeOpening;
    expect(f).toEqual({ ...opening, at: { x: 5500, y: 5500 }, w: 3000, h: 2000 });
  });
  it("a corner dragged past the one across: still a rectangle", () => {
    const f = dragGrip(g, "c2", { x: 3000, y: 4000 })!.next.f as FreeOpening;
    expect([f.w, f.h]).toEqual([1000, 500]);
    expect(f.at).toEqual({ x: 3500, y: 4250 });
  });
  it("moved: the same size", () => {
    const f = dragGrip(g, "m", { x: 1000, y: 1000 })!.next.f as FreeOpening;
    expect(f).toEqual({ ...opening, at: { x: 1000, y: 1000 } });
  });
  it("squeezed to less than 20 cm: not an opening", () => {
    expect(dragGrip(g, "c2", { x: 4100, y: 5500 })).toBeNull();
  });
});

describe("a cut's grips", () => {
  const g: GripTarget = { t: "cut", f: cut };
  it("a corner each, the middle of each side, and the point that moves it", () => {
    expect(gripsOf(g).map((x) => x.id)).toEqual(["v0", "v1", "v2", "e0", "e1", "e2", "m"]);
    expect(gripsOf(g)[3].at).toEqual({ x: 1500, y: 0 });
  });
  it("a corner dragged", () => {
    const f = dragGrip(g, "v1", { x: 4000, y: 0 })!.next.f as SlabCut;
    expect(f.poly).toEqual([{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: 2000 }]);
    expect(f.uid).toBe("sc-1");
  });
  it("the middle of a side pulled out: a new corner there", () => {
    const f = dragGrip(g, "e1", { x: 2500, y: 2000 })!.next.f as SlabCut;
    expect(f.poly).toEqual([{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 2500, y: 2000 }, { x: 0, y: 2000 }]);
  });
  it("moved: the same shape and area", () => {
    const f = dragGrip(g, "m", { x: 6000, y: 6000 })!.next.f as SlabCut;
    expect(polygonArea(f.poly)).toBeCloseTo(polygonArea(cut.poly), 0);
    expect(f.poly[0]).toEqual({ x: 5000, y: 5333 });
  });
  it("a corner dragged across the other side, or flat onto it: not a cut", () => {
    const quad: SlabCut = { uid: "q", poly: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2000 }, { x: 0, y: 2000 }] };
    // the second corner pulled up through the top side: the outline crosses itself
    expect(dragGrip({ t: "cut", f: quad }, "v1", { x: 1000, y: 3000 })).toBeNull();
    // a triangle's corner dropped on the line of the other two: no area
    expect(dragGrip(g, "v2", { x: 1500, y: 0 })).toBeNull();
  });
  it("a corner taken out — but never the third of three", () => {
    expect(removeCorner(cut, "v0")).toBeNull();
    const quad: SlabCut = { uid: "q", poly: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2000 }, { x: 0, y: 2000 }] };
    expect(removeCorner(quad, "v2")!.poly).toEqual([{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 0, y: 2000 }]);
    expect(removeCorner(quad, "e2")).toBeNull();
  });
});
