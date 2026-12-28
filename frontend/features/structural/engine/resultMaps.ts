// Result maps: the bending moments, the deflection and the soil pressure of a floor's slabs and of the raft, point by point.
//
// Nothing here designs anything: the maps show an analysis beside the design, and no size or steel is taken from them.
//
// · A floor's solid slabs are one continuous plate (plate.ts) over the beams: held along every panel's sides, turning
//   over them freely. The rectangular panels are designed by the code's coefficients, not by this analysis, so the two
//   differ — as a hand calculation and SAFE do. A panel that is not a rectangle is solved alone on its own outline
//   (slabPlate.ts), and so is each group of panels of one thickness: where the slab runs on past a side that is not in
//   the same plate, it is taken fixed there.
// · A flat slab floor is one plate on its columns (flatPlate.ts): what its strips, its punching and its thickness were
//   checked with. The slab over a column's own section is not on the map: its moment is taken at the column's face.
// · The raft is the plate on soil springs its steel was designed from (raftSprings.ts), one soil at a time.
//
// What the maps are not, and the page says so: the beams do not deflect; the concrete is uncracked and does not creep;
// ribbed slabs are not in them (grillage.ts has their ribs); balconies and the pieces of slab
// outside the grid neither; a spring's displacement is not the settlement of the soil.
import type { BuildingModel, Pattern } from "./buildingModel";
import { concreteE } from "./codes/active";
import { flatGridOf, flatMoments, solveFlat } from "./flatPlate";
import type { PunchingCheck } from "./punching";
import { raftModelOf, type RaftDesign } from "./footings";
import { solvePlate, type PlateMesh } from "./plate";
import { polygonArea } from "./polygon";
import { gridLines, gridMoments, gridPlate, solveRaft } from "./raftSprings";
import { isPlatePanel, plateMesh } from "./slabPlate";
import type { DesignInputs, Layout, Pt, SlabDesign, SlabPanel } from "./types";

/** w: deflection, mm · mx, my, mxy: moments, kN·m/m (tension at the bottom positive) · q: soil pressure, kN/m² */
export type MapKind = "w" | "mx" | "my" | "mxy" | "q";
export type Skipped = { id: string; why: "ribbed" | "flat" | "outline" | "failed" };

export interface PanelResult {
  id: string;
  thickness: number;
  /** the load it was solved for, kN/m² */
  load: number;
  design?: SlabDesign;
  /** the smallest and the largest of each result in it */
  range: Partial<Record<MapKind, [number, number]>>;
}

export interface ResultMap {
  /** corners, mm (drawing coordinates), and the results at each */
  nodes: Pt[];
  values: Partial<Record<MapKind, number[]>>;
  tris: [number, number, number][];
  /** per triangle: its panel (index into `panels`), −1 in a raft */
  of: number[];
  panels: PanelResult[];
  skipped: Skipped[];
  /** a flat slab floor: it is on columns, with no beams inside */
  flat?: boolean;
  /** supports' reactions ÷ load, the furthest from 1 of the analyses in the map */
  equilibrium: number;
}

/** cells no smaller than this, mm; as many as this over a floor's slabs; beam lines this near made one */
const SLAB_CELL = 250, SLAB_CELLS = 2400, NEAR = 100;
/** a floor with no more outlines than this has them meshed twice as fine as the design does */
const FEW = 3;
const NU = 0.2; // concrete, uncracked
const empty = (): ResultMap => ({ nodes: [], values: {}, tris: [], of: [], panels: [], skipped: [], equilibrium: 1 });

function add(to: ResultMap, nodes: Pt[], tris: [number, number, number][], of: (t: number) => number, values: Partial<Record<MapKind, ArrayLike<number>>>, equilibrium: number) {
  const n0 = to.nodes.length;
  for (const p of nodes) to.nodes.push(p);
  tris.forEach(([a, b, c], t) => { to.tris.push([a + n0, b + n0, c + n0]); to.of.push(of(t)); });
  for (const [k, v] of Object.entries(values) as [MapKind, ArrayLike<number>][]) { const list = (to.values[k] ??= []); for (let i = 0; i < v.length; i++) list.push(v[i]); }
  if (Math.abs(equilibrium - 1) > Math.abs(to.equilibrium - 1)) to.equilibrium = equilibrium;
}

