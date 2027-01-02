// Space frame analysis by the stiffness method — the same linear elastic
// method as ETABS / SAP2000 frame objects: every node has six degrees of
// freedom (three displacements, three rotations), every member axial,
// bending about both axes and torsion stiffness (Euler–Bernoulli, prismatic).
// The global stiffness matrix is solved by a skyline (profile) LDLᵀ
// factorisation, so a building of a few thousand degrees of freedom solves in
// a fraction of a second in the browser.
//
// Units: kN and m. Global axes: X, Y horizontal, Z up.
// Member local axes (the convention the export files use too):
//  • x from node i to node j;
//  • a member that is not vertical: y up in the vertical plane through the
//    member, z = x × y (horizontal) — gravity bends it about z;
//  • a vertical member: y = global X, z = global Y.
// Iz is the second moment for bending in the local x–y plane (about z), Iy in
// the x–z plane (about y).

export interface Node3 {
  x: number;
  y: number;
  z: number;
  /** restrained: UX UY UZ RX RY RZ */
  fix?: [boolean, boolean, boolean, boolean, boolean, boolean];
}

export interface Member3 {
  i: number;
  j: number;
  E: number; // kN/m²
  G: number; // kN/m²
  A: number; // m²
  Iy: number; // m⁴ (bending in the local x–z plane)
  Iz: number; // m⁴ (bending in the local x–y plane)
  J: number; // m⁴ torsion constant
  /** shear area, m² (5/6 of a rectangle): the member also deforms in shear, as ETABS and SAP2000 take it; without it, bending only */
  As?: number;
  /** uniform load along global −Z (gravity), kN/m of member length */
  wz?: number;
  /** a vertical member turned about its own axis, radians: its local y is then X turned by this angle (a column drawn at an angle) */
  roll?: number;
}

/** a linearly varying gravity load (global −Z) from a to b metres along the member, kN/m */
export interface Strip {
  a: number;
  b: number;
  wa: number;
  wb: number;
  /** it stands on the member itself (its own weight, a wall, a balcony): not a panel's load */
  direct?: boolean;
  /** the live load of one bay: which of the sixteen groups of bays it is in (livePatterns.ts) */
  bay?: number;
}

/** member end forces in local axes, acting ON the member: N, Vy, Vz, T, My, Mz at i and j */
export interface Ends3 {
  i: [number, number, number, number, number, number];
  j: [number, number, number, number, number, number];
  L: number;
  /** load along local y (kN/m, linear pieces): what the moments along the member come from */
  qy: Strip[];
}

export interface Frame3Result {
  disp: number[][]; // per node, 6 values
  ends: Ends3[];
  reactions: number[][]; // per node, 6 values (zero where free)
}

export class Frame3Error extends Error {}

type V3 = [number, number, number];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** direction cosines: rows are the local x, y, z axes in global coordinates */
export function localAxes(a: Node3, b: Node3, roll = 0): { L: number; R: [V3, V3, V3] } {
  const d: V3 = [b.x - a.x, b.y - a.y, b.z - a.z];
  const L = Math.hypot(d[0], d[1], d[2]);
  if (L < 1e-9) throw new Frame3Error("zero-length member");
  const x = norm(d);
  const vertical = Math.abs(x[2]) > 1 - 1e-9;
  let y: V3, z: V3;
  if (vertical) {
    y = roll ? [Math.cos(roll), Math.sin(roll), 0] : [1, 0, 0];
    z = cross(x, y);
  } else {
    const up: V3 = [0, 0, 1];
    const dot = up[0] * x[0] + up[1] * x[1] + up[2] * x[2];
    y = norm([up[0] - dot * x[0], up[1] - dot * x[1], up[2] - dot * x[2]]);
    z = cross(x, y);
  }
  return { L, R: [x, y, z] };
}

/** 12 E I / (G As L²): how much of a member's sideways flexibility is shear (0 when it has no shear area) */
const shearShare = (m: Member3, I: number, L: number) => (m.As ? (12 * m.E * I) / (m.G * m.As * L * L) : 0);

