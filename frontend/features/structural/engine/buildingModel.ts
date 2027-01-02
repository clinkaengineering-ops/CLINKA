// The whole building as one 3-D analysis model — the model an engineer would
// build in ETABS / SAP2000 from these drawings: every column of every storey
// with its own section and orientation, every beam of every floor, fixed feet,
// a rigid diaphragm per floor, and the loads as load patterns:
//   DEAD  self weight of the columns, of the beams below the slab, and of the slabs,
//   SDL   finishes, walls / parapets, balconies, roof room and tanks,
//   LIVE  the live load of each floor,
//   EQX, EQY, WX, WY  the storey forces of the lateral analysis, at each floor's centre,
//   TQX, TQY  the torque of the earthquake's accidental eccentricity (5 % of the side across the force).
// Slab loads reach the beams the way ETABS distributes a two-way / one-way
// slab: 45° trapezoids and triangles, or one way along the ribs (exact linear
// strips, not equivalent uniform loads).
//
// The same model is analysed here (frame3d) and written to the ETABS / SAP2000
// files, so the engineer can run it in his program and compare.
import { ecpSpectrum } from "./lateral";
import { dynamicEnds, type DynamicAsked, type DynamicFound } from "./modal";
import { carriedWall } from "./beamWall";
import { noSlabBeside, beamOwn, webDepth } from "./beamSelf";
import * as EC8 from "./codes/en1998";
import { ECP201 } from "./codes/ecp201";
import { checkStability } from "./stability";
import { beamDepthLimit, storeyHeights } from "./storeys";
import { platePanel } from "./slabPlate";
import type { Beam, DesignInputs, DesignResult, Layout, SlabDesign, SlabPanel } from "./types";
import { MAX_WELL } from "./openings";
import { floorSequence, heldAt, standsApart } from "./floorDesign";
import { SpaceFrame, hoggingZ, maxSaggingZ, rectSection, type Diaphragm, type Ends3, type Frame3Result, type Member3, type Node3, type Strip } from "./frame3d";
import { bayGroup, liveByBays, livePatternForces } from "./livePatterns";
import { columnLevels } from "./levels";
import { roofLayoutOf } from "./design";
import { bandLoadOn, cantileverStrips } from "./cantilevers";
import { BASEMENT, BEAM_COVER, CONCRETE_UNIT, DEAD_FACTOR, LIVE_FACTOR, ROOF, WIND_FACTOR, concreteE, family, gravityUltimate, shearQmax, withCode } from "./codes/active";
import { shearDepth, beamStirrups, mostStirrups } from "./stirrups";
import { ARM_STIFF, wallFramePlan } from "./wallFrame";
import { ACCIDENTAL_ECCENTRICITY, CRACKED } from "./codes/assumptions";
import { standingWeight } from "./standingWeight";
import { quakeUp } from "./lateral";
import { raiseTwist, storeySway, twistOf, type TwistUp } from "./twistSway";

export type Pattern = "DEAD" | "SDL" | "LIVE" | "EQX" | "EQY" | "WX" | "WY" | "TQX" | "TQY";
export const PATTERNS: Pattern[] = ["DEAD", "SDL", "LIVE", "EQX", "EQY", "WX", "WY", "TQX", "TQY"];

export interface ModelStorey {
  name: string; // "GF", "F1" … "ROOF"
  /** "other": a floor that differs from the design floor (design.otherFloors[floor]) */
  kind: "ground" | "typical" | "roof" | "other";
  /** the different floor whose plan this slab has (a roof over such a floor follows its plan too) */
  floor?: number;
  z: number; // m, slab level
  height: number; // m, storey below this slab
  slabThickness: number; // mm
  /** live load and finishes on the floor, kN/m² */
  live: number;
  cover: number;
}

/** a floor with a hall open to the floor below: one of its openings is beyond a well's size both ways (openings.ts) */
export const isGallery = (lay: Layout): boolean => (lay.openings ?? []).some((o) => o.w > MAX_WELL && o.h > MAX_WELL);

export interface ModelNode extends Node3 {
  id: string; // "N12" …
  plan: string; // plan point label (the same at every floor)
  storey: number; // −1 base, else index into storeys
  master?: boolean;
}

export interface ModelMember extends Member3 {
  id: string; // "C1-F1", "B4-F2-1" …
  /** "wall", "arm": the concrete walls and the stiff arms joining them (wallFrame.ts), only when they are asked into the frame */
  kind: "column" | "beam" | "wall" | "arm";
  ref: string; // the layout's column / beam id
  storey: number; // floor index (beams) / storey index below that floor (columns)
  /** section, mm: columns dx (along X) × dy (along Y); beams b × h */
  b: number;
  h: number;
  section: string;
  /** the cracked-section factor on its second moments (Iy, Iz already include it), written to ETABS / SAP2000 as I2Mod / I3Mod */
  iMod: number;
  /** a beam under a sloped wall (slopedBeams.ts): not on a grid line; `ref` is its SB… id */
  sloped?: boolean;
  /** a column drawn turned: degrees from X to the side `b` runs along (its section's axes are turned with it in the analysis) */
  angle?: number;
}

export interface BuildingModel {
  storeys: ModelStorey[];
  nodes: ModelNode[];
  members: ModelMember[];
  diaphragms: Diaphragm[];
  /** the concrete walls are in the frame: the earthquake and the wind are shared by the analysis itself */
  walled?: boolean;
  /** the code asks for more where the floors turn (the American family's category C and up: twistSway.ts) */
  twistAsked?: boolean;
  /** …and what the analysis found: Ax of each floor, already in the torque's loads */
  twistUp?: TwistUp;
  /** the walls drawn as one piece of concrete, by their marks: joined round their corners */
  joined?: Set<string>;
  /** the building is outside the simple earthquake method's limits: its modes are worked out too (modal.ts, AN-04) */
  dynamicAsked?: DynamicAsked;
  /** …and what they gave, after the analysis */
  dynamic?: DynamicFound;
  /** E, G (kN/m²), concrete strength (MPa) and unit weight (kN/m³) */
  material: { E: number; G: number; fc: number; unit: number; name: string };
  loads: Record<Pattern, { strips: Map<number, Strip[]>; nodal: Map<number, number[]> }>;
  /** ultimate combinations of the code in force */
  combos: { name: string; factors: Partial<Record<Pattern, number>> }[];
  /** slab panels per floor with their loads, for the area loads of the export */
  panels: { storey: number; panel: SlabPanel; dead: number; sdl: number; live: number; mode: "two-way" | "one-way-x" | "one-way-y"; /** its design */ slab?: SlabDesign }[];
  /** slabs' load that found no beam to go to: its share of all the slabs' load, and the slabs it is from (AN-07) */
  unplaced?: { share: number; slabs: string[] };
  notes: string[];
}

const key = (x: number, y: number) => `${Math.round(x)}:${Math.round(y)}`;
/** mm: a sloped beam's support this near a point of the plan is taken to that point */
const SLOPED_MERGE = 300;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** the dead load per m² of a slab (self weight + finishes), backed out of its ultimate load */
function slabDead(sd: SlabDesign | undefined, live: number, fallback: number) {
  if (!sd) return fallback;
  const lin = (sd.wu - LIVE_FACTOR * live) / DEAD_FACTOR;
  // ACI: 1.4 D may govern instead of 1.2 D + 1.6 L
  for (const d of [lin, sd.wu / 1.4]) if (d > 0 && Math.abs(gravityUltimate(d, live) - sd.wu) < 1e-3 * sd.wu) return d;
  return Math.max(lin, fallback);
}

/**
 * Cracked-section factors on the second moments of the analysis model (A and J
 * as gross): ECP 201-2012 §8-7-1 (3) columns 0.70, beams 0.50, flat slabs 0.25;
 * ACI 318-19 Table 6.6.3.1.1(a) 0.70 / 0.35 / 0.25; EN 1998-1 4.3.1 (7) one half.
 */
const crackFactors = () =>
  family === "ACI" ? { column: 0.7, beam: 0.35, flat: 0.25 } : family === "EC" ? { column: 0.5, beam: 0.5, flat: 0.5 } : { column: 0.7, beam: 0.5, flat: 0.25 };
const cracked = <T extends { Iy: number; Iz: number }>(s: T, k: number): T => ({ ...s, Iy: s.Iy * k, Iz: s.Iz * k });

export function buildModel(layout: Layout, design: DesignResult, inputs: DesignInputs): BuildingModel {
  return withCode(inputs.profile, () => buildModelImpl(layout, design, inputs));
}