/** the mean of the values that are there (NaN: off the plate) */
const mean = (...v: number[]) => { let s = 0, n = 0; for (const x of v) if (!Number.isNaN(x)) { s += x; n++; } return n ? s / n : 0; };

/**
 * The moments at the corners of a grid's cells. A Morley side has one moment across it, the same from both its cells:
 * Mx is read on the upright sides and My on the level ones, so the peak over a beam is read at the beam.
 */
function atCorners(xs: number[], ys: number[], nodeOf: Int32Array, count: number, f: { mx: Float64Array; my: Float64Array; mxy: Float64Array }) {
  const nx = xs.length - 1, ny = ys.length - 1, mx = new Float64Array(count), my = new Float64Array(count), mxy = new Float64Array(count);
  const cell = (i: number, j: number) => (i < 0 || j < 0 || i >= nx || j >= ny ? NaN : f.mxy[i * ny + j]);
  for (let i = 0; i <= nx; i++)
    for (let j = 0; j <= ny; j++) {
      const n = nodeOf[i * (ny + 1) + j];
      if (n < 0) continue;
      mx[n] = mean(j > 0 ? f.mx[i * ny + j - 1] : NaN, j < ny ? f.mx[i * ny + j] : NaN);
      my[n] = mean(i > 0 ? f.my[(i - 1) * (ny + 1) + j] : NaN, i < nx ? f.my[i * (ny + 1) + j] : NaN);
      mxy[n] = mean(cell(i - 1, j - 1), cell(i, j - 1), cell(i - 1, j), cell(i, j));
    }
  return { mx, my, mxy };
}

const nearest = (lines: number[], v: number) => { let b = 0; for (let i = 1; i < lines.length; i++) if (Math.abs(lines[i] - v) < Math.abs(lines[b] - v)) b = i; return b; };

type Item = { k: number; p: SlabPanel; q: number };

