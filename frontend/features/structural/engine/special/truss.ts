// A steel roof truss over a hall — preliminary design.
//
// A parallel-chord Pratt truss (the diagonals run down towards the middle, in
// tension under gravity), pinned at one end and on a roller at the other,
// loaded at the top-chord joints by the roof (purlins sit on the joints).
// Solved as a pin-jointed plane truss by the direct stiffness method (axial
// members only), so every member force and the mid-span deflection come out.
// Members in four groups (top chord, bottom chord, verticals, diagonals), each
// group the lightest square hollow section (EN 10219 SHS) that carries its
// worst member: AISC 360 tension φ 0.9 Fy A, compression φ 0.9 Fcr A with
// E3 (Fcr = 0.658^(Fy/Fe) Fy, or 0.877 Fe), K = 1, slenderness ≤ 200 / 300.
// Deflection under the service load ≤ L / 250.
// Wind uplift (load reversal in light roofs) and lateral bracing are the
// engineer's to check — noted on the result.

import { gravityUltimate } from "../codes/active";

/** square hollow sections: name, area mm², radius of gyration mm, mass kg/m (EN 10219, rounded) */
export const SHS: { name: string; A: number; r: number; kg: number }[] = [
  { name: "SHS 50×50×3", A: 541, r: 19.2, kg: 4.25 },
  { name: "SHS 60×60×4", A: 855, r: 22.6, kg: 6.71 },
  { name: "SHS 70×70×4", A: 1015, r: 26.6, kg: 7.97 },
  { name: "SHS 80×80×4", A: 1175, r: 30.7, kg: 9.22 },
  { name: "SHS 90×90×5", A: 1636, r: 34.3, kg: 12.8 },
  { name: "SHS 100×100×5", A: 1836, r: 38.3, kg: 14.4 },
  { name: "SHS 120×120×6", A: 2643, r: 46.0, kg: 20.7 },
  { name: "SHS 140×140×6", A: 3123, r: 54.0, kg: 24.5 },
  { name: "SHS 150×150×8", A: 4320, r: 57.4, kg: 33.9 },
  { name: "SHS 180×180×8", A: 5280, r: 69.7, kg: 41.4 },
  { name: "SHS 200×200×8", A: 5920, r: 77.5, kg: 46.5 },
  { name: "SHS 200×200×10", A: 7260, r: 76.5, kg: 57.0 },
  { name: "SHS 250×250×10", A: 9260, r: 96.8, kg: 72.7 },
];

export interface TrussInput {
  span: number; // m
  /** depth between chord centres, m (L/8 – L/12 usual) */
  depth: number;
  /** distance between trusses, m */
  spacing: number;
  /** roof dead load (sheeting / panels, purlins, services), kN/m² */
  dead: number;
  live: number; // kN/m²
  fy: number; // steel yield, N/mm² (S275: 275, S355: 355)
}

export type Group = "top" | "bottom" | "vertical" | "diagonal";
export interface TrussDesign {
  panels: number;
  panel: number; // m
  /** worst member force of each group, kN (+ tension, − compression), its length, the section */
  groups: { group: Group; tension: number; compression: number; length: number; section: string; capacity: number; ratio: number }[];
  /** support reaction of one truss (ultimate), kN */
  reaction: number;
  /** mid-span deflection under the service load, mm, and L/250 */
  deflection: number;
  deflectionAllowed: number;
  /** steel weight, kg per m² of roof */
  kgPerM2: number;
  ok: boolean;
  notes: string[];
}

const E = 200_000; // N/mm²

/** AISC 360 E3: design compressive strength of a member, kN */
export function compressionCapacity(A: number, r: number, L: number, fy: number): number {
  const kl = (L * 1000) / r;
  const fe = (Math.PI ** 2 * E) / (kl * kl);
  const fcr = fy / fe <= 2.25 ? Math.pow(0.658, fy / fe) * fy : 0.877 * fe;
  return (0.9 * fcr * A) / 1000;
}
export const tensionCapacity = (A: number, fy: number) => (0.9 * fy * A) / 1000;

/** Pin-jointed plane truss by direct stiffness: member forces (kN, + tension) and joint displacements (m). */
export function solveTruss(nodes: { x: number; y: number }[], members: { i: number; j: number; EA: number }[], fixed: boolean[], loads: number[]) {
  const n = nodes.length * 2;
  const K = Array.from({ length: n }, () => new Float64Array(n));
  for (const m of members) {
    const a = nodes[m.i], b = nodes[m.j];
    const L = Math.hypot(b.x - a.x, b.y - a.y), c = (b.x - a.x) / L, s = (b.y - a.y) / L;
    const k = m.EA / L;
    const dofs = [2 * m.i, 2 * m.i + 1, 2 * m.j, 2 * m.j + 1];
    const v = [-c, -s, c, s];
    for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) K[dofs[p]][dofs[q]] += k * v[p] * v[q];
  }
  const free = [...Array(n).keys()].filter((d) => !fixed[d]);
  const A = free.map((r) => free.map((c) => K[r][c]));
  const bvec = free.map((r) => loads[r]);
  // Gauss elimination with partial pivoting
  const m = free.length;
  for (let col = 0; col < m; col++) {
    let piv = col;
    for (let r = col + 1; r < m; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    [A[col], A[piv]] = [A[piv], A[col]];
    [bvec[col], bvec[piv]] = [bvec[piv], bvec[col]];
    if (Math.abs(A[col][col]) < 1e-12) throw new Error("truss is a mechanism");
    for (let r = col + 1; r < m; r++) {
      const f = A[r][col] / A[col][col];
      if (!f) continue;
      for (let c = col; c < m; c++) A[r][c] -= f * A[col][c];
      bvec[r] -= f * bvec[col];
    }
  }
  const x = new Array(m).fill(0);
  for (let r = m - 1; r >= 0; r--) {
    let s = bvec[r];
    for (let c = r + 1; c < m; c++) s -= A[r][c] * x[c];
    x[r] = s / A[r][r];
  }
  const u = new Array(n).fill(0);
  free.forEach((d, k) => (u[d] = x[k]));
  const forces = members.map((mm) => {
    const a = nodes[mm.i], b = nodes[mm.j];
    const L = Math.hypot(b.x - a.x, b.y - a.y), c = (b.x - a.x) / L, s = (b.y - a.y) / L;
    return (mm.EA / L) * (c * (u[2 * mm.j] - u[2 * mm.i]) + s * (u[2 * mm.j + 1] - u[2 * mm.i + 1]));
  });
  return { forces, u };
}

