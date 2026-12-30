// A flat slab floor as one plate on its columns.
//
// The flat slab's steel is designed by the equivalent frame and its strips (systems.ts), and its punching by the
// frame's column loads (punching.ts). This is the same floor as a plate (plate.ts), beside that design: where the
// moments are, what every column takes, and how much the floor deflects — which no strip says.
//
// · A column holds the slab on its own section: its level, and its turning with the column's own stiffness (4EI/L of the
//   column under the floor and of the one over it, far ends fixed). The slab inside the section does not bend.
// · A drop panel is the plate at its own thickness; an edge beam bends with the plate's edge and does not twist.
// · The deflection is worked out in two passes: the moments of the uncracked floor under the working loads say how
//   cracked each place is (the code's effective inertia, with the strips' own steel), and the floor is solved again
//   with that stiffness. Creep and shrinkage by the code's factor on the sustained part, as the beams' deflection is.
//
// What it is not: the columns do not shorten by the building's whole load above; twisting cracks like bending; a
// floor with sloped or round sides is not solved.
//
// The design is made by the strips first; what the plate then asks beyond it — steel in a strip, a column's load for
// punching, a thicker slab where a strip cannot take its moment or the floor sags too much — is given back to it (settleFlat).
// Nothing the strips gave is made less.
import { buildModel, type BuildingModel, type Pattern } from "./buildingModel";
import { concreteE, DEFLECTION, deflectionLimits, effectiveInertia, RUPTURE_FACTOR, withCode } from "./codes/active";
import { crackedInertia } from "./deflection";
import { solvePlate, type PlateResult } from "./plate";
import { pointInPolygon, polygonArea } from "./polygon";
import type { PunchingCheck } from "./punching";
import { gridLines, gridMoments, gridPlate, stripMoment, type RaftField } from "./raftSprings";
import { flexureSteel } from "./design";
import type { DesignInputs, DesignResult, Layout, Pt, SlabDesign, SlabPanel } from "./types";

export interface FlatColumn {
  id: string;
  at: Pt;
  /** its section, mm along X and Y */
  w: number;
  d: number;
  /** the stiffness of the columns under and over the floor against turning, kN·m a radian: bending along X, along Y */
  kx: number;
  ky: number;
}

export interface FlatGrid {
  panels: { panel: SlabPanel; slab?: SlabDesign; q: number }[];
  columns: FlatColumn[];
  /** the edge beams: a section, and what stands on them (kN/m, from their first end, m) */
  beams: { a: Pt; b: Pt; w: number; h: number; built: boolean; on: { a: number; b: number; wa: number; wb: number }[] }[];
  drops: { min: Pt; max: Pt; extra: number }[];
  openings: { at: Pt; w: number; h: number; kind?: string }[];
  t: number;
  E: number;
}

export interface FlatFloor {
  xs: number[];
  ys: number[];
  /** cell (i · rows + j) → panel, −1 where there is no slab */
  own: Int32Array;
  mesh: ReturnType<typeof gridPlate>;
  result: PlateResult;
  /** per cell, mm (drop panels), and its load, kN/m² */
  thickness: Float64Array;
  /** what each column takes from the floor, kN */
  reactions: Map<string, number>;
  load: number;
  equilibrium: number;
}

export type NoPlate = { why: "none" | "outline" | "failed" };

/** m: a column does not go down (E times this, kN/m) */
const HELD = 10;
const CELL = 500, CELLS = 1200, NEAR = 90, NU = 0.2;
const nearest = (l: number[], v: number) => { let b = 0; for (let i = 1; i < l.length; i++) if (Math.abs(l[i] - v) < Math.abs(l[b] - v)) b = i; return b; };

const isCut = (p: SlabPanel) => !!p.irregular || p.cutFactor !== undefined || (!!p.poly && polygonArea(p.poly) < 0.99 * (p.max.x - p.min.x) * (p.max.y - p.min.y));
const square = (q: Pt[]) => q.every((a, k) => { const b = q[(k + 1) % q.length]; return Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1; });

