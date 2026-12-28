// P-103: the members of the 3-D frame deform in shear as well as in bending. Against closed-form answers
// (Timoshenko's beam, by the unit-load method) and against the same member cut in many short ones.
import { describe, expect, it } from "vitest";
import { SpaceFrame, momentZAt, type Member3, type Node3 } from "./frame3d";

const E = 22e6, G = E / 2.4, b = 0.3, h = 1.2, A = b * h, I = (b * h ** 3) / 12, As = (5 / 6) * A;
const beam = (i: number, j: number, shear = true): Member3 => ({ i, j, E, G, A, Iy: (h * b ** 3) / 12, Iz: I, J: 0.01, ...(shear ? { As } : {}) });
const held: Node3["fix"] = [true, true, true, true, true, true], inPlane: Node3["fix"] = [false, true, false, true, false, true];

describe("P-103: shear deformation in the 3-D frame", () => {
  it("a deep cantilever's tip: P·L³/3EI + P·L/GAs", () => {
    const L = 2, P = 100;
    const tip = (shear: boolean) => -new SpaceFrame([{ x: 0, y: 0, z: 0, fix: held }, { x: L, y: 0, z: 0, fix: inPlane }], [beam(0, 1, shear)]).solve({ nodal: new Map([[1, [0, 0, -P, 0, 0, 0]]]) }).disp[1][2];
    expect(tip(true) / ((P * L ** 3) / (3 * E * I) + (P * L) / (G * As))).toBeCloseTo(1, 8);
    expect(tip(false) / ((P * L ** 3) / (3 * E * I))).toBeCloseTo(1, 8);
  });
  it("a propped deep beam under a uniform load: the prop's reaction by the unit-load method", () => {
    const L = 3, q = 40;
    const r = new SpaceFrame([{ x: 0, y: 0, z: 0, fix: held }, { x: L, y: 0, z: 0, fix: [false, true, true, true, false, true] }], [beam(0, 1)]).solve({ wz: new Map([[0, q]]) });
    const R = ((q * L ** 4) / (8 * E * I) + (q * L * L) / (2 * G * As)) / (L ** 3 / (3 * E * I) + L / (G * As));
    expect(r.reactions[1][2] / R).toBeCloseTo(1, 8);
    expect(-momentZAt(r.ends[0], 0) / ((q * L * L) / 2 - R * L)).toBeCloseTo(1, 6);
  });
  it("a load on part of a member gives the same as the member cut in twelve", () => {
    const L = 3, n = 12, load = (from: number, to: number) => ({ a: Math.max(0, 0.5 - from), b: Math.min(to, 1.75) - from });
    const run = (parts: number) => {
      const nodes: Node3[] = Array.from({ length: parts + 1 }, (_, i) => ({ x: (i * L) / parts, y: 0, z: 0, fix: i === 0 || i === parts ? held : inPlane }));
      const strips = new Map(Array.from({ length: parts }, (_, i) => { const { a, b } = load((i * L) / parts, ((i + 1) * L) / parts); return [i, b > a ? [{ a, b, wa: 60, wb: 60 }] : []] as const; }));
      return new SpaceFrame(nodes, Array.from({ length: parts }, (_, i) => beam(i, i + 1))).solve({ strips });
    };
    const one = run(1), many = run(n);
    for (const d of [2, 4]) {
      expect(one.reactions[0][d] / many.reactions[0][d]).toBeCloseTo(1, 6);
      expect(one.reactions[1][d] / many.reactions[n][d]).toBeCloseTo(1, 6);
    }
  });
});
