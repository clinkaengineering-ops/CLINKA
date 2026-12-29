// Plane frame analysis by the stiffness method (matrix displacement method):
// prismatic members with axial and bending stiffness, uniform loads on
// members, any node restrained in any direction. Exact for linear elastic
// frames — the same method frame programs use, on one plane frame at a time.
//
// Units: kN and m. Global axes: x to the right, y up. A member's local x runs
// from node i to node j; a uniform load `w` (kN/m) acts in the member's local
// −y (downward on a beam drawn left to right).

export interface FrameNode {
  x: number;
  y: number;
  /** restrained directions: horizontal, vertical, rotation */
  fix?: [boolean, boolean, boolean];
  /** vertical spring support, kN/m (a beam resting on a flexible girder) */
  spring?: number;
}

export interface FrameMember {
  i: number;
  j: number;
  /** bending stiffness E·I, kN·m² */
  EI: number;
  /** axial stiffness E·A, kN */
  EA: number;
  /** uniform load in local −y, kN/m */
  w?: number;
  /** point loads in local −y: P (kN) at a (m) from node i */
  points?: { a: number; P: number }[];
}

/** End forces on a member in its local axes (counter-clockwise moments +). */
export interface MemberEnds {
  Ni: number;
  Vi: number;
  Mi: number;
  Nj: number;
  Vj: number;
  Mj: number;
  L: number;
  w: number;
  points: { a: number; P: number }[];
}

export interface FrameResult {
  /** node displacements [u, v, θ] (m, m, rad) */
  disp: [number, number, number][];
  members: MemberEnds[];
}

export class FrameError extends Error {}

function geometry(nodes: FrameNode[], m: FrameMember) {
  const a = nodes[m.i], b = nodes[m.j];
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-9) throw new FrameError("zero-length member");
  return { L, c: dx / L, s: dy / L };
}

function localStiffness(EA: number, EI: number, L: number): number[][] {
  const a = EA / L, b = (12 * EI) / L ** 3, c = (6 * EI) / L ** 2, d = (4 * EI) / L, e = (2 * EI) / L;
  return [
    [a, 0, 0, -a, 0, 0],
    [0, b, c, 0, -b, c],
    [0, c, d, 0, -c, e],
    [-a, 0, 0, a, 0, 0],
    [0, -b, -c, 0, b, -c],
    [0, c, e, 0, -c, d],
  ];
}

/** Local end forces of a fixed-ended member under its uniform and point loads (on the member). */
const fixedEnd = (w: number, L: number, points: { a: number; P: number }[] = []) => {
  const f = [0, (w * L) / 2, (w * L * L) / 12, 0, (w * L) / 2, (-w * L * L) / 12];
  for (const { a, P } of points) {
    const b = L - a;
    f[1] += (P * b * b * (3 * a + b)) / L ** 3;
    f[2] += (P * a * b * b) / (L * L);
    f[4] += (P * a * a * (a + 3 * b)) / L ** 3;
    f[5] -= (P * a * a * b) / (L * L);
  }
  return f;
};

/** global → local: local = T · global */
function transform(c: number, s: number): number[][] {
  const T = Array.from({ length: 6 }, () => new Array(6).fill(0));
  for (const o of [0, 3]) {
    T[o][o] = c;
    T[o][o + 1] = s;
    T[o + 1][o] = -s;
    T[o + 1][o + 1] = c;
    T[o + 2][o + 2] = 1;
  }
  return T;
}

// (plain loops: a building's design solves tens of thousands of these; the sums run in the order they always did, so no
// figure changes by a bit)
function mul(A: number[][], B: number[][]): number[][] {
  const n = B[0].length, m = B.length, out: number[][] = new Array(A.length);
  for (let i = 0; i < A.length; i++) {
    const r = A[i], o: number[] = new Array(n);
    for (let j = 0; j < n; j++) { let s = 0; for (let k = 0; k < m; k++) s += r[k] * B[k][j]; o[j] = s; }
    out[i] = o;
  }
  return out;
}
function mulVec(A: number[][], v: number[]): number[] {
  const out: number[] = new Array(A.length);
  for (let i = 0; i < A.length; i++) { const r = A[i]; let s = 0; for (let k = 0; k < r.length; k++) s += r[k] * v[k]; out[i] = s; }
  return out;
}
const tr = (A: number[][]) => A[0].map((_, j) => A.map((r) => r[j]));