function buildModelImpl(layout: Layout, design: DesignResult, inputs: DesignInputs): BuildingModel {
  const CRACK = crackFactors();
  const notes: string[] = [];
  const n = Math.max(1, inputs.floors);
  const bm = inputs.basement;
  // --- storeys (slab levels from the bottom)
  const storeys: ModelStorey[] = [];
  let z = 0;
  if (bm) {
    z += bm.height / 1000;
    // (its own plan, where the slab over the basement is made from the ground floor's: P-317)
    storeys.push({ name: "GF", kind: "ground", ...(design.basement?.floor !== undefined && design.otherFloors?.[design.basement.floor] ? { floor: design.basement.floor } : {}), z, height: bm.height / 1000, slabThickness: design.basement?.slabThickness ?? design.slabThickness, live: Math.max(bm.groundLive, BASEMENT.groundLiveMin), cover: inputs.floorCover });
  }
  // The floor slabs F1 … F(n−1), bottom to top: the different floors that sit
  // below the design floor, the design floor's own slabs, then the ones above.
  const others = n > 1 ? design.otherFloors ?? [] : [];
  const seq = floorSequence(n, others);
  const heights = storeyHeights(inputs);
  for (let k = 1; k <= n; k++) {
    const h = heights[k - 1] / 1000;
    z += h;
    const roof = k === n;
    // a roof stands on the top floor: over a different floor it has that floor's plan — unless that floor is a gallery
    // round a hall open to the floor below (a mosque's mezzanine): the hall has no floor at that level, and its roof
    // is the building's own (the design floor's footprint)
    const top = seq[n - 2] ?? null;
    const of = roof ? design.roof?.floor ?? (top !== null && isGallery(others[top].layout) ? null : top) : seq[k - 1] ?? null;
    storeys.push({
      name: roof ? "ROOF" : `F${k}`,
      kind: roof ? "roof" : of === null ? "typical" : "other",
      ...(of !== null ? { floor: of } : {}),
      z,
      height: h,
      slabThickness: of !== null && !(roof && design.roof?.layout) ? others[of].slabThickness : roof && n > 1 ? design.roof?.slabThickness ?? design.slabThickness : design.slabThickness,
      live: roof ? (inputs.roofAccessible === false ? ROOF.liveInaccessible : ROOF.liveAccessible) : inputs.liveLoad,
      cover: roof ? ROOF.finishes : inputs.floorCover,
    });
  }
  const E = concreteE(inputs.fcu) * 1000, G = E / 2.4;

  // --- plan points: columns, beam ends, and where a beam lands on another
  const plan = new Map<string, { x: number; y: number; column?: string }>();
  for (const c of layout.columns) plan.set(key(c.at.x, c.at.y), { x: c.at.x, y: c.at.y, column: c.id });
  for (const lay of [layout, ...others.map((f) => f.layout)])
    for (const b of lay.beams) for (const p of [b.a, b.b]) if (!plan.has(key(p.x, p.y))) plan.set(key(p.x, p.y), { x: p.x, y: p.y });
  // The beams under sloped walls: each rests where its design says — on the column there, on the grid beam it
  // meets (at the nearest point of that beam, which the beam is then split at), or on nothing yet ("new": a
  // column the engineer is to add — the end is left free). Their points join the plan's, so the grid beams they
  // land on get a node there.
  type SlopedPts = { id: string; b: number; h: number; bare?: boolean; pts: string[] }[];
  const placeSloped = (lay: Layout, list: NonNullable<DesignResult["slopedBeams"]>): SlopedPts => {
    const slopedPts: SlopedPts = [];
    const colAt = new Map(lay.columns.map((c) => [c.id, c.at]));
    const beamOf = new Map(lay.beams.map((b) => [b.id, b]));
    for (const sb of list) {
      const keys: string[] = [];
      // its supports, and the ends of the grid beams resting on it, in order along it
      const far = (p: { x: number; y: number }) => (p.x - sb.a.x) * (sb.b.x - sb.a.x) + (p.y - sb.a.y) * (sb.b.y - sb.a.y);
      const stations: { at: { x: number; y: number }; kind: string; ref?: string }[] = [...sb.supports, ...(sb.carries ?? []).map((c) => ({ at: c.at, kind: "carries" }))].sort((p, q) => far(p.at) - far(q.at));
      for (const s of stations) {
        let p = s.at;
        if (s.kind === "column" && s.ref && colAt.has(s.ref)) p = colAt.get(s.ref)!;
        else if (s.kind === "beam" && s.ref && beamOf.has(s.ref)) {
          const g = beamOf.get(s.ref)!;
          const dx = g.b.x - g.a.x, dy = g.b.y - g.a.y, l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((p.x - g.a.x) * dx + (p.y - g.a.y) * dy) / l2)) : 0;
          p = { x: g.a.x + t * dx, y: g.a.y + t * dy };
        }
        // A point of the plan already within 30 cm is that point (the nearest of them): a member a few centimetres
        // long between two nodes is so stiff beside the rest that the solver's floor constraint no longer holds —
        // on a real drawing the lateral patterns lost half a percent of their reactions to one.
        let k = key(p.x, p.y), near = SLOPED_MERGE;
        for (const [pk, pp] of plan) { const dd = Math.hypot(pp.x - p.x, pp.y - p.y); if (dd <= near) { near = dd; k = pk; } }
        if (!plan.has(k)) plan.set(k, { x: p.x, y: p.y });
        if (keys[keys.length - 1] !== k) keys.push(k);
      }
      if (keys.length >= 2) slopedPts.push({ id: sb.id, b: sb.b0, h: sb.h, ...(noSlabBeside(lay, sb.a, sb.b) ? { bare: true } : {}), pts: keys });
    }
    return slopedPts;
  };
  const slopedPts = placeSloped(layout, design.slopedBeams ?? []);
  // a different floor has its own sloped walls: its own beams under them
  const slopedOther = others.map((f) => placeSloped(f.layout, f.slopedBeams ?? []));
  const roofLay = roofLayoutOf(layout);
  /** what a storey's slab is made of: its plan, the designed beams and slabs, the walls on it, the columns under it */
  const variant = (st: ModelStorey) => {
    const f = st.floor !== undefined ? others[st.floor] : undefined;
    // the roof over a floor with its own plan: that plan, with the roof's own beams and slabs
    if (f && st.kind === "roof" && design.roof?.layout)
      return {
        lay: f.layout, beams: design.roof.beams, slabs: design.roof.slabs, exact: true,
        walls: design.roof.layout, cols: new Set(Object.values(f.ids)) as Set<string> | null, t: design.roof.slabThickness,
      };
    // the slab over the basement on the ground floor's own plan: that plan, with the basement's own beams and slabs
    if (f && st.kind === "ground" && design.basement)
      return { lay: f.layout, beams: design.basement.beams, slabs: design.basement.slabs, exact: true, walls: f.layout, cols: new Set(Object.values(f.ids)) as Set<string> | null, t: design.basement.slabThickness };
    if (f)
      return {
        lay: f.layout, beams: f.beams, slabs: f.slabs, exact: true,
        walls: st.kind === "roof" ? roofLayoutOf(f.layout) : f.layout,
        cols: new Set(Object.values(f.ids)) as Set<string> | null,
        t: f.slabThickness,
      };
    const beams = (st.kind === "roof" && n > 1 ? design.roof?.beams : st.kind === "ground" ? design.basement?.beams : undefined) ?? design.beams;
    const slabs = (st.kind === "roof" && n > 1 ? design.roof?.slabs : st.kind === "ground" ? design.basement?.slabs : undefined) ?? design.slabs;
    return { lay: layout, beams, slabs, exact: false, walls: st.kind === "roof" ? roofLay : layout, cols: null as Set<string> | null, t: design.slabThickness };
  };
  const pts = [...plan.entries()];
  /** the points along a beam, in order from a to b */
  const along = (b: Beam) => {
    const L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
    const ux = (b.b.x - b.a.x) / L, uy = (b.b.y - b.a.y) / L;
    return pts
      .map(([k, p]) => ({ k, s: (p.x - b.a.x) * ux + (p.y - b.a.y) * uy, off: Math.abs(-(p.x - b.a.x) * uy + (p.y - b.a.y) * ux) }))
      .filter((q) => q.off < 5 && q.s > -5 && q.s < L + 5)
      .sort((p, q) => p.s - q.s);
  };
  const planLabel = new Map(pts.map(([k], i) => [k, `P${i + 1}`]));

  // --- nodes, storey by storey (a small profile for the solver), each floor's master last
  const nodes: ModelNode[] = [];
  const nodeAt = new Map<string, number>(); // `${storey}|${planKey}`
  const add = (nd: ModelNode) => nodes.push(nd) - 1;
  for (const [k, p] of pts)
    if (p.column) nodeAt.set(`-1|${k}`, add({ id: `N${nodes.length + 1}`, x: p.x / 1000, y: p.y / 1000, z: 0, plan: planLabel.get(k)!, storey: -1, fix: [true, true, true, true, true, true] }));
  // centre of mass of each floor: the centroid of its own slab panels (the design floor's was used for every storey, and the
  // earthquake of a tower over a wider base pushed beside the tower: AN-05)
  const centreOf = (slabs: Layout["slabs"]) => {
    let ax = 0, ay = 0, area = 0;
    for (const s of slabs) {
      const a = ((s.max.x - s.min.x) / 1000) * ((s.max.y - s.min.y) / 1000);
      ax += a * (s.min.x + s.max.x) / 2000;
      ay += a * (s.min.y + s.max.y) / 2000;
      area += a;
    }
    return area ? { x: ax / area, y: ay / area } : null;
  };
  const mid = centreOf(layout.slabs) ?? { x: 0, y: 0 };
  const diaphragms: Diaphragm[] = [];
  // the ground floor's slab over a basement leans on the retaining walls all round it: it does not sway (AN-01)
  const holdsFloor = (st: ModelStorey): Pick<ModelNode, "fix"> | undefined => (st.kind === "ground" && design.basement ? { fix: [true, true, false, false, false, true] } : undefined);
  storeys.forEach((st, si) => {
    const slaves: number[] = [];
    const held = !!holdsFloor(st), cm = centreOf(variant(st).lay.slabs) ?? mid;
    for (const [k, p] of pts) {
      const i = add({ id: `N${nodes.length + 1}`, x: p.x / 1000, y: p.y / 1000, z: st.z, plan: planLabel.get(k)!, storey: si, ...holdsFloor(st) });
      nodeAt.set(`${si}|${k}`, i);
      slaves.push(i);
    }
    const master = add({ id: `N${nodes.length + 1}`, x: cm.x, y: cm.y, z: st.z, plan: "CM", storey: si, master: true, fix: [held, held, true, true, true, held] });
    diaphragms.push({ master, slaves });
  });

  // --- columns: section of each storey from the floor-by-floor schedule, oriented as drawn
  const members: ModelMember[] = [];
  const levels = columnLevels(layout, design, inputs);
  const designCol = new Map(design.columns.map((c) => [c.id, c]));
  // the columns that start in mid-air on a transfer beam designed for them (transferBeams.ts)
  const onTransfer = new Set((design.transfers ?? []).map((q) => q.column));
  /** the slab (storey index) each designed transfer beam is in: its column does not stand in the storeys up to there */
  const transferAt = new Map((design.transfers ?? []).filter((q) => q.ok && q.below > 0).map((q) => [q.column, q.below - 1 + (bm ? 1 : 0)]));
  for (const c of layout.columns) {
    const d = designCol.get(c.id);
    if (!d) continue;
    const lv = levels.find((t) => t.type === d.type);
    // as the sheets draw it (P-217: it stood the way its gravity moments asked more steel for, turned from the drawing)
    const drawn = c.arch && !c.arch.round && c.arch.w !== c.arch.h, along = inputs.columnsFromModel === false || drawn ? undefined : c.along;
    const xIsLong = along ? along === "X" : d.gravity?.xIsLong ?? (c.arch && !c.arch.round ? c.arch.w > c.arch.h : false);
    storeys.forEach((st, si) => {
      // floor numbering of the schedule: 1 = the lowest storey above the foundation (a basement storey shares it)
      // a set-back: the floor does not reach this column, so there is no column under its slab
      // — unless a storey above stands on it: then it passes this floor and goes down to the foundation. (A mosque's
      // side room, on the ground plan and under the roof but not on the gallery's plan: its columns hung from the roof.)
      if (si <= (transferAt.get(c.id) ?? -1)) return;
      const has = (k: number) => { const reach = variant(storeys[k]).cols; return !reach || reach.has(c.id); };
      if (!has(si) && (onTransfer.has(c.id) || !storeys.some((_, k) => k > si && has(k)))) return;
      const floor = Math.max(1, bm ? si : si + 1);
      const l = lv?.levels.find((v) => v.fromFloor <= floor && floor <= v.toFloor) ?? { b: d.b, t: d.t };
      const lo = Math.min(l.b, l.t), hi = Math.max(l.b, l.t);
      const dx = xIsLong ? hi : lo, dy = xIsLong ? lo : hi;
      const s = cracked(rectSection(dy / 1000, dx / 1000), CRACK.column); // vertical member: local y = X (h = dx), local z = Y (b = dy)
      const i = nodeAt.get(`${si - 1}|${key(c.at.x, c.at.y)}`)!, j = nodeAt.get(`${si}|${key(c.at.x, c.at.y)}`)!;
      // a column the architect drew turned stands turned: its section's axes go with it (frame3d: roll)
      const turn = c.arch && !c.arch.round && c.arch.angle ? c.arch.angle : 0;
      members.push({ id: `${c.id}-${st.name}`, kind: "column", ref: c.id, storey: si, b: dx, h: dy, section: `C${dx}X${dy}`, iMod: CRACK.column, i, j, E, G, ...s, wz: CONCRETE_UNIT * (dx / 1000) * (dy / 1000), ...(turn ? { angle: turn, roll: (turn * Math.PI) / 180 } : {}) });
    });
  }

  // --- the concrete walls round the lifts and stairs, tied to the floors sideways (wallFrame.ts)
  const walls = inputs.wallsInFrame === false ? [] : design.lateral?.walls ?? [];
  let joined: Set<string> | undefined;
  if (walls.length) {
    // only walls drawn as concrete act as one round their corners: of a shaft known by its opening alone nobody said how
    // its sides are joined, nor where its door is
    const drawn = new Set(walls.filter((w) => (layout.cores ?? []).some((c) => { const x = (w.a.x + w.b.x) / 2, y = (w.a.y + w.b.y) / 2; return x > c.min.x && x < c.max.x && y > c.min.y && y < c.max.y; })).map((w) => w.id));
    joined = drawn;
    const plan3 = wallFramePlan(walls, drawn), at = plan3.legs.map((l) => add({ id: `N${nodes.length + 1}`, x: l.at.x / 1000, y: l.at.y / 1000, z: 0, plan: l.id, storey: -1, fix: [true, true, true, true, true, true] }));
    storeys.forEach((st, si) => {
      const node = (p: { x: number; y: number }, label: string) => { const i = add({ id: `N${nodes.length + 1}`, x: p.x / 1000, y: p.y / 1000, z: st.z, plan: label, storey: si, ...holdsFloor(st) }); diaphragms[si].slaves.push(i); return i; };
      plan3.legs.forEach((l, k) => {
        const [dx, dy] = l.dir === "X" ? [l.length, l.t] : [l.t, l.length], j = node(l.at, l.id);
        members.push({ id: `${l.id}-${st.name}`, kind: "wall", ref: l.id, storey: si, b: dx, h: dy, section: `W${dx}X${dy}`, iMod: CRACKED.wall, i: at[k], j, E, G, ...cracked(rectSection(dy / 1000, dx / 1000), CRACKED.wall), wz: (CONCRETE_UNIT * dx * dy) / 1e6 });
        at[k] = j;
      });
      plan3.corners.forEach((c, q) => {
        const end = c.own !== undefined ? at[c.own] : node(c.at, `K${q + 1}`);
        // (no twisting stiffness of their own: the legs have the walls' already, and with it a U turned a third too little)
        for (const k of c.from) {
          const t = plan3.legs[k].t, h = st.height * 1000, s = rectSection(t / 1000, st.height);
          members.push({ id: `K${q + 1}-${plan3.legs[k].id}-${st.name}`, kind: "arm", ref: plan3.legs[k].id, storey: si, b: t, h, section: `A${t}X${h}`, iMod: 1, i: at[k], j: end, E, G, ...s, A: ARM_STIFF * s.A, Iz: ARM_STIFF * s.Iz, J: s.J / 1000, wz: 0 });
        }
      });
    });
  }

  // --- beams of every floor
  const typical = new Map(design.beams.map((b) => [b.id, b]));
  const gridX = layout.grid.x.map((g) => g.pos), gridY = layout.grid.y.map((g) => g.pos);
  const tributary = (b: Beam) => {
    const g = b.axis === "X" ? gridY : gridX;
    const lo = g[b.line - 1] ?? g[b.line], hi = g[b.line + 1] ?? g[b.line];
    return Math.max(300, (hi - lo) / 2);
  };
  const beamMembers: { m: number; beam: Beam; from: number; to: number }[][] = storeys.map(() => []); // plan mm along the beam
  storeys.forEach((st, si) => {
    const v = variant(st);
    const sizes = new Map(v.beams.map((b) => [b.id, b]));
    for (const b of v.lay.beams) {
      // a different floor's beams are its own: never the design floor's beam of the same name
      const d = sizes.get(b.id) ?? (v.exact ? undefined : typical.get(b.id));
      // a flat slab has no beams: its strips are modelled as wide shallow members (equivalent frame)
      const bw = d ? d.b : tributary(b);
      const bh = d ? d.h : st.slabThickness;
      if (!d && !notes.includes("flat-strips")) notes.push("flat-strips");
      const mod = d ? CRACK.beam : CRACK.flat;
      const s = cracked(rectSection(bw / 1000, bh / 1000), mod);
      const seq = along(b);
      for (let q = 0; q + 1 < seq.length; q++) {
        const i = nodeAt.get(`${si}|${seq[q].k}`)!, j = nodeAt.get(`${si}|${seq[q + 1].k}`)!;
        const m = members.push({
          id: seq.length > 2 ? `${b.id}-${st.name}-${q + 1}` : `${b.id}-${st.name}`,
          kind: "beam", ref: b.id, storey: si, b: bw, h: bh, section: d ? `B${bw}X${bh}` : `S${bw}X${bh}`, iMod: mod, i, j, E, G, ...s,
          // only the web below the slab: the slab's own weight already covers the top (no double count)
          // (and what its solid width weighs over a hollow slab)
          wz: beamOwn({ b: bw, h: bh, bare: d?.bare, fill: d?.fill }, st.slabThickness),
        }) - 1;
        beamMembers[si].push({ m, beam: b, from: seq[q].s, to: seq[q + 1].s });
      }
    }
  });

  // The transfer beams, each in the slab its column stands on: the floor's own beams on its line take its section
  // there (and keep the slab's load), and a stretch of it with no beam of the floor is a member of its own.
  for (const tb of design.transfers ?? []) {
    const si = transferAt.get(tb.column);
    if (si === undefined) continue;
    const L = Math.hypot(tb.b.x - tb.a.x, tb.b.y - tb.a.y) || 1, ux = (tb.b.x - tb.a.x) / L, uy = (tb.b.y - tb.a.y) / L;
    const seq = pts
      .map(([k, p]) => ({ k, s: (p.x - tb.a.x) * ux + (p.y - tb.a.y) * uy, off: Math.abs(-(p.x - tb.a.x) * uy + (p.y - tb.a.y) * ux) }))
      .filter((q) => q.off < 5 && q.s > -5 && q.s < L + 5)
      .sort((p, q) => p.s - q.s);
    const s = cracked(rectSection(tb.b0 / 1000, tb.h / 1000), CRACK.beam), st = storeys[si];
    for (let q = 0; q + 1 < seq.length; q++) {
      const i = nodeAt.get(`${si}|${seq[q].k}`)!, j = nodeAt.get(`${si}|${seq[q + 1].k}`)!;
      const own = {
        id: `${tb.id}-${st.name}-${q + 1}`, kind: "beam" as const, ref: tb.id, storey: si, b: tb.b0, h: tb.h, section: `B${tb.b0}X${tb.h}`, iMod: CRACK.beam, E, G, ...s,
        wz: CONCRETE_UNIT * (tb.b0 / 1000) * (webDepth({ h: tb.h }, st.slabThickness) / 1000),
      };
      const at = members.findIndex((m) => m.kind === "beam" && m.storey === si && ((m.i === i && m.j === j) || (m.i === j && m.j === i)));
      if (at >= 0) members[at] = { ...members[at], ...own };
      else members.push({ ...own, i, j });
    }
  }

  // The beams under sloped walls: the design floor's on every floor with its plan, a different floor's own on that
  // floor. They carry their own web's weight here; the wall on them reaches the frame through the slab panel it
  // stands on, as it does in the design (layout.ts) — so nothing is counted twice, and the beam's own design
  // (slopedBeams.ts) is what carries the wall.
  if (slopedPts.length || slopedOther.some((q) => q.length)) {
    storeys.forEach((st, si) => {
      for (const sb of st.floor !== undefined ? slopedOther[st.floor] : slopedPts) {
        const s = cracked(rectSection(sb.b / 1000, sb.h / 1000), CRACK.beam);
        for (let q = 0; q + 1 < sb.pts.length; q++) {
          const i = nodeAt.get(`${si}|${sb.pts[q]}`), j = nodeAt.get(`${si}|${sb.pts[q + 1]}`);
          if (i === undefined || j === undefined || i === j) continue;
          members.push({
            id: sb.pts.length > 2 ? `${sb.id}-${st.name}-${q + 1}` : `${sb.id}-${st.name}`,
            kind: "beam", ref: sb.id, storey: si, b: sb.b, h: sb.h, section: `B${sb.b}X${sb.h}`, iMod: CRACK.beam, sloped: true, i, j, E, G, ...s,
            wz: CONCRETE_UNIT * (sb.b / 1000) * (webDepth(sb, st.slabThickness) / 1000),
          });
        }
      }
    });
    notes.push(`sloped-beams:${slopedPts.length}`);
  }

  // A beam with nothing under it (no column, no beam it rests on — the layout
  // warns "edge without column") would make the whole model a mechanism and
  // stop the analysis, as it stops ETABS. It is left out of the 3-D model, the
  // rest of the building is analysed, and the engineer is told which beams.
  {
    const parent = nodes.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (const m of members) parent[find(m.i)] = find(m.j);
    const grounded = new Set<number>();
    nodes.forEach((nd, i) => nd.storey === -1 && grounded.add(find(i)));
    const keep = members.map((m) => grounded.has(find(m.i)));
    if (keep.some((k) => !k)) {
      const floating = [...new Set(members.filter((_, k) => !keep[k]).map((m) => m.ref))];
      notes.push(`floating:${floating.join(",")}`);
      const newIndex = new Map<number, number>();
      const kept = members.filter((_, k) => keep[k] && newIndex.set(k, newIndex.size));
      members.length = 0;
      members.push(...kept);
      for (const list of beamMembers) {
        const next = list.filter((q) => newIndex.has(q.m)).map((q) => ({ ...q, m: newIndex.get(q.m)! }));
        list.length = 0;
        list.push(...next);
      }
    }
  }

  // a plan point no member reaches on a floor is not part of the model there
  const used = new Set<number>();
  for (const m of members) used.add(m.i).add(m.j);
  nodes.forEach((nd, i) => {
    if (!nd.master && !used.has(i)) nd.fix = [true, true, true, true, true, true];
  });
  // A gallery's diaphragm holds what the gallery reaches. A column of the hall passing its level with no beam and no
  // slab of it there is NOT tied into it: tied, the tall column was braced at mid-height in the model and nowhere else.
  storeys.forEach((st, si) => {
    if (st.floor === undefined || !isGallery(others[st.floor].layout)) return;
    const lay = others[st.floor].layout;
    diaphragms[si].slaves = diaphragms[si].slaves.filter((s) => heldAt(lay, { x: nodes[s].x * 1000, y: nodes[s].y * 1000 }));
  });
  // nor does any floor hold a column that stands clear of the building
  const plans = [layout, ...others.map((f) => f.layout)], alone = layout.columns.filter((c) => plans.every((l) => standsApart(l, c.at)));
  if (alone.length) for (const d of diaphragms) d.slaves = d.slaves.filter((s) => !alone.some((c) => Math.hypot(nodes[s].x * 1000 - c.at.x, nodes[s].y * 1000 - c.at.y) < 1));
  for (const d of diaphragms) {
    d.slaves = d.slaves.filter((s) => used.has(s));
    if (!d.slaves.length) nodes[d.master].fix = [true, true, true, true, true, true];
  }

  // --- loads
  const loads = Object.fromEntries(PATTERNS.map((p) => [p, { strips: new Map<number, Strip[]>(), nodal: new Map<number, number[]>() }])) as BuildingModel["loads"];
  let sent = 0; // kN, of every strip so far: what a panel sends is what it adds to this
  const addStrip = (p: Pattern, m: number, s: Strip) => {
    if (Math.abs(s.wa) < 1e-9 && Math.abs(s.wb) < 1e-9) return;
    sent += ((s.wa + s.wb) / 2) * (s.b - s.a);
    const l = loads[p].strips.get(m) ?? [];
    l.push(s);
    loads[p].strips.set(m, l);
  };
  const addNodal = (p: Pattern, node: number, v: number[]) => {
    const o = loads[p].nodal.get(node) ?? [0, 0, 0, 0, 0, 0];
    loads[p].nodal.set(node, o.map((x, k) => x + (v[k] ?? 0)));
  };
  // self weight of every frame member
  members.forEach((m, idx) => addStrip("DEAD", idx, { a: 0, b: Math.hypot(nodes[m.j].x - nodes[m.i].x, nodes[m.j].y - nodes[m.i].y, nodes[m.j].z - nodes[m.i].z), wa: m.wz!, wb: m.wz!, direct: true }));
  members.forEach((m) => { delete m.wz; m.As = (5 / 6) * m.A; }); // the loads live in the patterns only; every section is a rectangle, deforming in shear too

  const panels: BuildingModel["panels"] = [];
  /** the slabs' load, what of it found no beam, and whose it was (AN-07) */
  const placed = { want: 0, short: 0, slabs: new Set<string>() };
  storeys.forEach((st, si) => {
    const v = variant(st);
    const byId = new Map(v.slabs.map((s) => [s.id, s]));
    const vgX = v.lay.grid.x.map((g) => g.pos), vgY = v.lay.grid.y.map((g) => g.pos);
    let from = sent, last: { id: string; want: number } | null = null;
    const settle = () => { if (last) { placed.want += last.want; const short = last.want - (sent - from); if (short > 0.01 * last.want) { placed.short += short; placed.slabs.add(last.id); } } from = sent; last = null; };
    for (const p of v.lay.slabs) {
      settle();
      const sd = byId.get(p.id);
      // (the walls a flat slab's design spreads over the floor stand here on their own lines, below: not twice)
      const dead = slabDead(sd, st.live, (st.slabThickness / 1000) * CONCRETE_UNIT + st.cover) - (sd?.walls ?? 0);
      const self = Math.max(0, dead - st.cover);
      const lx = (p.max.x - p.min.x) / 1000, ly = (p.max.y - p.min.y) / 1000;
      const short = Math.min(lx, ly), long = Math.max(lx, ly);
      const ribs = sd?.rib?.dir;
      const mode: "two-way" | "one-way-x" | "one-way-y" =
        ribs === "X" ? "one-way-x" : ribs === "Y" ? "one-way-y" : sd?.kind !== "flat" && long / Math.max(1e-9, short) > 2 ? (lx < ly ? "one-way-x" : "one-way-y") : "two-way";
      const bay = bayGroup(p, vgX, vgY);
      last = { id: p.id, want: (self + st.cover + st.live) * (p.area !== undefined && (p.irregular || p.cutFactor !== undefined) ? Math.min(p.area, lx * ly) : lx * ly) };
      panels.push({ storey: si, panel: p, dead: r2(self), sdl: r2(st.cover), live: st.live, mode, ...(sd ? { slab: sd } : {}) });
      // A panel designed from its own plate analysis (slabPlate.ts) loads the model as it loads its beams in the
      // design: each side sends the share of the panel's load that the plate's reactions give it, spread along
      // the beam members lying on that side. A side with no beam of the model on it (a wall's own beam, designed
      // apart) passes its share to the sides that have one, so the whole panel's load still arrives.
      if (sd?.plate) {
        const pl = platePanel(p, p.wells);
        const cover = (pl?.sides ?? []).map((s) => {
          const ux = (s.b.x - s.a.x) / s.length, uy = (s.b.y - s.a.y) / s.length;
          const off = (x: number, y: number) => Math.abs((x - s.a.x) * -uy + (y - s.a.y) * ux);
          const list: { m: number; t0: number; t1: number; len: number }[] = [];
          for (const bmm of beamMembers[si]) {
            const mi = nodes[members[bmm.m].i], mj = nodes[members[bmm.m].j];
            const ax = mi.x * 1000, ay = mi.y * 1000, bx = mj.x * 1000, by = mj.y * 1000;
            if (off(ax, ay) > 300 || off(bx, by) > 300) continue;
            const sa = (ax - s.a.x) * ux + (ay - s.a.y) * uy, sb = (bx - s.a.x) * ux + (by - s.a.y) * uy;
            const lo = Math.max(0, Math.min(sa, sb)), hi = Math.min(s.length, Math.max(sa, sb));
            if (hi - lo < 50 || Math.abs(sb - sa) < 1) continue;
            const ml = Math.hypot(bx - ax, by - ay) / 1000; // the member's length, m
            const tOf = (sv: number) => ((sv - sa) / (sb - sa)) * ml;
            list.push({ m: bmm.m, t0: Math.min(tOf(lo), tOf(hi)), t1: Math.max(tOf(lo), tOf(hi)), len: (hi - lo) / 1000 });
          }
          return list;
        });
        const carried = pl ? pl.sides.reduce((s, sd2, k) => s + (cover[k].length ? sd2.share : 0), 0) : 0;
        if (pl && carried > 0.5) {
          pl.sides.forEach((s, k) => {
            const len = cover[k].reduce((x, c) => x + c.len, 0);
            if (!(len > 0)) return;
            const per = ((s.share / carried) * pl.area) / len; // kN/m of beam per kN/m² of slab load
            for (const c of cover[k]) {
              addStrip("DEAD", c.m, { a: c.t0, b: c.t1, wa: self * per, wb: self * per });
              addStrip("SDL", c.m, { a: c.t0, b: c.t1, wa: st.cover * per, wb: st.cover * per });
              addStrip("LIVE", c.m, { a: c.t0, b: c.t1, wa: st.live * per, wb: st.live * per, bay });
            }
          });
          if (!notes.includes("plate-loaded")) notes.push("plate-loaded");
          continue;
        }
      }
      // the four edges: [fixed coordinate, along-axis, start, end, edge length, carries?]
      const edges = [
        { axis: "X" as const, at: p.min.y, from: p.min.x, to: p.max.x },
        { axis: "X" as const, at: p.max.y, from: p.min.x, to: p.max.x },
        { axis: "Y" as const, at: p.min.x, from: p.min.y, to: p.max.y },
        { axis: "Y" as const, at: p.max.x, from: p.min.y, to: p.max.y },
      ];
      for (const e of edges) {
        const Le = (e.to - e.from) / 1000;
        // intensity per kN/m² of slab load at s metres along the edge
        let f: (s: number) => number;
        const breaks: number[] = [];
        if (mode === "two-way") {
          f = (s) => Math.max(0, Math.min(s, Le - s, short / 2));
          breaks.push(short / 2, Le - short / 2);
        } else {
          const spanX = mode === "one-way-x"; // spans along X: the load goes to the edges along Y
          const carries = spanX ? e.axis === "Y" : e.axis === "X";
          const half = (spanX ? lx : ly) / 2;
          f = () => (carries ? half : 0);
        }
        for (const bmm of beamMembers[si]) {
          const b = bmm.beam;
          if (b.axis !== e.axis) continue;
          // A beam between columns moved onto a sloped wall (layout.ts) no longer lies on its grid line.
          // It still carries the panel edge it stands for: matched by its line, its length laid along the
          // edge, and the load per metre scaled so the whole of the edge's load arrives on it.
          const lineG = e.axis === "X" ? vgY : vgX, alongG = e.axis === "X" ? vgX : vgY;
          const pos = b.skew ? lineG[b.line] : e.axis === "X" ? b.a.y : b.a.x;
          if (Math.abs(pos - e.at) > 5) continue;
          const real = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) || 1;
          const k = b.skew ? Math.abs(alongG[b.to] - alongG[b.from]) / real : 1; // edge mm per member mm
          // member's plan span along the edge axis (mm), oriented from its node i
          const a0 = b.skew ? alongG[b.from] : e.axis === "X" ? b.a.x : b.a.y;
          const dir = (b.skew ? alongG[b.to] - alongG[b.from] : e.axis === "X" ? b.b.x - b.a.x : b.b.y - b.a.y) >= 0 ? 1 : -1;
          const p0 = a0 + dir * bmm.from * k, p1 = a0 + dir * bmm.to * k;
          const lo = Math.max(Math.min(p0, p1), e.from), hi = Math.min(Math.max(p0, p1), e.to);
          if (hi - lo < 1) continue;
          // stations in member metres (t from node i), with the breaks of f
          const tOf = (pp: number) => ((pp - p0) * dir) / 1000 / (k || 1);
          const ts = new Set<number>([tOf(lo), tOf(hi)]);
          for (const sb of breaks) {
            const pp = e.from + sb * 1000;
            if (pp > lo && pp < hi) ts.add(tOf(pp));
          }
          const st2 = [...ts].sort((x, y) => x - y);
          const sAt = (t: number) => (p0 + (dir * t * 1000 * k) - e.from) / 1000;
          for (let q = 0; q + 1 < st2.length; q++) {
            const ta = st2[q], tb = st2[q + 1];
            const cf = p.cutFactor ?? 1; // a panel a sloped edge cuts: the share of it that is real slab
            const fa = f(sAt(ta)) * k * cf, fb = f(sAt(tb)) * k * cf;
            addStrip("DEAD", bmm.m, { a: ta, b: tb, wa: self * fa, wb: self * fb });
            addStrip("SDL", bmm.m, { a: ta, b: tb, wa: st.cover * fa, wb: st.cover * fb });
            addStrip("LIVE", bmm.m, { a: ta, b: tb, wa: st.live * fa, wb: st.live * fb, bay });
          }
        }
      }
    }
    settle();
    // walls on the beams (the roof: the parapet on the outline)
    const wallBy = new Map(v.walls.beams.map((b) => [b.id, b]));
    const above = storeys[si + 1]?.height ?? st.height;
    for (const bmm of beamMembers[si]) {
      const b = wallBy.get(bmm.beam.id);
      if (!b || !carriedWall(b)) continue;
      const m = members[bmm.m];
      const H = st.kind === "roof" ? ROOF.parapetHeight : Math.max(0, above - m.h / 1000);
      const w = (carriedWall(b) / 1000) * H * inputs.wallUnitWeight;
      addStrip("SDL", bmm.m, { a: 0, b: (bmm.to - bmm.from) / 1000, wa: w, wb: w, direct: true });
    }
    // balconies on the typical floors (their ultimate line load, as a superimposed dead load)
    // (and on the roof over a floor that stands out past the building's axes)
    const projects = st.kind === "roof" && !!v.lay.cantilevers?.some((c) => c.projects);
    if (st.kind === "typical" || st.kind === "other" || projects) {
      // each along the part of its beam it stands on
      for (const s of cantileverStrips(projects ? { ...v.lay, cantilevers: v.lay.cantilevers!.filter((c) => c.projects) } : v.lay, v.t, inputs))
        for (const bmm of beamMembers[si]) {
          if (bmm.beam.id !== s.beamId) continue;
          const lo = Math.max(s.from, bmm.from), hi = Math.min(s.to, bmm.to), w = s.w / DEAD_FACTOR;
          if (hi - lo > 1) addStrip("SDL", bmm.m, { a: (lo - bmm.from) / 1000, b: (hi - bmm.from) / 1000, wa: w, wb: w, direct: true });
        }
      // …and a terrace along a sloped façade, on the beam under it
      if (v.lay.cantilevers?.some((c) => c.line)) for (const sb of (st.floor !== undefined ? others[st.floor]?.slopedBeams : design.slopedBeams) ?? []) {
        const w = sb.freeUid ? 0 : bandLoadOn(v.lay, sb.a, sb.b, v.t, inputs) / DEAD_FACTOR;
        if (w > 0) members.forEach((m, k) => { if (m.sloped && m.storey === si && m.ref === sb.id) addStrip("SDL", k, { a: 0, b: Math.hypot(nodes[m.j].x - nodes[m.i].x, nodes[m.j].y - nodes[m.i].y), wa: w, wb: w, direct: true }); });
      }
    }
  });
  // the stair room and tanks on the roof, on their columns (ultimate → dead)
  const roofIdx = storeys.length - 1;
  // and a dome over the hall on the columns round it (ultimate → dead, on the roof)
  const domeOn = Object.fromEntries((design.special?.dome?.columns ?? []).map((id) => [id, design.special!.dome!.perColumn]));
  const roofPoint: Record<string, number> = { ...(design.roofRoom?.perColumn ?? {}) };
  for (const [id, v] of Object.entries(domeOn)) roofPoint[id] = (roofPoint[id] ?? 0) + v;
  for (const [id, v] of Object.entries(roofPoint)) {
    const c = layout.columns.find((k) => k.id === id);
    const node = c && nodeAt.get(`${roofIdx}|${key(c.at.x, c.at.y)}`);
    if (node !== undefined) addNodal("SDL", node, [0, 0, -v / DEAD_FACTOR]);
  }
  // and the roof's pool, on the columns its own beams stand on (ultimate → dead): at the terrace, which is a storey down
  // where the last slab is the ceiling of rooms on the roof (P-310)
  const terrace = Math.max(0, roofIdx - (inputs.site?.rooms ? 1 : 0));
  for (const [id, v] of Object.entries(design.site?.pool?.perColumn ?? {})) {
    const c = layout.columns.find((k) => k.id === id);
    let node: number | undefined;
    // (a column that stops lower takes it at its own top)
    for (let s = terrace; c && node === undefined && s >= 0; s--) node = nodeAt.get(`${s}|${key(c.at.x, c.at.y)}`);
    if (node !== undefined) addNodal("SDL", node, [0, 0, -v / DEAD_FACTOR]);
    else notes.push(`pool-not-modelled:${id}`);
  }
  if (design.stairs?.length) notes.push("stairs-not-modelled");

  // --- lateral storey forces at each floor's centre (the lateral analysis' own forces)
  const L = design.lateral;
  if (L) {
    const above = storeys.map((s, i) => ({ s, i })).filter((q) => q.s.kind !== "ground");
    const side = (v: number[]) => (v.length ? (ACCIDENTAL_ECCENTRICITY * (Math.max(...v) - Math.min(...v))) / 1000 : 0); // m
    const armX = side(layout.grid.y.map((g) => g.pos)), armY = side(layout.grid.x.map((g) => g.pos));
    L.storeys.forEach((f, k) => {
      const q = above[k];
      if (!q) return;
      const m = diaphragms[q.i].master;
      addNodal("EQX", m, [f.fx, 0, 0]);
      addNodal("EQY", m, [0, f.fx, 0]);
      addNodal("TQX", m, [0, 0, 0, 0, 0, f.fx * armX]);
      addNodal("TQY", m, [0, 0, 0, 0, 0, f.fx * armY]);
      addNodal("WX", m, [f.wx, 0, 0]);
      addNodal("WY", m, [0, f.wy, 0]);
    });
  }

  // not regular, or past the simple method's limits: ECP 201 §8-7-3-3 (the other codes' rules are not written yet)
  const spectrum = L && family === "ECP" && L.baseShearSeismic > 0 && L.reasons.some((w) => w !== "inadequate") ? ecpSpectrum(L, inputs) : null;
  const dynamicAsked: DynamicAsked | undefined = L && spectrum ? {
    sd: spectrum, statics: { x: L.baseShearSeismic, y: L.baseShearSeismic },
    floors: storeys.map((s, i) => ({ s, i })).filter((q) => q.s.kind !== "ground").slice(0, L.storeys.length).map(({ s, i }, k) => {
      const m = nodes[diaphragms[i].master], own = variant(s).lay.slabs, slabs = own.length ? own : layout.slabs;
      let area = 0, polar = 0;
      for (const p of slabs) { const lx = (p.max.x - p.min.x) / 1000, ly = (p.max.y - p.min.y) / 1000, a = lx * ly; area += a; polar += a * ((lx * lx + ly * ly) / 12 + ((p.max.x + p.min.x) / 2000 - m.x) ** 2 + ((p.max.y + p.min.y) / 2000 - m.y) ** 2); }
      return { storey: i, w: L.storeys[k].w, r: area > 0 ? Math.sqrt(polar / area) : 1 };
    }),
  } : undefined;
  const combos: BuildingModel["combos"] = [{ name: "ULS1", factors: { DEAD: DEAD_FACTOR, SDL: DEAD_FACTOR, LIVE: LIVE_FACTOR } }];
  if (family === "ACI") combos.push({ name: "ULS2", factors: { DEAD: 1.4, SDL: 1.4 } });
  return {
    storeys,
    nodes,
    members,
    diaphragms,
    ...(walls.length ? { walled: true, joined } : {}),
    ...(dynamicAsked ? { dynamicAsked } : {}),
    ...(family === "ACI" && L && L.baseShearSeismic > 0 && ["C", "D"].includes(L.sbc?.sdc ?? "") ? { twistAsked: true } : {}),
    material: { E, G, fc: inputs.fcu, unit: CONCRETE_UNIT, name: `CONC${inputs.fcu}` },
    loads,
    combos,
    panels,
    ...(placed.slabs.size ? { unplaced: { share: placed.short / placed.want, slabs: [...placed.slabs] } } : {}),
    notes,
  };
}