/** 12 × 12 local stiffness of a prismatic member (Timoshenko's, when it has a shear area) */
function localK(m: Member3, L: number): number[][] {
  const k = Array.from({ length: 12 }, () => new Array<number>(12).fill(0));
  const EA = (m.E * m.A) / L, GJ = (m.G * m.J) / L;
  const bend = (I: number) => {
    const p = shearShare(m, I, L), EI = (m.E * I) / (1 + p);
    return [(12 * EI) / L ** 3, (6 * EI) / L ** 2, ((4 + p) * EI) / L, ((2 - p) * EI) / L];
  };
  const [z12, z6, z4, z2] = bend(m.Iz), [y12, y6, y4, y2] = bend(m.Iy);
  const set = (r: number, c: number, v: number) => {
    k[r][c] = v;
    k[c][r] = v;
  };
  set(0, 0, EA); set(6, 6, EA); set(0, 6, -EA);
  set(3, 3, GJ); set(9, 9, GJ); set(3, 9, -GJ);
  // bending in x–y (v, θz): dofs 1, 5, 7, 11
  set(1, 1, z12); set(7, 7, z12); set(1, 7, -z12);
  set(1, 5, z6); set(1, 11, z6); set(5, 7, -z6); set(7, 11, -z6);
  set(5, 5, z4); set(11, 11, z4); set(5, 11, z2);
  // bending in x–z (w, θy): dofs 2, 4, 8, 10 (signs follow the right-hand rule)
  set(2, 2, y12); set(8, 8, y12); set(2, 8, -y12);
  set(2, 4, -y6); set(2, 10, -y6); set(4, 8, y6); set(8, 10, y6);
  set(4, 4, y4); set(10, 10, y4); set(4, 10, y2);
  return k;
}

const GX = [-0.9061798459386640, -0.5384693101056831, 0, 0.5384693101056831, 0.9061798459386640];
const GW = [0.2369268850561891, 0.4786286704993665, 0.5688888888888889, 0.4786286704993665, 0.2369268850561891];
/** ∫ q(x) g(x) dx over the strips, q linear on each */
function integrate(strips: Strip[], g: (x: number) => number) {
  let s = 0;
  for (const t of strips) {
    const h = (t.b - t.a) / 2, m = (t.a + t.b) / 2;
    if (h <= 0) continue;
    for (let k = 0; k < 5; k++) {
      const x = m + h * GX[k];
      const q = t.wa + ((t.wb - t.wa) * (x - t.a)) / (t.b - t.a);
      s += GW[k] * h * q * g(x);
    }
  }
  return s;
}

/** fixed-end forces (on the member, local) of strip loads along local x, y, z (kN/m, + along the axes) */
function fixedEndStrips(sx: Strip[], sy: Strip[], sz: Strip[], L: number, pz = 0, py = 0): number[] {
  const f = new Array<number>(12).fill(0);
  // the member's own shapes, with its shear share p (pz bending in x–y, py in x–z)
  const shapes = (p: number) => ({
    vi: (x: number) => (((L - x) ** 2 * (L + 2 * x)) / L ** 3 + (p * (L - x)) / L) / (1 + p),
    vj: (x: number) => ((x * x * (3 * L - 2 * x)) / L ** 3 + (p * x) / L) / (1 + p),
    mi: (x: number) => ((x * (L - x) ** 2) / (L * L) + (p * x * (L - x)) / (2 * L)) / (1 + p),
    mj: (x: number) => ((x * x * (L - x)) / (L * L) + (p * x * (L - x)) / (2 * L)) / (1 + p),
  });
  const y = shapes(pz), z = shapes(py);
  f[0] = -integrate(sx, (x) => (L - x) / L);
  f[6] = -integrate(sx, (x) => x / L);
  f[1] = -integrate(sy, y.vi);
  f[7] = -integrate(sy, y.vj);
  f[5] = -integrate(sy, y.mi);
  f[11] = integrate(sy, y.mj);
  f[2] = -integrate(sz, z.vi);
  f[8] = -integrate(sz, z.vj);
  f[4] = integrate(sz, z.mi);
  f[10] = -integrate(sz, z.mj);
  return f;
}

