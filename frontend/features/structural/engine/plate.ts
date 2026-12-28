// Bending of a thin slab of any shape, by finite elements.
//
// The code coefficients the platform designs slabs with (Marcus) are for
// rectangles. A triangular bay, a trapezoid left by a sloped wall, an L-shaped
// panel or a panel with a shaft in it has no coefficient: its moments must come
// from the plate's own equation, D ∇⁴w = q, solved on the real outline.
//
// Element: the Morley triangle (L. S. D. Morley, 1968) — the simplest element
// that converges for thin plates. The deflection is a full quadratic over each
// triangle; its unknowns are the deflection at the three corners and the slope
// across each side at the side's middle. The curvature is then constant in the
// triangle, and by the divergence theorem it is exactly
//
//     κ = (1/A) Σ sides  L · sym( ∇w(mid-side) ⊗ n )
//     ∇w(mid-side) = (∂w/∂n) n + ((w_b − w_a)/L) s
//
// (n the side's outward normal, s its direction a→b): no shape functions to
// integrate, nothing to tune. Strain energy ½ A κᵀ D κ gives the stiffness.
//
// Supports: a side is free, simply supported (deflection held at its two ends —
// a beam or a wall under it) or fixed (its mid-side slope held too — the slab
// runs on past it). Results: deflection, the moments Mx, My, Mxy of every
// triangle, and the reaction at every held corner — which add up to the load,
// and are checked to (the caller is told the ratio).
//
// Units inside: kN and m. Sagging moments are positive.
//
// What this is not: it is linear elastic and uncracked; it does not model the
// beams' own deflection (a supported side does not move), and a column under
// the slab is a held point. For a slab on beams that is the usual design
// assumption; for a flat slab the platform uses the equivalent frame instead.
import type { Pt } from "./types";
import { polygonArea, triangulate, type Region } from "./polygon";

export interface PlateMesh {
  /** corners, mm (drawing coordinates) */
  nodes: Pt[];
  tris: [number, number, number][];
}

export type EdgeSupport = "free" | "simple" | "fixed";

export interface PlateInput {
  mesh: PlateMesh;
  /** thickness, mm */
  t: number;
  /** per triangle: its own thickness where the plate has more than one (drop panels, an edge beam's width), mm */
  ts?: ArrayLike<number>;
  /** modulus of elasticity, kN/m² */
  E: number;
  /** Poisson's ratio (0.2 for concrete) */
  nu: number;
  /** uniform load, kN/m² (downwards) */
  q: number;
  /** how a boundary side is held, from its two ends (mm) */
  support: (a: Pt, b: Pt) => EdgeSupport;
  /** points held against deflection (columns), mm */
  points?: Pt[];
  /** per corner: a spring under it, kN/m (soil), and a load on it, kN (downwards) */
  springs?: ArrayLike<number>;
  loads?: ArrayLike<number>;
  /**
   * columns built in one piece with the slab: the corners on each one's section, its centre (mm), what holds it
   * down (kN/m) and what it gives against turning with the slab along X and along Y (kN·m a radian)
   */
  feet?: { nodes: number[]; at: Pt; kz: number; kx: number; ky: number }[];
  /** beams in the slab's own plane: corners in a row along each, and its EI (kN·m²) from each to the next. They bend with it and do not twist */
  lines?: { nodes: number[]; ei: number[] }[];
  /** the springs push and never pull: where the slab lifts, it is free */
  pushOnly?: boolean;
}

export interface PlateResult {
  /** deflection at every corner, mm (downwards positive) */
  w: number[];
  wMax: number;
  /** per triangle: its centre (mm) and its moments, kN·m/m (sagging positive) */
  moments: { at: Pt; area: number; mx: number; my: number; mxy: number }[];
  /** per held corner: the upward force of the support, kN */
  reactions: { node: number; at: Pt; r: number }[];
  /** per foot: what the column takes, kN */
  columns?: number[];
  /**
   * per fixed boundary side: the moment across it, kN·m/m (hogging negative) — from the moment the support
   * itself gives the slab, which is the peak a constant-moment triangle beside the edge reads too low
   */
  edgeMoments: { a: Pt; b: Pt; m: number }[];
  /** total load on the slab, kN, and total of the reactions ÷ it (1 when in equilibrium) */
  load: number;
  equilibrium: number;
  dof: number;
}