// ------------------------------------------------------------------ analysis

/** results of every load pattern, and the combination of any of them */
export interface ModelResults {
  model: BuildingModel;
  byPattern: Record<Pattern, Frame3Result>;
  combine: (factors: Partial<Record<Pattern, number>>) => { ends: Ends3[]; disp: number[][]; reactions: number[][] };
  /** the live load on one group of bays at a time (livePatterns.ts); empty when all of it is in one group */
  live: () => Ends3[][];
}

export function analyzeModel(model: BuildingModel): ModelResults {
  const frame = new SpaceFrame(model.nodes, model.members, model.diaphragms);
  const byPattern = Object.fromEntries(PATTERNS.map((p) => [p, frame.solve({ strips: model.loads[p].strips, nodal: model.loads[p].nodal })])) as Record<Pattern, Frame3Result>;
  // the floors turn too much: the torque of the accidental eccentricity is raised, once, and solved again (AN-08)
  if (model.twistAsked && !model.twistUp) {
    model.twistUp = twistOf({ model, byPattern });
    raiseTwist(model, model.twistUp);
    for (const [way, p] of [["X", "TQX"], ["Y", "TQY"]] as const) if (model.twistUp[way]) byPattern[p] = frame.solve({ strips: model.loads[p].strips, nodal: model.loads[p].nodal });
  }
  if (model.dynamicAsked) {
    const d = dynamicEnds(model, model.dynamicAsked, frame, { x: byPattern.EQX.ends, y: byPattern.EQY.ends });
    if (d) { model.dynamic = d.found; byPattern.EQX = { ...byPattern.EQX, ends: d.ends.x }; byPattern.EQY = { ...byPattern.EQY, ends: d.ends.y }; }
  }
  const combine = (factors: Partial<Record<Pattern, number>>) => {
    const fs = (Object.entries(factors) as [Pattern, number][]).filter(([, f]) => f);
    const ends = model.members.map((_, k) => {
      const i = [0, 0, 0, 0, 0, 0] as Ends3["i"], j = [0, 0, 0, 0, 0, 0] as Ends3["j"];
      const qy: Strip[] = [];
      let Lm = 0;
      for (const [p, f] of fs) {
        const e = byPattern[p].ends[k];
        Lm = e.L;
        e.i.forEach((v, d) => (i[d] += f * v));
        e.j.forEach((v, d) => (j[d] += f * v));
        for (const s of e.qy) qy.push({ a: s.a, b: s.b, wa: f * s.wa, wb: f * s.wb });
      }
      return { i, j, L: Lm || byPattern.DEAD.ends[k].L, qy };
    });
    const sum = (pick: (r: Frame3Result) => number[][]) =>
      model.nodes.map((_, n) => [0, 1, 2, 3, 4, 5].map((d) => fs.reduce((s, [p, f]) => s + f * pick(byPattern[p])[n][d], 0)));
    // (most who ask for a combination want its members' forces alone: the others are summed when they are looked at)
    let disp: number[][] | null = null, reactions: number[][] | null = null;
    return { ends, get disp() { return (disp ??= sum((r) => r.disp)); }, get reactions() { return (reactions ??= sum((r) => r.reactions)); } };
  };
  let bays: Ends3[][] | null = null;
  return { model, byPattern, combine, live: () => (bays ??= liveByBays(model, frame)) };
}