/** fixed-end forces (on the member, local) of uniform loads qy, qz (kN/m, + along the local axes) */
export function fixedEnd(qy: number, qz: number, L: number): number[] {
  const f = new Array<number>(12).fill(0);
  // reactions oppose the load: a load +qy needs end shears −qy L/2
  f[1] = (-qy * L) / 2;
  f[7] = (-qy * L) / 2;
  f[5] = (-qy * L * L) / 12;
  f[11] = (qy * L * L) / 12;
  f[2] = (-qz * L) / 2;
  f[8] = (-qz * L) / 2;
  f[4] = (qz * L * L) / 12;
  f[10] = (-qz * L * L) / 12;
  return f;
}

/** global → local for 12 dofs: v_local = T v_global */
const toLocal = (R: [V3, V3, V3], v: number[]) => {
  const out = new Array<number>(12).fill(0);
  for (let b = 0; b < 4; b++)
    for (let r = 0; r < 3; r++) out[3 * b + r] = R[r][0] * v[3 * b] + R[r][1] * v[3 * b + 1] + R[r][2] * v[3 * b + 2];
  return out;
};
const toGlobal = (R: [V3, V3, V3], v: number[]) => {
  const out = new Array<number>(12).fill(0);
  for (let b = 0; b < 4; b++)
    for (let c = 0; c < 3; c++) out[3 * b + c] = R[0][c] * v[3 * b] + R[1][c] * v[3 * b + 1] + R[2][c] * v[3 * b + 2];
  return out;
};

/** Kg = Tᵀ k T, done block by block */
function globalK(R: [V3, V3, V3], k: number[][]): number[][] {
  const kg = Array.from({ length: 12 }, () => new Array<number>(12).fill(0));
  // k T : each 3×3 block times R
  const kt = k.map((row) => {
    const out = new Array<number>(12).fill(0);
    for (let b = 0; b < 4; b++)
      for (let c = 0; c < 3; c++) out[3 * b + c] = row[3 * b] * R[0][c] + row[3 * b + 1] * R[1][c] + row[3 * b + 2] * R[2][c];
    return out;
  });
  for (let b = 0; b < 4; b++)
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 12; c++) kg[3 * b + r][c] = R[0][r] * kt[3 * b][c] + R[1][r] * kt[3 * b + 1][c] + R[2][r] * kt[3 * b + 2][c];
  return kg;
}

/** Σ a[k]·b[m] over `len` terms, four running sums at once: each addition need not wait for the one before it */
function dot(a: Float64Array, k: number, b: Float64Array, m: number, len: number): number {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  const end = k + len, four = end - 3;
  for (; k < four; k += 4, m += 4) { s0 += a[k] * b[m]; s1 += a[k + 1] * b[m + 1]; s2 += a[k + 2] * b[m + 2]; s3 += a[k + 3] * b[m + 3]; }
  for (; k < end; k++, m++) s0 += a[k] * b[m];
  return s0 + s1 + (s2 + s3);
}

/**
 * Skyline symmetric matrix: column j holds rows first[j] … j. Factorised in
 * place to L D Lᵀ (Crout), then solved for any number of load vectors.
 */
