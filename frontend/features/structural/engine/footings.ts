// Preliminary isolated footings (ECP 203): area from the allowable soil
// pressure, depth from punching shear, bottom mesh from bending; then the
// same again with the earthquake's moment at the column's foot (footingQuake.ts).
import { punchAtEdge, raftReach } from "./raftPunching";
import { standingPockets } from "./pocketCorner";
import type { BarSet, Column, DesignInputs, DesignResult, Layout } from "./types";
import { flexureSteel } from "./design";
import { quakeUp } from "./lateral";
import { faceForces, footActions, forStrength, punchingWithMoment, quakeAxial, soilWithQuake, strengthPressure, QUAKE_WORKING, type FootingQuake } from "./footingQuake";
import { DEAD_FACTOR, family, WORKING_DIVISOR, seismicAxial, concreteE, lapDiameters, punchingQcupFooting, shearQcu, slabMinSteel } from "./codes/active";
import { checkFooting, type FootingCheck } from "./footingCheck";
import { CRACK_LIMIT, crackWidth } from "./crackWidth";
import { FOOTING_COVER } from "./foundationDetailing";
import { raftMoments, subgradeModulus, type RaftColumn } from "./raftSprings";
import { CASTABLE, coreAction, coreFootings, clearInside } from "./coreFooting";
import { coreLoads } from "./coreSupport";
import { plotRects } from "./siteWorks";
import { bendingPressure, planSection, weightIsWhole } from "./standingWeight";

export interface FootingDesign {
  id: string; // column id it carries
  type: string; // F1, F2…
  at: { x: number; y: number };
  /** L along the column's long side, B across it (mm) */
  L: number;
  B: number;
  h: number; // reinforced concrete thickness (mm)
  orient: "X" | "Y"; // direction of L
  meshL: BarSet; // bars running along L
  meshB: BarSet; // bars running along B
  pWork: number; // working load kN
  /**
   * combined footing (قاعدة مشتركة): the columns it carries, offsets from `at`
   * (mm, L along X), and its top mesh for the hogging between the columns
   */
  parts?: { id: string; dx: number; dy: number; w: number; d: number }[]; // w along X, d along Y (mm)
  top?: BarSet;
  /** the soil under it with the earthquake's moments (absent: no lateral design, or a basement) */
  quake?: FootingQuake;
  /** a footing that stands alone: its strength on the size and the bars it has (footingCheck.ts) */
  check?: FootingCheck;
  /** it stands under a lift's or a stair's concrete walls (coreFooting.ts): the ultimate load they bring, kN */
  core?: number;
}

export const PC_PROJECTION = 200; // plain concrete beyond the footing, each side (mm)
export const PC_THICKNESS = 300;

/** the ultimate load a column brings to its foundation: without the 10 % its own design adds for eccentricity */
export const load = (c: { pu: number; axial?: number }) => c.axial ?? c.pu;
const area = (d: number) => (Math.PI * d * d) / 4;
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

function footingBars(asPerM: number): BarSet {
  for (const dia of [12, 14, 16, 18, 20, 22, 25]) {
    const n = Math.max(5, Math.ceil(asPerM / area(dia)));
    if (n <= 9) return { count: n, dia, label: `${n}Φ${dia}/m'`, area: n * area(dia) };
  }
  const n = Math.ceil(asPerM / area(25));
  return { count: n, dia: 25, label: `${n}Φ25/m'`, area: n * area(25) };
}

/** bottom bars added to the raft's mesh under a column, one way */
export interface RaftExtra {
  /** the column */
  id: string;
  /** the bars' direction */
  dir: "X" | "Y";
  /** E1, E2 …: bars of one number, size, width and length */
  mark: string;
  /** per metre, in the gaps of the bottom mesh */
  bars: BarSet;
  /** bars in all, over `width` mm centred on the column */
  count: number;
  width: number;
  /** from the column's centre to the two ends of the bars, mm (towards the smaller and the larger coordinate) */
  back: number;
  fore: number;
}

/** punching of the raft round one column, at d/2 from it, with the raft's final thickness */
export interface RaftPunch {
  id: string;
  type: string;
  /** the column's section, mm, and its ultimate load, kN */
  b: number;
  t: number;
  p: number;
  /** stress and strength, N/mm², and the one over the other */
  q: number;
  qc: number;
  ratio: number;
  /** the raft is not all round it: the plot's edge is near, and governs */
  edge: boolean;
  /** the earthquake (or the wind) governs: the load present with it, kN, and the column's moment, kN·m */
  quake?: { p: number; m: number };
}
/** the plain concrete under a foundation: how far it stands out and its thickness, mm (under a pile cap a blinding layer only) */
export const plainUnder = (piles: boolean) => (piles ? { out: 100, t: 100 } : { out: PC_PROJECTION, t: PC_THICKNESS });

export interface RaftDesign {
  /** bounding box of the raft, mm (the raft itself follows the building: outline) */
  x0: number; y0: number; x1: number; y1: number;
  h: number;
  bottom: BarSet; // each direction
  top: BarSet; // each direction
  /** soil pressure under working loads, kN/m²: the largest, at the edge nearest the loads' resultant */
  qWork: number;
  /** the average pressure (total load ÷ area), kN/m² */
  qAverage: number;
  /** the building with what stands beside it on the raft, unfactored, kN (absent: no 3-D analysis, the columns' loads were summed) */
  weight?: number;
  /** the edge pressure with the building's overturning by the earthquake or the wind, kN/m² (absent: no lateral design) */
  qQuake?: number;
  /** the loads' resultant from the raft's centroid, mm, and what it adds to the edge pressure (1 = centred) */
  eccentricity: { x: number; y: number; factor: number };
  span: number; // largest column spacing used for shear (mm)
  /** bottom bars added under the columns whose strip needs more than the mesh */
  extra: RaftExtra[];
  /** the raft solved on soil springs (raftSprings.ts); absent only when it could not be solved, and the hand rule was used */
  springs?: {
    /** the three soils it was solved on, kN/m³ */
    ks: number[];
    /** ultimate moments, kN·m/m: the largest at a column's face, away from the columns, and on top */
    under: number; field: number; top: number;
    /** the largest pressure anywhere under it on the stiffest of the soils, working loads, kN/m² */
    qPeak: number;
    /** part of it that lifts off the soil */
    lifted: number;
  };
  /** its widest crack under the working loads, where the concrete does crack (crackWidth.ts): a check, it changes no steel */
  crack?: { w: number; stress: number; at: "under" | "field" | "top" };
  /** punching round every column on it, the highest ratio first */
  punching: RaftPunch[];
  /** raft area, m² (the building outline grown by the projection) */
  area: number;
  /** the plain concrete's area under it, to its own outline, m² */
  pcArea?: number;
  /** edges of the raft and of the plain concrete under it (mm) */
  outline: { a: { x: number; y: number }; b: { x: number; y: number } }[];
  pcOutline: { a: { x: number; y: number }; b: { x: number; y: number } }[];
  /** distance of the raft edge beyond the building's column lines, mm */
  projection: number;
  /** ultimate weight of the lifts' and stairs' concrete walls standing on it, kN (coreSupport.ts) */
  core?: number;
}

/** more columns than this on one footing: it is solved as a small raft on soil springs, not by the hand rule for a pair */
const PAD_COLUMNS = 6;
/** a group that large asks for a raft under the whole building only when the footings take more than this part of the floor */
const PAD_FLOOR = 0.4;
/** cells of a small raft, mm */
const PAD_CELL = 300;

type Rect = { x0: number; y0: number; x1: number; y1: number };
/** what a raft was solved from (its plate, its columns' ultimate loads, the soil's estimated spring), for its result maps */
export interface RaftModel { rects: Rect[]; cols: RaftColumn[]; E: number; ks: number }
const RAFT_MODELS = new WeakMap<RaftDesign, RaftModel>();
export const raftModelOf = (r: RaftDesign): RaftModel | null => RAFT_MODELS.get(r) ?? null;
type Seg = { a: { x: number; y: number }; b: { x: number; y: number } };

