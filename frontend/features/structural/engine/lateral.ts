// Lateral loads (earthquake + wind) to the code of the project (ECP 201,
// SBC 301 / ASCE 7, or EN 1998-1 / EN 1991-1-4), and a
// preliminary design of reinforced-concrete shear walls (ECP 203).
//
// Scope — what a preliminary tool can honestly do:
//  • equivalent static (lateral force) method only, with the code's limits on
//    when it is allowed; outside them the result says "needs dynamic analysis";
//  • core walls around elevator shafts and the column–beam frames share the
//    lateral load by stiffness (frames take at least 25 %); the walls are
//    designed, the column moments are reported for the engineer;
//  • overall drift and torsion (eccentricity of the walls) are checked
//    approximately.
// Every code coefficient is in the ECP201 table below so it can be checked
// line by line against the printed code.
import { carriedWall } from "./beamWall";
import { standsApart } from "./floorDesign";
import { blocksWeight } from "./hourdi";
import { slabLevels, storeyHeights } from "./storeys";
import { columnLevels, sectionInStorey } from "./levels";
import { balconiesWeight, coreWeight, slopedBeamsWeight, websConcrete } from "./seismicWeight";
import { designSlopedBeams } from "./slopedBeams";
import { irregularities, storeyStiffness } from "./regularity";
import type { DesignInputs, DesignResult, Layout, Pt } from "./types";

import { floorSequence } from "./floorDesign";
import { CONCRETE_UNIT, WIND_FACTOR, fyd, stirrupFyd, shearQcuCracked, shearQmax, stressBlock, concreteE, family } from "./codes/active";
import * as SBC from "./codes/sbc301";
import * as EC8 from "./codes/en1998";
import { ECP201, designSpectrum, windExposure, type SeismicZone, type SoilClass, type WindTerrain } from "./codes/ecp201";
import { ACCIDENTAL_ECCENTRICITY, CRACKED, DRIFT_SHAPE, FRAME_MIN_SHARE, FRAME_RESTRAINT } from "./codes/assumptions";

export { ECP201, designSpectrum };
export type { SeismicZone, SoilClass };

export interface LateralOptions {
  /** a column of the building stands on a beam and does not reach the foundations (transferBeams.ts) */
  planted?: boolean;
  /** the least thickness tried for the walls of a shaft known by its opening alone, mm */
  wallThickness?: number;
  zone: SeismicZone;
  soil: SoilClass;
  /** basic wind speed, m/s (33 for most of Egypt; 3-s gust under SBC 301 / ASCE 7) */
  windSpeed: number;
  /** ECP 201 exposure zone (Table 7-3) */
  windTerrain?: WindTerrain;
  /** SBC 301 / ASCE 7: mapped SS, S1 (g) and site class */
  ss?: number;
  s1?: number;
  siteClass?: SBC.SiteClass;
  /** SDS, SD1 typed by the engineer: used instead of the tables */
  sds?: number;
  sd1?: number;
  /** EN 1998-1: reference ground acceleration agR (g) and ground type */
  agR?: number;
  groundType?: EC8.GroundType;
  /**
   * Second-order (P-Δ) factors 1/(1 − θ) on the seismic effects, each direction (stability.ts): the shears and
   * moments the columns and walls are designed for. Not on the drift, which θ itself was worked out from.
   */
  secondOrder?: { x: number; y: number };
  /** what stands on the roof beside its slab and moves with it — the stair room, the tanks, a dome — unfactored, kN (P-257) */
  onRoof?: number;
  /** the roof's pool, full, unfactored, kN: on the terrace, a storey below the last slab where that is the ceiling of rooms on the roof */
  pool?: number;
}

export interface StoreyForce {
  level: number; // 1 = first floor slab
  z: number; // m
  w: number; // kN
  fx: number; // seismic storey force, kN (same in both directions for the static method)
  wx: number; // wind force, X direction, kN
  wy: number; // wind force, Y direction, kN
}

export interface WallDesign {
  id: string; // W1, W2 …
  a: Pt;
  b: Pt;
  dir: "X" | "Y";
  length: number; // mm
  thickness: number; // mm
  /** share of the base shear in its direction */
  share: number;
  vu: number; // kN
  mu: number; // kN·m
  /** horizontal (web) bars, each face */
  web: string;
  /** concentrated bars at each end (boundary element) */
  ends: string;
  endLength: number; // mm
  ok: boolean;
  notes: string[];
}

/** Walls joined round their corners, designed as one section (wallSection.ts) */
export interface CoreDesign {
  legs: string[];
  /** the whole section's moments at the foundation, kN·m, along X and along Y */
  mx: number;
  my: number;
  /** the part of its strength used, 1 = all of it */
  use: number;
  ok: boolean;
}

/** what the earthquake's forces are multiplied by for strength, each way: the second order, and the redundancy factor */
export const quakeUp = (L: Partial<Pick<LateralResult, "secondOrder" | "sbc">>) => { const rho = L.sbc?.rho ?? 1; return { x: rho * Math.max(1, L.secondOrder?.x ?? 1), y: rho * Math.max(1, L.secondOrder?.y ?? 1) }; };

