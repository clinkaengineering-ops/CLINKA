// The building as concrete solids: every column, beam, slab and footing as a
// box with its real size, at its real place and level — for the 3-D concrete
// view. Taken from the analysis model (so it shows exactly what was analysed,
// floor by floor, with the floors that differ) and the designed foundations.
import type { BuildingModel, ModelStorey } from "./buildingModel";
import { flightRisers, groundRise, type Stair, type Steps } from "./stairs";
import { floorEnd, sameLanes, stairWell } from "./stairEnds";
import type { Cantilever } from "./cantilevers";
import { pointInPolygon } from "./polygon";
import { SITE, poolSite, rampFlat, rampInner, wallRuns } from "./siteWorks";
import type { TieBeamDesign } from "./tieBeams";
import { areaOf } from "./siteRead";
import type { DesignInputs, DesignResult, Layout, Pt, SlabPanel } from "./types";
import { LEAST_BLOCKS, TOPPING, blocksFrom, solidFrom, type Side } from "./hourdi";
import type { DropPanel } from "./punching";
import { faceShift } from "./columnFace";
import type { FootingDesign, RaftDesign } from "./footings";

export type SolidKind = "column" | "beam" | "slab" | "rib" | "footing" | "stair" | "balcony" | "core" | "site";

/** A box, metres: centre, size along its own x / y / z, and its turn about the vertical axis (radians). */
export interface Solid {
  kind: SolidKind;
  cx: number; cy: number; cz: number;
  sx: number; sy: number; sz: number;
  rot: number;
  /** index of the storey it belongs to (−1: the foundations) */
  storey: number;
  /** what it is, for the engineer: "C3 30×60", "B4 25×60", "slab 160 mm" */
  label: string;
  /**
   * A slab that is not the box above: its own outline on plan, metres (the box is then the box round it), and the
   * openings cut through it. The design works on this outline (slabEdges.ts): the view draws the same.
   */
  poly?: { x: number; y: number }[];
  holes?: { x: number; y: number }[][];
  /**
   * A box that climbs: along its own x or y, by this angle (radians; negative: it goes down that way). Its sizes on plan
   * stay as they are, and its thickness is across the slope: a ramp, the waist of a stair (P-277: they were shown in steps).
   */
  rise?: { axis: "x" | "y"; angle: number };
}

/** the pieces of slab outside the grid at a sloped wall (slabEdges.ts), on the plan a storey has: the design floor's, or a different floor's own */
export function edgePieces(layout: Layout, design: DesignResult, floor: number | undefined): { panel: string; poly: Pt[] }[] {
  const lay = floor === undefined ? layout : design.otherFloors?.[floor]?.layout;
  return (lay?.edgeCells ?? []).filter((c) => !c.inside && c.panel && c.poly.length >= 3).map((c) => ({ panel: c.panel!, poly: c.poly }));
}

/** an opening of the floor, plan mm (a shaft, a light well, a stair's well) */
export interface FloorOpening { at: { x: number; y: number }; w: number; h: number }

