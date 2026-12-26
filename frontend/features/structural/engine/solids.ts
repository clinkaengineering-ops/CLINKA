// The building as concrete solids: every column, beam, slab and footing as a
// box with its real size, at its real place and level — for the 3-D concrete
// view. Taken from the analysis model (so it shows exactly what was analysed,
// floor by floor, with the floors that differ) and the designed foundations.
import type { BuildingModel, ModelStorey } from "./buildingModel";
import type { Stair, Steps } from "./stairs";
import type { Cantilever } from "./cantilevers";
import { pointInPolygon } from "./polygon";
import type { DesignInputs, DesignResult, Layout, Pt } from "./types";
import type { FootingDesign, RaftDesign } from "./footings";

export type SolidKind = "column" | "beam" | "slab" | "footing" | "stair" | "balcony";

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
  /** the stairs from the floor below up to this storey's slab, and their waist, mm */
  stairs: (st: ModelStorey) => { stair: Stair; t: number }[];
  /** the balconies of this storey's slab, and where the floor stands out past the axes, with their thickness, mm */
  balconies: (st: ModelStorey) => { c: Cantilever; t: number }[];
  /** the entrance's steps: on the ground, once in the building */
  entrance: Steps[];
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
  return {
    openings: (st) => (st.floor !== undefined ? design.otherFloors?.[st.floor]?.layout.openings : layout.openings) ?? [],
    thickness: (st, panel) => {
      let m = maps.get(st.name);
      if (!m) maps.set(st.name, (m = new Map(slabsOf(st).map((s) => [s.id, s.thickness]))));
      return m.get(panel);
    },
    // a roof nobody uses is not reached by the stair
    stairs: (st) => (st.kind === "roof" && inputs.roofAccessible === false ? [] : (layout.stairs ?? []).flatMap((s) => { const t = waist.get(s.id); return t && on(st, s) ? [{ stair: s, t }] : []; })),
    balconies: (st) => {
      if (st.kind === "ground") return [];
      const f = st.floor === undefined ? undefined : others[st.floor];
      const lay = f?.layout ?? layout, made = new Map((f ? f.cantilevers ?? [] : design.cantilevers ?? []).map((c) => [c.id, c.t]));
      // the roof covers a floor that stands out; over a balcony only when it is built on that floor's own plan (as its sheet shows)
      return (lay.cantilevers ?? []).flatMap((c) => { const t = made.get(c.id); return t && (st.kind !== "roof" || c.projects || f) ? [{ c, t }] : []; });
    },
    entrance: (layout.steps ?? []).filter((s) => s.entrance && s.angle === undefined),
  };
}

/**
 * The steps of a stair from z0 to z1, metres: each a box as deep as its riser and the waist under it, the flights one
 * after the other, with the landing between them. The drawing gives the flights' places and treads; which end of the
 * first flight is the foot is not read from it, so this SHOWS the stair in its place — the stair sheet is its design.
 */