export interface LateralResult {
  /** the walls, the drift and the columns' moments are from the 3-D analysis with the walls in it (wallDesign.ts) */
  analysed?: boolean;
  cores?: CoreDesign[];
  /** what the code multiplies the elastic drift by */
  driftAmp?: number;
  zone: SeismicZone;
  soil: SoilClass;
  ag: number; // g
  importance: number;
  R: number;
  height: number; // m
  period: number; // s
  sd: number; // g
  weight: number; // kN, whole building
  baseShearSeismic: number; // kN
  baseShearWind: { x: number; y: number };
  governs: { x: "seismic" | "wind"; y: "seismic" | "wind" };
  storeys: StoreyForce[];
  /** SBC 301 / ASCE 7 only: design accelerations, category, system */
  sbc?: { sds: number; sd1: number; sdc: SBC.Sdc; system: string; Cd: number; cs: number; given: boolean; /** the redundancy factor on the earthquake's forces for strength (category D: 1.3, AN-08) */ rho?: number };
  /** EN 1998-1 only: ground, spectrum, ductility class */
  ec8?: { agR: number; ground: EC8.GroundType; S: number; TC: number; q: number; ductility: "DCL" | "DCM"; lambda: number; veryLow: boolean };
  walls: WallDesign[];
  drift: { x: number; y: number; limit: number; ok: boolean };
  /** part of the lateral stiffness (and so of the force) taken by the column–beam frames */
  frameShare: { x: number; y: number };
  /** largest column moment from frame action at the ground storey, kN·m (preliminary) */
  columnMoment: number;
  /** ground-storey moments per column about its strong and weak axis, kN·m */
  columnMoments: { id: string; strong: number; weak: number }[];
  /** by column, floor by floor from 1: the forces of the 3-D analysis that act together on it (columnSway.ts); absent: not analysed */
  columnCases?: Record<string, { n: number; strong: number; weak: number }[][]>;
  /** storey shear / base shear for floors 1…n (moments up the building scale with it) */
  shearRatio: number[];
  eccentricity: { x: number; y: number; ok: boolean }; // as a fraction of the plan size
  /**
   * The building's twist, carried by the frames (a building with no core walls): the centre of stiffness of the
   * columns (mm), and the column whose moment it raises most, with the factor. The moments above include it.
   */
  torsion?: { cr: Pt; cm: Pt; accidental: number; worst: { id: string; factor: number } };
  /** the second-order factors applied to the seismic shears and moments above (absent: none was needed) */
  secondOrder?: { x: number; y: number };
  /** the static method is outside its limits or the building is too tall / irregular */
  needsDynamic: boolean;
  reasons: string[];
  warnings: string[];
}

/** ECP 201: the design spectrum the building was given, at any period (the larger of the two where the site's is not said) */
export const ecpSpectrum = (L: Pick<LateralResult, "ag" | "importance" | "R" | "soil">, inputs: Pick<DesignInputs, "spectrum">) => (T: number): number =>
  Math.max(...(inputs.spectrum ? [inputs.spectrum] : ([1, 2] as const)).map((k) => designSpectrum(T, L.ag, L.importance, L.R, ECP201.spectrum[k][L.soil])));

/** Soil class from what the engineer told us about the ground. */
export function soilClassFor(source: DesignInputs["soilSource"]): SoilClass {
  if (source === "rock") return "A";
  if (source === "fill") return "D";
  return "C"; // sand / clay / report without class: medium dense — the usual case
}

function planExtent(layout: Layout) {
  const xs = layout.grid.x.map((g) => g.pos);
  const ys = layout.grid.y.map((g) => g.pos);
  let area = 0;
  let cx = 0, cy = 0;
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++)
      if (layout.inside[i]?.[j]) {
        const a = ((xs[i + 1] - xs[i]) / 1000) * ((ys[j + 1] - ys[j]) / 1000);
        area += a;
        cx += a * (xs[i] + xs[i + 1]) / 2;
        cy += a * (ys[j] + ys[j + 1]) / 2;
      }
  return {
    area, // m²
    centre: area ? { x: cx / area, y: cy / area } : { x: 0, y: 0 },
    lx: (Math.max(...xs) - Math.min(...xs)) / 1000,
    ly: (Math.max(...ys) - Math.min(...ys)) / 1000,
  };
}

const boxOf = (c: { min: Pt; max: Pt }) => ({ at: { x: (c.min.x + c.max.x) / 2, y: (c.min.y + c.max.y) / 2 }, w: c.max.x - c.min.x, h: c.max.y - c.min.y });

/** a shaft nearer than this to a slab is held by it: a wall's thickness and a little more, mm */
const TIED = 600;

/**
 * Does the floor hold this shaft? Its walls take the earthquake only if the slabs bring it to them. A box standing
 * clear of every slab — a minaret beside a mosque, a tower beyond a joint — is a structure of its own, and so is a
 * shaft with a minaret's stair in it.
 */
export function shaftTied(layout: Layout, o: { at: Pt; w: number; h: number }): boolean {
  const x0 = o.at.x - o.w / 2, x1 = o.at.x + o.w / 2, y0 = o.at.y - o.h / 2, y1 = o.at.y + o.h / 2;
  if ((layout.minarets ?? []).some((m) => m.c.x > x0 && m.c.x < x1 && m.c.y > y0 && m.c.y < y1)) return false;
  const near = (a: Pt, b: Pt) => a.x < x1 + TIED && b.x > x0 - TIED && a.y < y1 + TIED && b.y > y0 - TIED;
  return layout.slabs.some((s) => near(s.min, s.max));
}

/**
 * Core walls: the concrete walls drawn round the lifts and stairs, each leg with its own length and thickness; and where
 * only the shaft is known (not a light well), its four sides, `t` thick. Those the floor holds alone.
 */
