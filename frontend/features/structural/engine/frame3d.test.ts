// The space frame solver against closed-form solutions of structural
// analysis textbooks (exact for linear elastic frames). Every check must match
// to a fraction of a per cent: the solver is the reference the design and the
// ETABS / SAP2000 export files rest on.
import { describe, expect, it } from "vitest";
import { analyzeSpaceFrame, hoggingZ, maxSaggingZ, rectSection, type Member3, type Node3 } from "./frame3d";
import { analyzeFrame } from "./frame2d";

const E = 25e6, G = E / 2.4; // kN/m²
const FIX: Node3["fix"] = [true, true, true, true, true, true];
const sec = rectSection(0.3, 0.6);
const mem = (i: number, j: number, extra: Partial<Member3> = {}): Member3 => ({ i, j, E, G, ...sec, ...extra });
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe("space frame solver vs closed-form solutions", () => {
  it("cantilever: tip deflections PL³/3EI both ways, twist TL/GJ", () => {
    const L = 4, P = 20, T = 5;
    const nodes: Node3[] = [{ x: 0, y: 0, z: 0, fix: FIX }, { x: L, y: 0, z: 0 }];
    const r = analyzeSpaceFrame(nodes, [mem(0, 1)], { nodal: new Map([[1, [0, P, -P, T, 0, 0]]]) });
    expect(rel(r.disp[1][2], (-P * L ** 3) / (3 * E * sec.Iz))).toBeLessThan(1e-9);
    expect(rel(r.disp[1][1], (P * L ** 3) / (3 * E * sec.Iy))).toBeLessThan(1e-9);
    expect(rel(r.disp[1][3], (T * L) / (G * sec.J))).toBeLessThan(1e-9);
    // the support takes it all
    expect(rel(r.reactions[0][2], P)).toBeLessThan(1e-9);
    expect(rel(r.reactions[0][4], -P * L)).toBeLessThan(1e-9); // the support resists r × F = (0, P L, 0)
  });

  it("fixed-ended beam under w: wL²/12 at the ends, wL²/24 at mid-span, wL/2 shear", () => {
    const L = 6, w = 30;
    const nodes: Node3[] = [{ x: 0, y: 0, z: 3, fix: FIX }, { x: L, y: 0, z: 3, fix: FIX }];
    const e = analyzeSpaceFrame(nodes, [mem(0, 1, { wz: w })]).ends[0];
    expect(rel(hoggingZ(e).i, (w * L * L) / 12)).toBeLessThan(1e-9);
    expect(rel(hoggingZ(e).j, (w * L * L) / 12)).toBeLessThan(1e-9);
    expect(rel(maxSaggingZ(e), (w * L * L) / 24)).toBeLessThan(1e-9);
    expect(rel(e.i[1], (w * L) / 2)).toBeLessThan(1e-9);
  });

  it("triangle and trapezoid loads (slab load on a beam): wL²/30 and wL²/20 fixed ends; simply supported trapezoid", () => {
    const L = 6, w = 30;
    const nodes: Node3[] = [{ x: 0, y: 0, z: 3, fix: FIX }, { x: L, y: 0, z: 3, fix: FIX }];
    const tri = analyzeSpaceFrame(nodes, [mem(0, 1)], { strips: new Map([[0, [{ a: 0, b: L, wa: 0, wb: w }]]]) }).ends[0];
    expect(rel(hoggingZ(tri).i, (w * L * L) / 30)).toBeLessThan(1e-9);
    expect(rel(hoggingZ(tri).j, (w * L * L) / 20)).toBeLessThan(1e-9);
    // trapezoid (rise a = 2 m each end) on a simple span: M = w (3L² − 4a²) / 24
    const a = 2;
    const PIN: Node3["fix"] = [true, true, true, true, false, false];
    const simple: Node3[] = [{ x: 0, y: 0, z: 0, fix: PIN }, { x: L, y: 0, z: 0, fix: [false, true, true, false, false, false] }];
    const strips = [{ a: 0, b: a, wa: 0, wb: w }, { a, b: L - a, wa: w, wb: w }, { a: L - a, b: L, wa: w, wb: 0 }];
    const tr = analyzeSpaceFrame(simple, [mem(0, 1)], { strips: new Map([[0, strips]]) }).ends[0];
    expect(rel(maxSaggingZ(tr), (w * (3 * L * L - 4 * a * a)) / 24)).toBeLessThan(1e-6);
  });

  it("two equal spans on pins: wL²/8 over the middle support, 3wL/8 at the ends", () => {
    const L = 5, w = 24;
    const PIN: Node3["fix"] = [true, true, true, true, false, false];
    const nodes: Node3[] = [0, L, 2 * L].map((x) => ({ x, y: 0, z: 0, fix: PIN }));
    const r = analyzeSpaceFrame(nodes, [mem(0, 1, { wz: w }), mem(1, 2, { wz: w })]);
    expect(rel(hoggingZ(r.ends[0]).j, (w * L * L) / 8)).toBeLessThan(1e-9);
    expect(rel(r.reactions[0][2], (3 * w * L) / 8)).toBeLessThan(1e-9);
    expect(rel(r.reactions[1][2], (10 * w * L) / 8)).toBeLessThan(1e-9);
    expect(rel(maxSaggingZ(r.ends[0]), (9 * w * L * L) / 128)).toBeLessThan(1e-9);
  });

  it("portal with a rigid beam, fixed feet, sway load P: every column end PH/4", () => {
    const H = 3.5, B = 6, P = 100;
    const nodes: Node3[] = [
      { x: 0, y: 0, z: 0, fix: FIX }, { x: 0, y: 0, z: H },
      { x: B, y: 0, z: 0, fix: FIX }, { x: B, y: 0, z: H },
    ];
    // the closed form ignores the columns' shortening: make them axially rigid
    const col = { ...rectSection(0.4, 0.4), A: 100 };
    const members = [
      { i: 0, j: 1, E, G, ...col },
      { i: 2, j: 3, E, G, ...col },
      { i: 1, j: 3, E, G, A: 1e4, Iy: 10, Iz: 1e6, J: 10 }, // rigid beam
    ];
    const r = analyzeSpaceFrame(nodes, members, { nodal: new Map([[1, [P, 0, 0, 0, 0, 0]]]) });
    for (const k of [0, 1]) {
      // vertical member: local y = global X, so the sway moment is Mz
      expect(rel(Math.abs(r.ends[k].i[5]), (P * H) / 4)).toBeLessThan(1e-4);
      expect(rel(Math.abs(r.ends[k].j[5]), (P * H) / 4)).toBeLessThan(1e-4);
    }
    // sway = P H³ / (24 E I) for two fixed–fixed columns
    expect(rel(r.disp[1][0], (P * H ** 3) / (24 * E * col.Iz))).toBeLessThan(1e-4);
  });

  it("bent cantilever in plan (bending + torsion): δ = P (a³ + b³) / 3EI + P a b² / GJ", () => {
    const a = 3, b = 2, P = 10;
    const s = rectSection(0.3, 0.3);
    const nodes: Node3[] = [{ x: 0, y: 0, z: 0, fix: FIX }, { x: a, y: 0, z: 0 }, { x: a, y: b, z: 0 }];
    const ms = [{ i: 0, j: 1, E, G, ...s }, { i: 1, j: 2, E, G, ...s }];
    const r = analyzeSpaceFrame(nodes, ms, { nodal: new Map([[2, [0, 0, -P, 0, 0, 0]]]) });
    const exact = (P * (a ** 3 + b ** 3)) / (3 * E * s.Iz) + (P * a * b * b) / (G * s.J);
    expect(rel(-r.disp[2][2], exact)).toBeLessThan(1e-9);
  });

  it("a plane frame gives the same answer as the 2-D solver", () => {
    // two bays, two storeys, fixed feet, gravity on the beams and a sway load
    const xs = [0, 5, 11], hs = [0, 3.2, 6.4];
    const c = rectSection(0.3, 0.5), bm = rectSection(0.25, 0.6);
    const nodes3: Node3[] = [], id = (i: number, k: number) => k * xs.length + i;
    hs.forEach((z, k) => xs.forEach((x) => nodes3.push({ x, y: 0, z, fix: k === 0 ? FIX : [false, true, false, true, false, true] })));
    const m3: Member3[] = [], m2: { i: number; j: number; EI: number; EA: number; w?: number }[] = [];
    for (let k = 0; k + 1 < hs.length; k++)
      xs.forEach((_, i) => {
        m3.push({ i: id(i, k), j: id(i, k + 1), E, G, ...c });
        m2.push({ i: id(i, k), j: id(i, k + 1), EI: E * c.Iz, EA: E * c.A });
      });
    for (let k = 1; k < hs.length; k++)
      for (let i = 0; i + 1 < xs.length; i++) {
        m3.push({ i: id(i, k), j: id(i + 1, k), E, G, ...bm, wz: 35 });
        m2.push({ i: id(i, k), j: id(i + 1, k), EI: E * bm.Iz, EA: E * bm.A, w: 35 });
      }
    const lc = new Map([[id(0, 2), [40, 0, 0, 0, 0, 0]], [id(0, 1), [20, 0, 0, 0, 0, 0]]]);
    const r3 = analyzeSpaceFrame(nodes3, m3, { nodal: lc });
    const nodes2 = nodes3.map((n, k) => ({ x: n.x, y: n.z, fix: k < xs.length ? ([true, true, true] as [boolean, boolean, boolean]) : undefined }));
    const g3 = analyzeSpaceFrame(nodes3, m3);
    const g2 = analyzeFrame(nodes2, m2);
    g2.members.forEach((e2, k) => {
      const e3 = g3.ends[k];
      // a column's local y is +X here and −X in the 2-D solver: shear and moment change sign
      const s = nodes3[m3[k].i].z !== nodes3[m3[k].j].z ? -1 : 1;
      expect(Math.abs(e3.i[0] - e2.Ni)).toBeLessThan(1e-6);
      expect(Math.abs(e3.i[1] - s * e2.Vi)).toBeLessThan(1e-6);
      expect(Math.abs(e3.i[5] - s * e2.Mi)).toBeLessThan(1e-6);
      expect(Math.abs(e3.j[5] - s * e2.Mj)).toBeLessThan(1e-6);
    });
    // and the sway case is in equilibrium: base shears add up to the applied 60 kN
    const shear = r3.reactions.reduce((s, v) => s + v[0], 0);
    expect(Math.abs(shear + 60)).toBeLessThan(1e-6);
  });

  it("rigid diaphragm: the floor moves as one body; a symmetric storey shares the load by stiffness", () => {
    // one storey, four columns, no beams: only the diaphragm ties the tops together
    const h = 3, P = 120;
    const pts = [[0, 0], [6, 0], [0, 4], [6, 4]];
    const nodes: Node3[] = [];
    pts.forEach(([x, y]) => nodes.push({ x, y, z: 0, fix: FIX }, { x, y, z: h }));
    nodes.push({ x: 3, y: 2, z: h, fix: [false, false, true, true, true, false] }); // master at the centre
    const small = rectSection(0.3, 0.3), large = rectSection(0.3, 0.6); // the large one is stiffer in X (local y = X)
    const ms: Member3[] = pts.map((_, k) => ({ i: 2 * k, j: 2 * k + 1, E, G, ...(k < 2 ? large : small) }));
    const r = analyzeSpaceFrame(nodes, ms, { nodal: new Map([[8, [P, 0, 0, 0, 0, 0]]]) }, [{ master: 8, slaves: [1, 3, 5, 7] }]);
    const m = r.disp[8];
    for (const s of [1, 3, 5, 7]) {
      expect(Math.abs(r.disp[s][0] - (m[0] - m[5] * (nodes[s].y - 2)))).toBeLessThan(1e-6 * Math.abs(m[0]));
      expect(Math.abs(r.disp[s][1] - (m[1] + m[5] * (nodes[s].x - 3)))).toBeLessThan(1e-6 * Math.abs(m[0]));
    }
    const shears = [0, 1, 2, 3].map((k) => -r.reactions[2 * k][0]);
    expect(Math.abs(shears.reduce((a, b) => a + b, 0) - P)).toBeLessThan(1e-6 * P);
    // the load passes through the centre, so the base reactions have no net torque about it
    const torque = [0, 1, 2, 3].reduce((s, k) => { const R = r.reactions[2 * k]; return s + (pts[k][0] - 3) * R[1] - (pts[k][1] - 2) * R[0] + R[5]; }, 0);
    expect(Math.abs(torque)).toBeLessThan(1e-4 * P);
  });

  it("a 3-D building is in equilibrium: reactions = loads, in every direction", () => {
    const xs = [0, 4, 9], ys = [0, 5], n = 4, h = 3;
    const nodes: Node3[] = [];
    const id = (i: number, j: number, k: number) => k * xs.length * ys.length + j * xs.length + i;
    for (let k = 0; k <= n; k++) for (const y of ys) for (const x of xs) nodes.push({ x, y, z: k * h, fix: k === 0 ? FIX : undefined });
    const c = rectSection(0.3, 0.6), b = rectSection(0.25, 0.6);
    const ms: Member3[] = [];
    for (let k = 0; k < n; k++) ys.forEach((_, j) => xs.forEach((_, i) => ms.push({ i: id(i, j, k), j: id(i, j, k + 1), E, G, ...c })));
    let load = 0;
    for (let k = 1; k <= n; k++) {
      for (let j = 0; j < ys.length; j++) for (let i = 0; i + 1 < xs.length; i++) { ms.push({ i: id(i, j, k), j: id(i + 1, j, k), E, G, ...b, wz: 20 }); load += 20 * (xs[i + 1] - xs[i]); }
      for (let i = 0; i < xs.length; i++) { ms.push({ i: id(i, 0, k), j: id(i, 1, k), E, G, ...b, wz: 15 }); load += 15 * 5; }
    }
    const lat = new Map<number, number[]>([[id(2, 1, n), [30, -12, 0, 0, 0, 0]]]);
    const r = analyzeSpaceFrame(nodes, ms, { nodal: lat });
    const sum = [0, 1, 2].map((d) => r.reactions.reduce((s, v) => s + v[d], 0));
    expect(Math.abs(sum[2] - load)).toBeLessThan(1e-6 * load);
    expect(Math.abs(sum[0] + 30)).toBeLessThan(1e-6);
    expect(Math.abs(sum[1] - 12)).toBeLessThan(1e-6);
  });
  it("a stiff short member beside slender ones, on a diaphragm, is not taken for a mechanism (flat-slab strips)", () => {
    // OpenSees solved this kind of model; the old pivot test, measured against the penalty terms, rejected it
    const thin = rectSection(0.2, 0.2), wide = rectSection(3, 0.5);
    const nodes: Node3[] = [
      { x: 0, y: 0, z: 0, fix: FIX }, { x: 0, y: 0, z: 4 },
      { x: 10, y: 0, z: 0, fix: FIX }, { x: 10, y: 0, z: 4 },
      { x: 10.2, y: 0, z: 4 },
      { x: 5, y: 0, z: 4, fix: [false, false, true, true, true, false] },
    ];
    const ms: Member3[] = [
      { i: 0, j: 1, E, G, ...thin }, { i: 2, j: 3, E, G, ...thin },
      { i: 1, j: 3, E, G, ...thin, wz: 5 }, { i: 3, j: 4, E, G, ...wide, wz: 10 },
    ];
    const r = analyzeSpaceFrame(nodes, ms, { nodal: new Map([[5, [10, 0, 0, 0, 0, 0]]]) }, [{ master: 5, slaves: [1, 3, 4] }]);
    const sum = [0, 2].map((d) => r.reactions.reduce((s, v) => s + v[d], 0));
    // a penalty diaphragm on a stiffness ratio this extreme (10⁷) keeps equilibrium to 0.1 %
    expect(Math.abs(sum[0] + 10)).toBeLessThan(1e-3 * 10);
    expect(Math.abs(sum[1] - (5 * 10 + 10 * 0.2))).toBeLessThan(1e-3 * 52);
  });

  it("a real mechanism is still caught", () => {
    const PIN: Node3["fix"] = [true, true, true, false, false, false];
    expect(() => analyzeSpaceFrame([{ x: 0, y: 0, z: 0, fix: PIN }, { x: 4, y: 0, z: 0 }], [mem(0, 1, { wz: 10 })])).toThrow(/mechanism/);
  });});