/** The floor of one storey of the model under its load patterns times `factors`. */
export function flatGridOf(model: BuildingModel, inputs: DesignInputs, storey: number, factors: Partial<Record<Pattern, number>>, punching: PunchingCheck[] = [], openings: NonNullable<Layout["openings"]> = []): FlatGrid {
  const mm = (k: number): Pt => ({ x: model.nodes[k].x * 1000, y: model.nodes[k].y * 1000 }), given = Object.entries(factors) as [Pattern, number][];
  const z = model.storeys[storey].z, t = model.storeys[storey].slabThickness, E = concreteE(inputs.fcu) * 1000, columns = new Map<string, FlatColumn>();
  // the column under the floor first: it is the one that holds it
  for (const under of [true, false]) for (const m of model.members) {
    if (m.kind !== "column") continue;
    const end = Math.abs(model.nodes[m.i].z - z) < 0.01 ? m.i : Math.abs(model.nodes[m.j].z - z) < 0.01 ? m.j : -1;
    if (end < 0) continue;
    const far = end === m.i ? m.j : m.i;
    if (model.nodes[far].z < z !== under) continue;
    const L = Math.abs(model.nodes[far].z - model.nodes[end].z) || 3, at = mm(end), key = `${Math.round(at.x)},${Math.round(at.y)}`, had = columns.get(key);
    if (!under && !had) continue; // (planted on this floor: its load is the frame's, not the plate's)
    const turned = Math.abs(Math.sin(((m.angle ?? 0) * Math.PI) / 180)) > 0.7, w = turned ? m.h : m.b, d = turned ? m.b : m.h;
    const c = had ?? { id: m.ref, at, w, d, kx: 0, ky: 0 }, k = (4 * E) / L / 12e12;
    c.kx += k * d * w ** 3; c.ky += k * w * d ** 3;
    columns.set(key, c);
  }
  return {
    panels: model.panels.filter((q) => q.storey === storey).map((s) => ({ panel: s.panel, slab: s.slab, q: s.dead * (factors.DEAD ?? 0) + s.sdl * (factors.SDL ?? 0) + s.live * (factors.LIVE ?? 0) })),
    columns: [...columns.values()],
    beams: model.members.flatMap((m, k) => (m.kind !== "beam" || m.storey !== storey ? [] : [{
      a: mm(m.i), b: mm(m.j), w: m.b, h: m.h, built: m.section.startsWith("B"),
      on: given.flatMap(([p, f]) => (model.loads[p]?.strips.get(k) ?? []).filter((s) => s.direct && f).map((s) => ({ a: s.a, b: s.b, wa: s.wa * f, wb: s.wb * f }))),
    }])),
    drops: punching.flatMap((p) => (p.panel ? [p.panel] : [])), openings, t, E,
  };
}

/**
 * `soft`: per cell, what is left of its stiffness (1: uncracked). `fine`: this many times as many cells.
 * `stepped`: a sloped or a round side is followed by the cells whose middle is in the slab, each panel keeping its own
 * whole load; a beam along it gives its load and no stiffness.
 */
