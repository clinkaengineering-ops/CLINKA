// A hollow-block floor as what it is: ribs and beams crossing one another, on columns.
//
// The design shares a two-way panel's load between its two directions by a formula that takes the beams as unbending,
// and gives every rib the moments of a coefficient. Hidden beams do bend, and the ribs along the long side then take
// more than the formula gives them. Here the whole floor is solved together: every rib line and every beam is a bar in
// bending, all of them meeting at the crossings, held up by the columns.
//
// What is in it: ribs as T-sections 50 cm wide, each line with the ribs of the width it stands for; the topping alone
// across ribs that run one way; lowered solid slabs as strips both ways; beams with the sizes of the analysis model;
// columns that hold the floor up and resist its turning (their far ends fixed); the panels' loads, the beams' own
// weight, walls and balconies — the same loads as the 3-D analysis.
// What is not: twisting stiffness (a rib's is near nothing, and leaving it out gives the bending more); the solid
// zones beside the beams and the cross ribs (they would draw a little more moment); cracking, creep and deflection.
// A cut panel with no outline of its own, or a sloped side with no beam on it, is not solved: `why` says so.
//
// Nothing is sized here. `ribChecks` compares the bars the design chose with what this analysis asks of them.
import { carriedWall } from "./beamWall";
import { buildModel } from "./buildingModel";
import type { BuildingModel, Pattern } from "./buildingModel";
import { beamOwn } from "./beamSelf";
import { cantileverStrips } from "./cantilevers";
import { concreteE, DEAD_FACTOR, LIVE_FACTOR, ribShearQcu, withCode } from "./codes/active";
import { flexureSteel } from "./design";
import { blocksFrom, LEAST_BLOCKS, ribDir, ribEnds, RIB_SPACING, RIB_W, SOLID_FROM_AXIS, solidFrom, TOPPING, type Side } from "./hourdi";
import { pointInPolygon, polygonArea } from "./polygon";
import { gridLines } from "./raftSprings";
import { headIsIn, punchInRibs, withHead, type PostLoad } from "./ribPunching";
import { isPlatePanel } from "./slabPlate";
import type { PunchingCheck } from "./punching";
import type { BeamDesign, ColumnDesign, DesignInputs, DesignResult, Layout, Pt, RibNeed, SlabDesign, SlabPanel } from "./types";
import type { Strip } from "./frame3d";

/** one rib of a panel: its moments (tension at the bottom positive, kN·m) and shears (kN) along it */
export interface RibLine {
  panel: string;
  dir: "X" | "Y";
  /** where the line lies across its own direction, mm */
  at: number;
  /** mm along it, and the moment there; the panel's sides are its first and last points */
  m: { x: number; v: number }[];
  /** the shear between each two neighbouring points of `m` */
  v: number[];
  /** half the width of the beam at its start and at its end, mm */
  half: [number, number];
  /** how many ribs it stands for between each two neighbouring points of `m` (its moments are one rib's) */
  n?: number[];
  /** how far it is from the panel's two sides that run its way (the lower or left one first), mm */
  off?: [number, number];
  /** it lies in the solid concrete beside a beam that runs its way: there is no rib there, the beam and its solid zone take it */
  solid?: boolean;
  /** a column with no beam on this line stands under it, or a beam ends on it with nothing else under its end: the line's forces there are not a rib's */
  point?: boolean;
}

export interface RibFloor {
  lines: RibLine[];
  /** the same ribs with the live load on some of the bays only (`arrangements`): what the ribs are checked for as well */
  arranged?: RibLine[];
  /** columns' reactions ÷ load */
  equilibrium: number;
  /** kN */
  load: number;
  /** each beam's largest sagging and hogging moment (at the columns' axes), kN·m */
  beams: Map<string, { pos: number; neg: number }>;
  /** what the floor puts on each column that holds it up: the most of each, whatever bays the live load is on */
  posts: PostLoad[];
}
export type NoRibs = { why: "none" | "outline" | "sloped" | "failed" };

const NEAR = 100, NODES = 6000;
/** a solid part round a column is asked for this much larger each way, mm: its own weight and the loads settled after it move the need a little */
const SPARE = 100;

/** a floor to be solved: its panels with their load (kN/m²), its beams with what stands on them (kN/m, factored), its columns' turning stiffness (kN·m) */
export interface RibGrid {
  /** `live`: the part of `q` that comes and goes */
  panels: { panel: SlabPanel; slab?: SlabDesign; q: number; live?: number }[];
  beams: { id: string; a: Pt; b: Pt; w: number; h: number; on: Strip[] }[];
  posts: { at: Pt; kx: number; ky: number; held: boolean }[];
  /** kN/m² */
  E: number;
  thickness: number;
  openings: NonNullable<Layout["openings"]>;
}

/** The ribs of one storey under the model's load patterns times `factors`. */
export function ribFloor(model: BuildingModel, inputs: DesignInputs, storey: number, factors: Partial<Record<Pattern, number>>, openings: RibGrid["openings"] = []): RibFloor | NoRibs {
  const mm = (k: number): Pt => ({ x: model.nodes[k].x * 1000, y: model.nodes[k].y * 1000 }), given = Object.entries(factors) as [Pattern, number][];
  // the columns under and over this floor
  const z = model.storeys[storey].z, posts = new Map<string, RibGrid["posts"][number]>(), E = concreteE(inputs.fcu) * 1000;
  for (const m of model.members) {
    if (m.kind !== "column") continue;
    const end = Math.abs(model.nodes[m.i].z - z) < 0.01 ? m.i : Math.abs(model.nodes[m.j].z - z) < 0.01 ? m.j : -1;
    if (end < 0) continue;
    const far = end === m.i ? m.j : m.i, L = Math.abs(model.nodes[far].z - model.nodes[end].z) || 3, at = mm(end), key = `${Math.round(at.x)},${Math.round(at.y)}`;
    // (gross, as the ribs and the beams are: the member's own is cut for cracking)
    const cut = m.iMod || 1, roll = m.roll ?? 0, c2 = Math.cos(roll) ** 2, s2 = 1 - c2;
    const post = posts.get(key) ?? { at, kx: 0, ky: 0, held: false };
    // bending in the X–Z plane goes with the column's size along X: its local y is X
    post.kx += (4 * E * (m.Iz * c2 + m.Iy * s2)) / cut / L; post.ky += (4 * E * (m.Iy * c2 + m.Iz * s2)) / cut / L;
    if (model.nodes[far].z < z) post.held = true; // (a column planted on this floor does not hold it up)
    posts.set(key, post);
  }
  return solveRibs({
    panels: model.panels.filter((q) => q.storey === storey).map((s) => ({ panel: s.panel, slab: s.slab, q: s.dead * (factors.DEAD ?? 0) + s.sdl * (factors.SDL ?? 0) + s.live * (factors.LIVE ?? 0), live: s.live * (factors.LIVE ?? 0) })),
    beams: model.members.flatMap((m, k) => (m.kind !== "beam" || m.storey !== storey ? [] : [{
      id: m.ref, a: mm(m.i), b: mm(m.j), w: m.b, h: m.h,
      on: given.flatMap(([p, f]) => (model.loads[p]?.strips.get(k) ?? []).filter((t) => t.direct && f).map((t) => ({ ...t, wa: t.wa * f, wb: t.wb * f }))),
    }])),
    posts: [...posts.values()], E, thickness: model.storeys[storey].slabThickness, openings,
  }, true);
}