/** the rectangular panels of one thickness, solved together */
function solveGrid(map: ResultMap, items: Item[], t: number, E: number, openings: NonNullable<Layout["openings"]>) {
  const x0 = Math.min(...items.map((s) => s.p.min.x)), x1 = Math.max(...items.map((s) => s.p.max.x));
  const y0 = Math.min(...items.map((s) => s.p.min.y)), y1 = Math.max(...items.map((s) => s.p.max.y));
  const holes = openings.filter((o) => items.some(({ p }) => o.at.x > p.min.x && o.at.x < p.max.x && o.at.y > p.min.y && o.at.y < p.max.y));
  const wantX = [...items.flatMap((s) => [s.p.min.x, s.p.max.x]), ...holes.flatMap((o) => [o.at.x - o.w / 2, o.at.x + o.w / 2])];
  const wantY = [...items.flatMap((s) => [s.p.min.y, s.p.max.y]), ...holes.flatMap((o) => [o.at.y - o.h / 2, o.at.y + o.h / 2])];
  let size = Math.max(SLAB_CELL, Math.sqrt(items.reduce((s, { p }) => s + (p.max.x - p.min.x) * (p.max.y - p.min.y), 0) / 1600)), near = NEAR, xs: number[] = [], ys: number[] = [];
  for (let k = 0; k < 12; k++) {
    xs = gridLines(x0, x1, wantX, size, near); ys = gridLines(y0, y1, wantY, size, near);
    if ((xs.length - 1) * (ys.length - 1) <= SLAB_CELLS) break;
    size *= 1.2; near *= 1.1;
  }
  const nx = xs.length - 1, ny = ys.length - 1;
  const box = items.map(({ p }) => ({ i0: nearest(xs, p.min.x), i1: nearest(xs, p.max.x), j0: nearest(ys, p.min.y), j1: nearest(ys, p.max.y) }));
  const own = new Int32Array(nx * ny).fill(-1), shaft = new Uint8Array(nx * ny);
  box.forEach((b, s) => { for (let i = b.i0; i < b.i1; i++) for (let j = b.j0; j < b.j1; j++) own[i * ny + j] = s; });
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2;
      const o = holes.find((h) => Math.abs(x - h.at.x) < h.w / 2 && Math.abs(y - h.at.y) < h.h / 2);
      if (o) { own[i * ny + j] = -1; shaft[i * ny + j] = o.kind === "shaft" ? 1 : 0; }
    }
  const g = gridPlate(xs, ys, (i, j) => own[i * ny + j] >= 0);
  if (!g.mesh.tris.length) return false;
  const loads = new Float64Array(g.mesh.nodes.length), of: number[] = [];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const s = own[i * ny + j];
      if (s < 0) continue;
      const k = g.triOf[i * ny + j], a = ((xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j])) / 2e6;
      for (const tr of [k, k + 1]) { of[tr] = items[s].k; for (const n of g.mesh.tris[tr]) loads[n] += (items[s].q * a) / 3; }
    }
  // the beams: every panel is held along its sides
  const held = new Set<number>();
  for (const b of box) {
    for (let i = b.i0; i <= b.i1; i++) for (const j of [b.j0, b.j1]) held.add(g.nodeOf[i * (ny + 1) + j]);
    for (let j = b.j0; j <= b.j1; j++) for (const i of [b.i0, b.i1]) held.add(g.nodeOf[i * (ny + 1) + j]);
  }
  held.delete(-1);
  const ix = new Map(xs.map((v, i) => [v, i])), iy = new Map(ys.map((v, j) => [v, j]));
  const cellAt = (i: number, j: number) => (i < 0 || j < 0 || i >= nx || j >= ny ? -1 : i * ny + j);
  const r = solvePlate({
    mesh: g.mesh, t, E, nu: NU, q: 0, loads, points: [...held].map((n) => g.mesh.nodes[n]),
    support: (a, b) => {
      const up = a.x === b.x, i = Math.min(ix.get(a.x)!, ix.get(b.x)!), j = Math.min(iy.get(a.y)!, iy.get(b.y)!);
      const c0 = up ? cellAt(i - 1, j) : cellAt(i, j - 1), c1 = cellAt(i, j);
      const first = c0 >= 0 && own[c0] >= 0, s = own[first ? c0 : c1], q = box[s], cont = items[s].p.cont;
      const side = up ? (first ? i === q.i1 && "right" : i === q.i0 && "left") : first ? j === q.j1 && "top" : j === q.j0 && "bottom";
      if (side) return cont[side] ? "fixed" : "simple";
      // the edge of an opening: a lift's walls hold the slab, a well leaves it free
      const out = first ? c1 : c0;
      return out >= 0 && shaft[out] ? "simple" : "free";
    },
  });
  if (!r || Math.abs(r.equilibrium - 1) > 0.01) return false;
  add(map, g.mesh.nodes, g.mesh.tris, (k) => of[k], { w: r.w, ...atCorners(xs, ys, g.nodeOf, g.mesh.nodes.length, gridMoments(xs, ys, g.triOf, r)) }, r.equilibrium);
  return true;
}

type Outline = { mesh: PlateMesh; w: number[]; mx: Float64Array; my: Float64Array; mxy: Float64Array; equilibrium: number };
const OUTLINES = new WeakMap<SlabPanel, Map<number, Outline | null>>();

/** a panel that is not a rectangle, on its own outline: solved once for 1 kN/m² on a slab of unit stiffness, the rest are its multiples */
function solveOutline(map: ResultMap, { k, p, q }: Item, t: number, E: number, finer: number) {
  let per = OUTLINES.get(p);
  if (!per) OUTLINES.set(p, (per = new Map()));
  if (!per.has(finer)) per.set(finer, outline(p, finer));
  const u = per.get(finer);
  if (!u) return false;
  const D = (E * (t / 1000) ** 3) / (12 * (1 - NU * NU)), by = (v: ArrayLike<number>, f: number) => Float64Array.from(v, (x) => x * f);
  add(map, u.mesh.nodes, u.mesh.tris, () => k, { w: by(u.w, q / D), mx: by(u.mx, q), my: by(u.my, q), mxy: by(u.mxy, q) }, u.equilibrium);
  return true;
}