export function solveFlat(g: FlatGrid, soft?: Float64Array, fine = 1, stepped = false): FlatFloor | NoPlate {
  const { panels, columns, beams } = g;
  if (!panels.length || !panels.every((q) => q.slab?.kind === "flat") || !columns.length) return { why: "none" };
  if (stepped ? panels.some(({ panel: p }) => isCut(p) && !p.poly) : panels.some(({ panel: p }) => isCut(p) && !(p.poly && square(p.poly))) || beams.some((b) => Math.min(Math.abs(b.a.x - b.b.x), Math.abs(b.a.y - b.b.y)) > NEAR)) return { why: "outline" };
  const ps = panels.map((q) => q.panel), corners = ps.flatMap((p) => (isCut(p) ? p.poly! : []));
  const x0 = Math.min(...ps.map((p) => p.min.x)), x1 = Math.max(...ps.map((p) => p.max.x)), y0 = Math.min(...ps.map((p) => p.min.y)), y1 = Math.max(...ps.map((p) => p.max.y));
  const holes = g.openings.filter((o) => ps.some((p) => o.at.x > p.min.x && o.at.x < p.max.x && o.at.y > p.min.y && o.at.y < p.max.y));
  // a line with slab all along both its sides and columns on it is not a line of the mesh: their faces are
  const inner = (k: "x" | "y", v: number) => {
    const o = k === "x" ? "y" : "x", len = (side: "min" | "max") => ps.reduce((s, p) => s + (Math.abs(p[side][k] - v) < 1 ? p.max[o] - p.min[o] : 0), 0);
    return Math.abs(len("min") - len("max")) < 1 && columns.some((c) => Math.abs(c.at[k] - v) < 1) && !ps.some(isCut);
  };
  const want = (k: "x" | "y") => [
    ...ps.flatMap((p) => [p.min[k], p.max[k]]).filter((v) => !inner(k, v)), ...corners.map((c) => c[k]), ...g.drops.flatMap((d) => [d.min[k], d.max[k]]),
    ...columns.flatMap((c) => { const h = (k === "x" ? c.w : c.d) / 2; return [c.at[k] - h, c.at[k] + h]; }),
    ...holes.flatMap((o) => { const h = (k === "x" ? o.w : o.h) / 2; return [o.at[k] - h, o.at[k] + h]; }),
  ];
  let size = Math.max(CELL / Math.sqrt(fine), Math.sqrt(((x1 - x0) * (y1 - y0)) / CELLS / fine)), near = NEAR, xs: number[] = [], ys: number[] = [];
  for (let k = 0; k < 14; k++) {
    xs = gridLines(x0, x1, want("x"), size, near); ys = gridLines(y0, y1, want("y"), size, near);
    if ((xs.length - 1) * (ys.length - 1) <= CELLS * 1.3 * fine) break;
    size *= 1.15; near *= 1.15;
  }
  const nx = xs.length - 1, ny = ys.length - 1, own = new Int32Array(nx * ny).fill(-1), q = new Float64Array(nx * ny), thickness = new Float64Array(nx * ny).fill(g.t);
  const mid = (i: number, j: number): Pt => ({ x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 });
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const c = mid(i, j);
    if (holes.some((o) => Math.abs(c.x - o.at.x) < o.w / 2 && Math.abs(c.y - o.at.y) < o.h / 2)) continue;
    own[i * ny + j] = ps.findIndex((p) => c.x >= p.min.x && c.x <= p.max.x && c.y >= p.min.y && c.y <= p.max.y && (!isCut(p) || pointInPolygon(c, p.poly!)));
    // (a cell over two panels has the load of each on its part)
    let sum = 0, area = 0;
    for (const { panel: p, q: load } of panels) {
      const a = isCut(p) ? 0 : Math.max(0, Math.min(p.max.x, xs[i + 1]) - Math.max(p.min.x, xs[i])) * Math.max(0, Math.min(p.max.y, ys[j + 1]) - Math.max(p.min.y, ys[j]));
      sum += a * load; area += a;
    }
    if (own[i * ny + j] >= 0) q[i * ny + j] = isCut(ps[own[i * ny + j]]) || !area ? panels[own[i * ny + j]].q : sum / area;
    for (const d of g.drops) if (c.x > d.min.x && c.x < d.max.x && c.y > d.min.y && c.y < d.max.y) thickness[i * ny + j] = Math.max(thickness[i * ny + j], g.t + d.extra);
  }
  if (stepped) {
    // (the cells of a panel with a sloped side against its own area — those over an opening too: what is not there loads nothing)
    ps.forEach((p, k) => {
      if (!isCut(p) || square(p.poly!)) return;
      let have = 0;
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const c = mid(i, j); if (pointInPolygon(c, p.poly!)) have += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]); }
      if (have > 0) own.forEach((o, c) => { if (o === k) q[c] *= polygonArea(p.poly!) / have; });
    });
  }
  const mesh = gridPlate(xs, ys, (i, j) => own[i * ny + j] >= 0);
  if (!mesh.mesh.tris.length) return { why: "failed" };
  // the edge beams along the lines of the grid: their own second moment, besides the slab's
  const along = new Map<string, Float64Array>();
  for (const b of beams) {
    if (!b.built || b.h <= g.t || Math.min(Math.abs(b.a.x - b.b.x), Math.abs(b.a.y - b.b.y)) > NEAR) continue;
    const X = Math.abs(b.b.x - b.a.x) >= Math.abs(b.b.y - b.a.y), A = X ? xs : ys, k = X ? "x" : "y", l = nearest(X ? ys : xs, X ? b.a.y : b.a.x), key = `${k}${l}`;
    const ei = along.get(key) ?? along.set(key, new Float64Array(A.length)).get(key)!;
    for (let s = nearest(A, Math.min(b.a[k], b.b[k])); s < nearest(A, Math.max(b.a[k], b.b[k])); s++) ei[s] = Math.max(ei[s], (g.E * b.w * b.h ** 3) / 12e12);
  }
  const lines: { nodes: number[]; ei: number[] }[] = [];
  for (const [key, ei] of along) {
    const X = key[0] === "x", l = Number(key.slice(1)), at = (s: number) => mesh.nodeOf[X ? s * (ny + 1) + l : l * (ny + 1) + s];
    let run: { nodes: number[]; ei: number[] } | null = null;
    for (let s = 0; s + 1 < ei.length; s++) {
      if (!ei[s] || at(s) < 0 || at(s + 1) < 0) { run = null; continue; }
      if (!run) lines.push((run = { nodes: [at(s)], ei: [] }));
      run.nodes.push(at(s + 1)); run.ei.push(ei[s]);
    }
  }
  const n = mesh.mesh.nodes.length, loads = new Float64Array(n), ts = new Float64Array(mesh.mesh.tris.length);
  let load = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const c = i * ny + j;
    if (own[c] < 0) continue;
    const k = mesh.triOf[c], p = (q[c] * (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j])) / 2e6, t = thickness[c] * Math.cbrt(soft?.[c] ?? 1);
    for (const tr of [k, k + 1]) { ts[tr] = t; for (const v of mesh.mesh.tris[tr]) loads[v] += p / 3; }
    load += 2 * p;
  }
  const node = (i: number, j: number) => mesh.nodeOf[i * (ny + 1) + j];
  // what stands on the lines: walls, the beams' own weight, balconies
  for (const b of beams) for (const s of b.on) {
    const L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) / 1000 || 1, parts = Math.max(1, Math.ceil((s.b - s.a) / 0.2)), dl = (s.b - s.a) / parts;
    for (let k = 0; k < parts; k++) {
      const u = (s.a + (k + 0.5) * dl) / L, w = (s.wa + ((s.wb - s.wa) * (k + 0.5)) / parts) * dl;
      const x = b.a.x + u * (b.b.x - b.a.x), y = b.a.y + u * (b.b.y - b.a.y);
      let best = -1, bd = Infinity;
      const i0 = nearest(xs, x), j0 = nearest(ys, y);
      const by = stepped && Math.min(Math.abs(b.a.x - b.b.x), Math.abs(b.a.y - b.b.y)) > NEAR ? 3 : 1; // (the cells step beside a sloped beam)
      for (let i = Math.max(0, i0 - by); i <= Math.min(nx, i0 + by); i++) for (let j = Math.max(0, j0 - by); j <= Math.min(ny, j0 + by); j++) { const v = node(i, j), d = Math.hypot(xs[i] - x, ys[j] - y); if (v >= 0 && d < bd) { bd = d; best = v; } }
      if (best < 0) continue; // (over an opening)
      loads[best] += w; load += w;
    }
  }
  // the columns
  const feet: { id: string; nodes: number[]; at: Pt; kz: number; kx: number; ky: number }[] = [];
  for (const c of columns) {
    const ix = [nearest(xs, c.at.x - c.w / 2), nearest(xs, c.at.x + c.w / 2)], iy = [nearest(ys, c.at.y - c.d / 2), nearest(ys, c.at.y + c.d / 2)];
    for (const [a, s] of [[ix, xs], [iy, ys]] as const) if (a[0] === a[1]) { if (a[1] < s.length - 1) a[1]++; else a[0]--; }
    const at = ix.flatMap((i) => iy.map((j) => ({ v: node(i, j), x: xs[i], y: ys[j] }))).filter((q) => q.v >= 0);
    if (!at.length) continue;
    feet.push({ id: c.id, nodes: at.map((q) => q.v), at: c.at, kz: HELD * g.E, kx: c.kx, ky: c.ky });
    for (let i = ix[0]; i < ix[1]; i++) for (let j = iy[0]; j < iy[1]; j++) { const k = mesh.triOf[i * ny + j]; if (k >= 0) ts[k] = ts[k + 1] = Math.max(ts[k], 3 * g.t); }
  }
  const shaft = holes.filter((o) => o.kind === "shaft"), onShaft = (p: Pt) => shaft.some((o) => Math.abs(p.x - o.at.x) <= o.w / 2 + 1 && Math.abs(p.y - o.at.y) <= o.h / 2 + 1);
  const result = solvePlate({ mesh: mesh.mesh, t: g.t, ts, E: g.E, nu: NU, q: 0, loads, feet, lines, support: (a, b) => (onShaft(a) && onShaft(b) ? "simple" : "free") });
  if (!result || Math.abs(result.equilibrium - 1) > 0.01) return { why: "failed" };
  const reactions = new Map(feet.map((f, k) => [f.id, result.columns![k]]));
  return { xs, ys, own, mesh, result, thickness, reactions, load, equilibrium: result.equilibrium };
}