/** A mesh of the region with sides no longer than `h` mm (or as fine as `maxTris` allows). */
export function meshRegion(region: Region | Pt[], h: number, maxTris = 1200): PlateMesh | null {
  const tri = triangulate(region);
  if (!tri.complete || !tri.triangles.length) return null;
  const nodes: Pt[] = [];
  const at = new Map<string, number>();
  const id = (p: Pt) => {
    const k = `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`;
    let i = at.get(k);
    if (i === undefined) { i = nodes.push({ x: p.x, y: p.y }) - 1; at.set(k, i); }
    return i;
  };
  let tris: [number, number, number][] = tri.triangles.map((t) => [id(t[0]), id(t[1]), id(t[2])]);
  const longest = () => {
    let m = 0;
    for (const [a, b, c] of tris) for (const [p, q] of [[a, b], [b, c], [c, a]]) m = Math.max(m, Math.hypot(nodes[p].x - nodes[q].x, nodes[p].y - nodes[q].y));
    return m;
  };
  // every triangle cut in four through its mid-sides, till the sides are short enough: the mesh stays whole (no hanging corner)
  while (longest() > h && tris.length * 4 <= maxTris) {
    const mid = new Map<string, number>();
    const m = (p: number, q: number) => {
      const k = p < q ? `${p}-${q}` : `${q}-${p}`;
      let i = mid.get(k);
      if (i === undefined) { i = nodes.push({ x: (nodes[p].x + nodes[q].x) / 2, y: (nodes[p].y + nodes[q].y) / 2 }) - 1; mid.set(k, i); }
      return i;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, c] of tris) {
      const ab = m(a, b), bc = m(b, c), ca = m(c, a);
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    tris = next;
  }
  // anticlockwise, every one
  tris = tris.map(([a, b, c]) => ((nodes[b].x - nodes[a].x) * (nodes[c].y - nodes[a].y) - (nodes[b].y - nodes[a].y) * (nodes[c].x - nodes[a].x) >= 0 ? [a, b, c] : [a, c, b]));
  return { nodes, tris };
}

