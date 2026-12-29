// A beam leaves a door's height under it: it is made wider before it goes too deep for its storey (storeys.ts).
import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { beamDepthLimit, CLEAR_UNDER_BEAM } from "./storeys";
import { TEST_INPUTS } from "./testInputs";
import type { Layout } from "./types";
/** a regular building: bays dx by dy (mm), a column at every crossing */
function regular(dx: number[], dy: number[]): Layout {
  const along = (a: number[]) => a.reduce((s, v) => [...s, s[s.length - 1] + v], [0]);
  const xs = along(dx), ys = along(dy), nx = dx.length, ny = dy.length;
  const columns: unknown[] = [], slabs: unknown[] = [], beams: unknown[] = [];
  const beam = { carriesWall: false, wallThickness: 0 };
  xs.forEach((px, i) => ys.forEach((py, j) => {
    columns.push({ id: `C${i}${j}`, xi: i, yi: j, at: { x: px, y: py }, inRoom: false });
    if (i < nx) beams.push({ ...beam, id: `BX${i}${j}`, a: { x: px, y: py }, b: { x: xs[i + 1], y: py }, axis: "X", line: j, from: i, to: i + 1, length: dx[i], contStart: i > 0, contEnd: i < nx - 1 });
    if (j < ny) beams.push({ ...beam, id: `BY${i}${j}`, a: { x: px, y: py }, b: { x: px, y: ys[j + 1] }, axis: "Y", line: i, from: j, to: j + 1, length: dy[j], contStart: j > 0, contEnd: j < ny - 1 });
    if (i < nx && j < ny) slabs.push({ id: `P${i}${j}`, xi: i, yi: j, xi2: i + 1, yi2: j + 1, min: { x: px, y: py }, max: { x: xs[i + 1], y: ys[j + 1] }, cont: { left: i > 0, right: i < nx - 1, bottom: j > 0, top: j < ny - 1 } });
  }));
  return {
    grid: { x: xs.map((pos, i) => ({ id: `${i + 1}`, axis: "X", pos })), y: ys.map((pos, i) => ({ id: "ABCDEFGH"[i], axis: "Y", pos })) },
    inside: dx.map(() => dy.map(() => true)), columns, beams, slabs, warnings: [],
  } as unknown as Layout;
}

describe("P-245: the storey's height limits the depth of its beams", () => {
  it("what is left of the storey under a door's height, in steps of 5 cm, never less than a dropped beam's 50 cm", () => {
    expect([3000, 3200, 3350, 2700].map(beamDepthLimit)).toEqual([700, 900, 1050, 500]);
  });

  it("P-245: long spans under storeys of 3.00 m get wide beams, not deep ones, and stay strong and stiff", () => {
    const d = designStructure(regular([9000, 2000, 9000], [6000, 6000]), { ...TEST_INPUTS, system: "solid" as const, floors: 7, floorHeight: 3000, liveLoad: 5 });
    const beams = [...d.beams, ...(d.roof?.beams ?? [])];
    expect(Math.max(...beams.map((b) => b.h))).toBeLessThanOrEqual(3000 - CLEAR_UNDER_BEAM);
    expect(beams.some((b) => b.b > 300)).toBe(true);
    expect(beams.filter((b) => !b.ok || b.deflection?.ok === false).map((b) => `${b.id} ${b.b}x${b.h}`)).toEqual([]);
  }, 60000);
});