// ------------------------------------------------------------------ comparison with the design

export interface ForceCheck {
  id: string;
  type: string;
  /** what the design used (kN or kN·m) */
  design: number;
  /** the 3-D analysis (envelope of the ultimate combinations) */
  model: number;
  /** design / model; below 0.95 the design is more than 5 % short of the 3-D analysis */
  ratio: number;
  /** a beam's shear only: the floor its beam is of — "F" the design floor, "R" the roof, "O1" … a different floor, "GF" over a basement */
  of?: string;
  /** a beam's shear only: the largest of the combinations with the earthquake or the wind (the same all along the beam: stirrupZones.ts) */
  lateral?: number;
  /** a beam's shear only: something frames into it between its ends (it is several members of the model) */
  split?: boolean;
}

export interface ModelComparison {
  columns: ForceCheck[];
  beamsPos: ForceCheck[];
  beamsNeg: ForceCheck[];
  /** shear at the beams' ends, kN */
  beamsShear: ForceCheck[];
  /** the lateral combinations are in the beams' envelope: only a building of frames, with no shear walls (the model has none) */
  lateralInBeams: boolean;
  /** largest storey drift ratio of the 3-D model under EQX / EQY (elastic, before the code's amplification) */
  drift: { x: number; y: number };
  /** total gravity reaction vs the loads applied (equilibrium, should be 1.000) */
  equilibrium: number;
  dof: number;
  notes: string[];
}