export interface FlatDeflection {
  panel: string;
  /** what the code holds to its limit, mm, and the limit */
  total: number;
  allowed: number;
  /** from the live load alone, mm, and its limit */
  live: number;
  liveAllowed: number;
  /** its longer side, mm */
  span: number;
  ok: boolean;
}

/**
 * The long-term deflection of every panel, cracked. `grid(factors)`: the floor under the model's patterns times these.
 */
export function flatDeflection(grid: (factors: Partial<Record<Pattern, number>>) => FlatGrid, inputs: DesignInputs, brittle: boolean): FlatDeflection[] | NoPlate {
  const all = grid({ DEAD: 1, SDL: 1, LIVE: 1 }), first = solveFlat(all, undefined, 1, true);
  if ("why" in first) return first;
  const d = all.t - 30, Ec = concreteE(inputs.fcu), n = 200_000 / Ec, fctr = RUPTURE_FACTOR * Math.sqrt(inputs.fcu), rows = first.ys.length - 1, m = first.result.moments, soft = new Float64Array(first.own.length).fill(1);
  first.own.forEach((p, c) => {
    if (p < 0) return;
    const h = first.thickness[c], ig = (1000 * h ** 3) / 12, mcr = (fctr * ig) / (h / 2) / 1e6, k = first.mesh.triOf[c], strips = all.panels[p].slab?.strips;
    const [a, b] = [m[k], m[k + 1]], mxy = Math.abs(a.mxy + b.mxy) / 2;
    const left = [(a.mx + b.mx) / 2, (a.my + b.my) / 2].map((v) => {
      const ma = Math.abs(v) + mxy, as = v < 0 ? strips?.csTop.area : Math.min(strips?.csBot.area ?? Infinity, strips?.msBot.area ?? Infinity);
      if (ma <= mcr || !as || !Number.isFinite(as)) return 1;
      return effectiveInertia(ig, Math.min(ig, crackedInertia(1000, d + h - all.t, as, n)), mcr, ma) / ig;
    });
    soft[c] = Math.max(0.05, Math.sqrt(left[0] * left[1]));
  });
  const run = (f: Partial<Record<Pattern, number>>) => solveFlat(grid(f), soft, 1, true);
  const total = run({ DEAD: 1, SDL: 1, LIVE: 1 }), dead = run({ DEAD: 1, SDL: 1 });
  if ("why" in total) return total;
  if ("why" in dead) return dead;
  const limits = deflectionLimits(brittle);
  return all.panels.map(({ panel: p }, k) => {
    // the panel's own largest, from the level of the columns round it
    let worst = 0, live = 0;
    for (let c = 0; c < first.own.length; c++) {
      if (first.own[c] !== k) continue;
      const i = Math.floor(c / rows), j = c % rows;
      for (const v of [first.mesh.nodeOf[i * (rows + 1) + j], first.mesh.nodeOf[(i + 1) * (rows + 1) + j + 1]]) {
        const l = Math.max(0, total.result.w[v] - dead.result.w[v]), held = dead.result.w[v] + DEFLECTION.sustainedLive * l;
        live = Math.max(live, l);
        worst = Math.max(worst, (limits.after ? l : total.result.w[v]) + DEFLECTION.creep * held);
      }
    }
    const span = Math.max(p.max.x - p.min.x, p.max.y - p.min.y), allowed = span / limits.total, liveAllowed = span / limits.live;
    return { panel: p.id, total: worst, allowed, live, liveAllowed, span, ok: worst <= allowed && live <= liveAllowed };
  });
}