function outline(p: SlabPanel, finer: number): Outline | null {
  const m = plateMesh(p, p.wells ?? [], finer);
  if (!m) return null;
  const nu = NU, r = solvePlate({ mesh: m.mesh, t: 1000, E: 12 * (1 - nu * nu), nu, q: 1, support: m.support((side) => !!p.edgeCont?.[side]) });
  if (!r || Math.abs(r.equilibrium - 1) > 0.01 || !r.moments.length) return null;
  // a corner's moments: those of the triangles round it, by their areas; on a fixed side, the moment the side itself gives
  const n = m.mesh.nodes.length, sum = [0, 1, 2].map(() => new Float64Array(n)), w = new Float64Array(n);
  m.mesh.tris.forEach((tr, i) => { const e = r.moments[i]; for (const c of tr) { w[c] += e.area; sum[0][c] += e.area * e.mx; sum[1][c] += e.area * e.my; sum[2][c] += e.area * e.mxy; } });
  for (const s of sum) for (let i = 0; i < n; i++) s[i] /= w[i] || 1;
  const at = new Map(m.mesh.nodes.map((c, i) => [c, i])), fix = new Map<number, [number, number, number, number]>();
  for (const e of r.edgeMoments) {
    const L = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) || 1, x = (e.b.y - e.a.y) / L, y = -(e.b.x - e.a.x) / L;
    for (const c of [e.a, e.b]) {
      const f = fix.get(at.get(c)!) ?? [0, 0, 0, 0];
      fix.set(at.get(c)!, [f[0] + e.m * (x * x + nu * y * y), f[1] + e.m * (y * y + nu * x * x), f[2] + e.m * (1 - nu) * x * y, f[3] + 1]);
    }
  }
  for (const [i, f] of fix) for (let c = 0; c < 3; c++) sum[c][i] = f[c] / f[3];
  return { mesh: m.mesh, w: r.w, mx: sum[0], my: sum[1], mxy: sum[2], equilibrium: r.equilibrium };
}

/** The solid slabs of a storey under the model's load patterns times `factors`. */
export function slabMap(model: BuildingModel, inputs: DesignInputs, storey: number, factors: Partial<Record<Pattern, number>>, openings: NonNullable<Layout["openings"]> = [], punching: PunchingCheck[] = []): ResultMap {
  const flat = model.members?.length ? flatMap(model, inputs, storey, factors, openings, punching) : null;
  if (flat) return flat;
  const map = empty(), E = concreteE(inputs.fcu) * 1000, rects = new Map<number, Item[]>(), own: { item: Item; t: number }[] = [];
  const failed = (ids: string[]) => map.skipped.push(...ids.map((id) => ({ id, why: "failed" as const })));
  for (const s of model.panels.filter((q) => q.storey === storey)) {
    const p = s.panel, kind = s.slab?.kind ?? "solid", t = s.slab?.thickness ?? model.storeys[storey].slabThickness;
    if (kind !== "solid") { map.skipped.push({ id: p.id, why: kind }); continue; }
    // (a rectangle that does not fill its own box is a slanted one, or one cut short)
    const plate = isPlatePanel(p) || (!!p.poly && polygonArea(p.poly) < 0.99 * (p.max.x - p.min.x) * (p.max.y - p.min.y));
    if (!plate && (p.irregular || p.cutFactor !== undefined) && !p.poly) { map.skipped.push({ id: p.id, why: "outline" }); continue; }
    const q = s.dead * (factors.DEAD ?? 0) + s.sdl * (factors.SDL ?? 0) + s.live * (factors.LIVE ?? 0);
    const item = { k: map.panels.push({ id: p.id, thickness: t, load: q, ...(s.slab ? { design: s.slab } : {}), range: {} }) - 1, p, q };
    if (!plate) rects.set(t, [...(rects.get(t) ?? []), item]);
    else own.push({ item, t });
  }
  for (const { item, t } of own) if (!solveOutline(map, item, t, E, own.length > FEW ? 1 : 2)) failed([item.p.id]);
  for (const [t, items] of rects) if (!solveGrid(map, items, t, E, openings)) failed(items.map((s) => s.p.id));
  ranges(map);
  return map;
}

