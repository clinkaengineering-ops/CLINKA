// The multi-modal response spectrum method (ECP 201-2012 §8-7-3-3, pp. 139-142): what the code asks of a building that is
// not regular, or too tall for the simple method. Each floor is a rigid diaphragm with its mass at the middle: two ways
// it can move and one it can turn. The stiffness is the 3-D frame's own, found by pushing and turning each floor in turn,
// so a force in any member follows from the floors' forces by adding those same unit cases.
//
// The signs are lost where the modes are combined, so a member keeps the sign the simple method gives it and the greater of
// the two figures (dynamicEnds): the design is never less than it was.
import type { BuildingModel } from "./buildingModel";
import { SpaceFrame, type Ends3 } from "./frame3d";

const G = 9.81;
/** viscous damping the spectra are drawn for */
const DAMPING = 0.05;
/** the modes taken move at least this part of the mass each way (§8-7-3-3-1 (5) أ) */
export const MASS_TAKEN = 0.9;
/** the base shear is no less than this part of the simple method's (§8-7-3-3-1 (8)) */
export const LEAST_OF_STATIC = 0.85;

/** a floor that moves: its weight, and the radius its mass turns at about the diaphragm's master, m */
export interface FloorMass { storey: number; w: number; r: number }

export interface Mode {
  /** s */
  T: number;
  /** the part of the whole mass that moves with it along X and along Y */
  mx: number;
  my: number;
  /** each floor's share of the mode: along X, along Y, turning */
  shape: [number, number, number][];
}

export interface ModalResult {
  modes: Mode[];
  /** how many modes reach MASS_TAKEN both ways; the rest are taken too, they cost nothing */
  needed: number;
  /** base shear along the earthquake, kN, before scaling, and the factor that brings it to the least allowed */
  base: { x: number; y: number };
  scale: { x: number; y: number };
  /** the greatest shear of each storey, from the lowest floor that moves, scaled, kN */
  shears: { x: number[]; y: number[] };
  /** the greatest end forces of a member under the earthquake along X or Y, scaled: no signs, each the combination of the modes */
  ends: (member: number, dir: "x" | "y") => { i: number[]; j: number[] };
  /** the greatest drift of each storey as a part of its height, elastic, scaled */
  drift: { x: number[]; y: number[] };
}

/** eigenvalues and unit vectors of a symmetric matrix (Jacobi), largest first */
export function symmetricEigen(m: number[][]): { value: number; vector: number[] }[] {
  const n = m.length, a = m.map((r) => r.slice()), v = a.map((_, i) => a.map((__, j): number => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0, all = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { all += a[i][j] ** 2; if (i !== j) off += a[i][j] ** 2; }
    if (off <= 1e-24 * all) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < n; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
    }
  }
  return a.map((_, i) => ({ value: a[i][i], vector: v.map((r) => r[i]) })).sort((p, q) => q.value - p.value);
}

/** how far two modes move together: the complete quadratic combination, one damping for all */
export function cqcFactor(Ti: number, Tj: number, z = DAMPING): number {
  const b = Math.min(Ti, Tj) / Math.max(Ti, Tj);
  return (8 * z * z * (1 + b) * b ** 1.5) / ((1 - b * b) ** 2 + 4 * z * z * b * (1 + b) ** 2);
}