/** Solves A·x = b in place (Gaussian elimination, partial pivoting). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let r = k + 1; r < n; r++) if (Math.abs(A[r][k]) > Math.abs(A[p][k])) p = r;
    if (Math.abs(A[p][k]) < 1e-12) throw new FrameError("unstable frame (mechanism)");
    if (p !== k) {
      [A[p], A[k]] = [A[k], A[p]];
      [b[p], b[k]] = [b[k], b[p]];
    }
    const top = A[k];
    for (let r = k + 1; r < n; r++) {
      const row = A[r], f = row[k] / top[k];
      if (f === 0) continue;
      for (let c = k; c < n; c++) row[c] -= f * top[c];
      b[r] -= f * b[k];
    }
  }
  const x = new Array(n).fill(0);
  for (let k = n - 1; k >= 0; k--) {
    let s = b[k];
    for (let c = k + 1; c < n; c++) s -= A[k][c] * x[c];
    x[k] = s / A[k][k];
  }
  return x;
}

export function analyzeFrame(nodes: FrameNode[], members: FrameMember[]): FrameResult {
  const n = nodes.length * 3;
  const K = Array.from({ length: n }, () => new Array(n).fill(0));
  const F = new Array(n).fill(0);
  const cache = members.map((m) => {
    const g = geometry(nodes, m);
    const T = transform(g.c, g.s);
    const k = localStiffness(m.EA, m.EI, g.L);
    const kg = mul(mul(tr(T), k), T);
    const fe = fixedEnd(m.w ?? 0, g.L, m.points);
    const feGlobal = mulVec(tr(T), fe);
    const dofs = [3 * m.i, 3 * m.i + 1, 3 * m.i + 2, 3 * m.j, 3 * m.j + 1, 3 * m.j + 2];
    for (let a = 0; a < 6; a++) {
      F[dofs[a]] -= feGlobal[a]; // equivalent nodal loads
      for (let b = 0; b < 6; b++) K[dofs[a]][dofs[b]] += kg[a][b];
    }
    return { g, T, k, fe, dofs };
  });
  nodes.forEach((nd, i) => {
    if (nd.spring) K[3 * i + 1][3 * i + 1] += nd.spring;
  });
  const free: number[] = [];
  nodes.forEach((nd, i) => {
    for (let d = 0; d < 3; d++) if (!nd.fix?.[d]) free.push(3 * i + d);
  });
  const Kff = free.map((r) => free.map((c) => K[r][c]));
  const Ff = free.map((r) => F[r]);
  const uf = free.length ? solve(Kff, Ff) : [];
  const u = new Array(n).fill(0);
  free.forEach((d, k) => (u[d] = uf[k]));
  const disp = nodes.map((_, i) => [u[3 * i], u[3 * i + 1], u[3 * i + 2]] as [number, number, number]);
  const res = members.map((m, idx) => {
    const { g, T, k, fe, dofs } = cache[idx];
    const dl = mulVec(T, dofs.map((d) => u[d]));
    const f = mulVec(k, dl).map((v, a) => v + fe[a]);
    return { Ni: f[0], Vi: f[1], Mi: f[2], Nj: f[3], Vj: f[4], Mj: f[5], L: g.L, w: m.w ?? 0, points: m.points ?? [] };
  });
  return { disp, members: res };
}

/** Bending moment along a member, sagging (tension at local −y side… bottom of a beam) positive. */
export const momentAt = (e: MemberEnds, x: number) =>
  -e.Mi + e.Vi * x - (e.w * x * x) / 2 - e.points.reduce((s, p) => s + (x > p.a ? p.P * (x - p.a) : 0), 0);

/** Largest sagging moment along the member (kN·m, ≥ 0 when there is any). */
export function maxSagging(e: MemberEnds): number {
  // the maximum is at an end, under a point load, or where the shear is zero between loads
  const xs = [0, e.L, ...e.points.map((p) => p.a)];
  if (e.w > 1e-12) {
    const cuts = [0, ...e.points.map((p) => p.a).sort((a, b) => a - b), e.L];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const before = e.points.filter((p) => p.a <= cuts[k]).reduce((s, p) => s + p.P, 0);
      const x = (e.Vi - before) / e.w;
      if (x > cuts[k] && x < cuts[k + 1]) xs.push(x);
    }
  }
  return Math.max(...xs.map((x) => momentAt(e, x)));
}

/** Vertical reaction a spring / support takes at a node, from the member ends meeting there (kN, + upward on the frame). */
export function nodeReaction(r: FrameResult, members: FrameMember[], node: number): number {
  let s = 0;
  members.forEach((m, k) => {
    const e = r.members[k];
    if (m.i === node) s += e.Vi;
    if (m.j === node) s += e.Vj;
  });
  return s;
}

/** Hogging (top tension) moments at the two ends of a beam, kN·m (≥ 0 when hogging). */
export const endHogging = (e: MemberEnds) => ({ i: -momentAt(e, 0), j: -momentAt(e, e.L) });