/** what each storey's slab has of its own: its openings, its panels' thicknesses, and the stairs that climb to it */
export interface FloorDetail {
  openings: (st: ModelStorey) => FloorOpening[];
  /** mm; undefined: the storey's slab thickness */
  thickness: (st: ModelStorey, panel: string) => number | undefined;
  /** a hollow-block panel's ribs, as it was designed; undefined: the panel is not ribbed */
  rib?: (st: ModelStorey, panel: string) => NonNullable<DesignResult["slabs"][number]["rib"]> | undefined;
  /** the stairs from the floor below up to this storey's slab, and their waist, mm */
  stairs: (st: ModelStorey) => { stair: Stair; t: number; end?: "lo" | "hi" | null; /** its landing beam, mm */ beam?: { b: number; h: number } }[];
  /** the balconies of this storey's slab, and where the floor stands out past the axes, with their thickness, mm */
  balconies: (st: ModelStorey) => { c: Cantilever; t: number }[];
  /** the drop panels under this storey's slab (flat slabs) */
  drops: (st: ModelStorey) => { id: string; panel: DropPanel }[];
  /** the entrance's steps: on the ground, once in the building */
  entrance: Steps[];
  /** the walls round the yard, the ramp, the entrances' slabs, the pool, as they were designed (siteWorks.ts) */
  site?: (storeys: ModelStorey[]) => Solid[];
  /** the ground floor above the foot of the entrance's steps, mm; null: not known */
  rise: ReturnType<typeof groundRise>;
}
export function floorDetail(layout: Layout, design: DesignResult, inputs: DesignInputs): FloorDetail {
  const slabsOf = (st: ModelStorey) =>
    st.kind === "ground" ? design.basement?.slabs ?? design.slabs
    : st.kind === "roof" && design.roof ? design.roof.slabs
    : st.floor !== undefined ? design.otherFloors?.[st.floor]?.slabs ?? []
    : design.slabs;
  const maps = new Map<string, Map<string, number>>();
  const waist = new Map((design.stairs ?? []).map((s) => [s.id, s.t]));
  const others = design.otherFloors ?? [];
  // A stair is taken from one plan and shown on the floors that have it. A floor whose own plan draws its stairs, and
  // none of them here, does not have this one (P-130).
  const on = (st: ModelStorey, s: Stair) => {
    const own = st.floor === undefined ? undefined : others[st.floor]?.layout.stairs;
    return !own?.length || own.some((q) => q.min.x < s.max.x && q.max.x > s.min.x && q.min.y < s.max.y && q.max.y > s.min.y);
  };
  // The storeys of a building with its site's works have each its own plan, and every stair on them is designed
  // (design.floorStairs): each slab shows the stairs that come up through it and no other. The ceiling of the rooms on
  // the roof has none, nor the lift's opening: the stair and the lift end under it (P-252).
  const all = [...(layout.stairs ?? []).flatMap((s) => { const t = waist.get(s.id); return t ? [{ s, t }] : []; }), ...(design.floorStairs ?? []).map((q) => ({ s: q.stair, t: q.design.t }))];
  const last = (st: ModelStorey) => st.kind === "roof" && !!inputs.site?.rooms && !!design.roof?.layout;
  const own = (st: ModelStorey) => (others[st.floor!]?.layout.stairs ?? []).flatMap((s) => { const by = all.find((q) => Math.hypot(q.s.min.x + q.s.max.x - s.min.x - s.max.x, q.s.min.y + q.s.max.y - s.min.y - s.max.y) < 2400); return by ? [{ stair: { ...s, id: by.s.id }, t: by.t }] : []; });
  // one climbs in the same lane on every storey: the plans list a stair's two flights in either order (P-254)
  const everyStair = [...(layout.stairs ?? []), ...others.flatMap((o) => o.layout.stairs ?? [])];
  const beams = new Map([...(design.stairs ?? []).map((s) => [s.id, s] as const)]), beamOf = (s: Stair) => { const by = (design.floorStairs ?? []).find((q) => Math.hypot(q.stair.min.x + q.stair.max.x - s.min.x - s.max.x, q.stair.min.y + q.stair.max.y - s.min.y - s.max.y) < 2400)?.design ?? beams.get(s.id), lb = by?.landingBeam; return lb ? { beam: { b: lb.b, h: lb.h } } : {}; };
  const walked = (st: ModelStorey, list: { stair: Stair; t: number }[]) => list.map((q) => ({ ...beamOf(q.stair), t: q.t, stair: sameLanes(q.stair, everyStair), end: floorEnd(q.stair, (st.floor !== undefined && others[st.floor]?.layout) || layout) }));
  return {
    openings: (st) => (last(st) ? design.roof!.layout!.openings : st.floor !== undefined ? design.otherFloors?.[st.floor]?.layout.openings : layout.openings) ?? [],
    thickness: (st, panel) => {
      let m = maps.get(st.name);
      if (!m) maps.set(st.name, (m = new Map(slabsOf(st).map((s) => [s.id, s.thickness]))));
      return m.get(panel);
    },
    rib: (st, panel) => { const s = slabsOf(st).find((q) => q.id === panel); return s?.kind === "ribbed" ? s.rib : undefined; },
    drops: (st) =>
      ((st.kind === "ground" ? design.basement?.punching : st.kind === "roof" && design.roof ? design.roof.punching : st.floor !== undefined ? others[st.floor]?.punching : design.punching) ?? [])
        .flatMap((p) => (p.panel ? [{ id: p.id, panel: p.panel }] : [])),
    // a roof nobody uses is not reached by the stair
    stairs: (st) => (last(st) || (st.kind === "roof" && inputs.roofAccessible === false) ? [] : inputs.site && st.floor !== undefined ? walked(st, own(st)) : walked(st, (layout.stairs ?? []).flatMap((s) => { const t = waist.get(s.id); return t && on(st, s) ? [{ stair: s, t }] : []; }))),
    balconies: (st) => {
      if (st.kind === "ground") return [];
      const f = st.floor === undefined ? undefined : others[st.floor];
      const lay = f?.layout ?? layout, made = new Map((f ? f.cantilevers ?? [] : design.cantilevers ?? []).map((c) => [c.id, c.t]));
      // the roof covers a floor that stands out; over a balcony only when it is built on that floor's own plan (as its sheet shows)
      return (lay.cantilevers ?? []).flatMap((c) => { const t = made.get(c.id); return t && (st.kind !== "roof" || c.projects || f) ? [{ c, t }] : []; });
    },
    entrance: (layout.steps ?? []).filter((s) => s.entrance && s.angle === undefined),
    rise: groundRise(layout, inputs),
    ...((inputs.site || inputs.pool) && design.site ? { site: (storeys: ModelStorey[]) => siteSolids(layout, design, inputs, storeys) } : {}),
  };
}

