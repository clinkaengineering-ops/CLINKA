// The slab ends where the building does: at a façade that steps in, beside a balcony, and at a yard the plan names.
// The walls here are made up; each shape is one that went wrong on a real project.
import { describe, expect, it } from "vitest";
import { findProjections, type Cantilever } from "./cantilevers";
import { proposeLayout } from "./layout";
import { NO_EDITS, onOldPlacing, onPlacing } from "./edits";
import { openCorners, planFit, settledColumns, yardNames } from "./planFit";
import { TEST_INPUTS } from "./testInputs";
import type { Wall } from "./types";

const inputs = { ...TEST_INPUTS, floors: 3, floorHeight: 3000, buildingType: "residential" as const, maxSpan: 5500, minSpan: 2500 };
const H = (y: number, x0: number, x1: number): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 120 }) as Wall;
const V = (x: number, y0: number, y1: number): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 120 }) as Wall;
const segs = (ws: Wall[]) => ws.map((w) => ({ a: w.a, b: w.b, layer: "A-WALL" }));

describe("a façade that steps in behind an open hall", () => {
  // a garage in front with its gate at 2.5–4.5 m and no wall across it, a stair beside it at 4.9 m; the rooms at the
  // back are half a metre narrower and divided at 3.7 m
  const plan = [
    H(0, 0, 2500), H(0, 4500, 8900), V(0, 0, 19900), V(8900, 0, 10400), H(6400, 4900, 8900), V(4900, 6400, 10400),
    H(10400, 0, 8900), H(13100, 0, 8400), H(15600, 0, 8400), H(19900, 0, 8400), V(3700, 10400, 19900), V(8400, 10400, 19900),
  ];
  const straight = proposeLayout(plan, [], inputs, { edges: segs(plan) });
  const fit = settledColumns(plan, [], inputs, { edges: segs(plan) }, []);
  it("P-149: a column the hall needs stays, and the others still go into the walls", () => {
    const was = planFit(straight, plan, []);
    expect(was.beyond.length).toBeGreaterThan(0);
    expect(fit).not.toBeNull();
    expect(fit!.settled.since).toBe(3);
    const l = proposeLayout(plan, [], inputs, { edges: segs(plan), ...fit! });
    const now = planFit({ ...l, columns: l.columns.map((c) => ({ ...c, arch: undefined })) }, plan, []);
    expect(now.beyond).toEqual([]);
    expect(now.off.length).toBeLessThan(was.off.length);
    // the back's slab ends on its own wall
    expect(Math.max(...l.slabs.filter((s) => s.min.y > 10200).map((s) => s.max.x))).toBeLessThan(8500);
    // and no beam is longer than allowed
    expect(Math.max(...l.beams.map((b) => b.length))).toBeLessThanOrEqual(Math.max(inputs.maxSpan * 1.1, ...straight.beams.map((b) => b.length)) + 1);
  });
});

describe("a project edited before that was done", () => {
  const cut = { ...NO_EDITS, columns: { "1,1": false } };
  it("P-149: its columns stay where its edits were made; one whose columns had moved before keeps them moved", () => {
    const before = { ...cut, placing: 2 as const };
    expect(onOldPlacing(before, 3)).toBe(true);
    expect(onOldPlacing(before)).toBe(false);
    expect(onOldPlacing(cut, 3)).toBe(true);
    // edited again it stays; a new project's first edit is on the new placing
    expect(onOldPlacing(onPlacing(before, { ...before, columns: { "2,1": false } }), 3)).toBe(true);
    expect(onOldPlacing(onPlacing(NO_EDITS, cut), 3)).toBe(false);
  });
});

describe("a floor that stands out, with a balcony in part of it", () => {
  const house = [H(0, 0, 8000), H(5000, 0, 8000), H(10000, 0, 8000), V(0, 0, 10000), V(4000, 0, 10000), V(8000, 0, 10000)];
  const layout = proposeLayout(house, [], inputs);
  // the room's wall ends at 5.2 m, past the beams' joint at 4 m; the balcony goes on from there
  const over = [H(-1000, 0, 5200), H(-1000, 5300, 8000), V(0, -1000, 10000), V(5250, -1000, 0), V(8000, -1000, 10000), H(10000, 0, 8000)];
  const covered = (k: { min: { x: number }; max: { x: number } }[]) => {
    let at = 0;
    for (const c of [...k].sort((a, b) => a.min.x - b.min.x)) if (c.min.x <= at + 150) at = Math.max(at, c.max.x);
    return at;
  };
  const beam = layout.beams.find((b) => b.axis === "X" && b.a.y === 0 && Math.min(b.a.x, b.b.x) === 4000)!;
  const balcony = (from: number): Cantilever => ({ id: "K1", beamId: beam.id, side: "-Y", min: { x: from, y: -1000 }, max: { x: 8000, y: 0 }, projection: 1000, length: 8000 - from });
  it("P-150: the piece of the room between the beams' joint and the balcony is there", () => {
    const known = [balcony(5300)], k = [...known, ...findProjections(over, layout, 3000, known)];
    expect(covered(k)).toBe(8000);
    // each piece once
    const all = k.reduce((s, c) => s + c.max.x - c.min.x, 0);
    expect(all).toBeLessThanOrEqual(8000);
    expect(all).toBeGreaterThan(7800);
  });
  it("a balcony over the whole beam leaves nothing beside it", () => {
    expect(findProjections(over, layout, 3000, [balcony(4000)]).filter((c) => c.beamId === beam.id)).toEqual([]);
  });
});

describe("a yard in the corner, closed by the plot's line", () => {
  const yard = [H(1000, 0, 1000), V(1000, 0, 1000), H(0, 1000, 8000), H(5000, 0, 8000), H(10000, 0, 8000), V(0, 1000, 10000), V(4000, 0, 10000), V(8000, 0, 10000)];
  const l0 = proposeLayout(yard, [], inputs), l = { ...l0, inside: l0.inside.map((r) => r.map(() => true)) };
  const lines = [...segs(yard), ...segs([H(0, 0, 1000), V(0, 0, 1000)])];
  const names = (text: string, x: number, y: number) => yardNames({ texts: [{ at: { x, y }, text }] } as never);
  it("P-151: named a yard on the plan, inside it or beside it, it is open to the sky", () => {
    expect(openCorners(l, yard, lines, [], names("فناء جيب", 400, 400))).toHaveLength(1);
    expect(openCorners(l, yard, lines, [], names("فناء", -1500, -700))).toHaveLength(1);
  });
  it("P-151: with no name it is a balcony still, and a name in a room, far away, or of a balcony changes nothing", () => {
    expect(openCorners(l, yard, lines)).toEqual([]);
    expect(openCorners(l, yard, lines, [], names("فناء", 2500, 2500))).toEqual([]);
    expect(openCorners(l, yard, lines, [], names("فناء", -6000, 400))).toEqual([]);
    expect(openCorners(l, yard, lines, [], names("بلكونة", 400, 400))).toEqual([]);
  });
});