/** (a force that is not a number is never "enough": it is 0, not 1) */
const ratio = (d: number, m: number) => (!Number.isFinite(m) ? 0 : m > 1e-6 ? Math.round((d / m) * 1000) / 1000 : 1);

/**
 * The lateral combinations for the beams of a building held by frames alone, both ways and both signs:
 * ECP 201: 1.12 D + αL ± S and 0.8 (1.4 D + 1.6 L ± 1.6 W); ACI 318 / ASCE 7: (1.2 + 0.2 SDS) D + L ± E,
 * (0.9 − 0.2 SDS) D ± E, 1.2 D + L ± W and 0.9 D ± W; EN 1990: D + 0.3 L ± E and 1.35 D + 1.05 L ± 1.5 W.
 * The earthquake is multiplied by the second-order factor when the storeys' stability asked for one, and comes with
 * the torque of its accidental eccentricity, either way.
 */
export function lateralCombos(design: DesignResult, walled = false): Partial<Record<Pattern, number>>[] {
  const L = design.lateral;
  if (!L || (L.walls.length && !walled)) return [];
  const out: Partial<Record<Pattern, number>>[] = [];
  const add = (dl: number, ll: number, lat: Partial<Record<Pattern, number>>) => out.push({ DEAD: dl, SDL: dl, ...(ll ? { LIVE: ll } : {}), ...lat });
  const eq = L.baseShearSeismic > 0, sds = L.sbc?.sds ?? 0, by = quakeUp(L);
  for (const sign of [1, -1]) {
    if (eq) for (const p of ["EQX", "EQY"] as const) for (const turn of [1, -1]) {
      const tq = p === "EQX" ? "TQX" : "TQY";
      const f = sign * (p === "EQX" ? by.x : by.y);
      if (family === "ACI") { add(1.2 + 0.2 * sds, 1, { [p]: f, [tq]: turn * f }); add(0.9 - 0.2 * sds, 0, { [p]: f, [tq]: turn * f }); }
      else if (family === "EC") add(1, 0.3, { [p]: f, [tq]: turn * f });
      else { add(1.12, 0.5, { [p]: f, [tq]: turn * f }); add(0.9, 0, { [p]: f, [tq]: turn * f }); }
    }
    for (const p of ["WX", "WY"] as const) {
      if (family === "ACI") { add(1.2, 1, { [p]: sign * WIND_FACTOR }); add(0.9, 0, { [p]: sign * WIND_FACTOR }); }
      else if (family === "EC") add(1.35, 1.05, { [p]: sign * WIND_FACTOR });
      else add(0.8 * 1.4, 0.8 * 1.6, { [p]: sign * WIND_FACTOR });
    }
  }
  return out;
}