/** The works outside the building, on the raft it stands on (z = 0 is the raft's top, the street `yard` above the yard). */
function siteSolids(layout: Layout, design: DesignResult, inputs: DesignInputs, storeys: ModelStorey[]): Solid[] {
  const site = inputs.site ?? poolSite(inputs.pool!), d = design.site!, out: Solid[] = [], street = storeys[0].z - (site.ground ?? 900) / 1000, m = (v: number) => v / 1000;
  const bar = (a: Pt, b: Pt, t: number, z0: number, z1: number, label: string, storey = 0) => { const L = Math.hypot(b.x - a.x, b.y - a.y); if (L > 1 && z1 > z0) out.push({ kind: "site", cx: m(a.x + b.x) / 2, cy: m(a.y + b.y) / 2, cz: (z0 + z1) / 2, sx: m(L), sy: m(t), sz: z1 - z0, rot: Math.atan2(b.y - a.y, b.x - a.x), storey, label }); };
  const columns = layout.columns.map((c) => c.at), wall = (k: "free" | "propped") => d.walls.find((w) => w.kind === k);
  wallRuns(site.outer, layout.columns.filter((c) => !c.roofPost).map((c) => c.at)).forEach(({ a, b, kind }) => {
    const w = wall(kind) ?? d.walls[0];
    if (!w) return;
    // on the middle of its thickness: the outer face is the plot's edge
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, s = areaOf(site.outer) > 0 ? 1 : -1, n = { x: (-(b.y - a.y) / L) * s * (w.t / 2), y: ((b.x - a.x) / L) * s * (w.t / 2) };
    bar({ x: a.x + n.x, y: a.y + n.y }, { x: b.x + n.x, y: b.y + n.y }, w.t, 0, street, `${w.mark} ${w.t} mm`);
  });
  if (site.ramp && d.ramp) {
    const r = site.ramp, V = r.high === "N" || r.high === "S", N = 24, len = V ? r.max.y - r.min.y : r.max.x - r.min.x, up = r.high === "N" || r.high === "E";
    for (let k = 0; k < N; k++) {
      const f = (k + 0.5) / N, at = (up ? 0 : len) + (up ? 1 : -1) * f * len, top = street - m(r.drop) * (1 - f), t = m(d.ramp.t);
      out.push({ kind: "site", cx: V ? m(r.min.x + r.max.x) / 2 : m(r.min.x + at), cy: V ? m(r.min.y + at) : m(r.min.y + r.max.y) / 2, cz: Math.max(top - t / 2, t / 2), sx: V ? m(r.max.x - r.min.x) : m(len / N), sy: V ? m(len / N) : m(r.max.y - r.min.y), sz: t, rot: 0, storey: 0, label: `ramp ${d.ramp.t} mm`, rise: { axis: V ? "y" : "x", angle: (up ? 1 : -1) * Math.atan2(r.drop, len) } });
    }
  }
  if (site.ramp && d.ramp) {
    // its inner wall, up to the ramp, and the flat between its head and the plot's wall (P-271: a hole stood at the gate)
    const r = site.ramp, V = r.high === "N" || r.high === "S", up = r.high === "N" || r.high === "E", N = 24, w = d.ramp.walls.t, len = V ? r.max.y - r.min.y : r.max.x - r.min.x, fl = rampFlat(site), inn = rampInner(site)!, across = inn.face + (inn.out * w) / 2;
    const side = (p: number, q: number): [Pt, Pt] => (V ? [{ x: across, y: p }, { x: across, y: q }] : [{ x: p, y: across }, { x: q, y: across }]);
    for (let k = 0; k < N; k++) {
      const f = (k + 0.5) / N, at = (up ? 0 : len) + (up ? 1 : -1) * f * len, from = V ? r.min.y : r.min.x, [p, q] = side(from + at - len / N / 2, from + at + len / N / 2);
      bar(p, q, w, 0, street - m(r.drop) * (1 - f), `ramp wall RW3 ${w} mm`);
    }
    if (fl) {
      const [p, q] = V ? side(fl.min.y, fl.max.y) : side(fl.min.x, fl.max.x), t = m(d.ramp.t);
      bar(p, q, w, 0, street, `ramp wall RW3 ${w} mm`);
      out.push({ kind: "site", cx: m(fl.min.x + fl.max.x) / 2, cy: m(fl.min.y + fl.max.y) / 2, cz: street - t / 2, sx: m(fl.max.x - fl.min.x), sy: m(fl.max.y - fl.min.y), sz: t, rot: 0, storey: 0, label: `ramp ${d.ramp.t} mm` });
    }
  }
  (site.bridges ?? []).forEach((b, i) => {
    const e = d.bridges[i], L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) || 1;
    if (!e) return;
    const g = { x: columns.reduce((s, c) => s + c.x, 0) / columns.length, y: columns.reduce((s, c) => s + c.y, 0) / columns.length }, n0 = { x: -(b.b.y - b.a.y) / L, y: (b.b.x - b.a.x) / L }, sg = (g.x - b.a.x) * n0.x + (g.y - b.a.y) * n0.y > 0 ? 1 : -1;
    // it bears on the entrance's beam: up to the beam's middle, not to the façade's face (60 mm of air stood between them)
    const to = e.beam ? Math.abs((e.beam.from.x - b.a.x) * n0.x + (e.beam.from.y - b.a.y) * n0.y) : b.span, s = sg * (to > b.span && to < b.span + 500 ? to : b.span);
    const poly = [b.a, b.b, { x: b.b.x + n0.x * s, y: b.b.y + n0.y * s }, { x: b.a.x + n0.x * s, y: b.a.y + n0.y * s }].map((q) => ({ x: m(q.x), y: m(q.y) })), xs = poly.map((q) => q.x), ys = poly.map((q) => q.y), top = street + m(SITE.entry), t = m(e.t);
    out.push({ kind: "site", cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, cz: top - t / 2, sx: Math.max(...xs) - Math.min(...xs), sy: Math.max(...ys) - Math.min(...ys), sz: t, rot: 0, storey: 0, label: `${e.mark} ${e.t} mm`, poly });
    if (e.beam) bar(e.beam.from, e.beam.to, e.beam.b, top - m(e.beam.h), top, `${e.beam.mark} ${e.beam.b / 10}×${e.beam.h / 10}`);
  });
  if (site.pool && d.pool) {
    const p = site.pool, t = d.pool.wall.t, roof = storeys.length - (site.rooms ? 2 : 1), z = storeys[roof].z, rise = Math.max(0, ...d.pool.beams.map((q) => q.h)) / 1000, h = m(d.pool.wall.h);
    for (const q of d.pool.beams) bar(q.from, q.to, q.b, z, z + m(q.h), `${q.mark} ${q.b / 10}×${q.h / 10}`, roof);
    out.push({ kind: "site", cx: m(p.min.x + p.max.x) / 2, cy: m(p.min.y + p.max.y) / 2, cz: z + rise + m(d.pool.base.t) / 2, sx: m(p.max.x - p.min.x + 2 * t), sy: m(p.max.y - p.min.y + 2 * t), sz: m(d.pool.base.t), rot: 0, storey: roof, label: `pool ${d.pool.base.t} mm` });
    const c = [{ x: p.min.x - t / 2, y: p.min.y - t / 2 }, { x: p.max.x + t / 2, y: p.min.y - t / 2 }, { x: p.max.x + t / 2, y: p.max.y + t / 2 }, { x: p.min.x - t / 2, y: p.max.y + t / 2 }], base = z + rise + m(d.pool.base.t);
    c.forEach((a, i) => bar(a, c[(i + 1) % 4], t, base, base + h, `pool wall ${t} mm`, roof));
  }
  return out;
}

/**
 * A stair whose flights turn (three flights round a well, a quarter turn): the flights in the order one walks them, each
 * climbing from its corner to the next, and a landing in the corner two of them meet at (P-139).
 */
