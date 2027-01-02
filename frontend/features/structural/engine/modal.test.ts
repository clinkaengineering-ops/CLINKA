// The response spectrum method against answers known without it (ECP 201-2012 §8-7-3-3)
import { describe, expect, it } from "vitest";
import type { BuildingModel } from "./buildingModel";
import { cqcFactor, modalSpectrum, symmetricEigen } from "./modal";

const E = 2.2e7, H = 3, I = (0.4 * 0.4 ** 3) / 12, K = (12 * E * I) / H ** 3;
/** four columns on a square of 2a, `floors` storeys, the floors kept from tilting: a shear building; `strong`: the first column's factor */
function shear(floors: number, a = 3, strong = 1): BuildingModel {
  const at = [[-a, -a], [a, -a], [a, a], [-a, a]], nodes: unknown[] = [], members: unknown[] = [], diaphragms: unknown[] = [], id = (s: number, c: number) => (s < 0 ? c : 4 + 5 * s + c);
  at.forEach(([x, y]) => nodes.push({ x, y, z: 0, fix: [true, true, true, true, true, true] }));
  for (let s = 0; s < floors; s++) {
    at.forEach(([x, y]) => nodes.push({ x, y, z: (s + 1) * H, fix: [false, false, false, true, true, false] }));
    nodes.push({ x: 0, y: 0, z: (s + 1) * H, fix: [false, false, true, true, true, false] });
    diaphragms.push({ master: 4 + 5 * s + 4, slaves: [0, 1, 2, 3].map((c) => id(s, c)) });
    for (let c = 0; c < 4; c++) { const k = c === 0 ? strong : 1; members.push({ i: id(s - 1, c), j: id(s, c), E, G: 1e7, A: 0.16, J: 1e-9, Iy: I * k, Iz: I * k }); }
  }
  return { nodes, members, diaphragms, storeys: Array.from({ length: floors }, () => ({ height: H })) } as unknown as BuildingModel;
}
const near = (v: number, to: number, part = 1e-3) => expect(Math.abs(v / to - 1)).toBeLessThan(part);

describe("the response spectrum method", () => {
  it("finds the eigenvalues of a matrix known by hand", () => {
    const e = symmetricEigen([[2, 1, 0], [1, 2, 0], [0, 0, 5]]);
    [5, 3, 1].forEach((v, i) => expect(e[i].value).toBeCloseTo(v, 10));
  });
  it("one floor on four equal columns: its period, all its mass, and each column's share of the force", () => {
    const w = 981, r = modalSpectrum(shear(1), [{ storey: 0, w, r: 2 }], () => 0.1, { x: 0, y: 0 })!;
    near(r.modes.find((m) => m.mx > 0.9)!.T, 2 * Math.PI * Math.sqrt(100 / (4 * K)));
    expect(r.modes.reduce((s, m) => s + m.mx, 0)).toBeCloseTo(1, 4);
    near(r.base.x, 0.1 * w); near(r.base.y, 0.1 * w);
    near(Math.hypot(r.ends(0, "x").i[1], r.ends(0, "x").i[2]), (0.1 * w) / 4, 5e-3);
  });
  it("two equal floors: the periods of the textbook's shear frame", () => {
    const w = 981, r = modalSpectrum(shear(2), [0, 1].map((storey) => ({ storey, w, r: 2 })), () => 0.1, { x: 0, y: 0 })!, k = 4 * K, along = r.modes.filter((m) => m.mx > 1e-3).sort((p, q) => q.T - p.T);
    const om = [0.3819660113, 2.6180339887].map((c) => Math.sqrt((c * k) / 100));
    along.slice(0, 2).forEach((m, i) => near(m.T, (2 * Math.PI) / om[i]));
    // the first mode's mass: (Σφ)²/Σφ² over two, φ = 1 : 1.618
    near(along[0].mx, 2.618033988 ** 2 / (1 + 2.618033988) / 2);
  });
  it("one stiff corner turns the floor: the earthquake along X pushes the building sideways too, and the modes near each other are not simply squared", () => {
    const r = modalSpectrum(shear(1, 3, 3), [{ storey: 0, w: 981, r: 2.4 }], () => 0.1, { x: 0, y: 0 })!;
    expect(r.modes[0].mx).toBeGreaterThan(0.2);
    expect(r.modes[0].my).toBeGreaterThan(0.2);
    expect(r.modes.filter((m) => m.mx > 0.01).length).toBeGreaterThan(1);
    expect(cqcFactor(1, 1)).toBeCloseTo(1, 12);
    expect(cqcFactor(1, 0.5)).toBeLessThan(0.02);
  });
  it("is brought up to 85 % of the simple method's shear, and never down", () => {
    const of = (x: number) => modalSpectrum(shear(1), [{ storey: 0, w: 981, r: 2 }], () => 0.1, { x, y: 0 })!;
    near(of(200).shears.x[0], 170);
    near(of(100).shears.x[0], 98.1);
    expect(of(100).scale).toEqual({ x: 1, y: 1 });
  });
});