/** what the combinations find in each beam of some storeys */
type BeamForces = Map<string, { pos: number; neg: number; v: number; lat: number; parts: Map<number, number> }>;
/** …kept with the analysis they are of: the same analysis is compared with the design before its bars are raised and after */
const beamForces = new WeakMap<ModelResults, Map<string, BeamForces>>();

export function compareWithDesign(res: ModelResults, design: DesignResult): ModelComparison {
  const { model } = res;
  const envs = model.combos.map((c) => res.combine(c.factors));
  // The beams of a building held by its frames alone also carry the earthquake's and the wind's moments. With shear
  // walls the walls take them, and the walls are not in this model: its frames would be given all of it, so then the
  // beams stay on the gravity combinations (and the note says so).
  // With the walls in it (`walled`) they are in the envelope again.
  const lateral = lateralCombos(design, model.walled);
  let beamEnvs: { ends: Ends3[] }[] | null = null;
  const worstLive = livePatternForces(res), known = beamForces.get(res) ?? new Map<string, BeamForces>(), combos = JSON.stringify(lateral);
  beamForces.set(res, known);
  // columns: axial force at the foot of the lowest storey
  const firstStorey = 0;
  const colDesign = new Map(design.columns.map((c) => [c.id, c]));
  const columns: ForceCheck[] = [];
  model.members.forEach((m, k) => {
    if (m.kind !== "column" || m.storey !== firstStorey) return;
    const d = colDesign.get(m.ref);
    if (!d) return;
    const N = Math.max(...envs.map((e) => e.ends[k].i[0]));
    columns.push({ id: m.ref, type: d.type, design: Math.round(d.pu), model: Math.round(N), ratio: ratio(d.pu, N) });
  });
  // beams of the lowest typical floor (or the only floor) and the roof
  const beamChecks = (si: number[], list: { id: string; type: string; mPos: number; mNeg: number; vu: number }[], of: string) => {
    const pos: ForceCheck[] = [], neg: ForceCheck[] = [], shear: ForceCheck[] = [];
    const by = new Map(list.map((b) => [b.id, b]));
    const key = si.join() + combos, had = known.get(key), agg: BeamForces = had ?? new Map();
    const all = had ? [] : (beamEnvs ??= [...envs, ...lateral.map((c) => res.combine(c))]);
    if (!had) model.members.forEach((m, k) => {
      if (m.kind !== "beam" || !si.includes(m.storey)) return;
      const a = agg.get(m.ref) ?? { pos: 0, neg: 0, v: 0, lat: 0, parts: new Map<number, number>() };
      a.parts.set(m.storey, (a.parts.get(m.storey) ?? 0) + 1);
      all.forEach((e, q) => {
        a.pos = Math.max(a.pos, maxSaggingZ(e.ends[k]));
        const h = hoggingZ(e.ends[k]);
        a.neg = Math.max(a.neg, h.i, h.j);
        const v = Math.max(Math.abs(e.ends[k].i[1]), Math.abs(e.ends[k].j[1]));
        a.v = Math.max(a.v, v);
        if (q >= envs.length) a.lat = Math.max(a.lat, v); // (the combinations with the earthquake or the wind come after the gravity ones)
      });
      // and with the live load on the bays that make each of them largest
      const w = worstLive?.(k);
      if (w) { a.pos = Math.max(a.pos, w.pos); a.neg = Math.max(a.neg, w.neg); a.v = Math.max(a.v, w.v); }
      agg.set(m.ref, a);
    });
    known.set(key, agg);
    for (const [id, a] of agg) {
      const d = by.get(id);
      if (!d) continue;
      const tag = si.length > 1 ? "F*" : model.storeys[si[0]].name;
      pos.push({ id: `${id} ${tag}`, type: d.type, design: r2(d.mPos), model: r2(a.pos), ratio: ratio(d.mPos, a.pos) });
      if (a.neg > 1) neg.push({ id: `${id} ${tag}`, type: d.type, design: r2(d.mNeg), model: r2(a.neg), ratio: ratio(d.mNeg, a.neg) });
      if (a.v > 1) shear.push({ id: `${id} ${tag}`, type: d.type, design: r2(d.vu), model: r2(a.v), ratio: ratio(d.vu, a.v), of, ...(a.lat > 0 ? { lateral: r2(a.lat) } : {}), ...([...a.parts.values()].some((n) => n > 1) ? { split: true } : {}) });
    }
    return { pos, neg, shear };
  };
  const typ = model.storeys.map((s, i) => (s.kind === "typical" ? i : -1)).filter((i) => i >= 0);
  const roofIdx = model.storeys.length - 1;
  const hasOther = model.storeys.some((s) => s.kind === "other");
  // the roof's own beams are in the model, on whatever plan it is built (a design saved before that: only on the design floor's)
  const ownRoof = model.storeys[roofIdx].floor === undefined || !!design.roof?.layout;
  const none = { pos: [] as ForceCheck[], neg: [] as ForceCheck[], shear: [] as ForceCheck[] };
  const t = typ.length ? beamChecks(typ, design.beams, "F") : hasOther ? none : beamChecks([roofIdx], design.beams, "F");
  const r = (typ.length || hasOther) && design.roof && ownRoof ? beamChecks([roofIdx], design.roof.beams, "R") : none;
  // each different floor against its own beams (tag O1, O2 …: never mixed with the design floor's beams)
  const o = (design.otherFloors ?? []).map((f, k) => {
    const si = model.storeys.map((st, i) => (st.kind === "other" && st.floor === k ? i : -1)).filter((i) => i >= 0);
    const c = si.length ? beamChecks(si, f.beams, `O${k + 1}`) : none;
    const tag = (x: ForceCheck): ForceCheck => ({ ...x, id: `${x.id.split(" ")[0]} O${k + 1}` });
    return { pos: c.pos.map(tag), neg: c.neg.map(tag), shear: c.shear.map(tag) };
  });
  // the ground floor's slab over a basement, against its own beams (tag GF)
  const gi = model.storeys.findIndex((q) => q.kind === "ground");
  const g = gi >= 0 && design.basement ? beamChecks([gi], design.basement.beams, "GF") : none;
  // drift: storey by storey at the masters
  const drift = { x: 0, y: 0 };
  model.diaphragms.forEach((_, si) => { drift.x = Math.max(drift.x, storeySway(res, "X", si)); drift.y = Math.max(drift.y, storeySway(res, "Y", si)); });
  // equilibrium of the gravity patterns
  const applied = (["DEAD", "SDL", "LIVE"] as Pattern[]).reduce((s, p) => {
    let tot = 0;
    model.loads[p].strips.forEach((ss) => ss.forEach((q) => (tot += ((q.wa + q.wb) / 2) * (q.b - q.a))));
    model.loads[p].nodal.forEach((v) => (tot -= v[2]));
    return s + tot;
  }, 0);
  const reacted = (["DEAD", "SDL", "LIVE"] as Pattern[]).reduce((s, p) => s + res.byPattern[p].reactions.reduce((a, v) => a + v[2], 0), 0);
  return {
    columns,
    beamsPos: [...t.pos, ...r.pos, ...o.flatMap((x) => x.pos), ...g.pos],
    beamsNeg: [...t.neg, ...r.neg, ...o.flatMap((x) => x.neg), ...g.neg],
    beamsShear: [...t.shear, ...r.shear, ...o.flatMap((x) => x.shear), ...g.shear],
    lateralInBeams: lateral.length > 0,
    drift: { x: Math.round(drift.x * 1e5) / 1e5, y: Math.round(drift.y * 1e5) / 1e5 },
    equilibrium: applied > 0 ? Math.round((reacted / applied) * 10000) / 10000 : 1,
    dof: model.nodes.length * 6,
    notes: model.notes,
  };
}