function turningStair(s: Stair, flights: Stair["flights"], risersOf: (f: Stair["flights"][number]) => number, rise: number, w: number, z0: number, storey: number, label: string): Solid[] {
  type F = (typeof flights)[number];
  const mid = (f: F) => ({ x: (f.min.x + f.max.x) / 2, y: (f.min.y + f.max.y) / 2 });
  const gap = (p: F, q: F) => Math.max(0, q.min.x - p.max.x, p.min.x - q.max.x) + Math.max(0, q.min.y - p.max.y, p.min.y - q.max.y);
  // start from the flight with the fewest flights turning off it, then always the nearest that turns
  const turnsOff = (f: F) => flights.filter((q) => q !== f && q.dir !== f.dir).length;
  const walk: F[] = [], left = [...flights].sort((p, q) => turnsOff(p) - turnsOff(q));
  walk.push(left.shift()!);
  while (left.length) {
    const from = walk[walk.length - 1];
    left.sort((p, q) => Number(p.dir === from.dir) - Number(q.dir === from.dir) || gap(from, p) - gap(from, q));
    walk.push(left.shift()!);
  }
  const cornerOf = (p: F, q: F) => {
    if (p.dir === q.dir) return null;
    const x = p.dir === "Y" ? p : q, y = p.dir === "X" ? p : q; // the flight along Y gives the corner its width, the one along X its depth
    return { x0: x.min.x, x1: x.max.x, y0: y.min.y, y1: y.max.y };
  };
  const out: Solid[] = [];
  let z = z0;
  walk.forEach((f, i) => {
    const X = f.dir === "X", next = walk[i + 1] && cornerOf(f, walk[i + 1]), prev = i > 0 ? cornerOf(walk[i - 1], f) : null;
    const at = (c: { x0: number; x1: number; y0: number; y1: number }) => (X ? (c.x0 + c.x1) / 2 : (c.y0 + c.y1) / 2), own = X ? mid(f).x : mid(f).y;
    const up = next ? at(next) > own : prev ? at(prev) < own : true;
    const a = (X ? f.min.x : f.min.y) / 1000, len = (X ? f.max.x - f.min.x : f.max.y - f.min.y) / 1000, n = risersOf(f) - 1, going = len / n;
    const c = (X ? mid(f).y : mid(f).x) / 1000, wide = (X ? f.max.y - f.min.y : f.max.x - f.min.x) / 1000, sz = rise + w;
    for (let k = 0; k < n; k++) {
      const along = up ? a + (k + 0.5) * going : a + len - (k + 0.5) * going, top = z + (k + 1) * rise;
      out.push({ kind: "stair", cx: X ? along : c, cy: X ? c : along, cz: top - sz / 2, sx: X ? going : wide, sy: X ? wide : going, sz, rot: 0, storey, label });
    }
    z += (n + 1) * rise;
    // (kept within the stair's own rectangle)
    if (next) {
      const x0 = Math.max(next.x0, s.min.x) / 1000, x1 = Math.min(next.x1, s.max.x) / 1000, y0 = Math.max(next.y0, s.min.y) / 1000, y1 = Math.min(next.y1, s.max.y) / 1000;
      if (x1 - x0 > 0.3 && y1 - y0 > 0.3) out.push({ kind: "stair", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: z - w / 2, sx: x1 - x0, sy: y1 - y0, sz: w, rot: 0, storey, label });
    }
  });
  return out;
}

/**
 * The steps of a stair from z0 to z1, metres: each a box as deep as its riser and the waist under it, the flights one
 * after the other, with the landing between them. The drawing gives the flights' places and treads; which end of the
 * first flight is the foot is not read from it, so this SHOWS the stair in its place — the stair sheet is its design.
 */
export function stairSolids(s: Stair, waist: number, z0: number, z1: number, storey: number, end: "lo" | "hi" | null = null): Solid[] {
  const fl = s.flights.filter((f) => f.angle === undefined && f.treads >= 2);
  if (!fl.length || z1 <= z0) return [];
  const each = flightRisers({ ...s, flights: fl }), risersOf = (f: (typeof fl)[number]) => each[fl.indexOf(f)];
  const risers = each.reduce((n, v) => n + v, 0), rise = (z1 - z0) / risers, w = waist / 1000;
  const out: Solid[] = [];
  const dir = fl[0].dir;
  const lo = (f: (typeof fl)[number]) => (f.dir === "X" ? f.min.x : f.min.y), hi = (f: (typeof fl)[number]) => (f.dir === "X" ? f.max.x : f.max.y);
  if (fl.some((f) => f.dir !== dir)) return turningStair(s, fl, risersOf, rise, w, z0, storey, `${s.id} ${waist} mm`);
  const boxLo = dir === "X" ? s.min.x : s.min.y, boxHi = dir === "X" ? s.max.x : s.max.y;
  // the landing is where the stair's box runs furthest past the flights: the first flight climbs towards it
  const before = Math.min(...fl.map(lo)) - boxLo, after = boxHi - Math.max(...fl.map(hi));
  let up = end ? end === "lo" : after >= before, z = z0;
  fl.forEach((f, i) => {
    const a = lo(f) / 1000, len = (hi(f) - lo(f)) / 1000, n = risersOf(f) - 1, going = len / n;
    const c = (f.dir === "X" ? f.min.y + f.max.y : f.min.x + f.max.x) / 2000, wide = (f.dir === "X" ? f.max.y - f.min.y : f.max.x - f.min.x) / 1000;
    for (let k = 0; k < n; k++) {
      const top = z + (k + 1) * rise, along = up ? a + (k + 0.5) * going : a + len - (k + 0.5) * going, sz = rise + w;
      out.push({ kind: "stair", cx: f.dir === "X" ? along : c, cy: f.dir === "X" ? c : along, cz: top - sz / 2, sx: f.dir === "X" ? going : wide, sy: f.dir === "X" ? wide : going, sz, rot: 0, storey, label: `${s.id} ${waist} mm` });
    }
    z += (n + 1) * rise;
    // the landing between two flights, over the whole width of the stair
    if (i < fl.length - 1) {
      const from = up ? hi(f) : boxLo, to = up ? boxHi : lo(f);
      if (to - from > 300) {
        const mid = (from + to) / 2000, l = (to - from) / 1000;
        out.push({ kind: "stair", cx: dir === "X" ? mid : (s.min.x + s.max.x) / 2000, cy: dir === "X" ? (s.min.y + s.max.y) / 2000 : mid, cz: z - w / 2, sx: dir === "X" ? l : (s.max.x - s.min.x) / 1000, sy: dir === "X" ? (s.max.y - s.min.y) / 1000 : l, sz: w, rot: 0, storey, label: `${s.id} ${waist} mm` });
      }
      if (fl[i + 1].dir === f.dir) up = !up;
    }
  });
  return out;
}