/** A floor as it is being designed, under its ultimate loads: the columns by their sizes, a storey's height over and under. */
export function ribGridOf(layout: Layout, d: { beams: BeamDesign[]; columns: ColumnDesign[] }, slabs: SlabDesign[], inputs: DesignInputs, o: { t: number; panelWu: (p: SlabPanel) => number; wallHeight?: number }): RibGrid {
  const E = concreteE(inputs.fcu) * 1000, by = new Map(slabs.map((s) => [s.id, s])), size = new Map(d.columns.map((c) => [c.id, c])), beam = new Map(d.beams.map((b) => [b.id, b]));
  const balcony = new Map<string, Strip[]>();
  for (const s of cantileverStrips(layout, o.t, inputs)) balcony.set(s.beamId, [...(balcony.get(s.beamId) ?? []), { a: s.from / 1000, b: s.to / 1000, wa: s.w, wb: s.w }]);
  return {
    panels: layout.slabs.map((panel) => ({ panel, slab: by.get(panel.id), q: o.panelWu(panel), live: Math.min(o.panelWu(panel), LIVE_FACTOR * inputs.liveLoad) })),
    beams: layout.beams.flatMap((b) => {
      const m = beam.get(b.id);
      if (!m) return [];
      const L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) / 1000, wall = carriedWall(b) ? (carriedWall(b) / 1000) * (Math.max(0, o.wallHeight ?? inputs.floorHeight - m.h) / 1000) * inputs.wallUnitWeight : 0, w = DEAD_FACTOR * (beamOwn(m, o.t) + wall);
      return [{ id: b.id, a: b.a, b: b.b, w: m.b, h: m.h, on: [{ a: 0, b: L, wa: w, wb: w }, ...(balcony.get(b.id) ?? [])] }];
    }),
    posts: layout.columns.flatMap((c) => {
      const s = size.get(c.id);
      if (!s) return [];
      const k = (8 * E) / (inputs.floorHeight / 1000), b = s.b / 1000, h = s.t / 1000;
      return [{ at: c.at, kx: (k * h * b ** 3) / 12, ky: (k * b * h ** 3) / 12, held: true }];
    }),
    E, thickness: o.t, openings: layout.openings ?? [],
  };
}

/**
 * The live load's arrangements that matter to a rib (P-209), by the place of a bay along the two directions: every other
 * bay as a chessboard and in strips both ways (the span between empty ones sags most), and two strips side by side with
 * two empty (the most hogging over the beam between them, and shear beside it).
 */
const arrangements: ((i: number, j: number) => boolean)[] = [
  ...[0, 1].flatMap((k) => [(i: number, j: number) => (i + j) % 2 === k, (i: number) => i % 2 === k, (_: number, j: number) => j % 2 === k]),
  ...[0, 1, 2, 3].flatMap((k) => [(i: number) => (i + k) % 4 < 2, (_: number, j: number) => (j + k) % 4 < 2]),
];

/**
 * `sloped`: a sloped side is followed by the cells whose middle is in the slab, each panel keeping its own whole load; a
 * sloped beam is a straight bar along its own line, joined to the crossing beside it on each grid line by a stiff arm.
 */