/** `sd`: the design spectrum, as a part of g, at a period; `statics`: the simple method's base shear each way, kN */
export function modalSpectrum(model: BuildingModel, floors: FloorMass[], sd: (T: number) => number, statics: { x: number; y: number }, solver?: SpaceFrame): ModalResult | null {
  const moving = floors.filter((f) => f.w > 0 && model.diaphragms[f.storey]?.slaves.length), n = 3 * moving.length;
  if (!n) return null;
  const frame = solver ?? new SpaceFrame(model.nodes, model.members, model.diaphragms);
  const master = moving.map((f) => model.diaphragms[f.storey].master), DOF = [0, 1, 5];
  // each floor pushed by 1 kN along X, along Y, and turned by 1 kN·m
  const cases = Array.from({ length: n }, (_, k) => { const load = [0, 0, 0, 0, 0, 0]; load[DOF[k % 3]] = 1; return new Map([[master[Math.floor(k / 3)], load]]); });
  const solved = frame.solveNodal(cases), unit = solved.u;
  const mass = Array.from({ length: n }, (_, k) => { const f = moving[Math.floor(k / 3)]; return (f.w / G) * (k % 3 === 2 ? f.r * f.r : 1); });
  const flex = unit.map((_, r) => unit.map((u) => u[6 * master[Math.floor(r / 3)] + DOF[r % 3]]));
  const eig = symmetricEigen(flex.map((row, r) => row.map((_, c) => ((Math.sqrt(mass[r] * mass[c]) * (flex[r][c] + flex[c][r])) / 2)))).filter((e) => e.value > 0 && Number.isFinite(e.value));
  if (!eig.length) return null;
  const total = moving.reduce((s, f) => s + f.w / G, 0);
  const made = eig.map((e) => {
    // a unit vector of the scaled matrix is a shape of unit modal mass
    const phi = e.vector.map((v, k) => v / Math.sqrt(mass[k])), part = [0, 1].map((d) => phi.reduce((s, v, k) => s + (k % 3 === d ? mass[k] * v : 0), 0));
    return { T: 2 * Math.PI * Math.sqrt(e.value), phi, part };
  });
  const modes: Mode[] = made.map((m) => ({ T: m.T, mx: m.part[0] ** 2 / total, my: m.part[1] ** 2 / total, shape: moving.map((_, k) => [m.phi[3 * k], m.phi[3 * k + 1], m.phi[3 * k + 2]]) }));
  let needed = modes.length, sx = 0, sy = 0;
  for (let k = 0; k < modes.length; k++) { sx += modes[k].mx; sy += modes[k].my; if (sx >= MASS_TAKEN && sy >= MASS_TAKEN) { needed = k + 1; break; } }
  /** each mode's forces on the floors, kN and kN·m */
  const forces = [0, 1].map((d) => made.map((m) => m.phi.map((v, k) => m.part[d] * sd(m.T) * G * mass[k] * v)));
  const rho = made.map((a) => made.map((b) => cqcFactor(a.T, b.T)));
  const cqc = (v: number[]) => Math.sqrt(Math.max(0, v.reduce((s, a, i) => s + v.reduce((q, b, j) => q + rho[i][j] * a * b, 0), 0)));
  const shearOf = (d: number, from: number) => cqc(forces[d].map((f) => f.reduce((s, v, k) => s + (k % 3 === d && Math.floor(k / 3) >= from ? v : 0), 0)));
  const base = { x: shearOf(0, 0), y: shearOf(1, 0) };
  const up = (b: number, v: number) => (b > 0 ? Math.max(1, (LEAST_OF_STATIC * v) / b) : 1), scale = { x: up(base.x, statics.x), y: up(base.y, statics.y) };
  const k0 = (dir: "x" | "y") => (dir === "x" ? 0 : 1);
  // the combination written once for the floors' forces: a response r to the unit cases is √(rᵀ·Q·r)
  const quad = [0, 1].map((d) => { const f = forces[d], half = rho.map((row) => unit.map((_, k) => row.reduce((s, p, j) => s + p * f[j][k], 0))); const q = new Float64Array(n * n); for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { let s = 0; for (let i = 0; i < f.length; i++) s += f[i][a] * half[i][b]; q[a * n + b] = s; } return q; });
  /** a response read off the unit cases, combined over the modes */
  const respond = (dir: "x" | "y", r: ArrayLike<number>, at = 0) => {
    const q = quad[k0(dir)];
    let s = 0;
    for (let a = 0; a < n; a++) { let t = (q[a * n + a] * r[at + a]) / 2; for (let b = a + 1, k = a * n + b; b < n; b++, k++) t += q[k] * r[at + b]; s += 2 * r[at + a] * t; } // (Q is symmetric)
    return scale[dir] * Math.sqrt(Math.max(0, s));
  };
  const twelve = new Float64Array(12 * n);
  let held = -1; // the member those figures are of
  const storeyShears = (dir: "x" | "y") => moving.map((_, k) => scale[dir] * shearOf(k0(dir), k));
  const drifts = (dir: "x" | "y") => moving.map((f) => { const d = k0(dir), up1 = model.diaphragms[f.storey].master, low = f.storey > 0 ? model.diaphragms[f.storey - 1] : null; return respond(dir, unit.map((u) => u[6 * up1 + d] - (low?.slaves.length ? u[6 * low.master + d] : 0))) / model.storeys[f.storey].height; });
  return {
    modes, needed, base, scale, shears: { x: storeyShears("x"), y: storeyShears("y") }, drift: { x: drifts("x"), y: drifts("y") },
    ends: (member, dir) => { if (held !== member) { solved.ends(member, twelve); held = member; } const at = (from: number) => [0, 1, 2, 3, 4, 5].map((d) => respond(dir, twelve, (from + d) * n)); return { i: at(0), j: at(6) }; },
  };
}

/** what a building outside the simple method's limits is analysed with (buildModel) */
export interface DynamicAsked { floors: FloorMass[]; sd: (T: number) => number; statics: { x: number; y: number } }
/** what came of it: the periods, the modes the code asks for, the base shears, and each storey's drift by its index */
export interface DynamicFound { periods: number[]; needed: number; base: { x: number; y: number }; scale: { x: number; y: number }; drift: { x: Map<number, number>; y: Map<number, number> } }

/** The simple method's member forces raised to the modes' where those are greater, signs kept. */
export function dynamicEnds(model: BuildingModel, asked: DynamicAsked, solver: SpaceFrame, simple: { x: Ends3[]; y: Ends3[] }): { found: DynamicFound; ends: { x: Ends3[]; y: Ends3[] } } | null {
  const r = modalSpectrum(model, asked.floors, asked.sd, asked.statics, solver);
  if (!r) return null;
  const more = (dir: "x" | "y", k: number) => {
    const e = simple[dir][k], m = r.ends(k, dir), up = (v: number, by: number) => (Math.abs(v) >= by ? v : (v < 0 ? -1 : 1) * by);
    return { ...e, i: e.i.map((v, d) => up(v, m.i[d])) as Ends3["i"], j: e.j.map((v, d) => up(v, m.j[d])) as Ends3["j"] };
  };
  const ends = { x: [] as Ends3[], y: [] as Ends3[] };
  simple.x.forEach((_, k) => { ends.x.push(more("x", k)); ends.y.push(more("y", k)); });
  const moving = asked.floors.filter((f) => f.w > 0 && model.diaphragms[f.storey]?.slaves.length), by = (v: number[]) => new Map(moving.map((f, k) => [f.storey, v[k]]));
  return { found: { periods: r.modes.map((m) => m.T), needed: r.needed, base: r.base, scale: r.scale, drift: { x: by(r.drift.x), y: by(r.drift.y) } }, ends };
}