/**
 * The waist under every straight flight, as it is cast: a slab climbing with the steps, its top through their inner
 * corners and its soffit one plane (P-277: the steps alone left the soffit a saw's edge). None for a turning stair.
 */
export function stairWaists(s: Stair, waist: number, z0: number, z1: number, storey: number, end: "lo" | "hi" | null = null): Solid[] {
  const fl = s.flights.filter((f) => f.angle === undefined && f.treads >= 2);
  if (!fl.length || z1 <= z0 || fl.some((f) => f.dir !== fl[0].dir)) return [];
  const each = flightRisers({ ...s, flights: fl }), rise = (z1 - z0) / each.reduce((n, v) => n + v, 0), w = waist / 1000, X = fl[0].dir === "X";
  const lo = (f: (typeof fl)[number]) => (X ? f.min.x : f.min.y), hi = (f: (typeof fl)[number]) => (X ? f.max.x : f.max.y);
  const boxLo = X ? s.min.x : s.min.y, boxHi = X ? s.max.x : s.max.y, before = Math.min(...fl.map(lo)) - boxLo, after = boxHi - Math.max(...fl.map(hi));
  let up = end ? end === "lo" : after >= before, z = z0;
  const out: Solid[] = [];
  fl.forEach((f, i) => {
    const a = lo(f) / 1000, len = (hi(f) - lo(f)) / 1000, n = each[i] - 1, angle = Math.atan2(n * rise, len), way = up ? 1 : -1;
    const c = (X ? f.min.y + f.max.y : f.min.x + f.max.x) / 2000, wide = (X ? f.max.y - f.min.y : f.max.x - f.min.x) / 1000;
    // (its middle is half its thickness below the corners' line, square to the slope)
    const mid = a + len / 2 + way * (w / 2) * Math.sin(angle), cz = z + (n * rise) / 2 - (w / 2) * Math.cos(angle);
    out.push({ kind: "stair", cx: X ? mid : c, cy: X ? c : mid, cz, sx: X ? len : wide, sy: X ? wide : len, sz: w, rot: 0, storey, label: `waist ${s.id} ${waist} mm`, rise: { axis: X ? "x" : "y", angle: way * angle } });
    z += (n + 1) * rise;
    if (i < fl.length - 1 && fl[i + 1].dir === f.dir) up = !up;
  });
  return out;
}

/** The beam under the far side of a stair's landing, where its sheet puts it (stairSupports.ts): two flights side by side, and the end they start from known. */
export function landingBeamSolid(s: Stair, beam: { b: number; h: number } | undefined, z0: number, z1: number, storey: number, end: "lo" | "hi" | null = null): Solid[] {
  const fl = s.flights.filter((f) => f.angle === undefined && f.treads >= 2);
  if (!beam || !end || s.angle || fl.length !== 2 || fl[0].dir !== fl[1].dir || z1 <= z0) return [];
  const X = fl[0].dir === "X", u = X ? "x" : "y", v = X ? "y" : "x", [n1, n2] = flightRisers({ ...s, flights: fl }), wide = Math.max(...fl.map((f) => f.width));
  const at = (end === "hi" ? Math.min(...fl.map((f) => f.min[u])) - wide : Math.max(...fl.map((f) => f.max[u])) + wide) / 1000;
  const lo = Math.min(...fl.map((f) => f.min[v])) / 1000, hi = Math.max(...fl.map((f) => f.max[v])) / 1000, top = z0 + ((z1 - z0) * n1) / (n1 + n2), h = beam.h / 1000, b = beam.b / 1000;
  return [{ kind: "stair", cx: X ? at : (lo + hi) / 2, cy: X ? (lo + hi) / 2 : at, cz: top - h / 2, sx: X ? b : hi - lo, sy: X ? hi - lo : b, sz: h, rot: 0, storey, label: `${s.id} landing beam ${beam.b / 10}×${beam.h / 10}` }];
}

/** the riser an entrance's steps are shown with, m, when the levels do not give it (it is not on the plan) */
const ENTRANCE_RISER = 0.15;
/** The entrance's steps on the ground (z0), climbing into the building: away from the nearer end of its outline. */
export function entranceSolids(s: Steps, layout: Layout, z0: number, riser = ENTRANCE_RISER): Solid[] {
  const X = s.entrance !== "Y";
  const axis = (X ? layout.grid.x : layout.grid.y).map((g) => g.pos);
  const lo = X ? s.min.x : s.min.y, hi = X ? s.max.x : s.max.y, up = lo - Math.min(...axis) <= Math.max(...axis) - hi;
  const go = (hi - lo) / 1000 / s.treads, c = (X ? s.min.y + s.max.y : s.min.x + s.max.x) / 2000, wide = (X ? s.max.y - s.min.y : s.max.x - s.min.x) / 1000;
  return Array.from({ length: s.treads }, (_, k) => {
    const sz = (k + 1) * riser, at = up ? lo / 1000 + (k + 0.5) * go : hi / 1000 - (k + 0.5) * go;
    return { kind: "stair" as const, cx: X ? at : c, cy: X ? c : at, cz: z0 + sz / 2, sx: X ? go : wide, sy: X ? wide : go, sz, rot: 0, storey: 0, label: `${s.id} entrance` };
  });
}

/**
 * `model`: the 3-D analysis model. Beams hang below the slab's top surface;
 * a flat slab's strips are not beams and are left out (the slab shows them).
 */