export function solveRibs(g: RibGrid, sloped = false): RibFloor | NoRibs {
  const { panels, E, posts } = g;
  if (!panels.some((q) => q.slab?.kind === "ribbed") || panels.some((q) => q.slab?.kind === "flat")) return { why: "none" };
  // (a panel of square corners, an L or a U, is the cells inside its outline; a sloped or a round side is not for this grid)
  const cut = ({ panel: p }: (typeof panels)[number]) => isPlatePanel(p) || !!p.irregular || p.cutFactor !== undefined || (!!p.poly && polygonArea(p.poly) < 0.99 * (p.max.x - p.min.x) * (p.max.y - p.min.y));
  const square = (q: Pt[]) => q.every((a, k) => { const b = q[(k + 1) % q.length]; return Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1; });
  if (panels.some((q) => cut(q) && !(q.panel.poly && (sloped || square(q.panel.poly))))) return { why: "outline" };
  const corners = panels.flatMap((q) => (cut(q) ? q.panel.poly! : []));
  const beams = g.beams.map((m) => { const alongX = Math.abs(m.b.x - m.a.x) >= Math.abs(m.b.y - m.a.y); return { ...m, alongX, off: alongX ? Math.abs(m.b.y - m.a.y) : Math.abs(m.b.x - m.a.x) }; });
  if (!sloped && beams.some((b) => b.off > NEAR)) return { why: "sloped" };
  // the ribs that end on a sloped side need a beam there: with none in the model there is nothing to say of them
  const off = (m: Pt, a: Pt, b: Pt) => { const x = b.x - a.x, y = b.y - a.y, t = Math.min(1, Math.max(0, ((m.x - a.x) * x + (m.y - a.y) * y) / (x * x + y * y || 1))); return Math.hypot(m.x - a.x - t * x, m.y - a.y - t * y); };
  const bare = panels.some((q) => cut(q) && q.panel.poly!.some((a, k, P) => {
    const b = P[(k + 1) % P.length], m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) > NEAR && !beams.some((e) => e.off > NEAR && off(m, e.a, e.b) <= Math.max(300, e.w));
  }));
  if (bare) return { why: "outline" };
  const ps = panels.map((q) => q.panel), holes = g.openings.filter((o) => ps.some((p) => o.at.x > p.min.x && o.at.x < p.max.x && o.at.y > p.min.y && o.at.y < p.max.y));
  const wantX = [...ps.flatMap((p) => [p.min.x, p.max.x]), ...corners.map((c) => c.x), ...beams.flatMap((b) => [b.a.x, b.b.x]), ...posts.map((p) => p.at.x), ...holes.flatMap((o) => [o.at.x - o.w / 2, o.at.x + o.w / 2])];
  const wantY = [...ps.flatMap((p) => [p.min.y, p.max.y]), ...corners.map((c) => c.y), ...beams.flatMap((b) => [b.a.y, b.b.y]), ...posts.map((p) => p.at.y), ...holes.flatMap((o) => [o.at.y - o.h / 2, o.at.y + o.h / 2])];
  let size = RIB_SPACING, xs: number[] = [], ys: number[] = [];
  for (let k = 0; k < 8; k++, size *= 1.25) {
    xs = gridLines(Math.min(...wantX), Math.max(...wantX), wantX, size, NEAR); ys = gridLines(Math.min(...wantY), Math.max(...wantY), wantY, size, NEAR);
    if (xs.length * ys.length <= NODES) break;
  }
  const nx = xs.length, ny = ys.length, near = (l: number[], v: number) => { let b = 0; for (let i = 1; i < l.length; i++) if (Math.abs(l[i] - v) < Math.abs(l[b] - v)) b = i; return b; };
  const id = (i: number, j: number) => i * ny + j, N = nx * ny;
  const own = new Int32Array(N).fill(-1); // the cell up and right of a crossing
  panels.forEach((q, k) => {
    const p = q.panel, shape = cut(q) ? p.poly! : null;
    for (let i = near(xs, p.min.x); i < near(xs, p.max.x); i++) for (let j = near(ys, p.min.y); j < near(ys, p.max.y); j++) if (!shape || pointInPolygon({ x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 }, shape)) own[id(i, j)] = k;
  });
  for (const o of holes) for (let i = near(xs, o.at.x - o.w / 2); i < near(xs, o.at.x + o.w / 2); i++) for (let j = near(ys, o.at.y - o.h / 2); j < near(ys, o.at.y + o.h / 2); j++) own[id(i, j)] = -1;
  // a panel with a sloped side: its cells against its own area (those over an opening too: what is not there loads nothing)
  const scale = panels.map((q) => {
    const poly = cut(q) ? q.panel.poly! : null;
    if (!poly || square(poly)) return 1;
    let have = 0;
    for (let i = 0; i + 1 < nx; i++) for (let j = 0; j + 1 < ny; j++) if (pointInPolygon({ x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 }, poly)) have += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
    return have > 0 ? polygonArea(poly) / have : 1;
  });
  const cell = (i: number, j: number) => (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1 ? -1 : own[id(i, j)]);

  // stiffness of one metre's width, m³ (I per metre), of each panel each way
  const T = (h: number) => { const bf = RIB_SPACING / 1000, hf = TOPPING / 1000, bw = RIB_W / 1000, hw = h / 1000, A1 = bf * hf, A2 = bw * hw, y = (A1 * (hw + hf / 2) + (A2 * hw) / 2) / (A1 + A2); return (bf * hf ** 3) / 12 + A1 * (hw + hf / 2 - y) ** 2 + (bw * hw ** 3) / 12 + A2 * (hw / 2 - y) ** 2; };
  const per = panels.map(({ slab, panel }) => {
    if (slab?.rib) { const r = T(slab.rib.blockH) / (RIB_SPACING / 1000), thin = (TOPPING / 1000) ** 3 / 12, d = slab.rib.dir ?? ribDir(panel); return { X: d === "Y" ? thin : r, Y: d === "X" ? thin : r }; }
    const t = ((slab?.thickness ?? g.thickness) / 1000) ** 3 / 12;
    return { X: t, Y: t };
  });
  // the bars: X ones along each row, Y ones along each column of crossings
  type Bar = { alongX: boolean; s: number; l: number; p: number; q: number; L: number; EI: number; beam?: string; ribs: number; panel: number; skew?: { c: number; s: number; at: [number, number, number, number] } };
  const bars: Bar[] = [], beamOn = new Map<string, { id: string; EI: number; half: number }>(), f = new Float64Array(3 * N);
  let load = 0;
  const push = (n: number, p: number) => { f[3 * n] += p; load += p; };
  // half the width of a sloped beam as a rib meets it, by the crossing it is joined to
  const meets = new Map<number, { X: number; Y: number }>();
  const inSlab = (i: number, j: number) => cell(i - 1, j - 1) >= 0 || cell(i, j - 1) >= 0 || cell(i - 1, j) >= 0 || cell(i, j) >= 0;
  for (const { id: name, w: width, h, on, a, b, alongX, off } of beams) {
    if (off > NEAR) {
      const line = alongX ? xs : ys, k = alongX ? "x" : "y", s0 = near(line, Math.min(a[k], b[k])), s1 = near(line, Math.max(a[k], b[k])), L = Math.hypot(b.x - a.x, b.y - a.y);
      const c = (b.x - a.x) / L, sn = (b.y - a.y) / L, stops: { n: number; d: number; ox: number; oy: number }[] = [];
      for (let q = s0; q <= s1; q++) {
        const t = (line[q] - a[k]) / (b[k] - a[k]), P = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, B = alongX ? ys : xs, v = alongX ? P.y : P.x, l0 = near(B, v);
        // the nearest crossing of the slab on this line; at the beam's ends the crossing there
        const l = q === s0 || q === s1 ? l0 : [l0, l0 - 1, l0 + 1, l0 - 2, l0 + 2].filter((m) => m >= 0 && m < B.length && (alongX ? inSlab(q, m) : inSlab(m, q))).sort((m, o) => Math.abs(B[m] - v) - Math.abs(B[o] - v))[0] ?? l0;
        const i = alongX ? q : l, j = alongX ? l : q;
        stops.push({ n: id(i, j), d: (t * L) / 1000, ox: (P.x - xs[i]) / 1000, oy: (P.y - ys[j]) / 1000 });
        meets.set(id(i, j), { X: width / 2 / Math.max(0.2, Math.abs(sn)), Y: width / 2 / Math.max(0.2, Math.abs(c)) });
      }
      if (b[k] < a[k]) stops.reverse();
      const EI = (E * (width / 1000) * (h / 1000) ** 3) / 12;
      for (let q = 0; q + 1 < stops.length; q++) { const u = stops[q], v = stops[q + 1]; bars.push({ alongX, s: -1, l: -1, p: u.n, q: v.n, L: v.d - u.d, EI, beam: name, ribs: 0, panel: -1, skew: { c, s: sn, at: [u.ox, u.oy, v.ox, v.oy] } }); }
      for (const st of on) {
        const cuts = [st.a, st.b, ...stops.map((q) => q.d).filter((v) => v > st.a && v < st.b)].sort((q, v) => q - v);
        for (let q = 0; q + 1 < cuts.length; q++) {
          const mid = (cuts[q] + cuts[q + 1]) / 2, w = (st.wa + ((st.wb - st.wa) * (mid - st.a)) / Math.max(1e-9, st.b - st.a)) * (cuts[q + 1] - cuts[q]);
          let m = 0; while (m < stops.length - 2 && stops[m + 1].d <= mid) m++;
          const part = Math.min(1, Math.max(0, (mid - stops[m].d) / (stops[m + 1].d - stops[m].d || 1)));
          push(stops[m].n, w * (1 - part)); push(stops[m + 1].n, w * part);
        }
      }
      continue;
    }
    const l = alongX ? near(ys, a.y) : near(xs, a.x), line = alongX ? xs : ys, a0 = alongX ? a.x : a.y, a1 = alongX ? b.x : b.y;
    const s0 = near(line, Math.min(a0, a1)), s1 = near(line, Math.max(a0, a1));
    for (let s = s0; s < s1; s++) { const key = `${alongX ? "X" : "Y"}${s}|${l}`, was = beamOn.get(key); beamOn.set(key, { id: name, EI: (was?.EI ?? 0) + (E * (width / 1000) * (h / 1000) ** 3) / 12, half: Math.max(was?.half ?? 0, width / 2) }); }
    // what stands on it, and its own weight: each piece shared between the crossings beside it
    const L = Math.abs(a1 - a0) / 1000 || 1, dir = a1 >= a0 ? 1 : -1;
    for (const st of on) {
      const cuts = [st.a, st.b, ...line.slice(s0, s1 + 1).map((v) => (dir * (v - a0)) / 1000).filter((v) => v > st.a && v < st.b)].sort((p, q) => p - q);
      for (let c = 0; c + 1 < cuts.length; c++) {
        const t0 = cuts[c], t1 = cuts[c + 1], mid = (t0 + t1) / 2, w = (st.wa + ((st.wb - st.wa) * (mid - st.a)) / Math.max(1e-9, st.b - st.a)) * (t1 - t0);
        const x = a0 + dir * Math.min(L, mid) * 1000;
        let s = s0; while (s < s1 - 1 && line[s + 1] <= x) s++;
        const part = Math.min(1, Math.max(0, (x - line[s]) / (line[s + 1] - line[s] || 1)));
        push(alongX ? id(s, l) : id(l, s), w * (1 - part)); push(alongX ? id(s + 1, l) : id(l, s + 1), w * part);
      }
    }
  }
  for (const alongX of [true, false]) {
    const A = alongX ? xs : ys, B = alongX ? ys : xs, at = (s: number, l: number) => (alongX ? cell(s, l) : cell(l, s)), n = (s: number, l: number) => (alongX ? id(s, l) : id(l, s));
    for (let l = 0; l < B.length; l++) for (let s = 0; s + 1 < A.length; s++) {
      const on = beamOn.get(`${alongX ? "X" : "Y"}${s}|${l}`), L = (A[s + 1] - A[s]) / 1000;
      if (on) { bars.push({ alongX, s, l, p: n(s, l), q: n(s + 1, l), L, EI: on.EI, beam: on.id, ribs: 0, panel: -1 }); continue; }
      const lo = at(s, l - 1), hi = at(s, l), wlo = lo >= 0 ? (B[l] - B[l - 1]) / 2000 : 0, whi = hi >= 0 ? (B[l + 1] - B[l]) / 2000 : 0;
      if (lo < 0 && hi < 0) continue;
      if (meets.has(n(s, l)) && meets.has(n(s + 1, l))) continue; // (between two crossings joined to a sloped beam: it is in the beam)
      const EI = E * ((lo >= 0 ? per[lo][alongX ? "X" : "Y"] * wlo : 0) + (hi >= 0 ? per[hi][alongX ? "X" : "Y"] * whi : 0));
      const runs = (k: number) => k >= 0 && !!panels[k].slab?.rib && panels[k].slab!.rib!.dir !== (alongX ? "Y" : "X");
      bars.push({ alongX, s, l, p: n(s, l), q: n(s + 1, l), L, EI, ribs: ((runs(lo) ? wlo : 0) + (runs(hi) ? whi : 0)) / (RIB_SPACING / 1000), panel: runs(hi) ? hi : runs(lo) ? lo : -1 });
    }
  }
  // the bays' places, by the lines their panels start on, and each group's own live load (four by four in turn)
  const starts = (v: number[]) => v.sort((a, b) => a - b).filter((x, i, l) => i === 0 || x - l[i - 1] > NEAR);
  const gx = starts(ps.map((p) => p.min.x)), gy = starts(ps.map((p) => p.min.y));
  const group = ps.map((p) => (near(gx, p.min.x) % 4) * 4 + (near(gy, p.min.y) % 4)), lives = new Map<number, Float64Array>();
  for (let i = 0; i + 1 < nx; i++) for (let j = 0; j + 1 < ny; j++) {
    const k = own[id(i, j)];
    if (k < 0) continue;
    const l = ((panels[k].live ?? 0) * scale[k] * (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j])) / 4e6;
    if (l > 0) { const g = lives.get(group[k]) ?? new Float64Array(3 * N); for (const n of [id(i, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1)]) g[3 * n] += l; lives.set(group[k], g); }
    const w = (panels[k].q * scale[k] * (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j])) / 4e6;
    for (const n of [id(i, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1)]) push(n, w);
  }

  // unknowns at a crossing: its drop, and its slope along X and along Y
  const spring = new Float64Array(3 * N), used = new Uint8Array(3 * N), held = new Uint8Array(3 * N);
  for (const b of bars) { const r = b.alongX ? 1 : 2; for (const n of [b.p, b.q]) { used[3 * n] = 1; used[3 * n + r] = 1; if (b.skew) { used[3 * n + 1] = used[3 * n + 2] = 1; for (const q of [1, 2]) spring[3 * n + q] += 1e-6 * b.EI; } } }
  for (const p of posts) {
    const n = id(near(xs, p.at.x), near(ys, p.at.y));
    if (p.held) held[3 * n] = 1;
    spring[3 * n + 1] += p.kx; spring[3 * n + 2] += p.ky;
  }
  // a lift's walls hold the floor round them
  for (const o of holes) if (o.kind === "shaft") for (let i = near(xs, o.at.x - o.w / 2); i <= near(xs, o.at.x + o.w / 2); i++) for (let j = near(ys, o.at.y - o.h / 2); j <= near(ys, o.at.y + o.h / 2); j++) held[3 * id(i, j)] = 1;
  const wide = nx >= ny, rank = new Int32Array(3 * N).fill(-1);
  let n = 0;
  for (let a = 0; a < (wide ? nx : ny); a++) for (let b = 0; b < (wide ? ny : nx); b++) { const c = 3 * (wide ? id(a, b) : id(b, a)); for (let r = 0; r < 3; r++) if (used[c + r] && !held[c + r]) rank[c + r] = n++; }
  const dofs = (b: Bar) => { if (b.skew) return [3 * b.p, 3 * b.p + 1, 3 * b.p + 2, 3 * b.q, 3 * b.q + 1, 3 * b.q + 2]; const r = b.alongX ? 1 : 2; return [3 * b.p, 3 * b.p + r, 3 * b.q, 3 * b.q + r]; };
  const kl = (b: Bar) => { const k = b.EI / b.L ** 3, L = b.L; return [[12, 6 * L, -12, 6 * L], [6 * L, 4 * L * L, -6 * L, 2 * L * L], [-12, -6 * L, 12, -6 * L], [6 * L, 2 * L * L, -6 * L, 4 * L * L]].map((r) => r.map((v) => v * k)); };
  // a sloped beam: the drop and the slope on its own line, from those of the crossings beside it
  const arm = ({ c, s, at: [px, py, qx, qy] }: NonNullable<Bar["skew"]>) => [[1, px, py, 0, 0, 0], [0, c, s, 0, 0, 0], [0, 0, 0, 1, qx, qy], [0, 0, 0, 0, c, s]];
  const ke = (b: Bar) => {
    const k = kl(b);
    if (!b.skew) return k;
    const t = arm(b.skew), kt = k.map((r) => t[0].map((_, j) => r.reduce((q, v, i) => q + v * t[i][j], 0)));
    return t[0].map((_, i) => t[0].map((__, j) => t.reduce((q, r, m) => q + r[i] * kt[m][j], 0)));
  };
  let bw = 0;
  for (const b of bars) { const r = dofs(b).map((d) => rank[d]).filter((v) => v >= 0); if (r.length > 1) bw = Math.max(bw, Math.max(...r) - Math.min(...r)); }
  const K = new Float64Array(n * (bw + 1));
  /** loads at the crossings → the unknowns' own, and the answer */
  const answer = (g: Float64Array) => { const u = new Float64Array(n); for (let d = 0; d < 3 * N; d++) if (rank[d] >= 0) u[rank[d]] = g[d]; substitute(K, u, n, bw); return u; };
  for (const b of bars) { const d = dofs(b), k = ke(b); d.forEach((p, i) => d.forEach((q, j) => { const a = rank[p], c = rank[q]; if (a >= 0 && c >= 0 && c <= a) K[a * (bw + 1) + c - a + bw] += k[i][j]; })); }
  for (let d = 0; d < 3 * N; d++) if (rank[d] >= 0) { K[rank[d] * (bw + 1) + bw] += spring[d]; }
  if (!factorise(K, n, bw)) return { why: "failed" };
  /** the ribs' and the beams' forces under the loads `f` ( `load` in all) that move the floor by `u` */
  const forces = (u: Float64Array, f: Float64Array, load: number): RibFloor | NoRibs => {
  const U = (d: number) => (rank[d] >= 0 ? u[rank[d]] : 0);

  // forces: at a bar's start the moment is minus the turning the bar needs there (sagging positive)
  const into = new Float64Array(3 * N), force = bars.map((b) => { const d = dofs(b), k = ke(b), e = d.map(U), r = k.map((row) => row.reduce((s, v, i) => s + v * e[i], 0)); d.forEach((q, i) => { into[q] += r[i]; }); if (b.skew) { const o = arm(b.skew).map((t) => t.reduce((q, v, i) => q + v * e[i], 0)), z = kl(b).map((t) => t.reduce((q, v, i) => q + v * o[i], 0)); return { a: z[1], b: -z[3], v: -z[0] }; } return { a: r[1], b: -r[3], v: -r[0] }; });
  let up = 0;
  for (let k = 0; k < N; k++) if (held[3 * k]) up += f[3 * k] - into[3 * k];
  const out: RibFloor = { lines: [], equilibrium: load > 0 ? up / load : 1, load, beams: new Map(), posts: [] };
  if (Math.abs(out.equilibrium - 1) > 0.01) return { why: "failed" };
  for (const p of posts) {
    const k = id(near(xs, p.at.x), near(ys, p.at.y));
    if (!p.held || out.posts.some((q) => q.at.x === p.at.x && q.at.y === p.at.y)) continue;
    // (a bar's shear v is what it takes from its start to its end: at its start the column pushes it up by v, at its end by −v)
    let byBeams = 0;
    bars.forEach((b, i) => { if (b.beam !== undefined) byBeams += b.p === k ? force[i].v : b.q === k ? -force[i].v : 0; });
    const r = f[3 * k] - into[3 * k];
    out.posts.push({ at: p.at, r, slab: r - byBeams, mx: Math.abs(p.kx * U(3 * k + 1)), my: Math.abs(p.ky * U(3 * k + 2)) });
  }
  let run: { line: RibLine; next: number; l: number; alongX: boolean; panel: number } | null = null;
  const half = (alongX: boolean, s: number, l: number) => Math.max(...[l - 1, l].map((k) => beamOn.get(`${alongX ? "Y" : "X"}${k}|${s}`)?.half ?? 0), meets.get(alongX ? id(s, l) : id(l, s))?.[alongX ? "X" : "Y"] ?? 0);
  // a column standing in a panel, no beam running over it this way
  const lone = new Set<string>();
  for (const p of posts) { const i = near(xs, p.at.x), j = near(ys, p.at.y); for (const alongX of [true, false]) { const s = alongX ? i : j, l = alongX ? j : i; if (!beamOn.has(`${alongX ? "X" : "Y"}${s - 1}|${l}`) || !beamOn.has(`${alongX ? "X" : "Y"}${s}|${l}`)) lone.add(`${alongX}|${s}|${l}`); } }
  for (const b of beams) for (const e of [b.a, b.b]) {
    const i = near(xs, e.x), j = near(ys, e.y), s = b.alongX ? j : i, l = b.alongX ? i : j; // on the line across the beam
    if (held[3 * id(i, j)]) continue;
    const across = b.alongX ? "Y" : "X", along = b.alongX ? "X" : "Y";
    if (!beamOn.has(`${across}${s - 1}|${l}`) && !beamOn.has(`${across}${s}|${l}`) && !(beamOn.has(`${along}${l - 1}|${s}`) && beamOn.has(`${along}${l}|${s}`))) lone.add(`${!b.alongX}|${s}|${l}`);
  }
  /** is the line `l` of a panel in the solid zone of the beams along its two sides */
  const inSolid = (k: number, alongX: boolean, l: number) => {
    const p = panels[k].panel, B = alongX ? ys : xs, A = alongX ? xs : ys, mid = near(A, alongX ? (p.min.x + p.max.x) / 2 : (p.min.y + p.max.y) / 2);
    const rib = panels[k].slab?.rib, names = ribEnds(alongX ? "Y" : "X");
    return [alongX ? p.min.y : p.min.x, alongX ? p.max.y : p.max.x].some((side, q) => {
      const on = beamOn.get(`${alongX ? "X" : "Y"}${mid}|${near(B, side)}`);
      return !!on && Math.abs(B[l] - side) <= blocksFrom(rib ? solidFrom(rib, names[q]) : 0, on.half) + RIB_W / 2;
    });
  };
  const offOf = (k: number, alongX: boolean, l: number): [number, number] => { const { min, max } = panels[k].panel; return alongX ? [ys[l] - min.y, max.y - ys[l]] : [xs[l] - min.x, max.x - xs[l]]; };
  bars.forEach((b, k) => {
    const { a, b: e, v } = force[k];
    if (b.beam !== undefined) { const m = out.beams.get(b.beam) ?? { pos: 0, neg: 0 }; m.pos = Math.max(m.pos, a, e); m.neg = Math.max(m.neg, -a, -e); out.beams.set(b.beam, m); }
    if (!(b.ribs > 0) || b.panel < 0) { run = null; return; }
    const line = b.alongX ? xs : ys;
    if (!run || run.next !== b.s || run.l !== b.l || run.alongX !== b.alongX || run.panel !== b.panel) {
      run = { next: b.s, l: b.l, alongX: b.alongX, panel: b.panel, line: { panel: panels[b.panel].panel.id, dir: b.alongX ? "X" : "Y", at: (b.alongX ? ys : xs)[b.l], m: [{ x: line[b.s], v: a / b.ribs }], v: [], n: [], half: [half(b.alongX, b.s, b.l), 0], off: offOf(b.panel, b.alongX, b.l), ...(inSolid(b.panel, b.alongX, b.l) ? { solid: true } : {}) } };
      out.lines.push(run.line);
    }
    if (lone.has(`${b.alongX}|${b.s}|${b.l}`) || lone.has(`${b.alongX}|${b.s + 1}|${b.l}`)) run.line.point = true;
    run.line.m.push({ x: line[b.s + 1], v: e / b.ribs });
    run.line.v.push(v / b.ribs);
    run.line.n!.push(b.ribs);
    run.line.half[1] = half(b.alongX, b.s + 1, b.l);
    run.next = b.s + 1;
  });
  return out;
  };
  const all = answer(f), out = forces(all, f, load);
  if ("why" in out || lives.size < 2) return out;
  const moves = new Map([...lives].map(([k, g]) => [k, answer(g)]));
  out.arranged = [];
  for (const on of arrangements) {
    const empty = [...lives.keys()].filter((k) => !on(k >> 2, k & 3));
    if (!empty.length || empty.length === lives.size) continue;
    const u = all.slice(), left = f.slice();
    let sum = load;
    for (const k of empty) { const m = moves.get(k)!, g = lives.get(k)!; for (let d = 0; d < n; d++) u[d] -= m[d]; for (let d = 0; d < 3 * N; d += 3) { left[d] -= g[d]; sum -= g[d]; } }
    const part = forces(u, left, sum);
    if ("why" in part) return part;
    out.arranged.push(...part.lines);
    part.posts.forEach((p, k) => { const q = out.posts[k]; out.posts[k] = { at: q.at, r: Math.max(q.r, p.r), slab: Math.max(q.slab, p.slab), mx: Math.max(q.mx, p.mx), my: Math.max(q.my, p.my) }; });
  }
  return out;
}