export function coreWalls(layout: Layout, t: number): Omit<WallDesign, "share" | "vu" | "mu" | "web" | "ends" | "endLength" | "ok" | "notes">[] {
  const walls: Omit<WallDesign, "share" | "vu" | "mu" | "web" | "ends" | "endLength" | "ok" | "notes">[] = [];
  let n = 0;
  const cores = layout.cores ?? [];
  for (const c of cores) {
    if (!shaftTied(layout, boxOf(c))) continue;
    for (const l of c.legs) {
      const dir = Math.abs(l.b.x - l.a.x) >= Math.abs(l.b.y - l.a.y) ? "X" as const : "Y" as const, h = l.t / 2;
      const [a, b] = dir === "X" ? [{ x: l.a.x + h, y: l.a.y }, { x: l.b.x - h, y: l.b.y }] : [{ x: l.a.x, y: l.a.y + h }, { x: l.b.x, y: l.b.y - h }];
      walls.push({ id: `W${++n}`, a, b, dir, length: Math.round(Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y)), thickness: l.t });
    }
  }
  const drawn = (o: { at: Pt }) => cores.some((c) => o.at.x > c.min.x && o.at.x < c.max.x && o.at.y > c.min.y && o.at.y < c.max.y);
  for (const o of (layout.openings ?? []).filter((q) => q.kind !== "well" && !drawn(q) && shaftTied(layout, q))) {
    const x0 = o.at.x - o.w / 2 - t / 2, x1 = o.at.x + o.w / 2 + t / 2;
    const y0 = o.at.y - o.h / 2 - t / 2, y1 = o.at.y + o.h / 2 + t / 2;
    const push = (a: Pt, b: Pt, dir: "X" | "Y") =>
      walls.push({ id: `W${++n}`, a, b, dir, length: Math.round(Math.hypot(b.x - a.x, b.y - a.y) + t), thickness: t });
    push({ x: x0, y: y0 }, { x: x1, y: y0 }, "X");
    push({ x: x0, y: y1 }, { x: x1, y: y1 }, "X");
    push({ x: x0, y: y0 }, { x: x0, y: y1 }, "Y");
    push({ x: x1, y: y0 }, { x: x1, y: y1 }, "Y");
  }
  return walls;
}

export const barArea = (d: number) => (Math.PI * d * d) / 4;

/** Web steel for wall shear (ECP 203): qu = Vu/(0.8·L·t) against qcu and qu,max. */
export function wallWeb(vu: number, L: number, t: number, fcu: number, fy: number) {
  const qu = (vu * 1000) / (0.8 * L * t); // N/mm²
  const qcu = shearQcuCracked(fcu); // concrete's share when there is web steel
  const qmax = shearQmax(fcu);
  const minRatio = 0.0025;
  const need = Math.max(minRatio * t * 1000, qu > qcu ? ((qu - qcu) * t * 1000) / Math.min(fyd(fy), stirrupFyd(fy)) : 0); // mm² per metre, both faces
  const perFace = need / 2;
  for (const d of [10, 12, 16]) {
    const s = Math.floor(((barArea(d) * 1000) / perFace) / 25) * 25;
    if (s >= 100) return { ok: qu <= qmax, qu, label: `Φ${d}@${Math.min(s, 200)}`, };
  }
  return { ok: false, qu, label: "Φ16@100" };
}

/** Bars at each wall end from the tension of the overturning couple. */
export function wallEnds(mu: number, nu: number, L: number, t: number, fcu: number, fy: number) {
  const arm = 0.8 * L; // mm
  const T = (mu * 1e6) / arm - (nu * 1000) / 2; // N
  const C = (mu * 1e6) / arm + (nu * 1000) / 2;
  const endLength = Math.max(Math.round((0.15 * L) / 50) * 50, 2 * t, 400);
  const As = Math.max(T / fyd(fy), 0.01 * endLength * t); // ≥ 1 % of the end zone
  const crush = C <= stressBlock(fcu) * endLength * t + As * fyd(fy);
  for (const d of [12, 16, 18, 20, 22, 25]) {
    const n = Math.max(4, Math.ceil(As / barArea(d) / 2) * 2);
    if (n <= Math.max(4, Math.floor(endLength / 100) * 2)) return { ok: crush, label: `${n}Φ${d}`, endLength };
  }
  return { ok: false, label: "—", endLength };
}