export function concreteSolids(model: BuildingModel, footings: FootingDesign[] = [], raft: RaftDesign | null = null, openings: FloorOpening[] = [], pieces?: (floor: number | undefined) => { panel: string; poly: Pt[] }[], detail?: FloorDetail, plan?: Layout, ties: TieBeamDesign[] = []): Solid[] {
  const out: Solid[] = [];
  const N = model.nodes;
  for (const m of model.members) {
    if (m.kind === "wall" || m.kind === "arm") continue; // the concrete walls have solids of their own
    const a = N[m.i], b = N[m.j];
    if (m.kind === "column") {
      const z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
      // (its model stands on the axes; its concrete inside the façade's face)
      const on = plan?.columns.find((c) => c.id === m.ref), off = on?.face ? faceShift(on, m.b / 2, m.h / 2) : { x: 0, y: 0 };
      out.push({ kind: "column", cx: a.x + off.x / 1000, cy: a.y + off.y / 1000, cz: (z0 + z1) / 2, sx: m.b / 1000, sy: m.h / 1000, sz: z1 - z0, rot: ((m.angle ?? 0) * Math.PI) / 180, storey: m.storey, label: `${m.ref} ${m.b / 10}×${m.h / 10}` });
    } else if (!m.section.startsWith("S")) {
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-6) continue;
      const d = m.h / 1000;
      out.push({
        kind: "beam", cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, cz: a.z - d / 2,
        sx: L, sy: m.b / 1000, sz: d, rot: Math.atan2(b.y - a.y, b.x - a.x), storey: m.storey, label: `${m.ref} ${m.b / 10}×${m.h / 10}`,
      });
    }
  }
  for (const p of model.panels) {
    const st = model.storeys[p.storey];
    const tmm = detail?.thickness(st, p.panel.id) ?? st.slabThickness, t = tmm / 1000;
    const x0 = p.panel.min.x / 1000, x1 = p.panel.max.x / 1000, y0 = p.panel.min.y / 1000, y1 = p.panel.max.y / 1000;
    // The slab's own outline where it is not its box (a panel a sloped edge cuts, an L-shaped one), and the openings
    // that lie wholly inside it. An opening that crosses the panel's edge is not cut here: it belongs to two panels,
    // or to the edge itself.
    const boxMm = [{ x: p.panel.min.x, y: p.panel.min.y }, { x: p.panel.max.x, y: p.panel.min.y }, { x: p.panel.max.x, y: p.panel.max.y }, { x: p.panel.min.x, y: p.panel.max.y }];
    const outline = p.panel.poly && p.panel.poly.length >= 3 ? p.panel.poly : boxMm;
    const holes: { x: number; y: number }[][] = [];
    // each floor's own openings (without the detail: only this plan's, on the floors that have this plan)
    {
      for (const o of detail ? detail.openings(st) : st.floor === undefined ? openings : []) {
        const c = [{ x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 }, { x: o.at.x + o.w / 2, y: o.at.y - o.h / 2 }, { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 }, { x: o.at.x - o.w / 2, y: o.at.y + o.h / 2 }];
        if (o.w > 50 && o.h > 50 && c.every((q) => pointInPolygon(q, outline))) holes.push(c.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })));
      }
      // the well a stair climbs through: the part of it inside a panel that is its box
      if (detail)
        for (const { stair, end } of detail.stairs(st)) {
          // (the floor's own landing is floor: P-254, it was cut out and the flights ended in the air)
          const s = stairWell(stair, end ?? null);
          const E = 20, a = Math.max(s.min.x, p.panel.min.x + E), b = Math.min(s.max.x, p.panel.max.x - E), c = Math.max(s.min.y, p.panel.min.y + E), d = Math.min(s.max.y, p.panel.max.y - E);
          if (b - a <= 300 || d - c <= 300) continue;
          if (outline !== boxMm && ![{ x: a, y: c }, { x: b, y: c }, { x: b, y: d }, { x: a, y: d }].every((q) => pointInPolygon(q, outline))) continue;
          // an opening in the stair's eye (its lift) is part of the well (P-137: it stood in the well's way, and no floor
          // had one); one that only overlaps it keeps its own place, and the well is the largest part beside it
          let well = { a, b, c, d };
          for (let k = holes.length - 1; k >= 0; k--) {
            const hx = holes[k].map((q) => q.x * 1000), hy = holes[k].map((q) => q.y * 1000), h = { a: Math.min(...hx), b: Math.max(...hx), c: Math.min(...hy), d: Math.max(...hy) };
            if (h.a >= well.b || h.b <= well.a || h.c >= well.d || h.d <= well.c) continue;
            if (h.a >= well.a - 1 && h.b <= well.b + 1 && h.c >= well.c - 1 && h.d <= well.d + 1) { holes.splice(k, 1); continue; }
            well = [{ ...well, b: h.a - E }, { ...well, a: h.b + E }, { ...well, d: h.c - E }, { ...well, c: h.d + E }].sort((p, q) => Math.max(0, q.b - q.a) * Math.max(0, q.d - q.c) - Math.max(0, p.b - p.a) * Math.max(0, p.d - p.c))[0];
          }
          if (well.b - well.a > 300 && well.d - well.c > 300) holes.push([{ x: well.a, y: well.c }, { x: well.b, y: well.c }, { x: well.b, y: well.d }, { x: well.a, y: well.d }].map((q) => ({ x: q.x / 1000, y: q.y / 1000 })));
        }
    }
    const shaped = outline !== boxMm || holes.length > 0;
    // A hollow-block panel is its topping, with its ribs and its solid zones under it (it was one solid box of its whole
    // thickness, as if no block were in it: P-291). The panel's solid stays one, of the topping's depth.
    const rib = tmm > TOPPING ? detail?.rib?.(st, p.panel.id) : undefined, top = rib ? TOPPING / 1000 : t;
    out.push({
      kind: "slab", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: st.z - top / 2, sx: x1 - x0, sy: y1 - y0, sz: top, rot: 0, storey: p.storey, label: `${p.panel.id} ${tmm} mm`,
      ...(shaped ? { poly: outline.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })) } : {}),
      ...(holes.length ? { holes } : {}),
    });
    if (rib) {
      // (only what lies wholly in the panel's own outline and clear of its openings: a rib is not cut to a sloped edge here)
      const clear = (a: number, b: number, c: number, d: number) =>
        (outline === boxMm || [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }].every((q) => pointInPolygon(q, outline))) &&
        !holes.some((h) => { const hx = h.map((q) => q.x * 1000), hy = h.map((q) => q.y * 1000); return Math.min(...hx) < c && Math.max(...hx) > a && Math.min(...hy) < d && Math.max(...hy) > b; });
      out.push(...ribSolids(p.panel, rib, tmm, st.z, p.storey, clear));
    }
  }
  // the pieces of slab outside the grid, up to a sloped wall: real slab, carried by the panel beside them
  if (pieces)
    model.storeys.forEach((st, storey) => {
      for (const q of pieces(st.floor)) {
        const tmm = detail?.thickness(st, q.panel) ?? st.slabThickness, t = tmm / 1000;
        const xs = q.poly.map((c) => c.x / 1000), ys = q.poly.map((c) => c.y / 1000);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        out.push({ kind: "slab", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: st.z - t / 2, sx: x1 - x0, sy: y1 - y0, sz: t, rot: 0, storey, label: `${q.panel} ${tmm} mm`, poly: q.poly.map((c) => ({ x: c.x / 1000, y: c.y / 1000 })) });
      }
    });
  // the drop panels hang under the slab, round their columns
  if (detail) model.storeys.forEach((st, storey) => {
    for (const { id, panel: q } of detail.drops(st)) {
      const e = q.extra / 1000;
      out.push({ kind: "slab", cx: (q.min.x + q.max.x) / 2000, cy: (q.min.y + q.max.y) / 2000, cz: st.z - st.slabThickness / 1000 - e / 2, sx: (q.max.x - q.min.x) / 1000, sy: (q.max.y - q.min.y) / 1000, sz: e, rot: 0, storey, label: `DP-${id} +${q.extra} mm` });
    }
  });
  // the entrance's steps stand on the ground: under the first floor of the building, and nowhere else; that floor's
  // stair starts where they end
  const gf = model.storeys.findIndex((st) => st.kind !== "ground"), rise = (detail?.rise?.rise ?? 0) / 1000;
  if (detail) model.storeys.forEach((st, storey) => { for (const { stair, t, end, beam } of detail.stairs(st)) { const z0 = st.z - st.height + (storey === gf ? rise : 0); out.push(...stairSolids(stair, t, z0, st.z, storey, end), ...stairWaists(stair, t, z0, st.z, storey, end), ...landingBeamSolid(stair, beam, z0, st.z, storey, end)); } });
  if (detail) model.storeys.forEach((st, storey) => {
    for (const { c, t } of detail.balconies(st))
      out.push({ kind: "balcony", cx: (c.min.x + c.max.x) / 2000, cy: (c.min.y + c.max.y) / 2000, cz: st.z - t / 2000, sx: (c.max.x - c.min.x) / 1000, sy: (c.max.y - c.min.y) / 1000, sz: t / 1000, rot: 0, storey, label: `${c.id} ${t} mm`, ...(c.poly ? { poly: c.poly.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })) } : {}) });
  });
  if (detail?.site) out.push(...detail.site(model.storeys));
  if (detail && plan && gf >= 0) for (const s of detail.entrance) out.push(...entranceSolids(s, plan, model.storeys[gf].z - model.storeys[gf].height, detail.rise ? detail.rise.riser / 1000 : undefined).map((q) => ({ ...q, storey: gf })));
  // the bent concrete walls round the lifts and stairs, from the foundations to the roof
  for (const c of plan?.cores ?? []) for (const l of c.legs) {
    const X = Math.abs(l.b.x - l.a.x) >= Math.abs(l.b.y - l.a.y), len = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) / 1000;
    model.storeys.forEach((st, storey) => out.push({
      kind: "core", cx: (l.a.x + l.b.x) / 2000, cy: (l.a.y + l.b.y) / 2000, cz: st.z - st.height / 2, sx: X ? len : l.t / 1000, sy: X ? l.t / 1000 : len, sz: st.height, rot: 0, storey, label: `${l.t / 10}×${Math.round(len * 100)}`,
    }));
  }
  // the foundations: their top at the columns' feet (z = 0)
  if (raft) {
    const x0 = raft.x0 / 1000, x1 = raft.x1 / 1000, y0 = raft.y0 / 1000, y1 = raft.y1 / 1000;
    const t = raft.h / 1000, ring = raftRing(raft);
    out.push({ kind: "footing", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: -t / 2, sx: x1 - x0, sy: y1 - y0, sz: t, rot: 0, storey: -1, label: `raft ${raft.h} mm`, ...(ring ? { poly: ring.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })) } : {}) });
  } else {
    for (const f of footings) {
      const t = f.h / 1000;
      // a combined footing's L runs along X; an isolated one's along its column's long side
      const alongX = f.parts ? true : f.orient === "X";
      out.push({
        kind: "footing", cx: f.at.x / 1000, cy: f.at.y / 1000, cz: -t / 2,
        sx: (alongX ? f.L : f.B) / 1000, sy: (alongX ? f.B : f.L) / 1000, sz: t, rot: 0, storey: -1, label: `${f.type} ${f.L / 10}×${f.B / 10}×${f.h / 10}`,
      });
    }
  }
  out.push(...tieSolids(ties));
  return out;
}

