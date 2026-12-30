// The two sums a building's design spends most of its time in were written again to be quick. They must give the very
// same figures, to the last bit: here is each as it was first written, point by point, beside the one in use.
import { expect, it } from "vitest";
import { analyzeModel, buildModel, compareWithDesign } from "./buildingModel";
import { barCentre, blockDepthRatio, columnAxial, columnFyd, columnStressBlock } from "./codes/active";
import { pmCapacity } from "./columnPM";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { maxSaggingZ, momentZAt, type Ends3 } from "./frame3d";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { detectDoors, detectWalls } from "./walls";

/** the same numbers every time */
function chance(seed: number) {
  let s = seed;
  return (lo: number, hi: number) => { s = (s * 48271) % 2147483647; return lo + ((hi - lo) * s) / 2147483647; };
}

function slowSagging(e: Ends3): number {
  const xs = [0, e.L, ...e.qy.flatMap((t) => [t.a, t.b])];
  for (let k = 1; k < 200; k++) xs.push((k * e.L) / 200);
  let best = Math.max(...xs.map((x) => momentZAt(e, x)));
  let at = xs.find((x) => momentZAt(e, x) === best) ?? 0;
  for (let h = e.L / 400; h > 1e-6; h /= 2)
    for (const x of [at - h, at + h]) if (x > 0 && x < e.L && momentZAt(e, x) > best) { best = momentZAt(e, x); at = x; }
  return best;
}

it("the largest moment in a span is the one found point by point, to the last bit", () => {
  const r = chance(7);
  for (let n = 0; n < 400; n++) {
    const L = r(0.4, 12), qy = Array.from({ length: Math.floor(r(0, 40)) }, () => { const a = r(0, L), b = r(a, L); return { a, b, wa: -r(0, 60), wb: -r(-20, 60) }; });
    const six = () => [0, 1, 2, 3, 4, 5].map(() => r(-200, 200)) as Ends3["i"];
    const e: Ends3 = { i: six(), j: six(), L, qy };
    expect(maxSaggingZ(e)).toBe(slowSagging(e));
  }
  // a member that never sags, one with no load, and a force that is not a number
  expect(maxSaggingZ({ i: [0, 0, 0, 0, 0, 50], j: [0, 0, 0, 0, 0, 0], L: 4, qy: [] })).toBe(-50);
  expect(maxSaggingZ({ i: [0, NaN, 0, 0, 0, 1], j: [0, 0, 0, 0, 0, 0], L: 4, qy: [] })).toBeNaN();
});

/** axial load and moment for one depth of the neutral axis, all of it worked again for each depth */
function slowSection(c: number, b: number, t: number, as: number, fcu: number, fy: number, side: number) {
  const a = Math.min(blockDepthRatio(fcu) * c, t), cc = columnStressBlock(fcu) * a * b, fyd = columnFyd(fy), edge = barCentre(), d = t - edge;
  const stress = (eps: number) => Math.max(-fyd, Math.min(fyd, 200_000 * eps));
  const fsc = stress((0.003 * (c - edge)) / c), fst = stress((0.003 * (c - d)) / c), half = ((1 - side) * as) / 2;
  let n = cc + half * fsc + half * fst, m = cc * (t / 2 - a / 2) + half * fsc * (t / 2 - edge) - half * fst * (d - t / 2);
  if (side > 0) for (let k = 0; k < 6; k++) {
    const y = edge + ((k + 0.5) * (d - edge)) / 6, f = ((side * as) / 6) * stress((0.003 * (c - y)) / c);
    n += f; m += f * (t / 2 - y);
  }
  return { n: n / 1000, m: m / 1e6 };
}
function slowCapacity(b: number, t: number, as: number, fcu: number, fy: number, pu: number, side: number): number | null {
  if (pu > columnAxial(fcu, fy, b * t, as)) return null;
  const at = (c: number) => slowSection(c, b, t, as, fcu, fy, side);
  let lo = 1, hi = 3 * t;
  if (at(hi).n < pu) return null;
  if (at(lo).n > pu) lo = 0.5;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (at(mid).n < pu) lo = mid; else hi = mid; }
  return Math.max(0, at(hi).m);
}

it("a column's moment capacity is the one found with every depth worked in full, to the last bit", () => {
  const r = chance(11);
  let some = 0;
  for (let n = 0; n < 600; n++) {
    const b = 50 * Math.round(r(4, 14)), t = 50 * Math.round(r(4, 26)), as = r(0.008, 0.04) * b * t, fcu = [25, 30, 35, 40][n % 4], fy = [240, 360, 420][n % 3], side = n % 5 ? r(0, 0.6) : 0;
    const pu = r(-0.2, 1.1) * columnAxial(fcu, fy, b * t, as), slow = slowCapacity(b, t, as, fcu, fy, pu, side);
    if (slow) some++;
    expect(pmCapacity(b, t, as, fcu, fy, pu, side)).toBe(slow);
  }
  expect(some).toBeGreaterThan(200);
});

it("an analysis compared again, with another design or another sway factor, says what a fresh one says", () => {
  const dxf = parseDxf(sampleVillaDxf()), layout = proposeLayout(detectWalls(dxf), detectDoors(dxf), TEST_INPUTS), design = designStructure(layout, TEST_INPUTS);
  const model = buildModel(layout, design, TEST_INPUTS), kept = analyzeModel(model);
  const more = { ...design, lateral: { ...design.lateral!, secondOrder: { x: 1.4, y: 1.3 } } }, lighter = { ...design, beams: design.beams.map((b) => ({ ...b, mPos: b.mPos / 2 })) };
  const first = compareWithDesign(kept, design);
  for (const d of [more, lighter, design]) expect(compareWithDesign(kept, d)).toEqual(compareWithDesign(analyzeModel(model), d));
  expect(compareWithDesign(kept, more).beamsNeg).not.toEqual(first.beamsNeg); // (the factor does reach the beams)
  // a combination's displacements and reactions, summed when they are asked for
  const c = kept.combine({ DEAD: 1.4, LIVE: 1.6 });
  expect(c.disp[3][2]).toBeCloseTo(1.4 * kept.byPattern.DEAD.disp[3][2] + 1.6 * kept.byPattern.LIVE.disp[3][2], 12);
  expect(c.disp).toBe(c.disp);
  expect(c.reactions).toHaveLength(model.nodes.length);
});