class Skyline {
  first: Int32Array;
  ptr: Int32Array; // start of column j in `a`; a[ptr[j] + (i − first[j])] = K[i][j]
  a: Float64Array;
  constructor(public n: number, first: Int32Array) {
    this.first = first;
    this.ptr = new Int32Array(n + 1);
    for (let j = 0; j < n; j++) this.ptr[j + 1] = this.ptr[j] + (j - first[j] + 1);
    this.a = new Float64Array(this.ptr[n]);
  }
  add(i: number, j: number, v: number) {
    if (i > j) [i, j] = [j, i];
    this.a[this.ptr[j] + (i - this.first[j])] += v;
  }
  get(i: number, j: number) {
    if (i > j) [i, j] = [j, i];
    return i < this.first[j] ? 0 : this.a[this.ptr[j] + (i - this.first[j])];
  }
  /**
   * @param scale the stiffness scale of the structure itself (its largest
   * diagonal term before any penalty terms): a pivot below 1e-10 of it is a
   * mechanism. Measured against the penalised matrix instead, the diaphragm's
   * stiff terms would make a sound but flexible joint look like a mechanism.
   */
  factor(scale?: number) {
    const { n, first, ptr, a } = this;
    const tol = 1e-10 * (scale ?? Array.from({ length: n }, (_, j) => Math.abs(a[ptr[j] + (j - first[j])])).reduce((m, v) => Math.max(m, v), 0));
    for (let j = 0; j < n; j++) {
      const fj = first[j], pj = ptr[j];
      // off-diagonal terms of column j: g_ij = K_ij − Σ L_ki g_kj
      for (let i = fj + 1; i < j; i++) {
        const fi = first[i], pi = ptr[i];
        const lo = Math.max(fi, fj);
        if (lo < i) a[pj + (i - fj)] -= dot(a, pi + (lo - fi), a, pj + (lo - fj), i - lo);
      }
      // L_ij = g_ij / d_i ; d_j = K_jj − Σ L_ij g_ij
      let d = a[pj + (j - fj)];
      for (let i = fj; i < j; i++) {
        const g = a[pj + (i - fj)];
        const l = g / a[ptr[i] + (i - first[i])];
        d -= l * g;
        a[pj + (i - fj)] = l;
      }
      if (!(d > tol)) throw new Frame3Error("unstable structure (mechanism) at degree of freedom " + j);
      a[pj + (j - fj)] = d;
    }
  }
  solve(b: Float64Array): Float64Array {
    const { n, first, ptr, a } = this;
    const x = Float64Array.from(b);
    for (let j = 0; j < n; j++) {
      const fj = first[j];
      x[j] -= dot(a, ptr[j], x, fj, j - fj);
    }
    for (let j = 0; j < n; j++) x[j] /= a[ptr[j] + (j - first[j])];
    for (let j = n - 1; j >= 0; j--) {
      const fj = first[j], pj = ptr[j];
      const xj = x[j];
      for (let i = fj; i < j; i++) x[i] -= a[pj + (i - fj)] * xj;
    }
    return x;
  }
}

/** one load case: nodal loads (FX FY FZ MX MY MZ per node) and member loads replace the members' own wz */
export interface LoadCase3 {
  nodal?: Map<number, number[]>;
  /** gravity strips per member index (global −Z); a member listed here ignores its own wz */
  strips?: Map<number, Strip[]>;
  /** uniform gravity load per member index, kN/m (global −Z) */
  wz?: Map<number, number>;
}

/**
 * A rigid floor diaphragm (as ETABS assigns to a slab): every slave node moves
 * with the master in plan — UX, UY and RZ — enforced by stiff penalty terms.
 * The master sits at the floor's centre of mass, free in UX, UY, RZ only.
 */
export interface Diaphragm {
  master: number;
  slaves: number[];
}