/** Cholesky of a symmetric band (row i holds columns i − bw … i), in place; false for a mechanism. */
function factorise(K: Float64Array, n: number, bw: number): boolean {
  const W = bw + 1;
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - bw), ri = i * W + bw - i;
    for (let j = lo; j <= i; j++) {
      const rj = j * W + bw - j;
      let s = K[ri + j];
      const was = s;
      for (let k = Math.max(lo, j - bw); k < j; k++) s -= K[ri + k] * K[rj + k];
      if (j < i) K[ri + j] = s / K[rj + j];
      else { if (!(s > 1e-12 * Math.abs(was) + 1e-18)) return false; K[ri + i] = Math.sqrt(s); }
    }
  }
  return true;
}
/** the answer to `b`, in place, by the factorised band */
function substitute(K: Float64Array, b: Float64Array, n: number, bw: number): void {
  const W = bw + 1;
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = Math.max(0, i - bw); k < i; k++) s -= K[i * W + bw - i + k] * b[k]; b[i] = s / K[i * W + bw]; }
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k <= Math.min(n - 1, i + bw); k++) s -= K[k * W + bw - k + i] * b[k]; b[i] = s / K[i * W + bw]; }
}

const valueAt = (l: RibLine, x: number) => { let k = 1; while (k < l.m.length - 1 && l.m[k].x < x) k++; const a = l.m[k - 1], b = l.m[k]; return a.v + ((b.v - a.v) * (x - a.x)) / (b.x - a.x || 1); };