/** a flat slab floor; null where the floor is not one */
function flatMap(model: BuildingModel, inputs: DesignInputs, storey: number, factors: Partial<Record<Pattern, number>>, openings: NonNullable<Layout["openings"]>, punching: PunchingCheck[]): ResultMap | null {
  const g = flatGridOf(model, inputs, storey, factors, punching, openings), f = solveFlat(g, undefined, 1, true), map = empty();
  if ("why" in f) {
    if (f.why === "none") return null;
    const why = f.why;
    return { ...map, flat: true, skipped: g.panels.map(({ panel }) => ({ id: panel.id, why })) };
  }
  for (const { panel: p, slab, q } of g.panels) map.panels.push({ id: p.id, thickness: g.t, load: q, ...(slab ? { design: slab } : {}), range: {} });
  const rows = f.ys.length - 1, of: number[] = [], tris: [number, number, number][] = [];
  f.own.forEach((panel, c) => {
    if (panel < 0) return;
    const x = (f.xs[Math.floor(c / rows)] + f.xs[Math.floor(c / rows) + 1]) / 2, y = (f.ys[c % rows] + f.ys[(c % rows) + 1]) / 2;
    if (g.columns.some((k) => Math.abs(x - k.at.x) < k.w / 2 && Math.abs(y - k.at.y) < k.d / 2)) return;
    for (const t of [f.mesh.triOf[c], f.mesh.triOf[c] + 1]) { tris.push(f.mesh.mesh.tris[t]); of.push(panel); }
  });
  add(map, f.mesh.mesh.nodes, tris, (k) => of[k], { w: f.result.w, ...atCorners(f.xs, f.ys, f.mesh.nodeOf, f.mesh.mesh.nodes.length, flatMoments(f)) }, f.equilibrium);
  ranges(map);
  return { ...map, flat: true };
}

function ranges(map: ResultMap) {
  map.tris.forEach((t, i) => {
    const p = map.panels[map.of[i]];
    if (!p) return;
    for (const [k, v] of Object.entries(map.values) as [MapKind, number[]][]) {
      const r = (p.range[k] ??= [Infinity, -Infinity]);
      for (const n of t) { r[0] = Math.min(r[0], v[n]); r[1] = Math.max(r[1], v[n]); }
    }
  });
}

/** how stiff a soil the raft is shown on, against the estimate from its allowable pressure */
export const SOILS = [0.5, 1, 2] as const;

/**
 * The raft on one of the soils it was designed on. Its moments are for the ultimate loads, its pressure and its
 * displacement for the working ones with the raft's own weight — as the foundation's card gives them.
 */
export function raftMap(raft: RaftDesign, soil: number): ResultMap | null {
  const m = raftModelOf(raft);
  if (!m || !raft.springs) return null;
  const f = solveRaft(m.rects, raft.h, m.E, m.ks * soil, m.cols);
  if (!f) return null;
  const g = gridPlate(f.xs, f.ys, (i, j) => !Number.isNaN(f.mxy[i * (f.ys.length - 1) + j]));
  const work = raft.qAverage / (m.cols.reduce((s, c) => s + c.p, 0) / raft.area);
  const w = new Float64Array(g.mesh.nodes.length), q = new Float64Array(g.mesh.nodes.length);
  g.nodeOf.forEach((n, k) => { if (n >= 0) { w[n] = f.w[k] * work; q[n] = Math.max(0, (m.ks * soil * f.w[k]) / 1000) * work; } });
  const map = empty();
  add(map, g.mesh.nodes, g.mesh.tris, () => -1, { w, q, ...atCorners(f.xs, f.ys, g.nodeOf, g.mesh.nodes.length, f) }, f.equilibrium);
  return map;
}