/** A prepared model: factorised once, solved for many load cases. */
export class SpaceFrame {
  private sky: Skyline;
  private dofOf: Int32Array; // global dof → equation number (−1 restrained)
  private geo: { L: number; R: [V3, V3, V3]; k: number[][] }[];
  constructor(public nodes: Node3[], public members: Member3[], public diaphragms: Diaphragm[] = []) {
    const n = nodes.length * 6;
    // The equations are numbered column line by column line — every node of one plan position, bottom to top,
    // then the next position along the building's longer side — and the diaphragms' masters last. A column
    // member then joins neighbouring equations and a beam joins nearby ones, so the matrix's profile is a
    // narrow band; numbered floor by floor (as the nodes are listed) every column member reached a whole
    // floor back, and a building of 300 columns took seven seconds an analysis. Only the solver's own
    // numbering changes: nodes, members and results keep their order.
    // A tower is the other way round: few columns and many floors, and floor by floor is the narrow band. Both are
    // numbered, and the one with less to eliminate is solved.
    const masters = new Set(diaphragms.map((d) => d.master));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const nd of nodes) { x0 = Math.min(x0, nd.x); x1 = Math.max(x1, nd.x); y0 = Math.min(y0, nd.y); y1 = Math.max(y1, nd.y); }
    const alongX = x1 - x0 >= y1 - y0;
    const key = (nd: Node3) => { const a = Math.round((alongX ? nd.x : nd.y) * 1000), b = Math.round((alongX ? nd.y : nd.x) * 1000); return [a, b, nd.z] as const; };
    const number = (order: number[]) => {
      const dofOf = new Int32Array(n).fill(-1);
      let eq = 0;
      for (const i of order) for (let d = 0; d < 6; d++) if (!nodes[i].fix?.[d]) dofOf[6 * i + d] = eq++;
      const first = Int32Array.from({ length: eq }, (_, j) => j);
      const reach = (at: number[]) => {
        const e = at.map((g) => dofOf[g]).filter((v) => v >= 0), lo = Math.min(...e);
        for (const v of e) if (lo < first[v]) first[v] = lo;
      };
      for (const m of members) reach([0, 1, 2, 3, 4, 5].flatMap((d) => [6 * m.i + d, 6 * m.j + d]));
      // the diaphragm constraints couple each slave's UX, UY, RZ with the master's
      for (const d of diaphragms) for (const s of d.slaves) reach([6 * s, 6 * s + 1, 6 * s + 5, 6 * d.master, 6 * d.master + 1, 6 * d.master + 5]);
      return { dofOf, first, eq, work: first.reduce((t, lo, j) => t + (j - lo) ** 2, 0) };
    };
    const sorted = (by: (p: number, q: number) => number) => number(nodes.map((_, i) => i).sort((p, q) => by(p, q) || p - q));
    const last = (p: number, q: number) => (masters.has(p) ? 1 : 0) - (masters.has(q) ? 1 : 0), keys = nodes.map(key);
    const byLine = sorted((p, q) => last(p, q) || keys[p][0] - keys[q][0] || keys[p][1] - keys[q][1] || keys[p][2] - keys[q][2]);
    const byFloor = sorted((p, q) => keys[p][2] - keys[q][2] || last(p, q) || keys[p][0] - keys[q][0] || keys[p][1] - keys[q][1]);
    const { dofOf, first, eq } = byFloor.work < byLine.work ? byFloor : byLine;
    this.dofOf = dofOf;
    const eqs = (m: Member3) => [...Array(6).keys()].map((d) => this.dofOf[6 * m.i + d]).concat([...Array(6).keys()].map((d) => this.dofOf[6 * m.j + d]));
    this.sky = new Skyline(eq, first);
    this.geo = members.map((m) => {
      const { L, R } = localAxes(nodes[m.i], nodes[m.j], m.roll ?? 0);
      const k = localK(m, L);
      const kg = globalK(R, k);
      const e = eqs(m);
      for (let r = 0; r < 12; r++) {
        if (e[r] < 0) continue;
        for (let c = r; c < 12; c++) if (e[c] >= 0) this.sky.add(e[r], e[c], kg[r][c]);
      }
      return { L, R, k };
    });
    // the structure's own stiffness scale, before the diaphragm's penalty terms
    let big = 0;
    for (let j = 0; j < eq; j++) big = Math.max(big, Math.abs(this.sky.get(j, j)));
    if (diaphragms.length) {
      const alpha = 1e5 * big;
      for (const d of diaphragms) {
        const m = nodes[d.master];
        for (const s of d.slaves) {
          const p = nodes[s];
          // u_s − u_m + θm (y_s − y_m) = 0 ; v_s − v_m − θm (x_s − x_m) = 0 ; θz_s − θz_m = 0
          const rows: [number, number][][] = [
            [[6 * s, 1], [6 * d.master, -1], [6 * d.master + 5, p.y - m.y]],
            [[6 * s + 1, 1], [6 * d.master + 1, -1], [6 * d.master + 5, -(p.x - m.x)]],
            [[6 * s + 5, 1], [6 * d.master + 5, -1]],
          ];
          for (const row of rows) {
            const terms = row.map(([g, v]) => [this.dofOf[g], v] as [number, number]).filter(([e]) => e >= 0);
            for (const [a, va] of terms) for (const [b, vb] of terms) if (a <= b) this.sky.add(a, b, alpha * va * vb);
          }
        }
      }
    }
    this.sky.factor(big);
  }

  /** a member's gravity strips (global −Z) as fixed-end forces in local axes */
  private memberLoad(idx: number, strips: Strip[]) {
    const { R, L } = this.geo[idx];
    // global load (0, 0, −w) per unit length → local components
    const along = (k: number) => strips.map((s) => ({ a: s.a, b: s.b, wa: -s.wa * R[k][2], wb: -s.wb * R[k][2] }));
    const sx = along(0), sy = along(1), sz = along(2);
    const m = this.members[idx];
    return { fe: fixedEndStrips(sx, sy, sz, L, shearShare(m, m.Iz, L), shearShare(m, m.Iy, L)), qy: sy };
  }

  /**
   * Many cases of loads at the nodes alone, members unloaded: each case's displacements (6 per node), and a member's end
   * forces in all of them at once — 12 rows (i, then j, local) of one figure a case. For sums over cases (modal.ts).
   */
  solveNodal(cases: Map<number, number[]>[]): { u: Float64Array[]; ends: (member: number, into: Float64Array) => void } {
    const size = this.nodes.length * 6, n = cases.length;
    const u = cases.map((c) => {
      const b = new Float64Array(this.sky.n), out = new Float64Array(size);
      c.forEach((v, i) => v.forEach((x, d) => { const e = this.dofOf[6 * i + d]; if (e >= 0) b[e] += x; }));
      const x = this.sky.solve(b);
      for (let g = 0; g < size; g++) { const e = this.dofOf[g]; if (e >= 0) out[g] = x[e]; }
      return out;
    });
    const local = new Float64Array(12);
    return {
      u,
      ends: (idx, into) => {
        const { R, k } = this.geo[idx], m = this.members[idx], at = [6 * m.i, 6 * m.i + 3, 6 * m.j, 6 * m.j + 3];
        for (let c = 0; c < n; c++) {
          const v = u[c];
          for (let t = 0; t < 4; t++) for (let r = 0; r < 3; r++) local[3 * t + r] = R[r][0] * v[at[t]] + R[r][1] * v[at[t] + 1] + R[r][2] * v[at[t] + 2];
          for (let r = 0; r < 12; r++) { const row = k[r]; let s = 0; for (let q = 0; q < 12; q++) s += row[q] * local[q]; into[r * n + c] = s; }
        }
      },
    };
  }

  solve(lc: LoadCase3 = {}): Frame3Result {
    const { nodes, members } = this;
    const F = new Float64Array(nodes.length * 6);
    lc.nodal?.forEach((v, i) => v.forEach((x, d) => (F[6 * i + d] += x)));
    const fes = members.map((m, idx) => {
      const L = this.geo[idx].L;
      const w = lc.wz?.get(idx) ?? m.wz ?? 0;
      const strips = lc.strips?.get(idx) ?? (w ? [{ a: 0, b: L, wa: w, wb: w }] : []);
      const ld = this.memberLoad(idx, strips);
      const g = toGlobal(this.geo[idx].R, ld.fe);
      for (let d = 0; d < 6; d++) {
        F[6 * m.i + d] -= g[d];
        F[6 * m.j + d] -= g[6 + d];
      }
      return ld;
    });
    const b = new Float64Array(this.sky.n);
    this.dofOf.forEach((e, g) => {
      if (e >= 0) b[e] = F[g];
    });
    const x = this.sky.solve(b);
    const u = new Float64Array(nodes.length * 6);
    this.dofOf.forEach((e, g) => {
      if (e >= 0) u[g] = x[e];
    });
    const reactions = nodes.map(() => new Array<number>(6).fill(0));
    const ends = members.map((m, idx) => {
      const { R, k, L } = this.geo[idx];
      const ug = [...Array(6).keys()].map((d) => u[6 * m.i + d]).concat([...Array(6).keys()].map((d) => u[6 * m.j + d]));
      const ul = toLocal(R, ug);
      const f = k.map((row, r) => row.reduce((s, v, c) => s + v * ul[c], 0) + fes[idx].fe[r]);
      // end forces in global, collected at restrained nodes as reactions
      const fg = toGlobal(R, f);
      for (let d = 0; d < 6; d++) {
        if (nodes[m.i].fix?.[d]) reactions[m.i][d] += fg[d];
        if (nodes[m.j].fix?.[d]) reactions[m.j][d] += fg[6 + d];
      }
      return { i: f.slice(0, 6) as Ends3["i"], j: f.slice(6) as Ends3["j"], L, qy: fes[idx].qy };
    });
    // a load applied straight to a restrained node goes to its support
    lc.nodal?.forEach((v, i) => v.forEach((x, d) => {
      if (nodes[i].fix?.[d]) reactions[i][d] -= x;
    }));
    const disp = nodes.map((_, i) => Array.from(u.slice(6 * i, 6 * i + 6)));
    return { disp, ends, reactions };
  }
}