/** the parts of a line that lie in the solid round a column inside the panel (P-307): there is no web there, and what is left of the shear at its edge is that part's own check (ribPunching.ts) */
const headsOn = (l: RibLine, rib: NonNullable<SlabDesign["rib"]>): [number, number][] =>
  (rib.heads ?? []).flatMap((h): [number, number][] => (l.dir === "X" ? (l.at >= h.y0 && l.at <= h.y1 ? [[h.x0, h.x1]] : []) : l.at >= h.x0 && l.at <= h.x1 ? [[h.y0, h.y1]] : []));
const inHead = (l: RibLine, k: number, heads: [number, number][]) => { const mid = (l.m[k].x + l.m[k + 1].x) / 2; return heads.some(([a, b]) => mid >= a && mid <= b); };

/** the forces a rib is designed for: its largest sagging moment, the hogging at the beams' faces, the shear where the blocks start (`solid`: from the axis of the beam at its start and at its end) */
export function ribForces(l: RibLine, solid: [number, number] = [SOLID_FROM_AXIS, SOLID_FROM_AXIS], heads: [number, number][] = []): { pos: number; neg: number; shear: number } {
  const a = l.m[0].x, b = l.m[l.m.length - 1].x, mid = (a + b) / 2;
  const lo = a + blocksFrom(solid[0], l.half[0]), hi = b - blocksFrom(solid[1], l.half[1]);
  // (where less than a row of blocks is left, the floor is solid from side to side)
  const shear = hi - lo < LEAST_BLOCKS ? 0 : l.v.filter((_, k) => l.m[k + 1].x > lo && l.m[k].x < hi && !inHead(l, k, heads)).reduce((s, v) => Math.max(s, Math.abs(v)), 0);
  return { pos: Math.max(0, ...l.m.map((p) => p.v)), neg: Math.max(0, -valueAt(l, Math.min(mid, a + l.half[0])), -valueAt(l, Math.max(mid, b - l.half[1]))), shear };
}