/** Solves the plate. Null when nothing holds it (a mechanism) or the mesh is empty. */
export function solvePlate(inp: PlateInput): PlateResult | null {
  const { mesh } = inp;
  const nN = mesh.nodes.length;
  if (!nN || !mesh.tris.length) return null;
  const X = mesh.nodes.map((p) => p.x / 1000), Y = mesh.nodes.map((p) => p.y / 1000);
  // sides: one unknown each (the slope across it, along the normal of its own direction low corner → high corner)
  const edgeOf = new Map<string, number>();
  const edges: { i: number; j: number; count: number }[] = [];
  const edge = (p: number, q: number) => {
    const k = p < q ? `${p}-${q}` : `${q}-${p}`;
    let e = edgeOf.get(k);
    if (e === undefined) { e = edges.push({ i: Math.min(p, q), j: Math.max(p, q), count: 0 }) - 1; edgeOf.set(k, e); }
    edges[e].count++;
    return e;
  };
  const triEdges = mesh.tris.map(([a, b, c]) => [edge(a, b), edge(b, c), edge(c, a)]);
  const n = nN + edges.length;
  const stiff = (t: number) => { const D0 = (inp.E * (t / 1000) ** 3) / (12 * (1 - inp.nu * inp.nu)); return [[D0, D0 * inp.nu, 0], [D0 * inp.nu, D0, 0], [0, 0, (D0 * (1 - inp.nu)) / 2]]; };
  const one = stiff(inp.t), Dof = (ti: number) => (inp.ts ? stiff(inp.ts[ti]) : one);
  const f = new Float64Array(n);
  // every triangle keeps its own stiffness (6 × 6): the whole matrix is never laid out in full
  const Bs: { B: number[][]; dofs: number[]; A: number; ke: Float64Array }[] = [];
  let load = 0;
  mesh.tris.forEach((t, ti) => {
    const A = ((X[t[1]] - X[t[0]]) * (Y[t[2]] - Y[t[0]]) - (Y[t[1]] - Y[t[0]]) * (X[t[2]] - X[t[0]])) / 2;
    if (!(A > 1e-12)) { Bs.push({ B: [], dofs: [], A: 0, ke: new Float64Array(0) }); return; }
    const dofs = [t[0], t[1], t[2], nN + triEdges[ti][0], nN + triEdges[ti][1], nN + triEdges[ti][2]];
    const B = [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]]; // κxx, κyy, 2κxy
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3];
      const dx = X[b] - X[a], dy = Y[b] - Y[a], L = Math.hypot(dx, dy);
      const sx = dx / L, sy = dy / L, nx = sy, ny = -sx; // outward normal of an anticlockwise triangle
      const sigma = a < b ? 1 : -1; // the side's own normal against this triangle's outward one
      // the slope across the side
      B[0][3 + k] += (sigma * L * nx * nx) / A;
      B[1][3 + k] += (sigma * L * ny * ny) / A;
      B[2][3 + k] += (sigma * L * 2 * nx * ny) / A;
      // the slope along it: (w_b − w_a) / L
      const cxx = (sx * nx) / A, cyy = (sy * ny) / A, cxy = (sx * ny + sy * nx) / A;
      B[0][k] -= cxx; B[0][(k + 1) % 3] += cxx;
      B[1][k] -= cyy; B[1][(k + 1) % 3] += cyy;
      B[2][k] -= cxy; B[2][(k + 1) % 3] += cxy;
    }
    // Ke = A Bᵀ D B
    const Dm = Dof(ti), ke = new Float64Array(36);
    for (let p = 0; p < 6; p++) {
      const db = [0, 1, 2].map((r) => Dm[r][0] * B[0][p] + Dm[r][1] * B[1][p] + Dm[r][2] * B[2][p]);
      for (let q = 0; q < 6; q++) ke[p * 6 + q] = A * (db[0] * B[0][q] + db[1] * B[1][q] + db[2] * B[2][q]);
    }
    for (let k = 0; k < 3; k++) f[t[k]] += (inp.q * A) / 3;
    load += inp.q * A;
    Bs.push({ B, dofs, A, ke });
  });
  if (inp.loads) for (let i = 0; i < nN; i++) { f[i] += inp.loads[i]; load += inp.loads[i]; }
  // what is held
  const held = new Uint8Array(n);
  for (let e = 0; e < edges.length; e++) {
    if (edges[e].count !== 1) continue; // an inner side
    const s = inp.support(mesh.nodes[edges[e].i], mesh.nodes[edges[e].j]);
    if (s === "free") continue;
    held[edges[e].i] = 1; held[edges[e].j] = 1;
    if (s === "fixed") held[nN + e] = 1;
  }
  for (const p of inp.points ?? []) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < nN; i++) { const d = Math.hypot(mesh.nodes[i].x - p.x, mesh.nodes[i].y - p.y); if (d < bd) { bd = d; best = i; } }
    if (best >= 0) held[best] = 1;
  }
  const free: number[] = [];
  for (let i = 0; i < n; i++) if (!held[i]) free.push(i);
  // a column's foot: the level and the two slopes of the plane through its corners, each held by its own stiffness
  const feet = (inp.feet ?? []).map((c) => {
    const N = c.nodes.length, mx = c.nodes.reduce((s, v) => s + X[v], 0) / N, my = c.nodes.reduce((s, v) => s + Y[v], 0) / N;
    const sx = c.nodes.reduce((s, v) => s + (X[v] - mx) ** 2, 0), sy = c.nodes.reduce((s, v) => s + (Y[v] - my) ** 2, 0);
    const gx = c.nodes.map((v) => (sx > 1e-9 ? (X[v] - mx) / sx : 0)), gy = c.nodes.map((v) => (sy > 1e-9 ? (Y[v] - my) / sy : 0));
    const w0 = c.nodes.map((_, i) => 1 / N + (c.at.x / 1000 - mx) * gx[i] + (c.at.y / 1000 - my) * gy[i]);
    return { nodes: c.nodes, kz: c.kz, w0, k: (p: number, q: number) => c.kz * w0[p] * w0[q] + c.kx * gx[p] * gx[q] + c.ky * gy[p] * gy[q] };
  });
  if ((free.length === n && !inp.springs && !feet.length) || !free.length) return free.length ? null : zero(mesh, load);
  // Banded Cholesky on the free unknowns. Numbered along the slab's longer side, an unknown meets only the
  // unknowns of the triangles round it, a narrow band of the matrix: a panel of 1 500 unknowns is solved
  // in milliseconds instead of seconds (the full matrix was the slowest step of a design with such slabs).
  const m = free.length, u = new Float64Array(n);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < nN; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
  const alongX = x1 - x0 >= y1 - y0;
  const place = (d: number) => {
    if (d < nN) return alongX ? X[d] * 1e3 + Y[d] : Y[d] * 1e3 + X[d];
    const e = edges[d - nN], mx = (X[e.i] + X[e.j]) / 2, my = (Y[e.i] + Y[e.j]) / 2;
    return alongX ? mx * 1e3 + my : my * 1e3 + mx;
  };
  const order = [...free].sort((p, q) => place(p) - place(q));
  const rank = new Int32Array(n).fill(-1);
  order.forEach((d, p) => { rank[d] = p; });
  let bw = 0;
  for (const el of Bs) {
    let lo = Infinity, hi = -Infinity;
    for (const d of el.dofs) { const r = rank[d]; if (r >= 0) { lo = Math.min(lo, r); hi = Math.max(hi, r); } }
    if (hi > lo) bw = Math.max(bw, hi - lo);
  }
  // a beam: its curvature at every corner from the corners before and after it
  const bends = (inp.lines ?? []).flatMap((l) => l.nodes.slice(1, -1).map((v, k) => {
    const a = l.nodes[k], b = l.nodes[k + 2], h1 = Math.hypot(X[v] - X[a], Y[v] - Y[a]), h2 = Math.hypot(X[b] - X[v], Y[b] - Y[v]), h = (h1 + h2) / 2;
    return { nodes: [a, v, b], g: [1 / h1 / h, -(1 / h1 + 1 / h2) / h, 1 / h2 / h], k: (h1 * l.ei[k] + h2 * l.ei[k + 1]) / 2 };
  }));
  for (const c of [...feet, ...bends]) for (const p of c.nodes) for (const q of c.nodes) if (rank[p] >= 0 && rank[q] >= 0) bw = Math.max(bw, Math.abs(rank[p] - rank[q]));
  const W = bw + 1, band = new Float64Array(m * W), b = new Float64Array(m); // row i holds columns i − bw … i
  const at = (i: number, j: number) => i * W + (j - i + bw);
  for (const el of Bs) {
    for (let p = 0; p < el.dofs.length; p++) {
      const i = rank[el.dofs[p]];
      if (i < 0) continue;
      for (let q = 0; q < el.dofs.length; q++) { const j = rank[el.dofs[q]]; if (j >= 0 && j <= i) band[at(i, j)] += el.ke[p * 6 + q]; }
    }
  }
  if (inp.springs) for (let i = 0; i < nN; i++) if (rank[i] >= 0) band[at(rank[i], rank[i])] += inp.springs[i];
  for (const c of feet) c.nodes.forEach((v, p) => c.nodes.forEach((u2, q) => { const i = rank[v], j = rank[u2]; if (j >= 0 && j <= i) band[at(i, j)] += c.k(p, q); }));
  for (const c of bends) c.nodes.forEach((v, p) => c.nodes.forEach((u2, q) => { const i = rank[v], j = rank[u2]; if (j >= 0 && j <= i) band[at(i, j)] += c.k * c.g[p] * c.g[q]; }));
  order.forEach((d, p) => { b[p] = f[d]; });
  // where every row begins: a row with nothing far back is not worked through from there
  const from = new Int32Array(m);
  for (let i = 0; i < m; i++) { let k = Math.max(0, i - bw); while (k < i && band[at(i, k)] === 0) k++; from[i] = k; }
  for (let j = 0; j < m; j++) {
    const diag = band[at(j, j)];
    let d = diag;
    for (let k = from[j]; k < j; k++) d -= band[at(j, k)] * band[at(j, k)];
    if (!(d > 1e-12 * Math.abs(diag) + 1e-18)) return null; // not held enough: a mechanism
    const l = Math.sqrt(d);
    band[at(j, j)] = l;
    const last = Math.min(m - 1, j + bw), rj = at(j, 0), fj = from[j];
    for (let i = j + 1; i <= last; i++) {
      if (from[i] > j) continue;
      const ri = at(i, 0);
      let s = band[ri + j], k = from[i] > fj ? from[i] : fj;
      for (; k + 3 < j; k += 4) s = s - band[ri + k] * band[rj + k] - band[ri + k + 1] * band[rj + k + 1] - band[ri + k + 2] * band[rj + k + 2] - band[ri + k + 3] * band[rj + k + 3];
      for (; k < j; k++) s -= band[ri + k] * band[rj + k];
      band[at(i, j)] = s / l;
    }
  }
  const back = () => {
    for (let i = 0; i < m; i++) { let s = b[i]; for (let k = Math.max(0, i - bw); k < i; k++) s -= band[at(i, k)] * b[k]; b[i] = s / band[at(i, i)]; }
    for (let i = m - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k <= Math.min(m - 1, i + bw); k++) s -= band[at(k, i)] * b[k]; b[i] = s / band[at(i, i)]; }
    order.forEach((d, p) => { u[d] = b[p]; });
  };
  back();
  if (inp.springs && inp.pushOnly) {
    // the pull a lifted spring would give is put back as a load, and the slab solved again with the same matrix
    // (each step's length by Aitken's rule: a few steps instead of hundreds when much of it lifts)
    const pull = new Float64Array(nN);
    let miss = new Float64Array(nN), step = 1;
    for (let pass = 0; pass < 200; pass++) {
      const now = new Float64Array(nN);
      let change = 0, dot = 0, len = 0;
      for (let i = 0; i < nN; i++) {
        now[i] = inp.springs[i] * Math.min(0, u[i]) - pull[i];
        const d = now[i] - miss[i];
        change += Math.abs(now[i]); dot += miss[i] * d; len += d * d;
      }
      if (change <= 1e-6 * Math.abs(load)) break;
      if (pass > 0 && len > 0) step = Math.min(20, Math.max(0.1, -step * (dot / len)));
      for (let i = 0; i < nN; i++) pull[i] += step * now[i];
      miss = now;
      order.forEach((d, p) => { b[p] = f[d] + (d < nN ? pull[d] : 0); });
      back();
    }
  }
  // the forces the deflected slab puts on every unknown (Σ Ke u): what a support must give back
  const fint = new Float64Array(n);
  for (const el of Bs) for (let p = 0; p < el.dofs.length; p++) { let s = 0; for (let q = 0; q < el.dofs.length; q++) s += el.ke[p * 6 + q] * u[el.dofs[q]]; fint[el.dofs[p]] += s; }

  const moments = mesh.tris.map((t, ti) => {
    const at = { x: (mesh.nodes[t[0]].x + mesh.nodes[t[1]].x + mesh.nodes[t[2]].x) / 3, y: (mesh.nodes[t[0]].y + mesh.nodes[t[1]].y + mesh.nodes[t[2]].y) / 3 };
    const { B, dofs, A: area } = Bs[ti];
    if (!area) return { at, area: 0, mx: 0, my: 0, mxy: 0 };
    const Dm = Dof(ti), k = [0, 1, 2].map((r) => dofs.reduce((s, d, c) => s + B[r][c] * u[d], 0));
    return { at, area, mx: -(Dm[0][0] * k[0] + Dm[0][1] * k[1]), my: -(Dm[1][0] * k[0] + Dm[1][1] * k[1]), mxy: -Dm[2][2] * k[2] };
  });
  const reactions: PlateResult["reactions"] = [];
  let sum = 0;
  for (let i = 0; i < nN; i++) {
    if (!held[i]) continue;
    const r = f[i] - fint[i]; // the support's push upwards
    reactions.push({ node: i, at: mesh.nodes[i], r });
    sum += r;
  }
  if (inp.springs) for (let i = 0; i < nN; i++) sum += held[i] ? 0 : inp.springs[i] * (inp.pushOnly ? Math.max(0, u[i]) : u[i]);
  const columns = feet.map((c) => c.kz * c.nodes.reduce((s, v, i) => s + c.w0[i] * u[v], 0));
  for (const r of columns) sum += r;
  // the fixing moment of every fixed side: the force that goes with its slope, over its length
  const edgeMoments: PlateResult["edgeMoments"] = [];
  mesh.tris.forEach((t, ti) => {
    for (let k = 0; k < 3; k++) {
      const e = triEdges[ti][k];
      if (edges[e].count !== 1 || !held[nN + e]) continue;
      const a = t[k], b = t[(k + 1) % 3], L = Math.hypot(X[b] - X[a], Y[b] - Y[a]);
      const ku = fint[nN + e];
      // this triangle's outward normal against the side's own; the slab pulled down turns outwards-down at a
      // fixed edge, and the support turns it back: hogging comes out negative
      edgeMoments.push({ a: mesh.nodes[a], b: mesh.nodes[b], m: ((a < b ? -1 : 1) * ku) / L });
    }
  });
  const w = Array.from({ length: nN }, (_, i) => u[i] * 1000);
  return { w, wMax: Math.max(0, ...w), moments, reactions, ...(feet.length ? { columns } : {}), edgeMoments, load, equilibrium: load > 0 ? sum / load : 1, dof: m };
}

function zero(mesh: PlateMesh, load: number): PlateResult {
  return { w: mesh.nodes.map(() => 0), wMax: 0, moments: [], reactions: [], edgeMoments: [], load, equilibrium: 1, dof: 0 };
}

/** The real slab area of a mesh, m² (a check of the mesh against the outline it was made of). */
export const meshArea = (mesh: PlateMesh) => mesh.tris.reduce((s, t) => s + polygonArea([mesh.nodes[t[0]], mesh.nodes[t[1]], mesh.nodes[t[2]]]), 0) / 1e6;