/** The triangle a point is in and the results there; null off the slab. */
export function sampleAt(map: ResultMap, at: Pt): { panel: number; values: Partial<Record<MapKind, number>> } | null {
  for (let t = 0; t < map.tris.length; t++) {
    const [a, b, c] = map.tris[t].map((n) => map.nodes[n]);
    const D = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (!D) continue;
    const v = ((at.x - a.x) * (c.y - a.y) - (c.x - a.x) * (at.y - a.y)) / D, u = ((b.x - a.x) * (at.y - a.y) - (at.x - a.x) * (b.y - a.y)) / D;
    if (v < -1e-9 || u < -1e-9 || u + v > 1 + 1e-9) continue;
    const values: Partial<Record<MapKind, number>> = {};
    for (const [k, list] of Object.entries(map.values) as [MapKind, number[]][]) values[k] = list[map.tris[t][0]] * (1 - u - v) + list[map.tris[t][1]] * v + list[map.tris[t][2]] * u;
    return { panel: map.of[t], values };
  }
  return null;
}

/** The smallest and the largest value of a result, and where each is. */
export function extremes(map: ResultMap, kind: MapKind): { min: number; max: number; minAt: Pt; maxAt: Pt } | null {
  const v = map.values[kind];
  if (!v?.length) return null;
  let a = 0, b = 0;
  v.forEach((x, i) => { if (x < v[a]) a = i; if (x > v[b]) b = i; });
  return { min: v[a], max: v[b], minAt: map.nodes[a], maxAt: map.nodes[b] };
}

/** a round step no smaller than v */
function round(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  return p * [1, 2, 2.5, 5, 10].find((m) => m * p >= v * (1 - 1e-9))!;
}

/** The values the colours change at: round ones; for a result with two signs, zero is one of them and both sides have the same step. */
export function mapLevels(map: ResultMap, kind: MapKind): number[] {
  const e = extremes(map, kind);
  if (!e) return [];
  const big = Math.max(Math.abs(e.min), Math.abs(e.max));
  if (!(big > 1e-9)) return [0, 1];
  const step = round(big / (e.min < -1e-6 * big ? 5 : 8));
  const lo = e.min < -1e-6 * big ? Math.floor(e.min / step - 1e-9) : 0, hi = Math.max(lo + 1, Math.ceil(e.max / step - 1e-9));
  return Array.from({ length: hi - lo + 1 }, (_, k) => Math.round((lo + k) * step * 1e6) / 1e6);
}

/** The slab cut along the levels: every piece lies between two neighbouring ones (`band`, from the lowest). */
export function mapBands(map: ResultMap, kind: MapKind, levels: number[]): { band: number; pts: Pt[] }[] {
  const v = map.values[kind], out: { band: number; pts: Pt[] }[] = [];
  if (!v) return out;
  type C = { x: number; y: number; v: number };
  const cut = (poly: C[], level: number, above: boolean): C[] => {
    const res: C[] = [], inn = (c: C) => (above ? c.v >= level : c.v <= level);
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      if (inn(a)) res.push(a);
      if (inn(a) !== inn(b)) { const f = (level - a.v) / (b.v - a.v); res.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, v: level }); }
    });
    return res;
  };
  for (const t of map.tris) {
    const tri: C[] = t.map((n) => ({ ...map.nodes[n], v: v[n] }));
    const lo = Math.min(...tri.map((c) => c.v)), hi = Math.max(...tri.map((c) => c.v));
    for (let k = 0; k + 1 < levels.length; k++) {
      const first = k === 0, last = k + 2 === levels.length;
      if ((!last && lo >= levels[k + 1]) || (!first && hi < levels[k])) continue;
      if (hi === lo && !first && lo === levels[k] && lo >= levels[k + 1]) continue;
      let poly = tri;
      if (!first && lo < levels[k]) poly = cut(poly, levels[k], true);
      if (!last && hi > levels[k + 1]) poly = cut(poly, levels[k + 1], false);
      if (poly.length >= 3) out.push({ band: k, pts: poly });
    }
  }
  return out;
}