/**
 * What is under the topping of a hollow-block panel, as it is cast (hourdi.ts): a solid zone along each side, from the
 * beam's axis to where the blocks start, and between the zones the ribs, one every spacing along the way they run (both
 * ways in a two-way panel), with the cross ribs of a one-way panel. A panel too narrow for blocks is solid.
 * `clear`: is this rectangle (mm) wholly in the panel and off its openings?
 */
export function ribSolids(panel: SlabPanel, rib: NonNullable<DesignResult["slabs"][number]["rib"]>, thickness: number, zTop: number, storey: number, clear: (x0: number, y0: number, x1: number, y1: number) => boolean = () => true): Solid[] {
  const half = (s: Side) => (panel.cont[s] ? 200 : 125), from = (s: Side) => blocksFrom(solidFrom(rib, s), half(s));
  const X0 = panel.min.x, X1 = panel.max.x, Y0 = panel.min.y, Y1 = panel.max.y, depth = thickness - TOPPING;
  const hx0 = X0 + from("left"), hx1 = X1 - from("right"), hy0 = Y0 + from("bottom"), hy1 = Y1 - from("top");
  const cz = zTop - TOPPING / 1000 - depth / 2000, out: Solid[] = [];
  // What is not wholly clear (a sloped edge crosses it, an opening lies in it) is halved along its length, down to
  // 30 cm, and the clear parts kept: a rib runs up to an opening and goes on past it.
  const box = (x0: number, y0: number, x1: number, y1: number, label: string) => {
    if (x1 - x0 <= 1 || y1 - y0 <= 1) return;
    if (clear(x0, y0, x1, y1)) { out.push({ kind: "rib", cx: (x0 + x1) / 2000, cy: (y0 + y1) / 2000, cz, sx: (x1 - x0) / 1000, sy: (y1 - y0) / 1000, sz: depth / 1000, rot: 0, storey, label }); return; }
    if (Math.max(x1 - x0, y1 - y0) <= 300) return;
    if (x1 - x0 >= y1 - y0) { const m = (x0 + x1) / 2; box(x0, y0, m, y1, label); box(m, y0, x1, y1, label); }
    else { const m = (y0 + y1) / 2; box(x0, y0, x1, m, label); box(x0, m, x1, y1, label); }
  };
  const solid = `${panel.id} solid ${thickness} mm`, name = `${panel.id} rib ${rib.width / 10}×${thickness / 10}`;
  if (hx1 - hx0 < LEAST_BLOCKS || hy1 - hy0 < LEAST_BLOCKS) { box(X0, Y0, X1, Y1, solid); return out; }
  box(X0, Y0, hx0, Y1, solid); box(hx1, Y0, X1, Y1, solid); box(hx0, Y0, hx1, hy0, solid); box(hx0, hy1, hx1, Y1, solid);
  // the solid part round a column inside the panel, as far as it lies among the blocks
  for (const h of rib.heads ?? []) box(Math.max(hx0, h.x0), Math.max(hy0, h.y0), Math.min(hx1, h.x1), Math.min(hy1, h.y1), solid);
  const w = rib.width / 2;
  // ribs along X stand at their spacing across Y, and the other way about
  const alongX = (y: number) => box(hx0, y - w, hx1, y + w, name), alongY = (x: number) => box(x - w, hy0, x + w, hy1, name);
  const lines = (lo: number, hi: number) => { const v: number[] = []; for (let q = lo + rib.spacing; q < hi - 1; q += rib.spacing) v.push(q); return v; };
  if (rib.dir === "X" || rib.dir === "both") lines(hy0, hy1).forEach(alongX);
  if (rib.dir === "Y" || rib.dir === "both") lines(hx0, hx1).forEach(alongY);
  // the cross ribs of a one-way panel, evenly along its ribs
  if (rib.dir !== "both") for (let k = 1; k <= (rib.cross ?? 0); k++) {
    const f = k / ((rib.cross ?? 0) + 1);
    if (rib.dir === "X") alongY(hx0 + f * (hx1 - hx0)); else alongX(hy0 + f * (hy1 - hy0));
  }
  return out;
}