const zonesAt = (rib: NonNullable<SlabDesign["rib"]>, dir: "X" | "Y"): [number, number] => { const [a, b] = ribEnds(dir); return [solidFrom(rib, a), solidFrom(rib, b)]; };

/** how far from the panel's side at its start, and at its end, the rib's shear is more than its web takes (kN), mm */
function shearZone(l: RibLine, web: number, heads: [number, number][]): [number, number] {
  const a = l.m[0].x, b = l.m[l.m.length - 1].x;
  const zone: [number, number] = [0, 0];
  l.v.forEach((v, k) => { if (Math.abs(v) <= web || inHead(l, k, heads)) return; const x0 = l.m[k].x, x1 = l.m[k + 1].x; if (x0 + x1 < a + b) zone[0] = Math.max(zone[0], x1 - a); else zone[1] = Math.max(zone[1], b - x0); });
  return zone;
}
export const ribWeb = (thickness: number, inputs: DesignInputs) => (ribShearQcu(inputs.fcu, thickness - 30) * RIB_W * (thickness - 30)) / 1000;

/** What each panel's ribs must take, from their own analysis: moments (kN·m per rib) and how far out the floor must be solid for the shear (mm). */
export function ribNeeds(floor: RibFloor, slabs: SlabDesign[], inputs: DesignInputs, use = 1): Map<string, RibNeed> {
  const by = new Map(slabs.map((s) => [s.id, s])), out = new Map<string, RibNeed>();
  for (const l of [...floor.lines, ...(floor.arranged ?? [])]) {
    const s = by.get(l.panel);
    if (!s?.rib || l.solid || l.point) continue;
    const r = ribForces(l, zonesAt(s.rib, l.dir), headsOn(l, s.rib)), n = out.get(l.panel) ?? { pos: 0, neg: 0, strip: 0 }, web = ribWeb(s.thickness, inputs) * use;
    const [a, b] = ribEnds(l.dir), far = (l.m[l.m.length - 1].x - l.m[0].x) / 4;
    let z = r.shear > web ? shearZone(l, web, headsOn(l, s.rib)) : ([0, 0] as [number, number]);
    const sides: NonNullable<RibNeed["sides"]> = { ...n.sides }, ask = (k: Side, to: number) => { sides[k] = Math.max(sides[k] ?? 0, to); };
    // A rib close to a beam that runs its way, and overloaded far from its own ends (a column stands on that beam, beside
    // the middle of the rib): the zone beside that beam takes the rib in. Solid from the rib's ends to its middle would
    // leave no blocks in the panel (P-307).
    const near = l.off && Math.min(...l.off);
    if (near !== undefined && Math.max(...z) > Math.max(far, near)) { const beside = ribEnds(l.dir === "X" ? "Y" : "X"); ask(beside[l.off![0] <= l.off![1] ? 0 : 1], near); z = [0, 0]; }
    ask(a, z[0]); ask(b, z[1]);
    out.set(l.panel, { pos: Math.max(n.pos, r.pos / use), neg: Math.max(n.neg, r.neg / use), strip: Math.max(n.strip, ...Object.values(sides)), sides });
  }
  return out;
}