export function analyzeSpaceFrame(nodes: Node3[], members: Member3[], lc: LoadCase3 = {}, diaphragms: Diaphragm[] = []): Frame3Result {
  return new SpaceFrame(nodes, members, diaphragms).solve(lc);
}

/**
 * Bending moment Mz along a member at x from node i, beam sign convention:
 * sagging (tension on the local −y side, the bottom of a beam) positive.
 */
export function momentZAt(e: Ends3, x: number) {
  // ∫0^x qy(s) (x − s) ds, exact for linear pieces
  let load = 0;
  for (const t of e.qy) {
    const b = Math.min(t.b, x);
    if (b <= t.a) continue;
    const k = (t.wb - t.wa) / Math.max(1e-12, t.b - t.a);
    const u = b - t.a, d = x - t.a; // with s' = s − a: ∫0^u (wa + k s')(d − s') ds'
    load += t.wa * (d * u - (u * u) / 2) + k * ((d * u * u) / 2 - (u * u * u) / 3);
  }
  return -e.i[5] + e.i[1] * x + load;
}

const SCAN = 200;
let scanX = new Float64Array(1024), scanLoad = new Float64Array(1024);
/**
 * Largest sagging Mz along the member (scanned finely, plus the strip ends). A third of a building's design was spent
 * here, so the points are taken strip by strip and not point by point: the same sums in the same order as momentZAt,
 * to the last bit (frame3d.test.ts).
 */