/** the building as its foundations see it: a column on a transfer beam stands on no footing (its load is on the columns beside it) */
export function onGround(layout: Layout, design: DesignResult): { layout: Layout; design: DesignResult } {
  const up = new Set((design.transfers ?? []).filter((t) => t.ok && t.below > 0).map((t) => t.column));
  if (!up.size) return { layout, design };
  return { layout: { ...layout, columns: layout.columns.filter((c) => !up.has(c.id)) }, design: { ...design, columns: design.columns.filter((c) => !up.has(c.id)) } };
}

/** Area and edges of a union of rectangles (coordinate compression). */
export function rectUnion(rects: Rect[]): { area: number; edges: Seg[]; box: Rect } {
  if (!rects.length) return { area: 0, edges: [], box: { x0: 0, y0: 0, x1: 0, y1: 0 } };
  const X = [...new Set(rects.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b);
  const Y = [...new Set(rects.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const fill: boolean[][] = X.slice(1).map(() => new Array(Y.length - 1).fill(false));
  for (const r of rects) {
    const i0 = X.indexOf(r.x0), i1 = X.indexOf(r.x1), j0 = Y.indexOf(r.y0), j1 = Y.indexOf(r.y1);
    for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) fill[i][j] = true;
  }
  // enclosed gaps (light wells, a courtyard) are part of the raft: fill what
  // cannot be reached from outside
  const nx = X.length - 1, ny = Y.length - 1;
  const out: boolean[][] = fill.map((r) => r.map(() => false));
  const stack: [number, number][] = [];
  for (let i = 0; i < nx; i++) stack.push([i, 0], [i, ny - 1]);
  for (let j = 0; j < ny; j++) stack.push([0, j], [nx - 1, j]);
  while (stack.length) {
    const [i, j] = stack.pop()!;
    if (i < 0 || j < 0 || i >= nx || j >= ny || out[i][j] || fill[i][j]) continue;
    out[i][j] = true;
    stack.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (!out[i][j]) fill[i][j] = true;
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i < X.length - 1 && j < Y.length - 1 && fill[i][j];
  let area = 0;
  for (let i = 0; i + 1 < X.length; i++) for (let j = 0; j + 1 < Y.length; j++) if (fill[i][j]) area += ((X[i + 1] - X[i]) / 1000) * ((Y[j + 1] - Y[j]) / 1000);
  const edges: Seg[] = [];
  // vertical edges on line X[i], merged along y
  for (let i = 0; i < X.length; i++) {
    let s = -1;
    for (let j = 0; j <= Y.length - 1; j++) {
      const e = j < Y.length - 1 && at(i - 1, j) !== at(i, j);
      if (e && s < 0) s = j;
      if (!e && s >= 0) { edges.push({ a: { x: X[i], y: Y[s] }, b: { x: X[i], y: Y[j] } }); s = -1; }
    }
  }
  for (let j = 0; j < Y.length; j++) {
    let s = -1;
    for (let i = 0; i <= X.length - 1; i++) {
      const e = i < X.length - 1 && at(i, j - 1) !== at(i, j);
      if (e && s < 0) s = i;
      if (!e && s >= 0) { edges.push({ a: { x: X[s], y: Y[j] }, b: { x: X[i], y: Y[j] } }); s = -1; }
    }
  }
  return { area, edges, box: { x0: X[0], y0: Y[0], x1: X[X.length - 1], y1: Y[Y.length - 1] } };
}

/** The rectangles with the gaps they enclose (light wells, a courtyard) covered too. */
function filled(rects: Rect[], box: Rect): Rect[] {
  const X = [...new Set(rects.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b), Y = [...new Set(rects.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const nx = X.length - 1, ny = Y.length - 1, open = new Set<number>(), stack: [number, number][] = [];
  const full = (i: number, j: number) => rects.some((r) => X[i] >= r.x0 && X[i + 1] <= r.x1 && Y[j] >= r.y0 && Y[j + 1] <= r.y1);
  for (let i = 0; i < nx; i++) stack.push([i, 0], [i, ny - 1]);
  for (let j = 0; j < ny; j++) stack.push([0, j], [nx - 1, j]);
  while (stack.length) {
    const [i, j] = stack.pop()!;
    if (i < 0 || j < 0 || i >= nx || j >= ny || open.has(i * ny + j) || full(i, j)) continue;
    open.add(i * ny + j);
    stack.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  if (!open.size) return [box];
  const wells: Rect[] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (!open.has(i * ny + j) && !full(i, j)) wells.push({ x0: X[i], y0: Y[j], x1: X[i + 1], y1: Y[j + 1] });
  return [...rects, ...wells];
}

/**
 * A raft under the whole building, used when isolated footings overlap. It
 * follows the building (its floor cells grown by the projection), not the
 * rectangle around it: an L or U building on its bounding box made the soil
 * pressure and the bending three times too small (benchmark U2: 2148 m² box
 * for a 635 m² floor). Depth: punching at every column and one-way (wide
 * beam) shear between columns, concrete only.
 */
export function designRaft(whole: Layout, wholeDesign: DesignResult, inputs: DesignInputs, orient?: (c: Column) => "X" | "Y", more = 1): RaftDesign {
  const { layout, design } = onGround(whole, wholeDesign);
  const cols = layout.columns;
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  // the plot's boundary wall stands on the raft: it runs to that wall, and never under the neighbour (P-236)
  const plot = inputs.site ? plotRects(inputs.site.outer) : null;
  const cells: Rect[] = plot ? [...plot] : [];
  if (!plot) for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) if (layout.inside[i]?.[j]) cells.push({ x0: xs[i], y0: ys[j], x1: xs[i + 1], y1: ys[j + 1] });
  if (!cells.length) {
    const bx = cols.map((c) => c.at.x), by = cols.map((c) => c.at.y);
    cells.push({ x0: Math.min(...bx), y0: Math.min(...by), x1: Math.max(...bx), y1: Math.max(...by) });
  }
  // every column stands on the raft, even one outside the floor cells
  const cores = coreLoads(whole, wholeDesign, inputs);
  const colRects: Rect[] = plot ? [] : [...cols.map((c) => ({ x0: c.at.x, y0: c.at.y, x1: c.at.x, y1: c.at.y })), ...cores.map((k) => ({ x0: k.core.min.x, y0: k.core.min.y, x1: k.core.max.x, y1: k.core.max.y }))];
  const grow = (p: number) => rectUnion([...cells, ...colRects].map((r) => ({ x0: r.x0 - p, y0: r.y0 - p, x1: r.x1 + p, y1: r.y1 + p })));
  // largest spacing between neighbouring columns on a grid line
  let span = 0;
  const along = (key: "xi" | "yi", pos: "x" | "y") => {
    const lines = new Map<number, number[]>();
    for (const c of cols) lines.set(c[key], [...(lines.get(c[key]) ?? []), c.at[pos]]);
    for (const v of lines.values()) {
      v.sort((a, b) => a - b);
      for (let i = 1; i < v.length; i++) span = Math.max(span, v[i] - v[i - 1]);
    }
  };
  along("yi", "x");
  along("xi", "y");
  span = Math.min(span || 5000, 9000);
  // the columns already carry every floor whole: the walls add their own weight
  const coreSelf = cores.reduce((s, k) => s + k.self, 0) + (wholeDesign.site ? DEAD_FACTOR * wholeDesign.site.wallWeight : 0);
  const sumPu = design.columns.reduce((s, c) => s + load(c), 0) + coreSelf;
  const maxHalf = Math.max(0, ...design.columns.map((c) => Math.max(c.b, c.t) / 2));
  const minSide = Math.min(...design.columns.map((c) => Math.min(c.b, c.t)), 1000);
  // on a plot the raft stops at its limit, and so may a column: the concrete is not all round it
  const place = new Map(cols.map((c) => [c.id, c])), onPlot = (x: number, y: number) => cells.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
  const reaches = new Map(plot ? cols.map((c) => [c.id, raftReach(c.at, onPlot)] as const) : []);
  // the earthquake turns each column's foot in the raft, as it does in a footing of its own (P-295)
  const quake = footActions(design, inputs);
  const edgePunch = (c: DesignResult["columns"][number], qu: number, d: number, P = load(c), strong = 0, weak = 0) => {
    const reach = reaches.get(c.id), way = place.has(c.id) ? orient?.(place.get(c.id)!) : undefined, long = Math.max(c.b, c.t), short = Math.min(c.b, c.t);
    if (!reach) return 0;
    // turned an unknown way: the worse of the two
    return Math.max(...(way ? [way] : (["X", "Y"] as const)).map((q) => punchAtEdge(P, qu, q === "X" ? long : short, q === "X" ? short : long, d, reach, q === "X" ? strong : weak, q === "X" ? weak : strong)));
  };
  const punchOf = (c: DesignResult["columns"][number], qu: number, d: number) => {
    const pa = (c.t + d) / 1000, pb = (c.b + d) / 1000;
    const round = ((load(c) - qu * pa * pb) * 1000) / (2 * (pa + pb) * 1000 * d), atEdge = edgePunch(c, qu, d);
    const qc = punchingQcupFooting(inputs.fcu, c.b, c.t, d), still = { q: Math.max(round, atEdge), qc, edge: atEdge > round + 1e-9 }, foot = quake.get(c.id);
    if (!foot) return still;
    const act = forStrength(foot);
    const p = quakeAxial(load(c), act), under = seismicAxial().high * qu, V = Math.max(0, p - under * pa * pb);
    const [strong, weak] = c.t >= c.b ? [act.mL, act.mB] : [act.mB, act.mL];
    const turned = Math.max(punchingWithMoment(V, act.mL, c.t, c.b, d), punchingWithMoment(V, act.mB, c.b, c.t, d)), turnedEdge = edgePunch(c, under, d, p, strong, weak), q = Math.max(turned, turnedEdge);
    return q > still.q ? { q, qc, edge: turnedEdge > turned + 1e-9, quake: { p: Math.round(p), m: Math.round(Math.max(act.mL, act.mB)) } } : still;
  };
  const depthFor = (qu: number) => {
    let h = 600;
    for (; h < 3000; h += 50) {
      const d = h - 80;
      const punch = design.columns.every((c) => { const k = punchOf(c, qu, d); return k.q <= k.qc; });
      // wide beam: a 1 m strip, at d from the face of the column, half the span loaded
      const v = qu * Math.max(0, span / 2 - minSide / 2 - d) / 1000; // kN per m
      const asR = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), 0.0015 * 1000 * h * 0.5);
      const rho = Math.max(flexureSteel((qu * (span / 1000) ** 2) / 10, 1000, d, inputs.fcu, inputs.fy) ?? asR, asR) / (1000 * d);
      const oneWay = (v * 1000) / (1000 * d) <= shearQcu(inputs.fcu, d, rho);
      if (punch && oneWay) break;
    }
    return h;
  };
  // the edge at least 1 m beyond the column lines and d/2 + 25 cm beyond the
  // widest column's face (whole punching perimeter inside the raft)
  let projection = plot ? 0 : Math.max(1000, maxHalf + 500);
  let u = grow(projection);
  let h = depthFor(sumPu / u.area);
  const need = Math.max(1000, maxHalf + (h - 80) / 2 + 250);
  if (!plot && need > projection) {
    projection = Math.ceil(need / 50) * 50;
    u = grow(projection);
    h = depthFor(sumPu / u.area);
  }
  // The engineer's own thickness, where it is more than the raft needs (never less: P-280). What it adds to the raft's
  // own weight is more than the 10 % allowed for it, and is put on the soil.
  const needed = h, asked = inputs.foundationMin?.raft ?? 0;
  if (asked > h) h = Math.min(3000, up(asked, 50));
  const A = u.area;
  const qu = sumPu / A;
  // What presses the soil, unfactored: the building as it stands, where the 3-D analysis has it (standingWeight.ts), and
  // the columns' loads, each at its largest, only where there is none.
  const at = new Map(cols.map((c) => [c.id, c.at])), whole3d = weightIsWhole(wholeDesign.weight, design.columns.reduce((s, c) => s + load(c), 0)) ? wholeDesign.weight : undefined;
  let px = 0, py = 0, pSum = 0;
  const press = (p: number, x: number, y: number) => { px += p * x; py += p * y; pSum += p; };
  if (whole3d) press(whole3d.dead + whole3d.live, whole3d.x, whole3d.y);
  else for (const c of design.columns) { const k = at.get(c.id); if (k) press(load(c) / WORKING_DIVISOR, k.x, k.y); }
  if (!whole3d?.walls) for (const k of cores) press(k.self / (whole3d ? DEAD_FACTOR : WORKING_DIVISOR), k.at.x, k.at.y);
  // the boundary wall's weight, along the boundary
  if (inputs.site && wholeDesign.site) {
    const ring = inputs.site.outer.map((a, i, all) => { const b = all[(i + 1) % all.length]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, l: Math.hypot(b.x - a.x, b.y - a.y) }; }), l = ring.reduce((s, q) => s + q.l, 0), w = whole3d ? wholeDesign.site.wallWeight : (DEAD_FACTOR * wholeDesign.site.wallWeight) / WORKING_DIVISOR;
    for (const q of ring) press((w * q.l) / l, q.x, q.y);
  }
  const rects = [...cells, ...colRects].map((r) => ({ x0: r.x0 - projection, y0: r.y0 - projection, x1: r.x1 + projection, y1: r.y1 + projection }));
  // the raft fills the wells its outline encloses (rectUnion): so does the plate
  const plate = filled(rects, u.box);
  const qAverage = (1.1 * pSum) / A + ((h - needed) / 1000) * 25; // + 10 % for the raft itself
  // The loads' resultant against the raft's centroid: a heavier side presses the soil harder at its edge — the usual
  // rigid-raft check, q = P/A + M·y/I at the raft's own corners and with its own shape's inertia. (On a rectangle that is
  // P/A · (1 + 6ex/Lx + 6ey/Ly); a raft with a corner cut, or an L, is not its rectangle.)
  const shape = planSection(plate), corners = u.edges.flatMap((s) => [s.a, s.b]);
  const ex = pSum > 0 ? px / pSum - shape.x : 0, ey = pSum > 0 ? py / pSum - shape.y : 0;
  const tilt = (c: { x: number; y: number }) => bendingPressure(shape, (qAverage * A * ex) / 1000, (qAverage * A * ey) / 1000, c);
  const qWork = qAverage + Math.max(0, ...corners.map(tilt)), factor = qAverage > 0 ? qWork / qAverage : 1;
  // Its bending: a plate on soil springs, by strips (raftSprings.ts).
  const sized = new Map(design.columns.map((c) => [c.id, c]));
  const onRaft: RaftColumn[] = cols.flatMap((c) => {
    const s = sized.get(c.id);
    if (!s) return [];
    const long = Math.max(s.b, s.t), short = Math.min(s.b, s.t), way = orient?.(c);
    // turned an unknown way: its short side both ways, the safer face
    return [{ id: c.id, at: c.at, w: way === "X" ? long : short, d: way === "Y" ? long : short, p: load(s) }];
  });
  // the walls press it along their length, each leg its part, with the floor that leans on them too: the raft bends the more
  for (const k of cores) {
    const parts = k.core.legs.map((l) => ({ l, X: Math.abs(l.b.x - l.a.x) >= Math.abs(l.b.y - l.a.y), len: Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) })), all = parts.reduce((s, q) => s + q.len * q.l.t, 0);
    parts.forEach((q, i) => onRaft.push({ id: `${k.id}-${i + 1}`, at: { x: (q.l.a.x + q.l.b.x) / 2, y: (q.l.a.y + q.l.b.y) / 2 }, w: q.X ? q.len : q.l.t, d: q.X ? q.l.t : q.len, p: (k.pu * q.len * q.l.t) / all }));
  }
  const E = concreteE(inputs.fcu) * 1000;
  const solve = (soils?: number[]) => raftMoments(plate, A, h, E, Math.max(50, inputs.soilBearing), onRaft, span, soils);
  // its thickness on the softest soil, which bends it most; then on all three, and thicker still if one of them asks
  const soft = [0.5];
  let rm = solve(soft), all = false;
  const rule = (qu * factor * (span / 1000) ** 2) / 10; // the hand rule, kept for a raft that cannot be solved
  const needs = () => ({ field: rm?.bottomField ?? rule * 1.25, top: rm?.topField ?? rule, under: rm ? Math.max(0, ...rm.under.map((k) => k.m)) : rule * 1.25 });
  // Deep enough for its bending with no more than 0.6 % steel in its meshes and
  // 0.9 % under a column: a thin raft full of Φ25 at 7 cm is neither economical
  // nor castable — an office thickens it.
  const deep = (m: number, most: number) => { const a = flexureSteel(m, 1000, h - 80, inputs.fcu, inputs.fy); return a !== null && a <= most * 1000 * (h - 80); };
  for (let pass = 0; pass < 6; pass++) {
    const n = needs(), h0 = h;
    while (h < 3000 && !(deep(n.field, 0.006) && deep(n.top, 0.006) && deep(n.under, 0.009))) h += 50;
    if (h === h0 && all) break;
    all = h === h0;
    rm = solve(all ? undefined : soft); // thicker, it spreads its loads wider: its moments again
  }
  const d = h - 80;
  const asMin = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), 0.0015 * 1000 * h * 0.5);
  const steel = (m: number) => Math.max(flexureSteel(m, 1000, d, inputs.fcu, inputs.fy) ?? asMin * 3, asMin) * more;
  const mesh = (v: number) => {
    // no closer than 12.5 cm: a heavy raft takes Φ28 or Φ32 rather than Φ25 at 8 cm
    for (const dia of [16, 18, 20, 22, 25, 28, 32]) {
      const n = Math.max(5, Math.ceil(v / area(dia)));
      if (n <= 8) return { count: n, dia, label: `${n}Φ${dia}/m'`, area: n * area(dia) };
    }
    const n = Math.ceil(v / area(32));
    return { count: n, dia: 32, label: `${n}Φ32/m'`, area: n * area(32) };
  };
  // The bottom mesh carries the raft away from the columns; under a column that
  // needs more, bars are added in the mesh's gaps — no more of them than the mesh has.
  const demand = needs();
  let bottom = mesh(steel(demand.field));
  for (let k = 0; k < 20 && steel(demand.under) > bottom.area + bottom.count * area(32); k++) bottom = mesh(bottom.area * 1.12);
  const extra: RaftExtra[] = [];
  if (rm) {
    // what the mesh alone carries
    let lo = 0, hi = demand.under + 1;
    for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2, a = flexureSteel(m, 1000, d, inputs.fcu, inputs.fy); if (a !== null && a <= bottom.area) lo = m; else hi = m; }
    const lap = lapDiameters(inputs.fcu, inputs.fy);
    const inRaft = (x: number, y: number) => plate.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
    for (const k of rm.under) {
      const miss = steel(k.m) - bottom.area;
      if (miss <= 0) continue;
      let bars: BarSet | null = null;
      for (const dia of [16, 18, 20, 22, 25, 28, 32]) {
        const n = Math.max(3, Math.ceil(miss / area(dia)));
        if (dia >= bottom.dia - 4 && n <= bottom.count) { bars = { count: n, dia, label: `${n}Φ${dia}/m'`, area: n * area(dia) }; break; }
      }
      bars ??= { count: bottom.count, dia: 32, label: `${bottom.count}Φ32/m'`, area: bottom.count * area(32) };
      const c = onRaft.find((q) => q.id === k.id)!, X = k.dir === "X", run = k.reach(lo);
      // past where the mesh is enough by the raft's depth or 12 diameters, and a full development from the column's face
      const past = (v: number) => Math.max(v + Math.max(d, 12 * bars!.dia), (X ? c.w : c.d) / 2 + lap * bars!.dia);
      const room = (sg: number, along: boolean) => { let v = 0; while (v < 12000 && inRaft(c.at.x + (along === X ? sg * (v + 50) : 0), c.at.y + (along === X ? 0 : sg * (v + 50)))) v += 50; return v - 75; };
      const end = (v: number, sg: number) => Math.min(up(v, 125), up(room(sg, true) - 49, 50));
      const side = (sg: number) => Math.min(k.half, room(sg, false));
      const width = up(side(-1) + side(1), 100);
      extra.push({ id: k.id, dir: k.dir, mark: "", bars, count: Math.ceil((bars.count * width) / 1000), width, back: end(past(run.back), -1), fore: end(past(run.fore), 1) });
    }
    const marks = new Map<string, string>();
    for (const x of [...extra].sort((a, b) => b.bars.area - a.bars.area || b.back + b.fore - a.back - a.fore)) {
      const key = `${x.bars.label}|${x.count}|${x.back + x.fore}`;
      if (!marks.has(key)) marks.set(key, `E${marks.size + 1}`);
      x.mark = marks.get(key)!;
    }
  }
  if (rm && !all) rm = solve() ?? rm;
  const springs = rm ? { ks: rm.ks, under: demand.under, field: demand.field, top: demand.top, qPeak: Math.max(qWork, qAverage * rm.peak), lifted: rm.lifted } : undefined;
  const pc = grow(plot ? 0 : projection + PC_PROJECTION);
  const topMesh = mesh(steel(demand.top));
  let crack: RaftDesign["crack"];
  if (rm) {
    const most = extra.reduce<BarSet | null>((a, x) => (!a || x.bars.area > a.area ? x.bars : a), null), fck = family === "ECP" ? 0.8 * inputs.fcu : inputs.fcu;
    for (const [at, m, as, dia] of [["under", demand.under, bottom.area + (most?.area ?? 0), Math.max(bottom.dia, most?.dia ?? 0)], ["field", demand.field, bottom.area, bottom.dia], ["top", demand.top, topMesh.area, topMesh.dia]] as const) {
      const c = crackWidth(m / WORKING_DIVISOR, 1000, h, d, as, dia, FOOTING_COVER, fck);
      if (!c.whole && c.w > (crack?.w ?? 0)) crack = { w: Math.round(c.w * 100) / 100, stress: Math.round(c.stress), at };
    }
  }
  // (a raft under a whole plot is open to the yard's rain: bars are added until the crack is within its limit)
  if (plot && crack && crack.w > CRACK_LIMIT && more < 2) return designRaft(whole, wholeDesign, inputs, orient, more * 1.1);
  // the whole building overturned by the earthquake or the wind, either way: more at the edge, working level
  let qQuake: number | undefined;
  if (design.lateral) {
    const Lt = design.lateral, by = quakeUp(Lt), so = Math.max(by.x, by.y);
    const over = (f: (s: (typeof Lt.storeys)[number]) => number, k: number) => Lt.storeys.reduce((q, s) => q + f(s) * (s.z + h / 1000), 0) * k;
    const mx = Math.max(over((s) => s.fx, so / QUAKE_WORKING), over((s) => s.wx, 1)), my = Math.max(over((s) => s.fx, so / QUAKE_WORKING), over((s) => s.wy, 1));
    qQuake = qAverage + Math.max(0, ...corners.map((c) => tilt(c) + Math.max(Math.abs(bendingPressure(shape, mx, 0, c)), Math.abs(bendingPressure(shape, 0, my, c)))));
  }
  const punching: RaftPunch[] = design.columns.map((c) => { const k = punchOf(c, qu, d), q = Math.max(0, k.q); return { id: c.id, type: c.type, b: c.b, t: c.t, p: Math.round(load(c)), q, qc: k.qc, ratio: q / k.qc, edge: k.edge, ...("quake" in k ? { quake: k.quake } : {}) }; }).sort((a, b) => b.ratio - a.ratio);
  const made: RaftDesign = { ...(qQuake !== undefined ? { qQuake } : {}), ...u.box, h, bottom, top: topMesh, extra, ...(crack ? { crack } : {}), ...(springs ? { springs } : {}), qWork, qAverage, ...(whole3d ? { weight: Math.round(pSum) } : {}), eccentricity: { x: Math.round(ex), y: Math.round(ey), factor }, span, punching, area: A, pcArea: pc.area, outline: u.edges, pcOutline: pc.edges, projection, ...(coreSelf > 0 ? { core: coreSelf } : {}) };
  RAFT_MODELS.set(made, { rects: plate, cols: onRaft, E, ks: subgradeModulus(Math.max(50, inputs.soilBearing)) });
  return made;
}