/** what was asked of a panel and what is asked now, the larger of each; no zone wider than 0.4 of the ribs that end on it, so that blocks are left between the two (P-306: it was a third of the panel's short side, for the long ribs too) */
export function moreOf(was: RibNeed | undefined, now: RibNeed, p: SlabPanel): RibNeed {
  // (a need said without its sides is every side's)
  const at = (n: RibNeed | undefined, k: Side) => (n ? n.sides ? n.sides[k] ?? 0 : n.strip : 0), side = (k: Side) => Math.max(at(was, k), Math.min((k === "left" || k === "right" ? p.max.x - p.min.x : p.max.y - p.min.y) * 0.4, at(now, k)));
  const sides = { left: side("left"), right: side("right"), bottom: side("bottom"), top: side("top") };
  // the solid part round a column inside the panel: as it was, and larger where it is asked now
  const heads = [...(was?.heads ?? [])];
  for (const h of now.heads ?? []) {
    const k = heads.findIndex((q) => q.id === h.id), q = heads[k];
    if (q) heads[k] = { id: h.id, x0: Math.min(q.x0, h.x0), y0: Math.min(q.y0, h.y0), x1: Math.max(q.x1, h.x1), y1: Math.max(q.y1, h.y1) }; else heads.push(h);
  }
  return { pos: Math.max(was?.pos ?? 0, now.pos), neg: Math.max(was?.neg ?? 0, now.neg), strip: Math.max(...Object.values(sides)), sides, ...(heads.length ? { heads } : {}) };
}

export interface RibCheck {
  panel: string;
  dir: "X" | "Y";
  /** kN·m and kN per rib: the worst of the panel's ribs this way */
  pos: number;
  neg: number;
  shear: number;
  /** steel this analysis asks for ÷ steel the design gave; shear ÷ what the web takes */
  bottom: number;
  top: number;
  web: number;
}

/** Each panel's ribs, each way they run: what the analysis asks (ultimate loads) against the design's own bars. */
export function ribChecks(floor: RibFloor, slabs: SlabDesign[], inputs: DesignInputs): RibCheck[] {
  const by = new Map(slabs.map((s) => [s.id, s])), out = new Map<string, RibCheck>();
  for (const l of [...floor.lines, ...(floor.arranged ?? [])]) {
    const s = by.get(l.panel);
    if (!s?.rib || l.solid || l.point) continue;
    const r = ribForces(l, zonesAt(s.rib, l.dir), headsOn(l, s.rib)), key = `${l.panel}|${l.dir}`, c = out.get(key) ?? { panel: l.panel, dir: l.dir, pos: 0, neg: 0, shear: 0, bottom: 0, top: 0, web: 0 };
    c.pos = Math.max(c.pos, r.pos); c.neg = Math.max(c.neg, r.neg); c.shear = Math.max(c.shear, r.shear);
    out.set(key, c);
  }
  for (const c of out.values()) {
    const s = by.get(c.panel)!, d = s.thickness - 30;
    const need = (m: number, b: number) => flexureSteel(m, b, d, inputs.fcu, inputs.fy);
    c.bottom = (need(c.pos, RIB_SPACING) ?? Infinity) / s.bottomShort.area;
    // over a beam the web is squeezed; where it is too small the floor is solid there. With no top bars of its own a rib has its bent bar
    c.top = (need(c.neg, RIB_W) ?? need(c.neg, RIB_SPACING) ?? Infinity) / (s.rib!.topBar?.area ?? s.bottomShort.area / 2);
    c.web = c.shear / ribWeb(s.thickness, inputs);
  }
  return [...out.values()];
}

/**
 * The columns that stand inside a hollow-block panel, away from its beams, as "column (panel)". The solid zone can reach
 * them and the ribs then pass, but the solid part round such a column works as a flat slab: its punching is checked
 * (ribPunching.ts, P-307), and a column that could not be is said (P-306).
 */
export function columnsInRibs(layout: Layout, slabs: SlabDesign[], name: (id: string) => string = (id) => id): string[] {
  const ribbed = new Set(slabs.flatMap((s) => (s.rib ? [s.id] : [])));
  return layout.slabs.filter((p) => ribbed.has(p.id)).flatMap((p) => layout.columns.filter(({ at }) =>
    at.x > p.min.x + 300 && at.x < p.max.x - 300 && at.y > p.min.y + 300 && at.y < p.max.y - 300 && (!p.poly || pointInPolygon(at, p.poly))).map((c) => `${name(c.id)} (${p.id})`));
}

/**
 * The ribs of every floor of the finished building against its own analysis. The beams and the columns can grow after the
 * ribs were designed, and what the ribs take moves with them: the panels that then ask for more are given back to the
 * design, which is made again (twice at most, and once more where a column inside a panel asks for a solid part). What still asks for more is named.
 */
/** the check of the columns inside its hollow-block panels put into each floor of the design: the worst row of each column */
function withRows(d: DesignResult, rows: { kind: string; floor?: number; row: PunchingCheck }[], one: boolean): DesignResult {
  if (!rows.length) return d;
  const out: DesignResult = { ...d, ...(d.otherFloors ? { otherFloors: [...d.otherFloors] } : {}) };
  const put = (was: PunchingCheck[] | undefined, row: PunchingCheck) => { const old = was?.find((q) => q.id === row.id); return old && old.ratio >= row.ratio ? was! : [...(was ?? []).filter((q) => q !== old), row]; };
  for (const { kind, floor, row } of rows) {
    if (kind === "other" && floor !== undefined && out.otherFloors?.[floor]) out.otherFloors[floor] = { ...out.otherFloors[floor], punching: put(out.otherFloors[floor].punching, row) };
    else if (kind === "roof" && !one && out.roof) out.roof = { ...out.roof, punching: put(out.roof.punching, row) };
    else if (kind === "ground" && out.basement) out.basement = { ...out.basement, punching: put(out.basement.punching, row) };
    else out.punching = put(out.punching, row);
  }
  return out;
}