export function maxSaggingZ(e: Ends3): number {
  const L = e.L, n = 1 + 1 + 2 * e.qy.length + SCAN - 1;
  if (n > scanX.length) { scanX = new Float64Array(2 * n); scanLoad = new Float64Array(2 * n); }
  const xs = scanX, load = scanLoad, own = n - (SCAN - 1); // the ends of the member and of its strips, then the even points
  let c = 0;
  xs[c++] = 0; xs[c++] = L;
  for (const t of e.qy) { xs[c++] = t.a; xs[c++] = t.b; }
  for (let k = 1; k < SCAN; k++) xs[c++] = (k * L) / SCAN;
  load.fill(0, 0, n);
  for (const { a, b, wa, wb } of e.qy) {
    const k = (wb - wa) / Math.max(1e-12, b - a);
    // (the even points before the strip carry none of it)
    const skip = L > 0 && a > 0 ? Math.min(SCAN - 1, Math.max(0, Math.floor((a / L) * SCAN) - 1)) : 0;
    for (let q = 0; q < n; q++) {
      if (q === own) q += skip;
      if (q >= n) break;
      const x = xs[q], end = b < x ? b : x;
      if (end <= a) continue;
      const u = end - a, d = x - a;
      load[q] += wa * (d * u - (u * u) / 2) + k * ((d * u * u) / 2 - (u * u * u) / 3);
    }
  }
  const m0 = -e.i[5], v0 = e.i[1];
  let best = -Infinity, at = 0;
  for (let q = 0; q < n; q++) {
    const m = m0 + v0 * xs[q] + load[q];
    if (m !== m) return NaN; // (a force that is not a number stays one: it is never "enough")
    if (m > best) { best = m; at = xs[q]; }
  }
  // refine around the best point
  for (let h = L / 400; h > 1e-6; h /= 2) {
    const before = at - h, after = at + h;
    if (before > 0 && before < L) { const m = momentZAt(e, before); if (m > best) { best = m; at = before; } }
    if (after > 0 && after < L) { const m = momentZAt(e, after); if (m > best) { best = m; at = after; } }
  }
  return best;
}

/** hogging (top tension) moments at the two ends, ≥ 0 when hogging */
export const hoggingZ = (e: Ends3) => ({ i: -momentZAt(e, 0), j: -momentZAt(e, e.L) });

/** rectangular section b (along local z) × h (along local y): A, Iz (bending in x–y), Iy, J (St Venant) */
export function rectSection(b: number, h: number) {
  const a = Math.max(b, h), c = Math.min(b, h);
  const J = a * c ** 3 * (1 / 3 - 0.21 * (c / a) * (1 - c ** 4 / (12 * a ** 4)));
  return { A: b * h, Iz: (b * h ** 3) / 12, Iy: (h * b ** 3) / 12, J };
}