export function designTruss(i: TrussInput): TrussDesign {
  const notes: string[] = [];
  // panels of about 2 – 3 m (the purlin spacing), an even number
  let panels = Math.max(4, Math.round(i.span / 2.5));
  if (panels % 2) panels++;
  const p = i.span / panels, h = i.depth;
  if (i.span / h > 14) notes.push("truss-shallow");
  // joints: bottom 0..n, top n+1 .. 2n+1
  const nodes = [...Array(panels + 1).keys()].map((k) => ({ x: k * p, y: 0 })).concat([...Array(panels + 1).keys()].map((k) => ({ x: k * p, y: h })));
  const top = (k: number) => panels + 1 + k;
  type M = { i: number; j: number; EA: number; group: Group };
  const members: M[] = [];
  for (let k = 0; k < panels; k++) {
    members.push({ i: k, j: k + 1, EA: 1, group: "bottom" }, { i: top(k), j: top(k + 1), EA: 1, group: "top" });
    // Pratt: diagonals down towards the middle
    members.push(k < panels / 2 ? { i: top(k), j: k + 1, EA: 1, group: "diagonal" } : { i: k, j: top(k + 1), EA: 1, group: "diagonal" });
  }
  for (let k = 0; k <= panels; k++) members.push({ i: k, j: top(k), EA: 1, group: "vertical" });

  // loads on the top joints (half at the ends), kN; supports at the bottom ends
  const wu = gravityUltimate(i.dead, i.live) * i.spacing; // kN/m along the truss
  const ws = (i.dead + i.live) * i.spacing;
  const fixed = new Array(nodes.length * 2).fill(false);
  fixed[0] = fixed[1] = true; // pin
  fixed[2 * panels + 1] = true; // roller (vertical)
  const loadsOf = (w: number) => {
    const l = new Array(nodes.length * 2).fill(0);
    for (let k = 0; k <= panels; k++) l[2 * top(k) + 1] = -w * p * (k === 0 || k === panels ? 0.5 : 1);
    return l;
  };

  // size by groups, re-solving with the sections' stiffness (it changes the deflection, not a determinate truss's forces)
  const pick: Record<Group, (typeof SHS)[number]> = { top: SHS[3], bottom: SHS[3], vertical: SHS[1], diagonal: SHS[1] };
  let res = solveTruss(nodes, members.map((m) => ({ ...m, EA: E * pick[m.group].A / 1000 })), fixed, loadsOf(wu)); // EA in kN
  const len = (m: M) => Math.hypot(nodes[m.j].x - nodes[m.i].x, nodes[m.j].y - nodes[m.i].y);
  const groups: TrussDesign["groups"] = [];
  let ok = true;
  for (const g of ["top", "bottom", "vertical", "diagonal"] as Group[]) {
    const ms = members.map((m, k) => ({ m, f: res.forces[k] })).filter((x) => x.m.group === g);
    const tension = Math.max(0, ...ms.map((x) => x.f));
    const compression = Math.min(0, ...ms.map((x) => x.f));
    const L = Math.max(...ms.map((x) => len(x.m)));
    const fits = SHS.find((s) => tensionCapacity(s.A, i.fy) >= tension && compressionCapacity(s.A, s.r, L, i.fy) >= -compression && (L * 1000) / s.r <= (compression < 0 ? 200 : 300));
    const s = fits ?? SHS[SHS.length - 1];
    if (!fits) ok = false;
    pick[g] = s;
    const capacity = compression < -1e-6 ? compressionCapacity(s.A, s.r, L, i.fy) : tensionCapacity(s.A, i.fy);
    const demand = compression < -1e-6 ? Math.max(-compression, tension * capacity / tensionCapacity(s.A, i.fy)) : tension;
    groups.push({ group: g, tension: Math.round(tension * 10) / 10, compression: Math.round(compression * 10) / 10, length: Math.round(L * 100) / 100, section: s.name, capacity: Math.round(capacity), ratio: Math.round((demand / capacity) * 100) / 100 });
  }
  // service deflection with the chosen sections
  res = solveTruss(nodes, members.map((m) => ({ ...m, EA: (E * pick[m.group].A) / 1000 })), fixed, loadsOf(ws));
  const mid = panels / 2;
  const deflection = Math.abs(res.u[2 * mid + 1]) * 1000;
  const deflectionAllowed = (i.span * 1000) / 250;
  if (deflection > deflectionAllowed) { ok = false; notes.push("truss-deflection"); }
  const steel = members.reduce((s, m) => s + pick[m.group].kg * len(m), 0); // kg per truss
  notes.push("truss-uplift-bracing");
  return {
    panels, panel: Math.round(p * 100) / 100, groups,
    reaction: Math.round((wu * i.span) / 2),
    deflection: Math.round(deflection), deflectionAllowed: Math.round(deflectionAllowed),
    kgPerM2: Math.round((steel * 1.1) / (i.span * i.spacing) * 10) / 10, // +10 % joints, plates, bolts
    ok, notes,
  };
}