export function designLateral(layout: Layout, design: DesignResult, inputs: DesignInputs, opts: LateralOptions): LateralResult {
  const warnings: string[] = [];
  const reasons: string[] = [];
  const aci = family === "ACI";
  const ec = family === "EC";
  const plan = planExtent(layout);
  const n = Math.max(1, inputs.floors);
  const h = inputs.floorHeight / 1000; // the typical storey: the walls' weight
  // every storey at its own height (storeys.ts): the floors' levels, the building's height, and the tallest
  // storey — the one that sways most and bends its columns most
  const hs = storeyHeights(inputs).map((v) => v / 1000);
  const zs = slabLevels(inputs);
  const H = zs[n - 1];
  const hTall = Math.max(...hs);

  // Seismic weight per floor: concrete of the floor (and its hollow blocks) + finishes + walls + part of the live load.
  const wallLoad = layout.beams
    .filter((b) => carriedWall(b))
    .reduce((s, b) => s + (b.length / 1000) * (carriedWall(b) / 1000) * Math.max(0, h - 0.5) * inputs.wallUnitWeight, 0);
  // …and the walls standing inside a panel, on no beam: they load the slab, and move with it all the same (P-138)
  const onSlabs = (l: Layout) => l.slabs.reduce((s, p) => s + (p.wallLoad ?? 0), 0);
  const wFloor =
    onSlabs(layout) +
    design.quantities.concrete * CONCRETE_UNIT +
    blocksWeight(design.slabs, design.beams) + // the hollow blocks move with the floor too
    plan.area * inputs.floorCover +
    wallLoad +
    (aci ? 0 : ec ? EC8.LIVE_MASS : ECP201.liveMass[inputs.buildingType]) * inputs.liveLoad * plan.area;
  // floors that differ from the design floor weigh what their own plan weighs
  const liveMass = aci ? 0 : ec ? EC8.LIVE_MASS : ECP201.liveMass[inputs.buildingType];
  const others = n > 1 ? design.otherFloors ?? [] : [];
  const weightOf = others.map((f) => {
    const a = f.slabs.reduce((q, p) => q + (p.area ?? (p.la / 1000) * (p.lb / 1000)), 0);
    const wallsF = f.beamWalls.reduce((q, w) => q + (w.len / 1000) * (w.t / 1000) * Math.max(0, h - 0.5) * inputs.wallUnitWeight, 0);
    return (f.quantities.concrete * CONCRETE_UNIT + blocksWeight(f.slabs, f.beams) + a * inputs.floorCover + wallsF + onSlabs(f.layout) + liveMass * inputs.liveLoad * a);
  });
  // slab by slab: a floor with its own plan its own weight; the roof the weight of the plan it is built on
  const seqW = floorSequence(n, others);
  // a storey under a slab taller than the typical one: half its extra columns' height moves with that slab
  const colArea = design.columns.reduce((q, c) => q + (c.b / 1000) * (c.t / 1000), 0);
  const taller = (i: number) => (Math.max(0, hs[i] - h) / 2) * colArea * CONCRETE_UNIT;
  const wSlab = Array.from({ length: n }, (_, i) => { const of = i === n - 1 ? design.roof?.floor ?? null : seqW[i] ?? null; return (of === null ? wFloor : weightOf[of]) + taller(i) + (i === n - 1 ? opts.onRoof ?? 0 : 0) - (i === n - 1 ? onSlabs(of === null ? layout : others[of].layout) / 2 : 0); }); // under the roof only the upper half of a storey's walls
  // …and what is not in those: the columns and beams as they are now, not as first designed; the balconies; the beams
  // under sloped walls; the concrete walls round the lifts and stairs; the pool, where it stands (P-312)
  const sections = columnLevels(layout, design, inputs);
  const slopedOf = design.slopedBeams ?? (layout.slopedWalls?.length || layout.freeBeams?.length ? designSlopedBeams(layout, design.slabThickness, inputs, layout.slopedWalls ?? [], layout.freeBeams ?? []) : []);
  const core = coreWeight(coreWalls(layout, Math.max(250, opts.wallThickness ?? 0)));
  const terrace = Math.max(0, n - 1 - (inputs.site?.rooms ? 1 : 0));
  for (let i = 0; i < n; i++) {
    const roof = i === n - 1, k = roof ? design.roof?.floor ?? null : seqW[i] ?? null, f = k === null ? null : others[k];
    const q = (f ?? design).quantities, here = f ? new Set(Object.values(f.ids)) : null, t = f?.slabThickness ?? design.slabThickness, lay = f?.layout ?? layout;
    const cols = design.columns.reduce((s, c) => { if (here && !here.has(c.id)) return s; const z = sectionInStorey(sections, c.type, i + 1) ?? c; return s + (z.b / 1000) * (z.t / 1000) * h; }, 0);
    wSlab[i] += (cols - (q.columns ?? cols)) * CONCRETE_UNIT;
    if (q.webs !== undefined) wSlab[i] += (websConcrete((f ?? design).slabs, (f ?? design).beams) - q.webs) * CONCRETE_UNIT;
    wSlab[i] += balconiesWeight(lay.cantilevers, t, inputs, liveMass, roof) + slopedBeamsWeight(f ? f.slopedBeams : slopedOf, t) + core * hs[i];
    if (i === terrace) wSlab[i] += opts.pool ?? 0;
  }
  const W = wSlab.reduce((s, w) => s + w, 0);

  // Period and design spectrum.
  const walls0 = coreWalls(layout, 250);
  const hasCore = walls0.length > 0;
  if ((layout.openings ?? []).some((q) => q.kind !== "well" && !shaftTied(layout, q))) warnings.push("shaft-apart");
  let T: number, ag: number, gI: number, R: number, sd: number, Fb: number;
  /** elastic drift → design drift, and the drift limit */
  let driftAmp = 1, driftLim = 0.02, kDist = 1;
  let sbc: LateralResult["sbc"];
  let ec8: LateralResult["ec8"];
  if (ec) {
    // EN 1998-1 lateral force method (4.3.3.2)
    const ground = opts.groundType ?? "C";
    const [S, , TC] = EC8.SPECTRUM[ground];
    gI = EC8.importanceOf(inputs.buildingType);
    const agR = opts.agR ?? 0;
    ag = gI * agR;
    const veryLow = ag * S <= 0.05;
    const beh = EC8.behaviour(ag * S, hasCore);
    R = beh.q;
    T = EC8.periodOf(H, hasCore);
    sd = veryLow ? 0 : EC8.designSpectrum(T, ag, ground, beh.q);
    const lambda = T <= 2 * TC && n > 2 ? 0.85 : 1.0;
    Fb = sd * W * lambda;
    driftAmp = beh.q * EC8.driftNu(inputs.buildingType);
    driftLim = EC8.DRIFT_LIMIT;
    ec8 = { agR, ground, S, TC, q: beh.q, ductility: beh.ductility, lambda, veryLow };
    if (veryLow) warnings.push("ec8-very-low");
    else if (beh.ductility === "DCM") warnings.push("ec8-dcm-detailing");
    if (!veryLow && T > Math.min(4 * TC, 2)) reasons.push("period");
    if (n > 10) reasons.push("height");
  } else if (aci) {
    // SBC 301 / ASCE 7 equivalent lateral force
    const given = opts.sds !== undefined && opts.sd1 !== undefined;
    const acc = given ? { sds: opts.sds!, sd1: opts.sd1! } : SBC.designAccelerations(opts.ss ?? 0, opts.s1 ?? 0, opts.siteClass ?? "D");
    const sdc = SBC.designCategory(acc.sds, acc.sd1, inputs.buildingType === "hospital");
    const sys = SBC.systemFactors(sdc, hasCore, inputs.profile === "SA");
    T = SBC.periodOf(H, hasCore);
    gI = SBC.importanceOf(inputs.buildingType);
    R = sys.R;
    const cs = SBC.responseCoefficient(acc.sds, acc.sd1, opts.s1 ?? 0, T, R, gI);
    ag = acc.sds;
    sd = cs;
    Fb = cs * W;
    driftAmp = sys.Cd / gI;
    driftLim = SBC.driftLimit(inputs.buildingType);
    kDist = SBC.distributionK(T);
    sbc = { sds: Math.round(acc.sds * 1000) / 1000, sd1: Math.round(acc.sd1 * 1000) / 1000, sdc, system: sys.name, Cd: sys.Cd, cs: Math.round(cs * 10000) / 10000, given, ...(SBC.redundancy(sdc) > 1 ? { rho: SBC.redundancy(sdc) } : {}) };
    if (sdc === "D") warnings.push("sbc-special-detailing");
    else if (sdc === "C") warnings.push("detailing-not-drawn"); // (P-229)
    // the equivalent lateral force procedure: regular buildings, T < 3.5 Ts
    if (acc.sds > 0 && T > 3.5 * (acc.sd1 / acc.sds)) reasons.push("period");
    if (n > 12) reasons.push("height");
  } else {
    T = (hasCore ? ECP201.Ct.walls : ECP201.Ct.frame) * Math.pow(H, 0.75);
    ag = ECP201.ag[String(opts.zone)];
    gI = ECP201.importance[inputs.buildingType];
    R = ECP201.R * ECP201.undetailed; // the details R = 5 counts on are not drawn (P-300)
    warnings.push("detailing-not-drawn"); // (P-229)
    // the spectrum of the site, where the engineer said which; else the larger of the two (ecp201.ts)
    const kinds: (1 | 2)[] = inputs.spectrum ? [inputs.spectrum] : [1, 2];
    sd = Math.max(...kinds.map((k) => designSpectrum(T, ag, gI, R, ECP201.spectrum[k][opts.soil])));
    const TC = Math.max(...kinds.map((k) => ECP201.spectrum[k][opts.soil][2]));
    const lambda = T <= 2 * TC && n > 2 ? 0.85 : 1.0;
    Fb = sd * W * lambda;
    // ECP 201: the design drift 0.7 R·de, reduced by ν for the frequent earthquake, within 0.005 of the storey
    driftAmp = ECP201.drift.displacement * R * ECP201.drift.nu;
    driftLim = ECP201.drift.limit;
    // Static method limits (regular buildings, T1 ≤ 4·TC and ≤ 2 s).
    if (T > Math.min(4 * TC, 2)) reasons.push("period");
    if (n > 10) reasons.push("height");
    // …of a regular building: in plan and in elevation (regularity.ts, AN-04)
    const floorOf = Array.from({ length: n }, (_, i) => { const k = i === n - 1 ? design.roof?.floor ?? null : seqW[i] ?? null; return k === null ? null : others[k]; });
    const frame = (way: "X" | "Y") => floorOf.map((f, i) => {
      const here = f ? new Set(Object.values(f.ids)) : null, lay = f?.layout ?? layout, size = new Map((f ?? design).beams.map((b) => [b.id, b]));
      const columns = design.columns.reduce((s, c) => {
        if (here && !here.has(c.id)) return s;
        const z = sectionInStorey(sections, c.type, i + 1) ?? c, lo = Math.min(z.b, z.t) / 1000, hi = Math.max(z.b, z.t) / 1000, strong = (lo * hi ** 3) / 12, weak = (hi * lo ** 3) / 12;
        const a = layout.columns.find((q) => q.id === c.id)?.arch;
        return s + (!a || a.round || Math.abs(a.w - a.h) < 1 ? (strong + weak) / 2 : a.w > a.h === (way === "X") ? strong : weak);
      }, 0);
      const beams = lay.beams.reduce((s, b) => { const d = size.get(b.id); return d && b.axis === way && b.length > 0 ? s + ((d.b / 1000) * (d.h / 1000) ** 3) / 12 / (b.length / 1000) : s; }, 0);
      return { columns, beams, height: hs[i] };
    });
    reasons.push(...irregularities({
      floors: floorOf.map((f) => f?.layout ?? layout), weights: wSlab, planted: !!opts.planted,
      ...(hasCore || design.system === "flat" ? {} : { stiffness: [storeyStiffness(frame("X"), inputs.fcu), storeyStiffness(frame("Y"), inputs.fcu)] }),
    }));
  }

  // Storey forces: Fi = Fb·zi·Wi / Σ zj·Wj ; wind per storey on the facade.
  const q = (0.5 * ECP201.wind.rho * opts.windSpeed * opts.windSpeed) / 1000; // kN/m²
  const sumZW = Array.from({ length: n }, (_, i) => Math.pow(zs[i], kDist) * wSlab[i]).reduce((a, b) => a + b, 0);
  const storeys: StoreyForce[] = Array.from({ length: n }, (_, i) => {
    const z = zs[i];
    const trib = i === n - 1 ? hs[i] / 2 : (hs[i] + hs[i + 1]) / 2; // half the storey below and half the one above
    const p = aci ? SBC.windPressure(z, opts.windSpeed) : ECP201.wind.Ce * windExposure(z, opts.windTerrain ?? "B") * q;
    // EN 1991-1-4: the reference height and the lack of correlation depend on the face the wind meets
    const px = ec ? EC8.windPressure(z, H, plan.ly, plan.lx, opts.windSpeed) : p;
    const py = ec ? EC8.windPressure(z, H, plan.lx, plan.ly, opts.windSpeed) : p;
    return { level: i + 1, z, w: wSlab[i], fx: Fb > 0 ? (Fb * Math.pow(z, kDist) * wSlab[i]) / sumZW : 0, wx: px * plan.ly * trib, wy: py * plan.lx * trib };
  });
  const windX = storeys.reduce((s, f) => s + f.wx, 0);
  const windY = storeys.reduce((s, f) => s + f.wy, 0);
  // Factored lateral loads: seismic 1.0·S (with 1.12D + αL); wind 0.8·1.6·W.
  // …the seismic ones multiplied by the second-order factor when the storeys' stability asks for it (the wind's are not)
  const pdX = Math.max(1, opts.secondOrder?.x ?? 1), pdY = Math.max(1, opts.secondOrder?.y ?? 1);
  // …and by the redundancy factor of the American family's category D (AN-08); the drift is without it
  const soX = pdX * (sbc?.rho ?? 1), soY = pdY * (sbc?.rho ?? 1);
  const vX = Math.max(soX * Fb, WIND_FACTOR * windX), vY = Math.max(soY * Fb, WIND_FACTOR * windY);
  const mX = Math.max(soX * storeys.reduce((s, f) => s + f.fx * f.z, 0), WIND_FACTOR * storeys.reduce((s, f) => s + f.wx * f.z, 0));
  const mY = Math.max(soY * storeys.reduce((s, f) => s + f.fx * f.z, 0), WIND_FACTOR * storeys.reduce((s, f) => s + f.wy * f.z, 0));

  // Frames: columns between floors restrained by the beams (shear-type storeys).
  const E = concreteE(inputs.fcu) * 1000; // kN/m²
  // (what really frames the columns: an "auto" building of solid slabs alone is a solid one, P-311)
  const beta = FRAME_RESTRAINT[inputs.flexible === undefined ? inputs.system ?? "solid" : inputs.flexible ? "auto" : "solid"];
  // Column stiffness in each direction. The architect's columns tell us which
  // way the long side runs; for the others we take the average of the two.
  const archOf = new Map(layout.columns.map((c) => [c.id, c.arch]));
  // one that stands clear of the building takes none of its earthquake
  const apart = new Set(layout.columns.filter((c) => [layout, ...(design.otherFloors ?? []).map((f) => f.layout)].every((l) => standsApart(l, c.at))).map((c) => c.id));
  if (apart.size && apart.size < design.columns.length) warnings.push(`column-apart:${[...apart].join("، ")}`);
  else apart.clear();
  const colI = design.columns.map((c) => {
    if (apart.has(c.id)) return { c, x: 0, y: 0, strongDir: null as "X" | "Y" | null };
    const lo = Math.min(c.b, c.t) / 1000, hi = Math.max(c.b, c.t) / 1000;
    const strong = (lo * hi * hi * hi) / 12, weak = (hi * lo * lo * lo) / 12;
    const a = archOf.get(c.id);
    if (!a || a.round || Math.abs(a.w - a.h) < 1) return { c, x: (strong + weak) / 2, y: (strong + weak) / 2, strongDir: null as "X" | "Y" | null };
    // long side along X → resists X-direction shear about its strong axis
    return a.w > a.h ? { c, x: strong, y: weak, strongDir: "X" as const } : { c, x: weak, y: strong, strongDir: "Y" as const };
  });
  const sumIc = { X: colI.reduce((s, k) => s + k.x, 0), Y: colI.reduce((s, k) => s + k.y, 0) };
  const kFrame = (dir: "X" | "Y") => (beta * 12 * E * CRACKED.column * sumIc[dir]) / Math.pow(hTall, 3); // kN/m per storey (the tallest: the softest)
  // top displacement of the frames alone under the storey forces
  const frameTop = (dir: "X" | "Y") => {
    const k = kFrame(dir);
    if (k <= 0) return Infinity;
    let d = 0, v = 0;
    for (let i = n - 1; i >= 0; i--) {
      v += storeys[i].fx;
      d += v / k;
    }
    return d; // m
  };
  const wallTop = (sumI: number) => (sumI > 0 ? (11 * Fb * Math.pow(H, 3)) / (60 * E * CRACKED.wall * sumI) : Infinity);
  /** combined system: walls and frames in parallel at the top; storey drift ≈ 1.5 × average */
  const driftOf = (dir: "X" | "Y", sumI: number) => {
    if (sumI <= 0) {
      // frames only: each storey's drift = storey shear / storey stiffness (exact for the model)
      const k = kFrame(dir);
      if (k <= 0) return { dr: Infinity, frame: 1 };
      let v = 0, worst = 0;
      for (let i = n - 1; i >= 0; i--) {
        v += storeys[i].fx;
        worst = Math.max(worst, v / k);
      }
      return { dr: (worst * driftAmp) / hTall, frame: 1 };
    }
    const kw = 1 / wallTop(sumI), kf = 1 / frameTop(dir);
    const top = 1 / (kw + kf);
    return { dr: (DRIFT_SHAPE * top * driftAmp) / H, frame: kf / (kw + kf) };
  };

  // Walls: start at 200 mm and thicken until shear, flexure and drift work.
  let walls: WallDesign[] = [];
  let drift = { x: 0, y: 0, limit: driftLim, ok: true };
  let frameShare = { x: 1, y: 1 };
  let ecc = { x: 0, y: 0, ok: true };
  if (!hasCore) {
    // a moment-frame system is a valid lateral system: it is designed (drift + column
    // moments) — the engineer is only told that no core walls were found
    if (n > 4) warnings.push("no-core");
    const dx = driftOf("X", 0), dy = driftOf("Y", 0);
    drift = { x: dx.dr, y: dy.dr, limit: driftLim, ok: dx.dr <= driftLim && dy.dr <= driftLim };
    if (!drift.ok) warnings.push("drift");
  } else {
    for (const t of [200, 250, 300, 350, 400].filter((q) => q >= Math.min(400, opts.wallThickness ?? 0))) {
      const base = coreWalls(layout, t);
      const I = (w: (typeof base)[number]) => (w.thickness / 1000) * Math.pow(w.length / 1000, 3) / 12; // m⁴, in plane
      const sumIx = base.filter((w) => w.dir === "X").reduce((s, w) => s + I(w), 0);
      const sumIy = base.filter((w) => w.dir === "Y").reduce((s, w) => s + I(w), 0);
      // Walls and frames share the load by stiffness; the frames are later
      // checked for at least 25 % of it (dual system).
      const dx = driftOf("X", sumIx), dy = driftOf("Y", sumIy);
      const wallPart = { X: 1 - dx.frame, Y: 1 - dy.frame };
      // gravity axial on each wall: its own weight over the height + a strip of slab 1.5 m wide
      walls = base.map((w) => {
        const sumI = w.dir === "X" ? sumIx : sumIy;
        const share = (I(w) / sumI) * wallPart[w.dir];
        const vu = share * (w.dir === "X" ? vX : vY);
        const mu = share * (w.dir === "X" ? mX : mY);
        const nu = 0.9 * n * ((w.length / 1000) * (w.thickness / 1000) * h * CONCRETE_UNIT + (w.length / 1000) * 1.5 * 5);
        const web = wallWeb(vu, w.length, w.thickness, inputs.fcu, inputs.fy);
        const ends = wallEnds(mu, nu, w.length, w.thickness, inputs.fcu, inputs.fy);
        const notes: string[] = [];
        if (!web.ok) notes.push("shear");
        if (!ends.ok) notes.push("flexure");
        return { ...w, share, vu: Math.round(vu), mu: Math.round(mu), web: web.label, ends: ends.label, endLength: ends.endLength, ok: web.ok && ends.ok, notes };
      });
      // Drift of walls + frames together; inelastic = elastic·R, reduced by ν.
      drift ={ x: dx.dr, y: dy.dr, limit: driftLim, ok: dx.dr <= driftLim && dy.dr <= driftLim };
      frameShare = { x: dx.frame, y: dy.frame };
      if (walls.every((w) => w.ok) && drift.ok) break;
    }
    // Torsion: centre of stiffness of walls AND columns (each group weighted by its
    // share of the lateral stiffness) vs the centre of the floor. The columns spread
    // over the plan resist torsion too — a small core alone would overstate it.
    const I = (w: WallDesign) => (w.thickness / 1000) * Math.pow(w.length / 1000, 3) / 12;
    const mid = (w: WallDesign) => ({ x: (w.a.x + w.b.x) / 2 / 1000, y: (w.a.y + w.b.y) / 2 / 1000 });
    const ys = walls.filter((w) => w.dir === "X"), xs = walls.filter((w) => w.dir === "Y");
    const wallCrY = ys.reduce((s, w) => s + I(w) * mid(w).y, 0) / Math.max(1e-9, ys.reduce((s, w) => s + I(w), 0));
    const wallCrX = xs.reduce((s, w) => s + I(w) * mid(w).x, 0) / Math.max(1e-9, xs.reduce((s, w) => s + I(w), 0));
    const at = new Map(layout.columns.map((c) => [c.id, c.at]));
    const colCrY = colI.reduce((s, k) => s + k.x * ((at.get(k.c.id)?.y ?? 0) / 1000), 0) / Math.max(1e-12, sumIc.X); // X-shear resisted at these y
    const colCrX = colI.reduce((s, k) => s + k.y * ((at.get(k.c.id)?.x ?? 0) / 1000), 0) / Math.max(1e-12, sumIc.Y);
    const crY = (1 - frameShare.x) * wallCrY + frameShare.x * colCrY;
    const crX = (1 - frameShare.y) * wallCrX + frameShare.y * colCrX;
    ecc = { x: Math.abs(crX - plan.centre.x / 1000) / plan.lx, y: Math.abs(crY - plan.centre.y / 1000) / plan.ly, ok: true };
    ecc.ok = ecc.x <= 0.15 && ecc.y <= 0.15;
    if (!ecc.ok) reasons.push("torsion");
    if (walls.some((w) => !w.ok)) warnings.push("wall-failed");
    if (!drift.ok) warnings.push("drift");
  }
  // Torsion of a building held by its frames: each storey force acts at the floor's centre of mass, moved 5 % of the
  // side either way (accidental); the floor turns about the columns' centre of stiffness, and every column takes the
  // shear of that turn on top of its share: ΔV = V·e·k·r / Σ(k·r²). It only ever adds — a column the twist relieves
  // keeps its share. `own`: the factor on the column's shear in the direction of the force; `cross`: the shear the
  // twist gives it across the force, as a share of the building's shear.
  let torsion: LateralResult["torsion"];
  const twist = new Map<string, { ownX: number; ownY: number; crossX: number; crossY: number }>();
  if (!hasCore && colI.length > 1 && sumIc.X > 0 && sumIc.Y > 0) {
    const at = new Map(layout.columns.map((c) => [c.id, c.at]));
    const pos = (id: string) => at.get(id) ?? { x: 0, y: 0 };
    const cr = { x: colI.reduce((s, k) => s + k.y * pos(k.c.id).x, 0) / sumIc.Y, y: colI.reduce((s, k) => s + k.x * pos(k.c.id).y, 0) / sumIc.X };
    let a = 0, ax = 0, ay = 0; // the slabs' centroid, as in the 3-D model
    for (const p of layout.slabs) { const q = (p.max.x - p.min.x) * (p.max.y - p.min.y); a += q; ax += (q * (p.min.x + p.max.x)) / 2; ay += (q * (p.min.y + p.max.y)) / 2; }
    const cm = a ? { x: ax / a, y: ay / a } : plan.centre;
    const J = colI.reduce((s, k) => s + k.x * (pos(k.c.id).y - cr.y) ** 2 + k.y * (pos(k.c.id).x - cr.x) ** 2, 0);
    ecc = { x: Math.abs(cr.x - cm.x) / 1000 / Math.max(1e-9, plan.lx), y: Math.abs(cr.y - cm.y) / 1000 / Math.max(1e-9, plan.ly), ok: true };
    ecc.ok = ecc.x <= 0.15 && ecc.y <= 0.15;
    if (!ecc.ok) reasons.push("torsion-frames");
    if (J > 0) {
      const accX = ACCIDENTAL_ECCENTRICITY * plan.lx * 1000, accY = ACCIDENTAL_ECCENTRICITY * plan.ly * 1000;
      const eX = [cm.y - cr.y + accY, cm.y - cr.y - accY]; // a force along X, its arms about the centre of stiffness
      const eY = [cm.x - cr.x + accX, cm.x - cr.x - accX];
      let worst = { id: "", factor: 1 };
      for (const k of colI.filter((q) => !apart.has(q.c.id))) {
        const dx = pos(k.c.id).x - cr.x, dy = pos(k.c.id).y - cr.y;
        const ownX = Math.max(1, ...eX.map((e) => 1 + (sumIc.X * e * dy) / J)), ownY = Math.max(1, ...eY.map((e) => 1 + (sumIc.Y * e * dx) / J));
        const crossY = Math.max(...eX.map((e) => Math.abs((k.y * e * dx) / J))), crossX = Math.max(...eY.map((e) => Math.abs((k.x * e * dy) / J)));
        twist.set(k.c.id, { ownX, ownY, crossX, crossY });
        const factor = Math.max(ownX, ownY);
        if (factor > worst.factor) worst = { id: k.c.id, factor };
      }
      torsion = { cr: { x: Math.round(cr.x), y: Math.round(cr.y) }, cm: { x: Math.round(cm.x), y: Math.round(cm.y) }, accidental: ACCIDENTAL_ECCENTRICITY, worst: { id: worst.id, factor: Math.round(worst.factor * 100) / 100 } };
    }
  }
  if (warnings.includes("wall-failed") || warnings.includes("drift")) reasons.push("inadequate");

  // Columns: the frames take their stiffness share of the storey shear, at least
  // 25 % (dual system); each column by its stiffness; inflection at mid-height.
  // Moments at the ground storey; higher storeys scale with the storey shear.
  const share = { X: Math.max(FRAME_MIN_SHARE, Math.min(1, frameShare.x)), Y: Math.max(FRAME_MIN_SHARE, Math.min(1, frameShare.y)) };
  const columnMoments = colI.map((k) => {
    // the earthquake's shears with the building's twist (the wind's without: it meets the facade evenly)
    const tw = twist.get(k.c.id) ?? { ownX: 1, ownY: 1, crossX: 0, crossY: 0 };
    const kx = k.x / Math.max(1e-12, sumIc.X), ky = k.y / Math.max(1e-12, sumIc.Y);
    const colVx = Math.max(vX * kx, soX * Fb * kx * tw.ownX, soY * Fb * tw.crossX), colVy = Math.max(vY * ky, soY * Fb * ky * tw.ownY, soX * Fb * tw.crossY);
    const mx = (share.X * colVx * hTall) / 2; // from X shear
    const my = (share.Y * colVy * hTall) / 2; // from Y shear
    // strong-axis moment comes from the direction the long side runs in
    const strong = k.strongDir === "X" ? mx : k.strongDir === "Y" ? my : Math.max(mx, my);
    const weak = k.strongDir === "X" ? my : k.strongDir === "Y" ? mx : Math.max(mx, my) * (Math.min(k.c.b, k.c.t) / Math.max(k.c.b, k.c.t)) ** 2;
    return { id: k.c.id, strong: Math.round(strong), weak: Math.round(weak) };
  });
  const columnMoment = Math.max(0, ...columnMoments.map((m) => Math.max(m.strong, m.weak)));
  let below = 0;
  const shearRatio = storeys.map((_, i) => {
    // storey shear at floor i (from the top down) / base shear
    below = storeys.slice(i).reduce((s, f) => s + f.fx, 0);
    return Fb > 0 ? below / Fb : 0;
  });

  return {
    zone: opts.zone,
    soil: opts.soil,
    ag,
    importance: gI,
    R,
    height: Math.round(H * 10) / 10,
    period: Math.round(T * 100) / 100,
    sd: Math.round(sd * 1000) / 1000,
    weight: Math.round(W),
    baseShearSeismic: Math.round(Fb),
    baseShearWind: { x: Math.round(windX), y: Math.round(windY) },
    governs: { x: soX * Fb >= WIND_FACTOR * windX ? "seismic" : "wind", y: soY * Fb >= WIND_FACTOR * windY ? "seismic" : "wind" },
    ...(pdX > 1 || pdY > 1 ? { secondOrder: { x: pdX, y: pdY } } : {}),
    storeys: storeys.map((s) => ({ ...s, w: Math.round(s.w), fx: Math.round(s.fx), wx: Math.round(s.wx), wy: Math.round(s.wy) })),
    ...(sbc ? { sbc } : {}),
    ...(ec8 ? { ec8 } : {}),
    walls,
    driftAmp,
    drift: { ...drift, x: Math.round(drift.x * 1e5) / 1e5, y: Math.round(drift.y * 1e5) / 1e5 },
    frameShare: { x: Math.round(frameShare.x * 100) / 100, y: Math.round(frameShare.y * 100) / 100 },
    columnMoment: Math.round(columnMoment),
    columnMoments,
    shearRatio: shearRatio.map((r) => Math.round(r * 1000) / 1000),
    eccentricity: { ...ecc, x: Math.round(ecc.x * 100) / 100, y: Math.round(ecc.y * 100) / 100 },
    ...(torsion ? { torsion } : {}),
    needsDynamic: reasons.length > 0,
    reasons,
    warnings,
  };
}