export function settleRibs(layout: Layout, inputs: DesignInputs, design: (inputs: DesignInputs) => DesignResult): DesignResult {
  /** the design with the columns inside its hollow-block panels named */
  const named = (d: DesignResult): DesignResult => {
    const all = [...columnsInRibs(layout, d.slabs), ...(d.otherFloors ?? []).flatMap((o) => columnsInRibs(o.layout, o.slabs, (id) => o.ids[id] ?? id))];
    const said = (list: string[], key: string) => (list.length ? [`${key}:${[...new Set(list)].join("، ")}`] : []);
    const name = (r: (typeof rows)[number]) => `${(r.floor === undefined ? undefined : d.otherFloors?.[r.floor]?.ids[r.row.id]) ?? r.row.id} (${r.row.ribs!.panel})`;
    const done = new Set(rows.map(name));
    return withRows({ ...d, warnings: [...d.warnings,
      ...said(all.filter((q) => !done.has(q)), "rib-column-inside"),
      ...said(rows.filter((r) => !r.row.ok).map(name), "rib-punching-failed"),
      ...said(rows.filter((r) => r.row.ok).map(name).filter((q) => !rows.some((r) => !r.row.ok && name(r) === q)), "rib-column-head"),
    ] }, rows, inputs.floors <= 1);
  };
  let rows: { kind: string; floor?: number; row: PunchingCheck }[] = [];
  let r = design(inputs);
  if (!r.slabs.some((s) => s.rib) && !r.otherFloors?.some((o) => o.slabs.some((s) => s.rib))) return r;
  const given = { ...(inputs.ribNeeds ?? {}) }, of: NonNullable<DesignInputs["ribNeedsOf"]> = Object.fromEntries(Object.entries(inputs.ribNeedsOf ?? {}).map(([f, n]) => [f, { ...n }]));
  /** the needs of the plan a storey's slab is of: the design floor's (a building of one floor: its roof), or that slab's own (P-306: they were all kept by the panels' names, and one floor's went to every other) */
  const needsOf = (s: { kind: string; floor?: number }) => (s.kind === "typical" || inputs.floors <= 1 ? given : (of[s.kind === "other" ? `O${s.floor}` : s.kind] ??= {}));
  let last = 2;
  for (let k = 0; ; k++) {
    const over = new Set<string>();
    let heads = false;
    rows = [];
    withCode(inputs.profile, () => {
      // the very analysis the 3-D view shows: the lowest and the highest slab of each plan (the columns get smaller going up)
      const model = buildModel(layout, r, inputs), key = (t: number) => `${model.storeys[t].kind}|${model.storeys[t].floor ?? ""}`;
      const keys = model.storeys.map((_, t) => key(t));
      for (let top = 0; top < keys.length; top++) {
        if (keys.indexOf(keys[top]) !== top && keys.lastIndexOf(keys[top]) !== top) continue;
        const panels = model.panels.filter((q) => q.storey === top), slabs = panels.flatMap((q) => (q.slab ? [q.slab] : [])), other = model.storeys[top].floor, mine = needsOf(model.storeys[top]);
        const floor = ribFloor(model, inputs, top, model.combos[0].factors, (other === undefined ? layout : r.otherFloors?.[other]?.layout ?? layout).openings ?? []);
        if ("why" in floor) continue;
        // the columns inside its hollow-block panels, each with the size it has under this slab
        const { kind } = model.storeys[top], lay = (other === undefined ? undefined : r.otherFloors?.[other]?.layout) ?? (kind === "roof" ? r.roof?.layout : undefined) ?? layout, z = model.storeys[top].z;
        const frame = other !== undefined ? r.otherFloors?.[other]?.beams : kind === "roof" && inputs.floors > 1 ? r.roof?.beams : kind === "ground" ? r.basement?.beams : r.beams;
        const inside = new Set(columnsInRibs({ ...lay, slabs: panels.map((q) => q.panel) }, slabs).map((q) => q.split(" (")[0]));
        const fresh = new Set<string>();
        for (const c of lay.columns) {
          if (!inside.has(c.id)) continue;
          const load = floor.posts.find((q) => Math.hypot(q.at.x - c.at.x, q.at.y - c.at.y) < NEAR);
          const under = model.members.find((m) => m.kind === "column" && [m.i, m.j].some((n) => Math.abs(model.nodes[n].z - z) < 0.01 && Math.hypot(model.nodes[n].x * 1000 - c.at.x, model.nodes[n].y * 1000 - c.at.y) < NEAR) && Math.min(model.nodes[m.i].z, model.nodes[m.j].z) < z - 0.01);
          const got = load && under && punchInRibs({ layout: lay, panels: panels.flatMap((q) => (q.slab ? [{ panel: q.panel, slab: q.slab }] : [])), beams: frame ?? [], lines: floor.lines, arranged: floor.arranged }, { id: c.id, at: c.at, w: under.b, h: under.h, load }, inputs);
          if (!got) continue;
          const made = headIsIn(got.head, got.panels, slabs);
          if (!made) {
            heads = true;
            for (const id of got.panels) {
              fresh.add(id);
              mine[id] = moreOf(mine[id], { pos: 0, neg: 0, strip: 0, sides: {}, heads: [{ ...got.head, x0: got.head.x0 - SPARE, y0: got.head.y0 - SPARE, x1: got.head.x1 + SPARE, y1: got.head.y1 + SPARE }] }, panels.find((q) => q.panel.id === id)!.panel);
            }
          }
          // (a solid part the design was not given is no check: only where it could not be asked for again)
          rows.push({ kind, ...(other !== undefined ? { floor: other } : {}), row: made ? withHead(got.row, made) : { ...got.row, ok: false } });
        }
        const bad = new Set(ribChecks(floor, slabs, inputs).filter((c) => Math.max(c.bottom, c.top, c.web) > 1.005).map((c) => c.panel));
        for (const [id, n] of ribNeeds(floor, slabs, inputs)) {
          if (!bad.has(id) || (fresh.has(id) && k < last)) continue; // (a panel just given a solid part round its column: what its ribs ask for is asked again with it there)
          over.add(id);
          const p = panels.find((q) => q.panel.id === id)!.panel;
          mine[id] = moreOf(mine[id], n, p);
        }
      }
    });
    if (!over.size && !heads) return named(r);
    if (k === 0 && heads) last = 3; // (the first round went to the solid parts round the columns)
    if (k === last) return named(over.size ? { ...r, warnings: [...r.warnings, `rib-analysis:${[...over].join("، ")}`] } : r);
    r = design({ ...inputs, ribNeeds: given, ribNeedsOf: of });
  }
}