export function stairSolids(s: Stair, waist: number, z0: number, z1: number, storey: number): Solid[] {
  const fl = s.flights.filter((f) => f.angle === undefined && f.treads >= 2);
  if (!fl.length || z1 <= z0) return [];
  const risers = fl.reduce((n, f) => n + f.treads + 1, 0), rise = (z1 - z0) / risers, w = waist / 1000;
  const out: Solid[] = [];
  const dir = fl[0].dir;
  const lo = (f: (typeof fl)[number]) => (f.dir === "X" ? f.min.x : f.min.y), hi = (f: (typeof fl)[number]) => (f.dir === "X" ? f.max.x : f.max.y);
  const boxLo = dir === "X" ? s.min.x : s.min.y, boxHi = dir === "X" ? s.max.x : s.max.y;
  // the landing is where the stair's box runs furthest past the flights: the first flight climbs towards it
  const before = Math.min(...fl.map(lo)) - boxLo, after = boxHi - Math.max(...fl.map(hi));
  let up = after >= before, z = z0;
  fl.forEach((f, i) => {
    const a = lo(f) / 1000, len = (hi(f) - lo(f)) / 1000, n = f.treads, going = len / n;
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

/** the riser an entrance's steps are shown with, m (it is not on the plan) */
const ENTRANCE_RISER = 0.15;
/** The entrance's steps on the ground (z0), climbing into the building: away from the nearer end of its outline. */
export function entranceSolids(s: Steps, layout: Layout, z0: number): Solid[] {
  const X = s.entrance !== "Y";
  const axis = (X ? layout.grid.x : layout.grid.y).map((g) => g.pos);
  const lo = X ? s.min.x : s.min.y, hi = X ? s.max.x : s.max.y, up = lo - Math.min(...axis) <= Math.max(...axis) - hi;
  const go = (hi - lo) / 1000 / s.treads, c = (X ? s.min.y + s.max.y : s.min.x + s.max.x) / 2000, wide = (X ? s.max.y - s.min.y : s.max.x - s.min.x) / 1000;
  return Array.from({ length: s.treads }, (_, k) => {
    const sz = (k + 1) * ENTRANCE_RISER, at = up ? lo / 1000 + (k + 0.5) * go : hi / 1000 - (k + 0.5) * go;
    return { kind: "stair" as const, cx: X ? at : c, cy: X ? c : at, cz: z0 + sz / 2, sx: X ? go : wide, sy: X ? wide : go, sz, rot: 0, storey: 0, label: `${s.id} entrance` };
  });
}

/**
 * `model`: the 3-D analysis model. Beams hang below the slab's top surface;
 * a flat slab's strips are not beams and are left out (the slab shows them).
 */
export function concreteSolids(model: BuildingModel, footings: FootingDesign[] = [], raft: RaftDesign | null = null, openings: FloorOpening[] = [], pieces?: (floor: number | undefined) => { panel: string; poly: Pt[] }[], detail?: FloorDetail, plan?: Layout): Solid[] {
  const out: Solid[] = [];
  const N = model.nodes;
  for (const m of model.members) {
    const a = N[m.i], b = N[m.j];
    if (m.kind === "column") {
      const z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
      out.push({ kind: "column", cx: a.x, cy: a.y, cz: (z0 + z1) / 2, sx: m.b / 1000, sy: m.h / 1000, sz: z1 - z0, rot: ((m.angle ?? 0) * Math.PI) / 180, storey: m.storey, label: `${m.ref} ${m.b / 10}×${m.h / 10}` });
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
      if (detail && outline === boxMm)
        for (const { stair: s } of detail.stairs(st)) {
          const E = 20, a = Math.max(s.min.x, p.panel.min.x + E), b = Math.min(s.max.x, p.panel.max.x - E), c = Math.max(s.min.y, p.panel.min.y + E), d = Math.min(s.max.y, p.panel.max.y - E);
          const over = holes.some((h) => { const hx = h.map((q) => q.x * 1000), hy = h.map((q) => q.y * 1000); return Math.min(...hx) < b && Math.max(...hx) > a && Math.min(...hy) < d && Math.max(...hy) > c; });
          if (b - a > 300 && d - c > 300 && !over) holes.push([{ x: a, y: c }, { x: b, y: c }, { x: b, y: d }, { x: a, y: d }].map((q) => ({ x: q.x / 1000, y: q.y / 1000 })));
        }
    }
    const shaped = outline !== boxMm || holes.length > 0;
    out.push({
      kind: "slab", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: st.z - t / 2, sx: x1 - x0, sy: y1 - y0, sz: t, rot: 0, storey: p.storey, label: `${p.panel.id} ${tmm} mm`,
      ...(shaped ? { poly: outline.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })) } : {}),
      ...(holes.length ? { holes } : {}),
    });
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
  if (detail) model.storeys.forEach((st, storey) => { for (const { stair, t } of detail.stairs(st)) out.push(...stairSolids(stair, t, st.z - st.height, st.z, storey)); });
  if (detail) model.storeys.forEach((st, storey) => {
    for (const { c, t } of detail.balconies(st))
      out.push({ kind: "balcony", cx: (c.min.x + c.max.x) / 2000, cy: (c.min.y + c.max.y) / 2000, cz: st.z - t / 2000, sx: (c.max.x - c.min.x) / 1000, sy: (c.max.y - c.min.y) / 1000, sz: t / 1000, rot: 0, storey, label: `${c.id} ${t} mm` });
  });
  // the entrance's steps stand on the ground: under the first floor of the building, and nowhere else
  const gf = model.storeys.findIndex((st) => st.kind !== "ground");
  if (detail && plan && gf >= 0) for (const s of detail.entrance) out.push(...entranceSolids(s, plan, model.storeys[gf].z - model.storeys[gf].height).map((q) => ({ ...q, storey: gf })));
  // the foundations: their top at the columns' feet (z = 0)
  if (raft) {
    const x0 = raft.x0 / 1000, x1 = raft.x1 / 1000, y0 = raft.y0 / 1000, y1 = raft.y1 / 1000;
    const t = raft.h / 1000;
    out.push({ kind: "footing", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: -t / 2, sx: x1 - x0, sy: y1 - y0, sz: t, rot: 0, storey: -1, label: `raft ${raft.h} mm` });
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
  return out;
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