/** The tie beams between the footings, standing on them (as the section sheet draws them): from the footings' top up by their depth. */
function tieSolids(ties: TieBeamDesign[]): Solid[] {
  return ties.map((t) => {
    const X = t.axis === "X", mid = (t.from + t.to) / 2000, at = t.line / 1000, len = Math.abs(t.to - t.from) / 1000;
    return { kind: "footing" as const, cx: X ? mid : at, cy: X ? at : mid, cz: t.h / 2000, sx: X ? len : t.b / 1000, sy: X ? t.b / 1000 : len, sz: t.h / 1000, rot: 0, storey: -1, label: `${t.type} ${t.b / 10}×${t.h / 10}` };
  });
}

/** the raft's own outline, its edges end to end; null when it is its box, or is no single ring */
function raftRing(raft: RaftDesign): Pt[] | null {
  const left = [...(raft.outline ?? [])], first = left.shift();
  if (!first) return null;
  const ring: Pt[] = [first.a, first.b], near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) < 5;
  while (left.length) {
    const end = ring[ring.length - 1], k = left.findIndex((s) => near(s.a, end) || near(s.b, end));
    if (k < 0) return null;
    const [s] = left.splice(k, 1);
    ring.push(near(s.a, end) ? s.b : s.a);
  }
  if (!near(ring[0], ring[ring.length - 1])) return null;
  ring.pop();
  const area = Math.abs(areaOf(ring));
  return ring.length < 3 || area > 0.995 * (raft.x1 - raft.x0) * (raft.y1 - raft.y0) ? null : ring;
}

/** the plan area a slab solid really covers, m²: its outline less its openings (its box when it has no outline) */
export function slabSolidArea(s: Solid): number {
  if (!s.poly) return s.sx * s.sy;
  const area = (q: { x: number; y: number }[]) => Math.abs(q.reduce((a, c, i) => a + c.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * c.y, 0)) / 2;
  return area(s.poly) - (s.holes ?? []).reduce((a, h) => a + area(h), 0);
}

/** Volume of the boxes, m³ (a beam's box overlaps its slab: this is not a bill of quantities). */
export function solidsVolume(solids: Solid[], kind?: SolidKind): number {
  return solids.filter((s) => !kind || s.kind === kind).reduce((v, s) => v + s.sx * s.sy * s.sz, 0);
}