/** a short summary: how many members the design has more than 5 % below the 3-D analysis */
export function comparisonSummary(c: ModelComparison) {
  const s = (l: ForceCheck[]) => ({
    count: l.length,
    under: l.filter((x) => x.ratio < 0.95).length,
    min: l.length ? Math.min(...l.map((x) => x.ratio)) : 1,
    mean: l.length ? Math.round((l.reduce((a, x) => a + x.ratio, 0) / l.length) * 1000) / 1000 : 1,
  });
  return { columns: s(c.columns), beamsPos: s(c.beamsPos), beamsNeg: s(c.beamsNeg), beamsShear: s(c.beamsShear) };
}

// ------------------------------------------------------------------ the 3-D check of a design

export interface Model3dCheck {
  dof: number;
  equilibrium: number;
  /** before the reinforcement was raised */
  before: ReturnType<typeof comparisonSummary>;
  /** after: every ratio ≥ 0.95 unless a section cannot take it */
  after: ReturnType<typeof comparisonSummary>;
  upgraded: { beams: string[]; columns: string[] };
  /** members the 3-D forces need a bigger section for (the engineer resizes them) */
  failed: string[];
  /** hidden beam types that became dropped beams (too heavy for a practical width) */
  dropped: string[];
  drift: { x: number; y: number };
  /** the members furthest from the 3-D analysis before the upgrade */
  worst: ForceCheck[];
  /** equilibrium of every load pattern and every storey, and the second-order (P-Δ) check (stability.ts) */
  stability?: import("./stability").StabilityReport;
  /** member by member, the final design against the 3-D analysis */
  comparison: ModelComparison;
  /** what the analysis finds in each transfer beam, by the column it carries */
  transfers?: Map<string, import("./transferBeams").TransferForces>;
  /** slabs' load that reached no beam of the model */
  unplaced?: BuildingModel["unplaced"];
  notes: string[];
}

/**
 * Run the whole building in 3-D and make the design at least as strong as the
 * analysis says (within 5 %): beam and column steel raised by type, the way an
 * engineer updates his design after checking it in ETABS.
 */
/** the widest hidden beam the check will make before it drops the beam below the slab, mm (the design's own limit) */
const HIDDEN_MAX_WIDTH = 2000;
/**
 * What a member is raised to for a force of the comparison. The comparison's numbers are rounded to 0.01: of a moment
 * near nothing (0.075 → 0.07) that is 7 % less than the analysis found, and the beam stayed "short" of it for ever (P-188).
 */
export const noLessThan = (rounded: number): number => (rounded < 1 ? rounded + 0.005 : rounded);
/** the longest column side the check will make, mm */
const COLUMN_MAX_LONG = 1200;
/** and the widest short side, mm */
const COLUMN_MAX_SHORT = 600;