export function designFootings(
  whole: Layout,
  wholeDesign: DesignResult,
  inputs: DesignInputs,
  orient: (c: Column) => "X" | "Y",
  /** the engineer asked for isolated footings: never answer "a raft suits better" (it is said as a note) */
  opts: { keepIsolated?: boolean } = {},
): { footings: FootingDesign[]; warnings: string[] } {
  const { layout, design } = onGround(whole, wholeDesign);
  const q = Math.max(50, inputs.soilBearing); // kN/m²
  const byId = new Map(layout.columns.map((c) => [c.id, c]));
  const out: FootingDesign[] = [];
  const quake = footActions(design, inputs);
  let enlarged = 0;
  // the corner column under an open yard and the one a metre beside it that goes up (pocketCorner.ts) stand on one
  // footing: alone, the first carries one slab and the earthquake's moment, and was given a footing for the moment only
  const together = standingPockets(layout).filter((p) => p.down).map((p) => [p.ends.id, p.column.id]);
  const pairOf = (id: string) => together.find((p) => p.includes(id));

  for (const cd of design.columns) {
    const col = byId.get(cd.id);
    if (!col) continue;
    const b0 = cd.b / 1000, t0 = cd.t / 1000; // m
    const pu = load(cd);
    const pWork = pu / WORKING_DIVISOR;
    const A = (1.1 * pWork) / q;
    // equal projections from the column faces: (t0+2e)(b0+2e) = A
    const s = b0 + t0;
    const e = Math.max(0.3, (-s + Math.sqrt(s * s - 4 * (b0 * t0 - A))) / 4);
    let L = Math.max(1000, up((t0 + 2 * e) * 1000, 50));
    let B = Math.max(1000, up((b0 + 2 * e) * 1000, 50));
    // with the earthquake's moment: longer on the side that needs it, until the soil carries it
    const act = pairOf(cd.id) ? undefined : quake.get(cd.id);
    if (act) {
      const L0 = L, B0 = B;
      for (let k = 0; k < 120; k++) {
        const s = soilWithQuake({ L, B, h: 500 }, pu, pWork, act, q);
        if (s.ok) break;
        // no strip: neither side beyond twice the other
        if ((s.side === "L" && L < 2 * B) || B >= 2 * L) L += 50;
        else B += 50;
      }
      if (L > L0 || B > B0) enlarged++;
    }
    // the engineer's own sizes for this footing, where they are more than it needs (never less: P-280)
    const mine = inputs.foundationMin?.footings?.[cd.id];
    if (mine) { L = Math.max(L, up(mine.L ?? 0, 50)); B = Math.max(B, up(mine.B ?? 0, 50)); }
    // the soil under it takes `act`; its own concrete and steel the foundations' larger share of the earthquake
    const own = act ? forStrength(act) : undefined, pE = own ? quakeAxial(pu, own) : 0;
    let qu = pu / ((L / 1000) * (B / 1000)); // kN/m²

    // punching shear at d/2 from the column faces, and one-way (wide beam)
    // shear at d from the faces in both directions — concrete only, no stirrups
    let h = 500;
    const depth = (soil = true) => { for (h = 500; h <= 2000; h += 50) {
      const d = h - 70;
      const pa = (cd.t + d) / 1000, pb = (cd.b + d) / 1000;
      const Qp = pu - qu * pa * pb;
      const qp = (Qp * 1000) / (2 * (pa + pb) * 1000 * d);
      const lim = punchingQcupFooting(inputs.fcu, cd.b, cd.t, d);
      const reachL = Math.max(0, (L - cd.t) / 2 - d) / 1000, reachB = Math.max(0, (B - cd.b) / 2 - d) / 1000; // m
      const qL = (qu * reachL * (B / 1000) * 1000) / (B * d), qB = (qu * reachB * (L / 1000) * 1000) / (L * d); // N/mm²
      // the bending steel this depth needs (ACI 318-19 shear depends on it)
      const cL0 = (L - cd.t) / 2 / 1000, cB0 = (B - cd.b) / 2 / 1000;
      const asMin0 = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), 0.0015 * 1000 * h * 0.5);
      const rho = Math.max(flexureSteel((qu * Math.max(cL0, cB0) ** 2) / 2, 1000, d, inputs.fcu, inputs.fy) ?? asMin0, asMin0) / (1000 * d);
      const oneWay = shearQcu(inputs.fcu, d, rho);
      let withQuake = true;
      if (act && own) {
        const Lm = L / 1000, Bm = B / 1000, V = pE * (1 - (pa * pb) / (Lm * Bm));
        const tau = Math.max(punchingWithMoment(V, own.mL, cd.t, cd.b, d), punchingWithMoment(V, own.mB, cd.b, cd.t, d));
        const vL = faceForces(pE, own.mL, Lm, Bm, cL0, d / 1000, q).v, vB = faceForces(pE, own.mB, Bm, Lm, cB0, d / 1000, q).v;
        withQuake = tau <= lim && Math.max(vL, vB) / d <= oneWay && (!soil || soilWithQuake({ L, B, h }, pu, pWork, act, 1.02 * q).ok);
      }
      if (qp <= lim && qL <= oneWay && qB <= oneWay && withQuake) return true;
    } return false; };
    // The depth it needs lifts the column's shear higher above the soil: sized for a thinner footing it can lean past what the
    // soil carries, and no more depth mends that (P-220: it went on to 2 m, and so did the footings joined with it). It is
    // made longer instead, on the side that needs it; where that does not hold it either, it has the depth its own strength
    // needs and the soil is said to be too much for it, unless the footing it is joined into carries it.
    if (!depth() && act) {
      const L0 = L, B0 = B, resize = (soil = true) => { qu = pu / ((L / 1000) * (B / 1000)); return depth(soil); };
      let held = false;
      for (let k = 0; k < 60 && !held; k++) {
        const side = soilWithQuake({ L, B, h: 700 }, pu, pWork, act, q).side;
        if ((side === "L" && L < 2 * B) || B >= 2 * L) L += 50;
        else B += 50;
        held = resize();
      }
      if (!held) { L = L0; B = B0; resize(false); }
    }
    if (mine?.h && mine.h > h) h = Math.min(2000, up(mine.h, 50));
    const d = h - 70;
    // bending at the column faces, per metre
    const cL = (L - cd.t) / 2 / 1000, cB = (B - cd.b) / 2 / 1000;
    // each way: the slab minimum 0.6/fy·b·d (a Saudi office benchmark used
    // 0.18 % b·h; the old 0.075 % b·h gave 5Φ12/m in a 50 cm footing)
    const asMin = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), 0.0015 * 1000 * h * 0.5);
    const eL = own ? faceForces(pE, own.mL, L / 1000, B / 1000, cL, d / 1000, q).m : 0, eB = own ? faceForces(pE, own.mB, B / 1000, L / 1000, cB, d / 1000, q).m : 0;
    const asL = Math.max(flexureSteel(Math.max((qu * cL * cL) / 2, eL), 1000, d, inputs.fcu, inputs.fy) ?? asMin * 3, asMin);
    const asB = Math.max(flexureSteel(Math.max((qu * cB * cB) / 2, eB), 1000, d - 15, inputs.fcu, inputs.fy) ?? asMin * 3, asMin);
    out.push({
      id: cd.id,
      type: "",
      at: col.at,
      L,
      B,
      h,
      orient: orient(col),
      meshL: footingBars(asL),
      meshB: footingBars(asB),
      pWork,
    });
  }

  // Types: identical footings share a name; merge to at most 5 (rounding up).
  type G = { L: number; B: number; h: number; mL: BarSet; mB: BarSet; members: FootingDesign[] };
  let groups: G[] = [];
  for (const f of out) {
    const g = groups.find((x) => x.L === f.L && x.B === f.B && x.h === f.h);
    if (g) {
      g.members.push(f);
      if (f.meshL.area > g.mL.area) g.mL = f.meshL;
      if (f.meshB.area > g.mB.area) g.mB = f.meshB;
    } else groups.push({ L: f.L, B: f.B, h: f.h, mL: f.meshL, mB: f.meshB, members: [f] });
  }
  while (groups.length > 5) {
    let best: [number, number, number] | null = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = 0; j < groups.length; j++) {
        if (i === j) continue;
        const L = Math.max(groups[i].L, groups[j].L), B = Math.max(groups[i].B, groups[j].B);
        const cost = groups[i].members.length * (L * B - groups[i].L * groups[i].B) + groups[j].members.length * (L * B - groups[j].L * groups[j].B);
        if (!best || cost < best[2]) best = [i, j, cost];
      }
    }
    if (!best) break;
    const [i, j] = best;
    // Up to 8 types rather than a footing a quarter larger than its load needs:
    // rounding everything up to five sizes made neighbours run into each other.
    {
      const L = Math.max(groups[i].L, groups[j].L), B = Math.max(groups[i].B, groups[j].B);
      const grows = Math.max((L * B) / (groups[i].L * groups[i].B), (L * B) / (groups[j].L * groups[j].B));
      if (groups.length <= 8 && grows > 1.25) break;
    }
    const a = groups[i], o = groups[j];
    const merged: G = {
      L: Math.max(a.L, o.L), B: Math.max(a.B, o.B), h: Math.max(a.h, o.h),
      mL: a.mL.area >= o.mL.area ? a.mL : o.mL, mB: a.mB.area >= o.mB.area ? a.mB : o.mB,
      members: [...a.members, ...o.members],
    };
    groups = groups.filter((_, k) => k !== i && k !== j);
    groups.push(merged);
  }
  groups.sort((a, b) => a.L * a.B - b.L * b.B);
  groups.forEach((g, k) => {
    for (const f of g.members) {
      Object.assign(f, { L: g.L, B: g.B, h: g.h, meshL: g.mL, meshB: g.mB, type: `F${k + 1}` });
    }
  });

  // the lifts' and stairs' concrete walls: a footing each, and from here on it is joined with those it runs into
  const cores = coreFootings(whole, wholeDesign, inputs, footingBars), byCore = new Map(coreLoads(whole, wholeDesign, inputs).map((k) => [k.id, k]));
  for (const f of cores) { const a = coreAction(byCore.get(f.id)!, inputs, wholeDesign); if (a) quake.set(f.id, a); }
  const puOf = new Map(design.columns.map((c) => [c.id, load(c)]));
  for (const f of out) {
    const act = pairOf(f.id) ? undefined : quake.get(f.id);
    if (act) f.quake = soilWithQuake(f, puOf.get(f.id)!, f.pWork, act, q);
    const c = design.columns.find((k) => k.id === f.id)!;
    f.check = checkFooting(f, { b: c.b, t: c.t, pu: puOf.get(f.id)! }, inputs, act);
  }
  // (the columns carry every floor whole: of the walls' load only their own weight is over and above it)
  const needArea = [...out.map((f) => f.pWork), ...[...byCore.values()].map((k) => k.self / WORKING_DIVISOR)].reduce((s, p) => s + (1.1 * p) / q, 0);
  out.push(...cores);

  // Isolated footings, combined footings, or a raft — the usual office rule:
  //  · a raft when the footings need more than half of the building's area;
  //  · otherwise footings that run into each other are joined into combined
  //    footings (a stair core, two columns 1 m apart), and the rest stay
  //    isolated;
  //  · a raft, too, when joining them leaves little soil between: the joined
  //    footings cover more than 55 % of the floor (40 % when one of them gathers
  //    more than six columns), or most of the columns end up in combined
  //    footings. A large group on an otherwise open floor has a small raft of
  //    its own (P-212).
  // Only the reinforced concrete counts: plain concrete under two footings is
  // simply cast as one. (The old rule — a raft as soon as half the footings
  // touched — put rafts under five-storey buildings whose soil was loaded to a
  // third of what it allows: 86 % of 211 real plans at 150 kN/m².)
  const warnings: string[] = [];
  if (enlarged) warnings.push(`footings-quake:${enlarged}`);
  // (of those that stay by themselves: one joined with others is checked as it is built, below)
  const failedAlone = (fs: FootingDesign[]) => { const bad = fs.filter((f) => f.quake && !f.quake.ok).map((f) => f.id); if (bad.length) warnings.push(`footings-quake-failed:${bad.join("، ")}`); };
  const rect = (f: FootingDesign) => {
    const hx = (f.orient === "X" ? f.L : f.B) / 2;
    const hy = (f.orient === "X" ? f.B : f.L) / 2;
    return { x0: f.at.x - hx, x1: f.at.x + hx, y0: f.at.y - hy, y1: f.at.y + hy };
  };
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  let floorArea = 0;
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) if (layout.inside[i]?.[j]) floorArea += ((xs[i + 1] - xs[i]) / 1000) * ((ys[j + 1] - ys[j]) / 1000);
  const crowded = floorArea > 0 && needArea > 0.5 * floorArea;
  if (crowded && !opts.keepIsolated) {
    failedAlone(out);
    warnings.push("raft-recommended");
    return { footings: out, warnings };
  }
  // isolated footings by the engineer's choice although they need most of the floor: said, not refused
  if (crowded) warnings.push(`isolated-crowded:${Math.round((100 * needArea) / floorArea)}`);

  // Join the footings that run into each other, and again while a joined
  // footing runs into a neighbour. A joined footing is the rectangle around
  // its members, grown if needed to the area all their loads need.
  type R = { x0: number; x1: number; y0: number; y1: number };
  const hit = (a: R, b: R) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const around = (members: FootingDesign[]): R => {
    if (members.length === 1) return rect(members[0]);
    const rs = members.map(rect);
    let x0 = Math.min(...rs.map((r) => r.x0)), x1 = Math.max(...rs.map((r) => r.x1));
    let y0 = Math.min(...rs.map((r) => r.y0)), y1 = Math.max(...rs.map((r) => r.y1));
    const need = (1.1 * members.reduce((s, f) => s + f.pWork, 0)) / q; // m²
    const have = ((x1 - x0) / 1000) * ((y1 - y0) / 1000);
    if (have < need) {
      const g = Math.sqrt(need / have);
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hx = ((x1 - x0) * g) / 2, hy = ((y1 - y0) * g) / 2;
      x0 = cx - hx; x1 = cx + hx; y0 = cy - hy; y1 = cy + hy;
    }
    const r = { x0, x1, y0, y1 };
    // the rectangle stays where it is while the soil carries its harder side; past that it is centred under the loads
    const edge = ((1.1 * members.reduce((s, f) => s + f.pWork, 0)) / (((x1 - x0) / 1000) * ((y1 - y0) / 1000))) * harderSide(members, r);
    if (members.length > PAD_COLUMNS) return towardsLoads(members, r);
    return members.some((f) => pairOf(f.id) || f.core) || edge > q || !soilUnder(members, r).ok ? underLoads(members, r) : r;
  };
  /** the pressure under a joined footing's harder corner ÷ its average: its columns' loads do not meet at its middle (P-104) */
  const harderSide = (members: FootingDesign[], r: R) => {
    const w = members.reduce((s, f) => s + f.pWork, 0), off = (k: "x" | "y", lo: number, hi: number) => (6 * Math.abs(members.reduce((s, f) => s + f.pWork * f.at[k], 0) / w - (lo + hi) / 2)) / (hi - lo);
    return 1 + off("x", r.x0, r.x1) + off("y", r.y0, r.y1);
  };
  /** the earthquake's moments of a joined footing's columns together, along its own sides (L along X) */
  // …and the couple their axial forces make about its middle: the earthquake lifts one column and presses the other (AN-09)
  const signed = new Map(design.columns.flatMap((c) => (c.quakeSigned && quake.has(c.id) ? [[c.id, c.quakeSigned] as const] : [])));
  const quakeOf = (members: FootingDesign[], mid: { x: number; y: number }) => {
    const acts = members.flatMap((f) => { const a = quake.get(f.id); return a ? [{ f, a }] : []; });
    if (!acts.length) return null;
    const own = { mL: acts.reduce((m, k) => m + (k.f.orient === "X" ? k.a.mL : k.a.mB), 0), mB: acts.reduce((m, k) => m + (k.f.orient === "X" ? k.a.mB : k.a.mL), 0), n: Math.max(...acts.map((k) => k.a.n)), storey: acts[0].a.storey, up: acts[0].a.up };
    const pairs = acts.filter((k) => signed.has(k.f.id));
    if (pairs.length < 2) return own;
    // (a lift's or a stair's walls on the same footing: their own axial force has no sign here, so it is added)
    const rest = acts.filter((k) => !signed.has(k.f.id)).reduce((m, k) => Math.max(m, k.a.n), 0);
    let n = 0, cX = 0, cY = 0;
    for (const way of ["x", "y"] as const) {
      const sum = (arm: (f: FootingDesign) => number) => [0, 1].reduce((t, q) => t + Math.abs(pairs.reduce((s, k) => s + signed.get(k.f.id)![way][q] * arm(k.f), 0)), 0);
      n = Math.max(n, sum(() => 1)); cX = Math.max(cX, sum((f) => (f.at.x - mid.x) / 1000)); cY = Math.max(cY, sum((f) => (f.at.y - mid.y) / 1000));
    }
    return { ...own, mL: own.mL + cX, mB: own.mB + cY, n: n + rest };
  };
  const midOf = (r: R) => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 });
  /** the footing of such a pair: centred under its columns' loads (one carries far more), and wide enough for the earthquake */
  const underLoads = (members: FootingDesign[], r: R): R => {
    const w = members.reduce((s, f) => s + f.pWork, 0), h = Math.max(...members.map((f) => f.h));
    const cx = members.reduce((s, f) => s + f.pWork * f.at.x, 0) / w, cy = members.reduce((s, f) => s + f.pWork * f.at.y, 0) / w;
    let L = up(2 * Math.max(cx - r.x0, r.x1 - cx), 50), B = up(2 * Math.max(cy - r.y0, r.y1 - cy), 50);
    const act = quakeOf(members, { x: cx, y: cy });
    for (let k = 0; act && k < 120; k++) {
      const s = soilWithQuake({ L, B, h }, w * WORKING_DIVISOR, w, act, q);
      if (s.ok) break;
      if ((s.side === "L" && L < 2 * B) || B >= 2 * L) L += 50;
      else B += 50;
    }
    return { x0: cx - L / 2, x1: cx + L / 2, y0: cy - B / 2, y1: cy + B / 2 };
  };
  /** the soil under a rectangle with its columns' loads where they are, and the earthquake's moments of them all */
  const soilUnder = (members: FootingDesign[], r: R) => {
    const w = members.reduce((s, f) => s + f.pWork, 0), h = Math.max(...members.map((f) => f.h)), act = quakeOf(members, midOf(r));
    const e = (k: "x" | "y", mid: number) => (members.reduce((s, f) => s + f.pWork * f.at[k], 0) / w - mid) / 1000, ex = e("x", (r.x0 + r.x1) / 2), ey = e("y", (r.y0 + r.y1) / 2);
    const off = { mL: Math.abs(ex) * w * QUAKE_WORKING, mB: Math.abs(ey) * w * QUAKE_WORKING };
    const box = { L: r.x1 - r.x0, B: r.y1 - r.y0, h }, all = soilWithQuake(box, w * WORKING_DIVISOR, w, { mL: off.mL + (act?.mL ?? 0), mB: off.mB + (act?.mB ?? 0), n: act?.n ?? 0, storey: act?.storey ?? 3 }, q);
    const still = ((1.1 * w) / ((box.L / 1000) * (box.B / 1000))) * harderSide(members, r);
    return { ...all, ok: all.ok && still <= q * 1.001, ex, ey };
  };
  /** a larger group's rectangle: made longer on the side its loads lean to, until the soil carries it (centring it would run it into its neighbours) */
  const towardsLoads = (members: FootingDesign[], r: R): R => {
    const g = { ...r };
    for (let k = 0; k < 240; k++) {
      const s = soilUnder(members, g);
      if (s.ok) break;
      const e = s.side === "L" ? s.ex : s.ey, [lo, hi] = s.side === "L" ? (["x0", "x1"] as const) : (["y0", "y1"] as const);
      if (e > 0.025) g[hi] += 50;
      else if (e < -0.025) g[lo] -= 50;
      else { g[lo] -= 25; g[hi] += 25; }
    }
    return g;
  };
  const sets: FootingDesign[][] = out.filter((f) => !pairOf(f.id)).map((f) => [f]);
  for (const p of together) sets.push(out.filter((f) => p.includes(f.id)));
  for (let again = true; again; ) {
    again = false;
    const rs = sets.map(around);
    join: for (let i = 0; i < sets.length; i++)
      for (let j = i + 1; j < sets.length; j++)
        if (hit(rs[i], rs[j])) {
          sets[i] = [...sets[i], ...sets[j]];
          sets.splice(j, 1);
          again = true;
          break join;
        }
  }
  if (sets.every((s) => s.length === 1)) { failedAlone(out); return { footings: out, warnings }; }
  const joinedArea = sets.map(around).reduce((s, r) => s + ((r.x1 - r.x0) / 1000) * ((r.y1 - r.y0) / 1000), 0);
  const inJoined = sets.filter((s) => s.length > 1).reduce((s, m) => s + m.length, 0);
  const tooJoined = (floorArea > 0 && joinedArea > 0.55 * floorArea) || (sets.some((s) => s.length > PAD_COLUMNS) && joinedArea > PAD_FLOOR * floorArea) || inJoined > 0.6 * out.length;
  if (tooJoined && opts.keepIsolated && !crowded) warnings.push(`isolated-crowded:${Math.round((100 * joinedArea) / Math.max(1, floorArea))}`);
  if (tooJoined && !opts.keepIsolated) {
    failedAlone(out);
    warnings.push("raft-recommended");
    return { footings: out, warnings };
  }

  // A combined footing: the rectangle around its members, the thickest depth,
  // the heaviest bottom mesh, and a top mesh for the hogging between the
  // columns (upward pressure over the spacing, wL²/10).
  const kept: FootingDesign[] = [];
  const combined: FootingDesign[] = [];
  for (const members of sets) {
    if (members.length === 1) { kept.push(members[0]); continue; }
    const r = around(members);
    const pW = members.reduce((s, f) => s + f.pWork, 0);
    const L = up(r.x1 - r.x0, 50), B = up(r.y1 - r.y0, 50);
    const at = { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
    const sumPu = members.reduce((s, f) => s + f.pWork * WORKING_DIVISOR, 0);
    // the earthquake's moments of all its columns together, along its own sides
    const sum = quakeOf(members, at), walls = members.filter((f) => f.core), big = members.length > PAD_COLUMNS;
    // (bent all over for the pressure of its harder side)
    const rest = (sumPu / ((L / 1000) * (B / 1000))) * harderSide(members, r);
    // with a lift's or a stair's walls on it their moment presses one side harder: bent for that pressure all over
    const qu = (walls.length || big) && sum ? Math.max(rest, soilWithQuake({ L, B, h: Math.max(...members.map((f) => f.h)) }, sumPu, pW, sum, q).q * QUAKE_WORKING, strengthPressure({ L, B }, sumPu, sum, q)) : rest;
    // between the columns the footing hogs (tension on top); beyond the outer
    // columns it cantilevers each way (tension at the bottom)
    let s = 0;
    // what each one stands on: a column's centre, or the box round the walls
    const box = (f: FootingDesign) => (f.core && f.parts ? { x0: Math.min(...f.parts.map((p) => f.at.x + p.dx - p.w / 2)), x1: Math.max(...f.parts.map((p) => f.at.x + p.dx + p.w / 2)), y0: Math.min(...f.parts.map((p) => f.at.y + p.dy - p.d / 2)), y1: Math.max(...f.parts.map((p) => f.at.y + p.dy + p.d / 2)) } : { x0: f.at.x, x1: f.at.x, y0: f.at.y, y1: f.at.y });
    for (const a of members) for (const b of members) { const p = box(a), o = box(b); s = Math.max(s, Math.hypot(Math.max(p.x0 - o.x1, o.x0 - p.x1, 0), Math.max(p.y0 - o.y1, o.y0 - p.y1, 0))); }
    for (const f of walls) s = Math.max(s, clearInside(f.parts ?? []));
    const over = (k: "x" | "y") => {
      const lo = Math.min(...members.map((f) => box(f)[k === "x" ? "x0" : "y0"])), hi = Math.max(...members.map((f) => box(f)[k === "x" ? "x1" : "y1"]));
      const half = (k === "x" ? L : B) / 2;
      return Math.max(lo - (at[k] - half), at[k] + half - hi, 0) / 1000; // m, to the column centres (safe side)
    };
    const ox = over("x"), oy = over("y");
    // deep enough for its members' punching (their own depth), for the bending
    // each way without compression steel, and for the shear of the cantilevers
    let h = Math.max(...members.map((f) => f.h));
    // a column's own moment from the earthquake, into the footing round it: its punching, and the bending over c + 3h
    const turned = big ? members.flatMap((f) => { const a = quake.get(f.id), cd = design.columns.find((c) => c.id === f.id); return a && cd ? [{ f, a: forStrength(a), cd }] : []; }) : [];
    const holds = (d: number) => turned.every(({ f, a, cd }) => Math.max(punchingWithMoment(quakeAxial(f.pWork * WORKING_DIVISOR, a), a.mL, cd.t, cd.b, d), punchingWithMoment(quakeAxial(f.pWork * WORKING_DIVISOR, a), a.mB, cd.b, cd.t, d)) <= punchingQcupFooting(inputs.fcu, cd.b, cd.t, d));
    const local = (dir: "X" | "Y") => Math.max(0, ...turned.map(({ f, a, cd }) => { const alongL = (f.orient === "X") === (dir === "X"); return (alongL ? a.mL : a.mB) / (((alongL ? cd.b : cd.t) + 3 * h) / 1000); }));
    for (; h < 2000; h += 50) {
      const d = h - 70;
      const bend = [(qu * (s / 1000) ** 2) / 10, (qu * ox * ox) / 2, (qu * oy * oy) / 2].every((m) => { const as = flexureSteel(m, 1000, d, inputs.fcu, inputs.fy); return as !== null && (!walls.length || as <= CASTABLE); }); // (under walls: bars no closer than can be cast)
      const rho = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), flexureSteel((qu * Math.max(ox, oy) ** 2) / 2, 1000, d, inputs.fcu, inputs.fy) ?? 0) / (1000 * d);
      const shear = (qu * Math.max(0, Math.max(ox, oy) - d / 1000)) / d <= shearQcu(inputs.fcu, d, rho); // N/mm² (kN/m ÷ mm)
      if ((bend || big) && shear && (!big || holds(d))) break;
    }
    // a small raft: its bending on soil springs, each load at its own place; under the earthquake raised by the pressure of its harder side
    let pad: { X: number; Y: number; top: number } | null = null;
    if (big) {
      const box2 = { x0: at.x - L / 2, x1: at.x + L / 2, y0: at.y - B / 2, y1: at.y + B / 2 }, A = (L / 1000) * (B / 1000);
      const loads: RaftColumn[] = members.flatMap((f) => {
        const p = f.pWork * WORKING_DIVISOR;
        if (f.core && f.parts) { const all = f.parts.reduce((m, k) => m + k.w * k.d, 0); return f.parts.map((k, i) => ({ id: `${f.id}-${i}`, at: { x: f.at.x + k.dx, y: f.at.y + k.dy }, w: k.w, d: k.d, p: (p * k.w * k.d) / all })); }
        const cd = design.columns.find((c) => c.id === f.id)!, long = Math.max(cd.b, cd.t), short = Math.min(cd.b, cd.t);
        return [{ id: f.id, at: f.at, w: f.orient === "X" ? long : short, d: f.orient === "X" ? short : long, p }];
      });
      const near = Math.max(...loads.map((a) => Math.min(...loads.filter((b) => b !== a).map((b) => Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y)))));
      for (; h <= 2000; h += 50) {
        const rm = raftMoments([box2], A, h, concreteE(inputs.fcu) * 1000, q, loads, near, undefined, PAD_CELL);
        if (!rm) break;
        const up1 = sum ? Math.max(1, (soilWithQuake({ L, B, h }, sumPu, pW, sum, q).q * QUAKE_WORKING * A) / sumPu) : 1, dirM = (dir: "X" | "Y") => up1 * Math.max(rm.bottomField, ...rm.under.filter((k) => k.dir === dir).map((k) => k.m)) + local(dir);
        pad = { X: dirM("X"), Y: dirM("Y"), top: up1 * rm.topField + Math.max(local("X"), local("Y")) };
        if ([pad.X, pad.Y, pad.top].every((m) => { const as = flexureSteel(m, 1000, h - 70, inputs.fcu, inputs.fy); return as !== null && as <= Math.min(CASTABLE, 0.009 * 1000 * (h - 70)); })) break;
      }
    }
    const d = h - 70;
    const asMin = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), 0.0015 * 1000 * h * 0.5);
    const steel = (m: number) => Math.max(flexureSteel(m, 1000, d, inputs.fcu, inputs.fy) ?? asMin * 3, asMin);
    const asTop = steel(pad ? pad.top : (qu * (s / 1000) ** 2) / 10 + Math.max(local("X"), local("Y")));
    const heaviest = (k: "meshL" | "meshB") => members.reduce((m, f) => (f[k].area > m.area ? f[k] : m), members[0][k]);
    const mL = heaviest("meshL"), mB = heaviest("meshB");
    const member = mL.area >= mB.area ? mL : mB;
    // bottom steel along X (the footing's L) and along Y
    const bottomOf = (o: number, dir: "X" | "Y") => { const as = steel(pad ? pad[dir] : (qu * o * o) / 2 + local(dir)); return as > member.area ? footingBars(as) : member; };
    const bottomX = bottomOf(ox, "X"), bottomY = bottomOf(oy, "Y");
    combined.push({
      ...(walls.length ? { core: walls.reduce((m, f) => m + f.core!, 0) } : {}),
      ...(sum ? { quake: big ? soilUnder(members, { x0: at.x - L / 2, x1: at.x + L / 2, y0: at.y - B / 2, y1: at.y + B / 2 }) : soilWithQuake({ L, B, h }, sumPu, pW, sum, q) } : {}),
      id: members[0].id,
      type: "",
      at,
      L,
      B,
      h,
      orient: "X",
      meshL: bottomX,
      meshB: bottomY,
      pWork: pW,
      parts: members.flatMap((f) => {
        if (f.core && f.parts) return f.parts.map((p) => ({ ...p, dx: f.at.x + p.dx - at.x, dy: f.at.y + p.dy - at.y }));
        const cd = design.columns.find((c) => c.id === f.id);
        const long = cd ? Math.max(cd.b, cd.t) : 300, short = cd ? Math.min(cd.b, cd.t) : 300;
        // the column's long side lies along its footing's L
        return [{ id: f.id, dx: f.at.x - at.x, dy: f.at.y - at.y, w: f.orient === "X" ? long : short, d: f.orient === "X" ? short : long }];
      }),
      top: footingBars(asTop),
    });
  }
  // combined footings of the same size share a type: CF1, CF2 …
  const cTypes: string[] = [];
  for (const f of combined) {
    const key = `${f.L}|${f.B}|${f.h}|${f.meshL.label}|${f.meshB.label}|${f.top?.label}`;
    let k = cTypes.indexOf(key);
    if (k < 0) { cTypes.push(key); k = cTypes.length - 1; }
    f.type = `CF${k + 1}`;
  }
  failedAlone(kept);
  warnings.push(`footings-combined:${combined.length}`);
  { const bad = [...new Set(combined.filter((f) => f.quake && !f.quake.ok).map((f) => f.type))];
    if (bad.length) warnings.push(`footings-quake-failed:${bad.join("، ")}`); }
  return { footings: [...kept, ...combined], warnings };
}