/** the plate's moments, on the sides of its cells (raftSprings.ts) */
export const flatMoments = (f: FlatFloor) => gridMoments(f.xs, f.ys, f.mesh.triOf, f.result);

export interface FlatCheck {
  panel: string;
  dir: "X" | "Y";
  /** the strips' moments, kN·m/m: over the columns' faces (top) and in the span (bottom), averaged over each strip */
  csTop: number;
  csBot: number;
  msTop: number;
  msBot: number;
  /** the largest of the steel the plate asks for ÷ the strips' own, and the strip it is in */
  use: number;
  in: "csTop" | "csBot" | "msTop" | "msBot";
  /** the steel it asks in each, mm² a metre (Infinity: more than the slab's thickness takes) */
  steel: Record<"csTop" | "csBot" | "msTop" | "msBot", number>;
}

/** Each panel's strips, each way: what the plate asks (ultimate loads) against the steel the strips were given. */
export function flatChecks(g: FlatGrid, f: FlatFloor, inputs: DesignInputs): FlatCheck[] {
  const field = { xs: f.xs, ys: f.ys, ...flatMoments(f) } as RaftField, d = g.t - 30, out: FlatCheck[] = [];
  for (const { panel: p, slab } of g.panels) {
    if (!slab?.strips) continue;
    for (const dir of ["X", "Y"] as const) {
      const X = dir === "X", [s0, s1, a0, a1] = X ? [p.min.x, p.max.x, p.min.y, p.max.y] : [p.min.y, p.max.y, p.min.x, p.max.x], cs = Math.min(s1 - s0, a1 - a0) / 4;
      const m = (s: number, u: number, v: number) => stripMoment(field, dir, s, (u + v) / 2, (v - u) / 2) ?? 0;
      const need = { csTop: 0, csBot: 0, msTop: 0, msBot: 0 }, top = { m: 0, use: 0 };
      const steel = (v: number, depth: number) => (v <= 0 ? 0 : (flexureSteel(v, 1000, depth, inputs.fcu, inputs.fy) ?? Infinity));
      for (const [line, side] of [[s0, 1], [s1, -1]]) {
        const face = (across: number) => { const c = g.columns.find((k) => Math.abs((X ? k.at.x : k.at.y) - line) < NEAR && Math.abs((X ? k.at.y : k.at.x) - across) < NEAR); return { at: line + (side * (c ? (X ? c.w : c.d) : 0)) / 2, c }; };
        for (const [across, u, v] of [[a0, a0, a0 + cs], [a1, a1 - cs, a1]]) {
          const { at, c } = face(across), v0 = -m(at, u, v);
          // a drop panel deepens the part of the strip it is under
          const drop = c && g.drops.find((q) => c.at.x >= q.min.x && c.at.x <= q.max.x && c.at.y >= q.min.y && c.at.y <= q.max.y);
          const part = drop ? Math.max(0, Math.min(X ? drop.max.y : drop.max.x, v) - Math.max(X ? drop.min.y : drop.min.x, u)) / (v - u) : 0;
          need.csTop = Math.max(need.csTop, steel(v0, d + (drop ? drop.extra * part : 0))); top.m = Math.max(top.m, v0);
        }
        const far = Math.max(...[a0, a1].map((q) => side * (face(q).at - line)));
        need.msTop = Math.max(need.msTop, -m(line + side * far, a0 + cs, a1 - cs));
      }
      for (let k = 1; k < 20; k++) {
        const s = s0 + ((s1 - s0) * k) / 20;
        need.csBot = Math.max(need.csBot, (m(s, a0, a0 + cs) + m(s, a1 - cs, a1)) / 2);
        need.msBot = Math.max(need.msBot, m(s, a0 + cs, a1 - cs));
      }
      const asks = { csTop: need.csTop, csBot: steel(need.csBot, d), msTop: steel(need.msTop, d), msBot: steel(need.msBot, d) }, has = slab.strips;
      const uses = { csTop: asks.csTop / has.csTop.area, csBot: asks.csBot / has.csBot.area, msTop: asks.msTop / has.msTop.area, msBot: asks.msBot / has.msBot.area };
      const at = (Object.keys(uses) as FlatCheck["in"][]).reduce((a, b) => (uses[b] > uses[a] ? b : a));
      out.push({ panel: p.id, dir, csTop: top.m, csBot: need.csBot, msTop: need.msTop, msBot: need.msBot, use: uses[at], in: at, steel: asks });
    }
  }
  return out;
}