export function check3d(layout: Layout, design: DesignResult, inputs: DesignInputs, helpers: Check3dHelpers): { design: DesignResult; check: Model3dCheck; results: ModelResults } | null {
  return withCode(inputs.profile, () => {
    const short = (x: ForceCheck) => x.ratio < 0.95;
    const upBeams: string[] = [], upCols: string[] = [], dropped: string[] = [];
    let failed: string[] = []; // beam types (reset each pass: a resized beam may fit)
    const failedCols = new Set<string>(); // column types (kept until a pass makes them fit)
    const firstBars = new Map(design.columns.map((k) => [k.id, k.bars.area])); // the 2-D design's steel: never less
    const toSteel = BEAM_COVER + 8 + 10;
    /** the stirrups of a section for its shear; null: the section is too small for it */
    const stirrupsFor = (v: number, w: number, h: number) => {
      const qu = (v * 1000) / (w * shearDepth(h));
      return qu > shearQmax(inputs.fcu) ? null : beamStirrups(qu, w, shearDepth(h), inputs.fcu);
    };
    const fitsFor = (nd: { pos: number; neg: number; v: number }) => (w: number, h: number) =>
      [nd.pos, nd.neg].every((m) => m <= 0 || helpers.flexureSteel(m, w, h - toSteel, inputs.fcu, inputs.fy) !== null) && (nd.v <= 0 || stirrupsFor(nd.v, w, h) !== null);
    /**
     * The section an engineer would move to when the 3-D moments do not fit:
     * a hidden beam gets wider up to 2 m (the design's own limit), then becomes a dropped
     * beam; a dropped beam gets deeper as far as its storey allows (a door under it, and never past 1.0 m), then
     * wider to 0.6 m, then deeper to 1.2 m. (It went to 1.0 m whatever the storey: 2.20 m were left under the slab-to-slab
     * 3.20 of a real house, before its finishes — P-245.)
     */
    const resize = (b: DesignResult["beams"][number], fits: (w: number, h: number) => boolean, most: number) => {
      let bw = b.b, bh = b.h, hidden = !!b.hidden;
      if (fits(bw, bh)) return { bw, bh, hidden };
      if (hidden) {
        while (bw < HIDDEN_MAX_WIDTH && !fits(bw, bh)) bw += 50;
        if (fits(bw, bh)) return { bw, bh, hidden };
        hidden = false;
        bw = 300;
        bh = Math.max(500, bh);
      }
      while (!fits(bw, bh)) {
        if (bh < most) bh += 50;
        else if (bw < 600) bw += 50;
        else if (bh < 1200) bh += 50;
        else break;
      }
      return { bw, bh, hidden };
    };

    /** one pass: analyse the design as it stands, raise whatever the analysis needs */
    const pass = (cur: DesignResult, model: BuildingModel, cmp: ModelComparison) => {
      failed = [];
      let resized = false;
      // Each beam is raised for its OWN forces, then the beams are grouped into types again. Raised by type —
      // every beam of a type to the worst of them — one short stiff beam between two close columns, which draws
      // the earthquake's moment, made 88 beams of a mosque 25×90 where 25×60 carried all but a few (measured
      // against the office's own design of that mosque: 16 beam ends of 186 over 300 kN·m, the median 124).
      const raiseBeams = (beams: DesignResult["beams"], tagOk: (id: string) => boolean, storeyUnder: number, prefix = "") => {
        const need = new Map<string, { pos: number; neg: number; v: number }>(); // per beam
        const known = new Set(beams.map((b) => b.id));
        for (const [list, key] of [[cmp.beamsPos, "pos"], [cmp.beamsNeg, "neg"], [cmp.beamsShear, "v"]] as const)
          for (const x of list) {
            const [id] = x.id.split(" ");
            if (!tagOk(x.id) || !short(x) || !known.has(id)) continue;
            const o = need.get(id) ?? { pos: 0, neg: 0, v: 0 };
            o[key] = Math.max(o[key], noLessThan(x.model));
            need.set(id, o);
          }
        if (!need.size) return beams;
        const raised = new Set<string>(), unfit = new Set<string>(), nowDropped = new Set<string>();
        const out = beams.map((b) => {
          const nd = need.get(b.id);
          if (!nd) return { ...b };
          const { bw, bh, hidden } = resize(b, fitsFor(nd), Math.min(1000, beamDepthLimit(storeyUnder)));
          const d = bh - toSteel;
          let { bottom, top } = b;
          const notes = [...b.notes];
          if (bw !== b.b || bh !== b.h) {
            resized = true;
            if (!notes.includes("3d-resized")) notes.push("3d-resized");
          }
          if (b.hidden && !hidden) {
            if (!notes.includes("3d-dropped")) notes.push("3d-dropped");
            nowDropped.add(b.id);
          }
          let fits = true;
          // what stopped it, where no section carries the analysis' forces: written down, so that the record says it (P-325)
          let by: "bending" | "shear" | null = null;
          for (const [m, which] of [[nd.pos, "bottom"], [nd.neg, "top"]] as const) {
            if (m <= 0) continue;
            const as = helpers.flexureSteel(m, bw, d, inputs.fcu, inputs.fy);
            if (as === null) {
              fits = false;
              by = "bending";
              continue;
            }
            const cur2 = which === "bottom" ? bottom : top;
            if (as > cur2.area) {
              const bars = helpers.beamBars(as, bw);
              if (which === "bottom") bottom = bars;
              else top = bars;
            }
          }
          // the stirrups for the larger shear (and for a new section, whatever the shear)
          let { stirrups } = b;
          const vu = Math.max(b.vu, nd.v);
          if (vu > b.vu || bw !== b.b || bh !== b.h) {
            const st = stirrupsFor(vu, bw, bh);
            if (st === null) { fits = false; by ??= "shear"; }
            else stirrups = bw === b.b && bh === b.h ? mostStirrups([b.stirrups, st]) : st;
          }
          if (!fits) unfit.add(b.id);
          if (!notes.includes("3d")) notes.push("3d");
          raised.add(b.id);
          return { ...b, b: bw, h: bh, hidden, bottom, top, stirrups, vu, mPos: Math.max(b.mPos, nd.pos), mNeg: Math.max(b.mNeg, nd.neg), notes, ok: b.ok && fits, ...(!fits && by ? { failed: { by, b: bw, h: bh, mu: Math.max(b.mPos, nd.pos, b.mNeg, nd.neg), vu } } : {}) };
        });
        // types again, the way the design made them: the dropped beams first, then the beams hidden in the slab
        const down = out.filter((b) => !b.hidden), inside = out.filter((b) => b.hidden);
        helpers.standardizeBeams(down, 12, 1);
        if (inside.length) helpers.standardizeBeams(inside, 8, new Set(down.map((b) => b.type)).size + 1);
        for (const b of out) {
          const name = prefix + b.type;
          if (raised.has(b.id) && !upBeams.includes(name)) upBeams.push(name);
          if (unfit.has(b.id) && !failed.includes(name)) failed.push(name);
          if (nowDropped.has(b.id) && !dropped.includes(name)) dropped.push(name);
        }
        return out;
      };
      const roofTag = model.storeys[model.storeys.length - 1].name;
      const hasTyp = model.storeys.some((s) => s.kind === "typical");
      const isOther = (id: string) => / (O\d+|GF)$/.test(id);
      // The roof's beams are raised from the roof storey whenever the roof has its own design. (With no typical storey
      // and no roof design — a one-storey building — the design's beams ARE the roof's. A building whose only floor
      // under the roof is a different one — a mosque: gallery, then roof — has a roof design and no typical storey:
      // its roof beams were left as designed, 24 comparisons short of the 3-D analysis, one at 23 %.)
      const ownRoof = !!cur.roof;
      const lowest = (is: (s: ModelStorey) => boolean) => { const h = model.storeys.filter(is).map((s) => s.height * 1000); return h.length ? Math.round(Math.min(...h)) : inputs.floorHeight; };
      const beams = raiseBeams(cur.beams, (id) => !isOther(id) && (hasTyp || ownRoof ? !id.endsWith(" " + roofTag) : true), lowest((s) => (hasTyp ? s.kind === "typical" : s.kind === "roof")));
      const roof = cur.roof ? { ...cur.roof, beams: raiseBeams(cur.roof.beams, (id) => id.endsWith(" " + roofTag), lowest((s) => s.kind === "roof")) } : cur.roof;
      // each different floor's beams from its own storeys of the 3-D model
      const otherFloors = cur.otherFloors?.map((f, k) => ({ ...f, beams: raiseBeams(f.beams, (id) => id.endsWith(` O${k + 1}`), lowest((s) => s.kind === "other" && s.floor === k), `F${k + 1}-`) }));
      const basement = cur.basement ? { ...cur.basement, beams: raiseBeams(cur.basement.beams, (id) => id.endsWith(" GF"), lowest((s) => s.kind === "ground"), "BS-") } : cur.basement;
      // columns: the axial load of the 3-D analysis at the foot, by type
      const colNeed = new Map<string, number>();
      const typeOfCol = new Map(cur.columns.map((k) => [k.id, k.type]));
      const factor = new Map<string, number>();
      for (const x of cmp.columns)
        if (short(x)) {
          const t = typeOfCol.get(x.id)!;
          colNeed.set(t, Math.max(colNeed.get(t) ?? 0, x.model));
          factor.set(x.id, x.model / Math.max(1, x.design));
        }
      // a column type the 3-D load needs more than 4 % steel for gets a longer section
      // (the short side stays: it is the wall thickness), as an engineer would size it
      const steelFor = (need: number, b: number, t: number) => Math.max(0, helpers.columnAxialSteel(need, inputs.fcu, inputs.fy, b * t));
      const longer = new Map<string, { t: number; b: number }>();
      for (const [type, need] of colNeed) {
        const k = cur.columns.find((q) => q.type === type)!;
        let t = Math.max(k.b, k.t);
        let b = Math.min(k.b, k.t);
        // to 3 % (the usual practice): the bar count rounds up without passing the 4 % limit;
        // the long side first (the short side is the wall), then wider (a heavy column of a tall building)
        while (steelFor(need, b, t) > 0.03 * b * t) {
          if (t < COLUMN_MAX_LONG) t += 50;
          else if (b < COLUMN_MAX_SHORT) b += 50;
          else break;
        }
        if (t !== Math.max(k.b, k.t) || b !== Math.min(k.b, k.t)) longer.set(type, { t, b });
      }
      const columns = cur.columns.map((k) => {
        const need = colNeed.get(k.type);
        const f = factor.get(k.id) ?? 1;
        if (!need) return k;
        const notes = k.notes.includes("3d") ? [...k.notes] : [...k.notes, "3d"];
        if (!upCols.includes(k.type)) upCols.push(k.type);
        // the long side is whichever of b, t was longer
        const tl = longer.get(k.type);
        const [cb, ct] = tl === undefined ? [k.b, k.t] : k.t >= k.b ? [tl.b, tl.t] : [tl.t, tl.b];
        if (tl !== undefined) {
          resized = true;
          if (!notes.includes("3d-resized")) notes.push("3d-resized");
        }
        const as = steelFor(need, cb, ct);
        let bars = k.bars;
        let ok = k.ok;
        if (as > 0.04 * cb * ct) {
          ok = false;
          failedCols.add(k.type);
        } else {
          // fits now: a failure the 3-D check itself had set is cleared, a 2-D one stays
          if (failedCols.has(k.type)) ok = true;
          failedCols.delete(k.type);
          if (tl !== undefined) bars = helpers.columnBars(Math.max(as, firstBars.get(k.id) ?? 0), cb, ct); // a new section: from the 2-D steel up
          else if (as > k.bars.area) bars = helpers.columnBars(as, cb, ct);
        }
        return { ...k, b: cb, t: ct, bars, ok, notes, pu: Math.max(k.pu, f * k.pu), perFloor: k.perFloor ? k.perFloor * Math.max(1, f) : k.perFloor };
      });
      // one reinforcement per column type
      const heaviest = new Map<string, (typeof columns)[number]["bars"]>();
      for (const k of columns) if (!heaviest.has(k.type) || heaviest.get(k.type)!.area < k.bars.area) heaviest.set(k.type, k.bars);
      for (const k of columns) k.bars = heaviest.get(k.type) ?? k.bars;
      return { next: { ...cur, beams, columns, ...(roof ? { roof } : {}), ...(otherFloors ? { otherFloors } : {}), ...(basement ? { basement } : {}) } as DesignResult, resized };
    };

    let model: BuildingModel, cmp: ModelComparison, res: ModelResults;
    try {
      model = buildModel(layout, design, inputs);
      res = analyzeModel(model);
      cmp = compareWithDesign(res, design);
    } catch {
      return null; // an unstable model: the 2-D design stands, the check says so
    }
    const first = cmp;
    let cur = design;
    // a bigger section attracts more moment: analyse again with the new sections (as in ETABS), three passes, and up to
    // ten while a member is still short of the analysis (P-174)
    const stillShort = (c: ModelComparison) => [...c.columns, ...c.beamsPos, ...c.beamsNeg, ...c.beamsShear].some(short);
    for (let k = 0; k < 3 || (k < 10 && stillShort(cmp)); k++) {
      const { next, resized } = pass(cur, model, cmp);
      cur = next;
      if (!resized) break;
      model = buildModel(layout, cur, inputs);
      res = analyzeModel(model);
      cmp = compareWithDesign(res, cur);
    }
    // the final design against the analysis of its own sections
    // (the model as it stands was analysed already: bars raised without a new section do not change it —
    // analysing it once more was a fifth of the design's time on a large building)
    const finalRes = res;
    const afterCmp = compareWithDesign(finalRes, cur);
    // every pattern and every storey in equilibrium, and the storeys stable under their own weight (P-Δ)
    const stability = checkStability(finalRes, cur.lateral, family, family === "ACI" ? 1 : family === "EC" ? EC8.LIVE_MASS : ECP201.liveMass[inputs.buildingType]);
    const worst = [...first.columns, ...first.beamsPos, ...first.beamsNeg, ...first.beamsShear].sort((a, b) => a.ratio - b.ratio).slice(0, 8);
    // the load each column brings to its foundation: never less than the 3-D analysis found at its foot
    const foot = new Map(afterCmp.columns.map((x) => [x.id, x.model]));
    // and what the earthquake adds to it or takes off it (the concrete walls are in the model with the frames)
    const quakeN = new Map<string, number>(), quakeSigned = new Map<string, { x: [number, number]; y: [number, number] }>();
    if (cur.lateral && (!cur.lateral.walls.length || model.walled) && cur.lateral.baseShearSeismic > 0) {
      const so = quakeUp(cur.lateral);
      model.members.forEach((m, k) => {
        if (m.kind !== "column" || m.storey !== 0) return;
        const N = (p: Pattern) => Math.abs(finalRes.byPattern[p].ends[k].i[0]);
        quakeN.set(m.ref, Math.round(Math.max(so.x * (N("EQX") + N("TQX")), so.y * (N("EQY") + N("TQY")))));
        // (the same with their signs, the force's own and its twist's, for a footing that several columns share: AN-09)
        const S = (p: Pattern, k2: number) => k2 * finalRes.byPattern[p].ends[k].i[0];
        quakeSigned.set(m.ref, { x: [S("EQX", so.x), S("TQX", so.x)], y: [S("EQY", so.y), S("TQY", so.y)] });
      });
    }
    // the transfer beams' own forces, and what their ends give the columns that hold them (under and over the beam)
    const inBeam = new Map<string, import("./transferBeams").TransferForces>();
    const held = new Map<string, NonNullable<DesignResult["columns"][number]["transferM"]>>();
    const tbs = (cur.transfers ?? []).filter((q) => q.ok && q.below > 0);
    if (tbs.length) {
      const grav = model.combos.map((c) => finalRes.combine(c.factors)), all = [...grav, ...lateralCombos(cur, model.walled).map((c) => finalRes.combine(c))];
      const base = inputs.basement ? 1 : 0;
      for (const tb of tbs) {
        const f = { pos: 0, neg: 0, v: 0 }, si = tb.below - 1 + base;
        model.members.forEach((m, k) => {
          if (m.ref === tb.id) for (const e of all) {
            const h = hoggingZ(e.ends[k]);
            f.pos = Math.max(f.pos, maxSaggingZ(e.ends[k])); f.neg = Math.max(f.neg, h.i, h.j); f.v = Math.max(f.v, Math.abs(e.ends[k].i[1]), Math.abs(e.ends[k].j[1]));
          }
          if (m.kind !== "column" || !tb.supports.includes(m.ref) || (m.storey !== si && m.storey !== si + 1)) return;
          const o = held.get(m.ref) ?? { n: 0, strong: 0, weak: 0, upTo: 0 };
          for (const e of grav) {
            // local y is the side b (dx), local z the side h (dy): Mz bends it along b, My along h
            const alongB = Math.max(Math.abs(e.ends[k].i[5]), Math.abs(e.ends[k].j[5])), alongH = Math.max(Math.abs(e.ends[k].i[4]), Math.abs(e.ends[k].j[4]));
            const [strong, weak] = m.b >= m.h ? [alongB, alongH] : [alongH, alongB];
            o.n = Math.max(o.n, e.ends[k].i[0]); o.strong = Math.max(o.strong, strong); o.weak = Math.max(o.weak, weak);
          }
          o.upTo = Math.max(o.upTo, tb.below + 1);
          held.set(m.ref, o);
        });
        inBeam.set(tb.column, { pos: Math.ceil(f.pos), neg: Math.ceil(f.neg), v: Math.ceil(f.v) });
      }
    }
    cur = { ...cur, weight: standingWeight(model, layout, cur), columns: cur.columns.map((k) => ({ ...k, ...(held.has(k.id) ? { transferM: held.get(k.id)! } : {}), axial: Math.max(k.axial ?? k.pu / 1.1, foot.get(k.id) ?? 0), ...(quakeN.has(k.id) ? { quakeN: quakeN.get(k.id)!, quakeSigned: quakeSigned.get(k.id)! } : {}) })) };
    return {
      results: finalRes,
      design: cur,
      check: {
        dof: first.dof,
        equilibrium: afterCmp.equilibrium,
        before: comparisonSummary(first),
        after: comparisonSummary(afterCmp),
        upgraded: { beams: upBeams, columns: upCols },
        failed: [...failed, ...failedCols],
        dropped,
        drift: afterCmp.drift,
        worst,
        stability,
        comparison: afterCmp,
        ...(inBeam.size ? { transfers: inBeam } : {}),
        ...(finalRes.model.unplaced ? { unplaced: finalRes.model.unplaced } : {}),
        notes: afterCmp.notes,
      },
    };
  });
}

/** design helpers passed in (design.ts imports this file: no circular call at load) */
export interface Check3dHelpers {
  flexureSteel: (mu: number, b: number, d: number, fcu: number, fy: number) => number | null;
  beamBars: (as: number, b: number) => DesignResult["beams"][number]["bottom"];
  /** groups beams into types by section, each type taking the most steel of its members (design.ts) */
  standardizeBeams: (beams: DesignResult["beams"], maxTypes?: number, firstNumber?: number) => void;
  columnBars: (as: number, b: number, t: number) => DesignResult["columns"][number]["bars"];
  columnAxialSteel: (pu: number, fcu: number, fy: number, ac: number) => number;
}