/** the punching rows of a storey of the model, with their drop panels */
export function punchingOf(design: DesignResult, kind: string, floor?: number): PunchingCheck[] {
  // (a hollow-block floor's rows are of its own columns inside a panel: a floor with none has none, and does not show the design floor's)
  const typical = kind === "typical" ? design.punching ?? [] : (design.punching ?? []).filter((p) => !p.ribs);
  if (kind === "ground") return design.basement?.punching ?? typical;
  if (kind === "roof") return design.roof?.punching ?? typical;
  return (floor === undefined ? undefined : design.otherFloors?.[floor]?.punching) ?? typical;
}

/** mm added to the slab at a time, and the most rounds of design */
const THICKER = 20, ROUNDS = 6;

/**
 * The flat floors of the finished building against their own plates: the lowest and the highest slab of each plan, as the
 * 3-D view shows them. What asks for more than it was given is designed again; what still does in the end is named.
 */
export function settleFlat(layout: Layout, inputs: DesignInputs, design: (inputs: DesignInputs) => DesignResult): DesignResult {
  let r = design(inputs);
  if (inputs.system !== "flat") return r;
  let given: NonNullable<DesignInputs["flatNeeds"]> = inputs.flatNeeds ?? { t: 0, strips: {}, shares: {} };
  for (let round = 1; ; round++) {
    const over = new Set<string>(), sags = new Set<string>();
    let sag: { near: number; ask: () => FlatDeflection[] | NoPlate } | null = null;
    let thicker = false, load = false;
    const next = { ...given, strips: { ...given.strips }, shares: { ...given.shares } };
    withCode(inputs.profile, () => {
      const model = buildModel(layout, r, inputs), keys = model.storeys.map((s) => `${s.kind}|${s.floor ?? ""}`);
      const brittle = layout.beams.some((b) => b.carriesWall);
      for (let top = 0; top < keys.length; top++) {
        if (keys.indexOf(keys[top]) !== top && keys.lastIndexOf(keys[top]) !== top) continue;
        const st = model.storeys[top], rows = punchingOf(r, st.kind, st.floor), openings = (st.floor === undefined ? layout : r.otherFloors?.[st.floor]?.layout ?? layout).openings ?? [];
        const grid = (f: Partial<Record<Pattern, number>>) => flatGridOf(model, inputs, top, f, rows, openings);
        const g = grid(model.combos[0].factors), f = solveFlat(g, undefined, 1, true);
        if ("why" in f) continue;
        for (const c of flatChecks(g, f, inputs)) {
          if (c.use <= 1.005) continue;
          over.add(c.panel);
          if (!Object.values(c.steel).every(Number.isFinite)) { thicker = true; continue; }
          const was = next.strips[c.panel] ?? { csTop: 0, csBot: 0, msTop: 0, msBot: 0 };
          next.strips[c.panel] = { csTop: Math.max(was.csTop, c.steel.csTop), csBot: Math.max(was.csBot, c.steel.csBot), msTop: Math.max(was.msTop, c.steel.msTop), msBot: Math.max(was.msBot, c.steel.msBot) };
        }
        // an inner column takes the plate's load where it is more than the strips' (at an edge the beams bring theirs straight to it)
        for (const p of rows) {
          const v = f.reactions.get(p.id);
          if (p.kind !== "interior" || v === undefined || !(p.v > 0) || v <= p.v * 1.01) continue;
          next.shares[p.id] = Math.max(next.shares[p.id] ?? 1, (p.share * v) / p.v); load = true;
        }
        // (cracked and after years a slab sags some six times this at most: a floor far from its limit is not solved again)
        const near = (Math.max(...f.result.w) * 8 * 250) / Math.min(...g.panels.map(({ panel: p }) => Math.max(p.max.x - p.min.x, p.max.y - p.min.y)));
        if (near > 1 && near > (sag?.near ?? 0)) sag = { near, ask: () => flatDeflection(grid, inputs, brittle) };
      }
      // the floor that sags most, once its strength is settled
      const d = !over.size && !load ? (sag as { ask: () => FlatDeflection[] | NoPlate } | null)?.ask() : undefined;
      if (d && !("why" in d)) for (const s of d) if (!s.ok) sags.add(s.panel);
    });
    if (!over.size && !sags.size && !load) return r;
    if (round === ROUNDS) return over.size || sags.size ? { ...r, warnings: [...r.warnings, ...(over.size ? [`flat-analysis:${[...over].join("، ")}`] : []), ...(sags.size ? [`flat-deflection:${[...sags].join("، ")}`] : [])] } : r;
    // (a thicker slab: its strips' steel is worked out afresh)
    given = thicker || sags.size ? { t: r.slabThickness + THICKER, strips: {}, shares: next.shares } : next;
    r = design({ ...inputs, flatNeeds: given });
  }
}
