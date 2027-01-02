// Preliminary reinforced-concrete design following the Egyptian code
// (ECP 203, limit states). Produces sizes and reinforcement an engineer then
// reviews — not a final design.
import { withWindowsSaid } from "./columnWindows";
import { carriedWall } from "./beamWall";
import { designTransferBeams } from "./transferBeams";
import { standingPockets } from "./pocketCorner";
import { beamDepthLimit, buildingHeight, storeyHeights, storeyHeightsGiven, tallestStorey } from "./storeys";
import { isPlatePanel, plateEdgeLoad, platePanel } from "./slabPlate";
import { checkGeometry } from "./geometryCheck";
import { pointInPolygon } from "./polygon";
import type {
  BarSet,
  Beam,
  Column,
  BeamDesign,
  ColumnDesign,
  DesignInputs,
  DesignResult,
  Layout,
  OtherFloorDesign,
  SlabDesign,
  SlabPanel,
} from "./types";
import { atStorey, swayOf, type Sway } from "./bracing";
import { blocksApart, floorSequence, galleryFloor, shareFloorSlabs, unbracedHeights, type OtherFloorLayout } from "./floorDesign";
import { wideOnColumns } from "./frameWidth";
import { settleFlat } from "./flatPlate";
import { settleTwist } from "./balconyBeams";
import { settleFaces } from "./columnFace";
import { settleRibs } from "./grillage";
import { punchEveryFloor } from "./punching";
import { designFlatSlab, designHourdi, designMixed, isPerimeterBeam } from "./systems";
import { designLateral, soilClassFor, type LateralResult } from "./lateral";
import { noSlabBeside, beamOwn } from "./beamSelf";
import { websConcrete } from "./seismicWeight";
import { designSlopedBeams, detachedSlopedWalls, slopedLoadsOnGrid, slopedWallsOnSlab, type SlopedBeamDesign } from "./slopedBeams";
import { slopedKey } from "./freeElements";
import { columnSteelWithMoments } from "./columnPM";
import { PREFERRED_MAX_STEEL, flexibleFraming, framingOf, gravityColumnSteel, gravityMoments, slenderness } from "./gravityMoments";
import { analyzeGravityFrames, type BeamForces, type ColumnFrameMoments, type GravityAnalysis } from "./frameAnalysis";
import { FrameError } from "./frame2d";
import { afterWallsLimit, beamDeflection } from "./deflection";
import { designStair } from "./stairs";
import { designSite } from "./siteWorks";
import type { Stair } from "./stairs";
import { FOOT_ON, stairLoadsOnGrid, stairSupports } from "./stairSupports";
import { cantileverBeamLoads, designBalconies, designCantilever, type CantileverDesign } from "./cantilevers";
import { checkUplift, designRetainingWall, outlineLength } from "./basement";
import { PRACTICE_MIN_BEAM_DEPTH, PRACTICE_MIN_COLUMN_LENGTH } from "./codes/assumptions";
import { roofRoomLoads } from "./roofRoom";
import { specialElements } from "./special/link";
import { traceDesign } from "./codes/trace";
import { MissingDataError, checkDesignInputs } from "./codes/basis";
import { validateDesign } from "./validation";

import { check3d } from "./buildingModel";
import { zoneStirrups } from "./stirrupZones";
import { beamsOnWalls } from "./coreSupport";
import { roofPlan } from "./floorSet";
import { designWalls } from "./wallDesign";
import { columnsFromModel, swaySteel } from "./columnSway";
import { stiffenForDrift, withModelDrift } from "./modelDrift";
import { columnLevels } from "./levels";
import { shearDepth, beamStirrups, mostStirrups, parseStirrups, stirrupLabel, stirrupLegs } from "./stirrups";
import { BASEMENT, BEAM_COVER, TIE_DIA, codeNames, family, governing, gravityUltimate, CONCRETE_UNIT, COLUMN_MIN_STEEL, SHORT_COLUMN_LIMIT, DEAD_FACTOR, LIVE_FACTOR, ROOF, seismicAxial, columnTieSpacing, cMaxRatio, columnAreaFor, columnAxialSteel, beamFloorSteel, BEAM_TOP_SHARE, fyd, shearQmax, stressBlock, blockDepthRatio, beamMinSteel, slabMinSteel, withCode, concreteE } from "./codes/active";

/** Columns are widened at most this much (mm) to control drift before asking for walls. */
const MAX_DRIFT_ENLARGE = 300;

export const STEEL_DENSITY = 7.85; // t/m³
// mild steel stirrups (240) under ECP; deformed 420 under ACI / SBC

const area = (d: number) => (Math.PI * d * d) / 4;
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

export const DEFAULT_INPUTS: DesignInputs = {
  buildingType: "residential",
  floors: 4,
  floorHeight: 3000,
  fcu: 25,
  fy: 360,
  liveLoad: 2,
  floorCover: 1.5,
  wallUnitWeight: 18,
  cover: 20,
  maxSpan: 5500,
  minSpan: 2500,
  soilBearing: 150,
  floorsPerGroup: 4,
};

/** Typical live loads (kN/m²) and spans per building type. */
export const PRESETS: Record<DesignInputs["buildingType"], Partial<DesignInputs>> = {
  villa: { floors: 3, liveLoad: 2, maxSpan: 5500, minSpan: 2500 },
  residential: { floors: 6, liveLoad: 2, maxSpan: 5500, minSpan: 2500 },
  office: { floors: 6, liveLoad: 3, maxSpan: 6500, minSpan: 3000 },
  hospital: { floors: 5, liveLoad: 4, maxSpan: 7000, minSpan: 3000 },
  factory: { floors: 1, liveLoad: 5, maxSpan: 8000, minSpan: 4000, floorHeight: 6000, fcu: 30 },
  // mosques and halls: assembly without fixed seats, 5 kN/m²; a tall prayer / meeting hall
  assembly: { floors: 1, liveLoad: 5, maxSpan: 6000, minSpan: 3000, floorHeight: 5000, system: "auto" },
};

/**
 * Flexural design of a rectangular section (ECP equivalent stress block).
 * Returns required steel (mm²) or null when the section is too small.
 */
export function flexureSteel(mu: number, b: number, d: number, fcu: number, fy: number): number | null {
  if (mu <= 0) return 0;
  const m = mu * 1e6; // N·mm
  const k = stressBlock(fcu); // stress block intensity
  const disc = d * d - (2 * m) / (k * b);
  if (disc <= 0) return null;
  const a = d - Math.sqrt(disc);
  const c = a / blockDepthRatio(fcu);
  const cMax = cMaxRatio(fy) * d;
  if (c > cMax) return null;
  return m / (fyd(fy) * (d - a / 2));
}

/** Slab bars per metre: at least 5 bars/m, spacing ≤ 200 mm. */
export function slabBars(asPerM: number): BarSet {
  for (const dia of [10, 12, 16]) {
    const n = Math.max(5, Math.ceil(asPerM / area(dia)));
    if (n <= 10) return { count: n, dia, label: `${n}Φ${dia}/m'`, area: n * area(dia) };
  }
  const n = Math.max(5, Math.ceil(asPerM / area(16)));
  return { count: n, dia: 16, label: `${n}Φ16/m'`, area: n * area(16) };
}

/** Beam bars: smallest bar that fits (max two layers). */
export function beamBars(as: number, b: number): BarSet {
  const clear = b - 2 * BEAM_COVER - 2 * TIE_DIA; // the cover and the stirrup of the code in force
  for (const dia of [12, 16, 18, 20, 22, 25]) {
    const n = Math.max(2, Math.ceil(as / area(dia)));
    const gap = Math.max(25, dia);
    const perLayer = Math.max(2, Math.floor((clear + gap) / (dia + gap)));
    // a wide (hidden) beam: no rows of more than eight Φ12 — an office uses Φ16 there (18Φ12 → 11Φ16)
    if (dia === 12 && n > 8) continue;
    if (n <= perLayer) return { count: n, dia, label: `${n}Φ${dia}`, area: n * area(dia) };
    if (n <= 2 * perLayer && dia >= 16) return { count: n, dia, label: `${n}Φ${dia} (2 layers)`, area: n * area(dia) };
  }
  const n = Math.max(2, Math.ceil(as / area(25)));
  return { count: n, dia: 25, label: `${n}Φ25 (2 layers)`, area: n * area(25) };
}

function slabThicknessFor(p: SlabPanel): { t: number; la: number; lb: number; oneWay: boolean } {
  const wx = p.max.x - p.min.x;
  const wy = p.max.y - p.min.y;
  const la = Math.min(wx, wy);
  const lb = Math.max(wx, wy);
  const oneWay = lb / la > 2;
  const contCount = [p.cont.left, p.cont.right, p.cont.bottom, p.cont.top].filter(Boolean).length;
  let div: number;
  if (oneWay) {
    const shortIsX = wx <= wy;
    const c = shortIsX ? [p.cont.left, p.cont.right] : [p.cont.bottom, p.cont.top];
    const n = c.filter(Boolean).length;
    div = n === 0 ? 25 : n === 1 ? 30 : 35;
  } else {
    div = [30, 32, 35, 37, 40][contCount];
  }
  return { t: Math.max(120, up(la / div, 10)), la, lb, oneWay };
}

function momentDivisor(contA: boolean, contB: boolean) {
  const n = Number(contA) + Number(contB);
  return n === 0 ? 8 : n === 1 ? 10 : 12;
}

export function designSlab(p: SlabPanel, t: number, inputs: DesignInputs): SlabDesign {
  const wx = p.max.x - p.min.x;
  const wy = p.max.y - p.min.y;
  const shortIsX = wx <= wy;
  const la = Math.min(wx, wy);
  const lb = Math.max(wx, wy);
  const r = lb / la;
  const oneWay = r > 2;
  const [cs1, cs2] = shortIsX ? [p.cont.left, p.cont.right] : [p.cont.bottom, p.cont.top];
  const [cl1, cl2] = shortIsX ? [p.cont.bottom, p.cont.top] : [p.cont.left, p.cont.right];
  // brick walls standing inside the panel (not on its beams): their weight spread over it
  const partition = p.wallLoad ? p.wallLoad / ((wx / 1000) * (wy / 1000)) : 0;
  const wu = gravityUltimate((t / 1000) * CONCRETE_UNIT + inputs.floorCover + partition, inputs.liveLoad); // kN/m²
  const d = t - inputs.cover - 6;
  const asMin = slabMinSteel(inputs.fy, 1000, d, t, inputs.fcu);
  const notes: string[] = [];

  const laM = la / 1000;
  const lbM = lb / 1000;
  let mShort: number, mLong: number, mNeg: number;
  if (oneWay) {
    mShort = (wu * laM * laM) / momentDivisor(cs1, cs2);
    mLong = 0;
    mNeg = cs1 || cs2 ? (wu * laM * laM) / 10 : 0;
  } else {
    const r4 = r ** 4;
    const alpha = r4 / (1 + r4);
    const beta = 1 / (1 + r4);
    const marcus = 1 - (5 / 6) * ((r * r) / (1 + r4));
    mShort = (marcus * alpha * wu * laM * laM) / momentDivisor(cs1, cs2);
    mLong = (marcus * beta * wu * lbM * lbM) / momentDivisor(cl1, cl2);
    const negS = cs1 || cs2 ? (alpha * wu * laM * laM) / 10 : 0;
    const negL = cl1 || cl2 ? (beta * wu * lbM * lbM) / 10 : 0;
    mNeg = Math.max(negS, negL);
  }

  // A panel that is not a rectangle has no coefficient: its moments come from its own plate analysis
  // (slabPlate.ts) — along X and Y, whichever of the two the panel's short side is.
  const pl = isPlatePanel(p) ? platePanel(p, p.wells) : null;
  let plate: SlabDesign["plate"];
  if (pl) {
    const mX = pl.sagX * wu, mY = pl.sagY * wu;
    mShort = shortIsX ? mX : mY;
    mLong = shortIsX ? mY : mX;
    mNeg = pl.hog * wu;
    const D = (concreteE(inputs.fcu) * 1000 * (t / 1000) ** 3) / (12 * (1 - 0.2 * 0.2)); // kN·m, uncracked
    plate = { shape: pl.shape, mX: Math.round(mX * 10) / 10, mY: Math.round(mY * 10) / 10, mNeg: Math.round(mNeg * 10) / 10, wElastic: Math.round(((pl.wUnit * wu) / D) * 1000 * 10) / 10, equilibrium: Math.round(pl.equilibrium * 1000) / 1000, triangles: pl.triangles, continuityKnown: pl.continuityKnown, wells: p.wells?.length ?? 0 };
    notes.push("plate-analysis");
  } else if (p.edgeFree?.some(Boolean)) notes.push("rectangle-assumed", "free-side"); // a bare side and no plate analysis: the rectangle is not on the safe side
  else if (isPlatePanel(p) || (p.cutFactor !== undefined && !p.poly)) notes.push("rectangle-assumed"); // no outline to analyse: designed as its rectangle, on the safe side

  let ok = !notes.includes("free-side");
  const need = (m: number, dd: number) => {
    const as = flexureSteel(m, 1000, dd, inputs.fcu, inputs.fy);
    if (as === null) {
      ok = false;
      return asMin * 2;
    }
    return Math.max(as, asMin);
  };
  const bottomShort = slabBars(need(mShort, d));
  const bottomLong = slabBars(oneWay && !pl ? Math.max(asMin, 0.2 * bottomShort.area) : need(mLong, d - 10));
  const top = slabBars(mNeg > 0 ? need(mNeg, d) : asMin);
  if (!ok) notes.push("increase-thickness");
  if (oneWay && !pl) notes.push("one-way");

  return { id: p.id, la, lb, ...(p.area !== undefined ? { area: p.area } : {}), ...(plate ? { plate } : {}), moments: { short: Math.round(mShort * 10) / 10, long: Math.round(mLong * 10) / 10, top: Math.round(mNeg * 10) / 10 }, type: oneWay && !pl ? "one-way" : "two-way", thickness: t, wu, bottomShort, bottomLong, top, ok, notes };
}

/** Equivalent uniform slab load (kN/m) a beam receives from one panel edge. */
function edgeLoad(p: SlabPanel, beamAxis: "X" | "Y", wu: number): number {
  const wx = p.max.x - p.min.x;
  const wy = p.max.y - p.min.y;
  const la = Math.min(wx, wy) / 1000;
  const lb = Math.max(wx, wy) / 1000;
  const r = lb / la;
  // a beam running along the panel's long side carries the larger share
  const isLongEdge = lb > la + 1e-6 && (beamAxis === "X" ? wx > wy : wy > wx);
  if (r > 2) return isLongEdge || Math.abs(lb - la) < 1e-6 ? (wu * la) / 2 : (wu * la) / 6;
  if (Math.abs(lb - la) < 1e-6) return (wu * la) / 3; // square panel: triangles
  return isLongEdge ? ((wu * la) / 2) * (1 - 1 / (3 * r * r)) : (wu * la) / 3;
}

/** How a floor differs from the typical one (the roof). */
export interface FloorOptions {
  /** the roof's load on each column, kN (one floor, without the column) — the top floor is the roof */
  roofLoad?: Map<string, number>;
  /** height of the walls standing on the beams, mm (the roof: the parapet) */
  wallHeight?: number;
  /** the storey under this floor, mm: how deep its beams may go (storeys.ts beamDepthLimit) */
  storeyUnder?: number;
  /** one more floor below (the ground floor slab over a basement): its load on each column, kN */
  extraLoad?: Map<string, number>;
  /** the basement storey's height, mm (more column below) */
  extraHeight?: number;
  /** columns that pass a floor unheld (a hall open to the floor below): the height each is unbraced over, mm */
  unbraced?: Map<string, number>;
  /** all the floor's panels, each with its system, when only some of them are designed: what a rib goes on into */
  around?: SlabPanel[];
}

/**
 * The longest span of a beam kept inside the slab, over its depth. Past it an engineer drops the beam, however wide
 * the calculation would let it grow: a 9.5 m span came out 1750 x 350, its long-term sag only just inside L/250 on
 * paper. An engineering rule of this platform (the usual limit of a continuous ribbed floor), not a code clause.
 */
export const HIDDEN_SPAN_DEPTH = 26;

export interface BeamOptions {
  /** factored slab load (kN/m²) when the slab is not a plain solid slab of thickness t */
  wuSlab?: number;
  /** beams kept inside the slab depth (hourdi hidden beams): depth = t, the width grows instead */
  hidden?: (bm: Beam) => boolean;
  /** each panel's own ultimate load, kN/m² (a floor mixing systems), instead of wuSlab + its walls */
  panelWu?: (p: SlabPanel) => number;
  /** each panel's own weight, kN/m² (service), where it is not a solid slab of thickness t: a beam's solid width weighs more */
  panelSelf?: (p: SlabPanel) => number;
  /** moments and shears from the frame analysis (else the code coefficients are used) */
  forces?: Map<string, BeamForces>;
  /** height of the walls on the beams, mm (the roof parapet) — else the storey height */
  wallHeight?: number;
  /** the storey under the floor, mm: a beam is made wider before it goes too deep for it */
  storeyUnder?: number;
}

/** Weight of the brick walls inside a panel (not on its beams) spread over it, kN/m² (service). */
export function partitionLoad(p: SlabPanel): number {
  return p.wallLoad ? p.wallLoad / (((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000)) : 0;
}

/** The floor's average wall load inside the panels, kN/m² (service) — for the columns. */
export function averagePartitionLoad(layout: Layout): number {
  const area = layout.slabs.reduce((s, p) => s + ((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000), 0);
  return area > 0 ? layout.slabs.reduce((s, p) => s + (p.wallLoad ?? 0), 0) / area : 0;
}

export function designBeams(layout: Layout, t: number, inputs: DesignInputs, opts: BeamOptions = {}): BeamDesign[] {
  const wuSlab = opts.wuSlab ?? DEAD_FACTOR * ((t / 1000) * CONCRETE_UNIT + inputs.floorCover) + LIVE_FACTOR * inputs.liveLoad;
  // the live part of the slab load (for live-load patterns in the frame analysis)
  const liveShare = wuSlab > 0 ? Math.min(1, (LIVE_FACTOR * inputs.liveLoad) / wuSlab) : 0;
  const xs = layout.grid.x.map((g) => g.pos);
  const ys = layout.grid.y.map((g) => g.pos);
  // grid cell → the slab panel covering it
  const panelAt = new Map<string, SlabPanel>();
  for (const s of layout.slabs) {
    for (let i = s.xi; i < s.xi2; i++) {
      for (let j = s.yi; j < s.yi2; j++) if (layout.inside[i]?.[j]) panelAt.set(`${i},${j}`, s);
    }
  }

  // balconies hanging from outer beams (ultimate line loads)
  const kLoads = cantileverBeamLoads(layout, t, inputs, true);
  return layout.beams.map((bm: Beam) => {
    // Slab load: length-weighted over the grid intervals the beam crosses.
    let slabLoad = kLoads.get(bm.id) ?? 0;
    let fillSum = 0, fillLen = 0; // what the beam's solid width weighs over the slabs beside it
    // A hall grid beam: the hall's load shared between the two directions as a
    // grillage of equal beams shares it (Rankine–Grashof: the stiffer, shorter
    // direction takes L_other⁴ / (L_own⁴ + L_other⁴)), over half the distance to
    // the next parallel grid beam (or the hall's edge) on each side.
    const hall = bm.grid ? layout.halls?.rects.find((h) => { const mx = (bm.a.x + bm.b.x) / 2, my = (bm.a.y + bm.b.y) / 2; return mx > h.min.x && mx < h.max.x && my > h.min.y && my < h.max.y; }) : undefined;
    if (hall) {
      const own = (bm.axis === "X" ? hall.max.x - hall.min.x : hall.max.y - hall.min.y) / 1000;
      const other = (bm.axis === "X" ? hall.max.y - hall.min.y : hall.max.x - hall.min.x) / 1000;
      const share = other ** 4 / (own ** 4 + other ** 4);
      const at = bm.axis === "X" ? bm.a.y : bm.a.x;
      const lines = [bm.axis === "X" ? hall.min.y : hall.min.x, bm.axis === "X" ? hall.max.y : hall.max.x, ...layout.beams.filter((g) => g.grid && g.axis === bm.axis && g !== bm).map((g) => (g.axis === "X" ? g.a.y : g.a.x))];
      const below = Math.max(...lines.filter((v) => v < at - 1)), above = Math.min(...lines.filter((v) => v > at + 1));
      const trib = Number.isFinite(below) && Number.isFinite(above) ? (above - below) / 2000 : 0;
      const k0 = bm.from;
      const side = (bm.axis === "X" ? [panelAt.get(`${k0},${bm.line - 1}`), panelAt.get(`${k0},${bm.line}`)] : [panelAt.get(`${bm.line - 1},${k0}`), panelAt.get(`${bm.line},${k0}`)]).find(Boolean);
      const wHall = side ? (opts.panelWu ? opts.panelWu(side) : wuSlab + DEAD_FACTOR * partitionLoad(side)) : wuSlab;
      slabLoad += share * wHall * trib;
    }
    if (!hall) for (let k = bm.from; k < bm.to; k++) {
      // a beam cut back to a sloped edge carries the slab only along what is left of it
      const g = bm.axis === "X" ? xs : ys, [e0, e1] = bm.axis === "X" ? [Math.min(bm.a.x, bm.b.x), Math.max(bm.a.x, bm.b.x)] : [Math.min(bm.a.y, bm.b.y), Math.max(bm.a.y, bm.b.y)];
      const seg = bm.onSloped ? Math.max(0, Math.min(g[k + 1], e1) - Math.max(g[k], e0)) : g[k + 1] - g[k];
      const sides =
        bm.axis === "X"
          ? [panelAt.get(`${k},${bm.line - 1}`), panelAt.get(`${k},${bm.line}`)]
          : [panelAt.get(`${bm.line - 1},${k}`), panelAt.get(`${bm.line},${k}`)];
      let w = 0;
      if (opts.panelSelf) for (const p of new Set(sides)) if (p) { fillSum += seg * Math.max(0, (t / 1000) * CONCRETE_UNIT - opts.panelSelf(p)); fillLen += seg; }
      // the middle of this stretch on the beam's real line (a beam between columns moved onto a sloped wall is not on its axis)
      const f0 = ((bm.axis === "X" ? xs[k] + xs[k + 1] : ys[k] + ys[k + 1]) / 2 - (bm.axis === "X" ? xs[bm.from] : ys[bm.from])) / Math.max(1, (bm.axis === "X" ? xs[bm.to] - xs[bm.from] : ys[bm.to] - ys[bm.from]));
      const here = { x: bm.a.x + (bm.b.x - bm.a.x) * f0, y: bm.a.y + (bm.b.y - bm.a.y) * f0 };
      for (const p of new Set(sides)) {
        if (!p) continue;
        const wp = opts.panelWu ? opts.panelWu(p) : wuSlab + DEAD_FACTOR * partitionLoad(p);
        // a panel that is not a rectangle: the share of its load its plate analysis sends to this side;
        // failing that (no outline, or the beam is on none of its sides) the rectangle's rule scaled by the real area
        const pl = isPlatePanel(p) ? platePanel(p, p.wells) : null;
        const fromPlate = pl ? plateEdgeLoad(pl, here) : null;
        w += fromPlate !== null ? fromPlate * wp : (p.cutFactor ?? 1) * edgeLoad(p, bm.axis, wp);
      }
      slabLoad += w * (seg / bm.length);
    }
    const L = bm.length / 1000;
    const twist = inputs.twistNeeds?.beams[bm.id];
    const hidden = (opts.hidden?.(bm) ?? false) && !(twist && twist.h > t);
    const bare = slabLoad === 0 && noSlabBeside(layout, bm.a, bm.b);
    const fill = fillLen > 0 && !bare ? Math.round((fillSum / fillLen) * 1000) / 1000 : 0;
    const b0 = bm.length > 7000 ? 300 : 250;
    const div = bm.contStart && bm.contEnd ? 12 : bm.contStart || bm.contEnd ? 10 : 8;
    // the span/depth rule, but never shallower than offices build a dropped beam
    // (compared with nine designed projects: 25×50 to 25×70, never 25×40)
    // a hall grid beam shares the load with the crossing ones: it starts at L/18
    // and deepens while strength or deflection asks for it
    const h0 = Math.max(PRACTICE_MIN_BEAM_DEPTH, up(bm.length / (bm.grid ? 18 : div + 2), 50));
    const notes: string[] = [];
    let result: BeamDesign | null = null;
    // dropped beams get deeper; hidden beams keep the slab depth and get wider
    const sizes: { b: number; h: number }[] = [];
    // a hidden beam that cannot carry its load in the slab depth (a girder with
    // beams resting on it) is dropped, as engineers do
    if (hidden && bm.length <= HIDDEN_SPAN_DEPTH * t) for (let bw = 400; bw <= 2000; bw += 50) sizes.push({ b: bw, h: t });
    if (bm.grid) {
      // a hall grid beam widens as well as deepens (30, 40, 50 cm), the smaller section first
      const g: { b: number; h: number }[] = [];
      for (let hh = h0; hh <= 1500; hh += 50) for (const bw of [300, 400, 500]) g.push({ b: bw, h: hh });
      sizes.push(...g.sort((p, q) => p.b * p.h - q.b * q.h));
    } else {
      // a depth that leaves no door's height under it: wider beams first, up to 60 cm, the shallowest that carries
      const most = opts.storeyUnder && h0 <= 1200 ? beamDepthLimit(opts.storeyUnder) : Infinity;
      for (let hh = Math.min(h0, most); hh <= 1200; hh += 50) {
        if (hh >= most) for (let bw = b0; bw <= 600; bw += 50) sizes.push({ b: bw, h: hh });
        else sizes.push({ b: b0, h: hh });
      }
      // a long beam that no depth to 1.2 m makes strong enough at this width is made wider, as an engineer would (over a hall)
      if (bm.length > 7000) for (const bw of [400, 500]) for (let hh = Math.max(h0, 900); hh <= 1200; hh += 50) sizes.push({ b: bw, h: hh });
    }

    // a beam a balcony twists: no section smaller than its torque asks for
    if (twist) {
      const fit = sizes.map((s) => ({ b: Math.max(s.b, twist.b), h: s.h })).filter((s) => s.h >= twist.h || (hidden && s.h === t));
      sizes.splice(0, sizes.length, ...(fit.length ? fit : [{ b: twist.b, h: twist.h }]));
    }

    let failed: BeamDesign["failed"];
    for (const { b, h } of sizes) {
      const self = DEAD_FACTOR * beamOwn({ b, h, bare, fill }, t);
      const wall = carriedWall(bm)
        ? DEAD_FACTOR * (carriedWall(bm) / 1000) * ((opts.wallHeight ?? inputs.floorHeight - h) / 1000) * inputs.wallUnitWeight
        : 0;
      const wlU = slabLoad * liveShare, sum = slabLoad + self + wall; // factored: the live part, and all of it
      const wu = governing(sum, wlU);
      // frame analysis when there is one (scaled by this size's own weight),
      // else the code coefficients
      const f = opts.forces?.get(bm.id);
      const s = f && f.w > 0 ? wu / f.w : 1;
      const mPos = f ? f.mPos * s : (wu * L * L) / div;
      const mNeg = f ? Math.max(f.mNegStart, f.mNegEnd) * s : bm.contStart || bm.contEnd ? (wu * L * L) / 10 : 0;
      const d = h - BEAM_COVER - 8 - 10;
      const asPos = flexureSteel(mPos, b, d, inputs.fcu, inputs.fy);
      const asNeg = flexureSteel(mNeg, b, d, inputs.fcu, inputs.fy);
      const vu = f ? f.vu * s : (wu * L) / 2 * (bm.contStart || bm.contEnd ? 1.15 : 1);
      const dv = shearDepth(h), qu = (vu * 1000) / (b * dv);
      const quMax = shearQmax(inputs.fcu);
      // the stirrups (stirrups.ts): a section that needs them closer than 10 cm is too small, like one past qu,max
      const sheared = qu > quMax ? null : beamStirrups(qu, b, dv, inputs.fcu);
      const stirrups = sheared !== null && twist ? mostStirrups([sheared, twist.stirrups]) : sheared;
      if (asPos === null || asNeg === null || stirrups === null) { failed = { by: asPos === null || asNeg === null ? "bending" : "shear", b, h, mu: Math.max(mPos, mNeg), vu }; continue; } // deepen

      const asMin = beamMinSteel(inputs.fcu, inputs.fy, b, d);
      // the code minimum, or 1.3 × the need — never below the absolute least steel (ECP 203-2025 §4-2-1-2-ح)
      const floor = beamFloorSteel(inputs.fcu, inputs.fy, b, h);
      const pick = (as: number) => Math.max(as, Math.min(asMin, 1.3 * as), floor, area(12) * 2);
      const bottom = beamBars(pick(asPos) + (twist?.bottom ?? 0), b);
      // top steel at least a share of the bottom: ECP 10 % (long-term deflection),
      // UK NA 25 % (end supports of monolithic beams, β1 = 0.25)
      const top = beamBars(Math.max((mNeg > 0 ? pick(asNeg) : area(12) * 2) + (twist?.top ?? 0), BEAM_TOP_SHARE * bottom.area), b);

      // Deflection under service loads (long term ≤ L/250): too much → the next
      // size (deeper, or wider for hidden beams). The end restraint is the
      // analysis' support moment, never more than a fully fixed end.
      const wdS = (sum - wlU) / DEAD_FACTOR, wlS = wlU / LIVE_FACTOR, wS = wdS + wlS;
      const fixedEnd = (wS * L * L) / 12;
      const endM = (m: number) => Math.min(fixedEnd, (m * wS) / Math.max(1e-9, wu));
      const m1 = f ? endM(f.mNegStart * s) : bm.contStart ? endM(mNeg) : 0;
      const m2 = f ? endM(f.mNegEnd * s) : bm.contEnd ? endM(mNeg) : 0;
      const defl = beamDeflection({ b, h, d, as: bottom.area, L: bm.length, wd: wdS, wl: wlS, m1, m2, fcu: inputs.fcu, brittle: bm.carriesWall });
      const candidate: BeamDesign = {
        id: bm.id,
        type: "",
        b,
        h,
        length: bm.length,
        wu,
        wl: wlU,
        analysis: f ? "frame" : "coefficients",
        mPos,
        mNeg,
        vu,
        bottom,
        top,
        stirrups,
        ok: true,
        notes,
        hidden: hidden && h === t,
        ...(twist ? { side: twist.side, twist: { t: twist.t, v: twist.v, along: twist.along } } : {}),
        ...(bare ? { bare } : {}),
        ...(fill ? { fill } : {}),
        deflection: { total: Math.round(defl.total * 10) / 10, allowed: Math.round(defl.allowed * 10) / 10, ok: defl.ok },
      };
      result = candidate;
      if (defl.ok) break;
    }
    // meant to be hidden but dropped to carry its load / stay stiff enough
    if (hidden && result && !result.hidden) notes.push("hidden-dropped");
    // strong enough but never stiff enough: the stiffest size tried, for the engineer
    if (result && !result.deflection?.ok) notes.push("deflection");
    if (!result) {
      // no size works — or the span is so long that even the first depth tried is past
      // the largest one (h0 > 1200): report it as "span too long", never crash
      const last = sizes[sizes.length - 1] ?? { b: b0, h: h0 };
      return {
        id: bm.id, type: "", b: last.b, h: last.h, length: bm.length, wu: slabLoad, mPos: 0, mNeg: 0, vu: 0,
        bottom: beamBars(0, last.b), top: beamBars(0, last.b), stirrups: "-", ok: false, notes: ["span-too-long"], hidden, ...(failed ? { failed } : {}),
      };
    }
    if (bm.carriesWall) notes.push("carries-wall");
    return result;
  });
}

export function designColumns(
  layout: Layout,
  beams: BeamDesign[],
  t: number,
  inputs: DesignInputs,
  wuSlabOverride?: number,
  frame?: Map<string, ColumnFrameMoments>,
  floors: FloorOptions = {},
): ColumnDesign[] {
  const wuSlab = wuSlabOverride ?? DEAD_FACTOR * ((t / 1000) * CONCRETE_UNIT + inputs.floorCover) + LIVE_FACTOR * inputs.liveLoad;
  const xs = layout.grid.x.map((g) => g.pos);
  const ys = layout.grid.y.map((g) => g.pos);
  const beamById = new Map(beams.map((b) => [b.id, b]));
  const cols = layout.columns;
  const nearestCol = (x: number, y: number) => {
    let best = 0, bd = Infinity;
    for (let k = 0; k < cols.length; k++) {
      const d = (cols[k].at.x - x) ** 2 + (cols[k].at.y - y) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  };
  // Tributary areas: every part of the floor goes to its nearest column, every
  // piece of beam (and the wall on it) too. The column loads then always add up
  // to the floor load — the independent check found the old "half the distance
  // to the next column on the line" rule losing up to half of it on irregular
  // layouts (and double counting on others).
  const tribOf = new Array(cols.length).fill(0); // m²
  const beamLoadOf = new Array(cols.length).fill(0); // kN
  const STEP = 500;
  // the real slab of every cell a sloped or curved edge cuts: beyond it there is no floor to carry
  const realOf = new Map((layout.edgeCells ?? []).filter((c) => c.inside).map((c) => [`${c.xi},${c.yi}`, c.poly]));
  // the cells that carry a slab panel: a cell of the floor whose panel was taken out — a well, a hall open to the floor
  // below (openings.ts: removeVoidPanels) — has no slab, and puts nothing on the columns
  const slabCell = new Set<string>();
  for (const p of layout.slabs) for (let i = p.xi; i < p.xi2; i++) for (let j = p.yi; j < p.yi2; j++) slabCell.add(`${i},${j}`);
  if (cols.length) {
    for (let i = 0; i + 1 < xs.length; i++)
      for (let j = 0; j + 1 < ys.length; j++) {
        if (!layout.inside[i]?.[j] || !slabCell.has(`${i},${j}`)) continue;
        const nx = Math.max(1, Math.round((xs[i + 1] - xs[i]) / STEP)), ny = Math.max(1, Math.round((ys[j + 1] - ys[j]) / STEP));
        const a = ((xs[i + 1] - xs[i]) / 1000 / nx) * ((ys[j + 1] - ys[j]) / 1000 / ny);
        const real = realOf.get(`${i},${j}`);
        for (let p = 0; p < nx; p++)
          for (let q = 0; q < ny; q++) {
            const at = { x: xs[i] + ((p + 0.5) * (xs[i + 1] - xs[i])) / nx, y: ys[j] + ((q + 0.5) * (ys[j + 1] - ys[j])) / ny };
            if (real && !pointInPolygon(at, real)) continue;
            tribOf[nearestCol(at.x, at.y)] += a;
          }
      }
    const kLoads = cantileverBeamLoads(layout, t, inputs);
    for (const bm of layout.beams) {
      const d = beamById.get(bm.id);
      if (!d) continue;
      const self = DEAD_FACTOR * beamOwn(d, t);
      const wallH = floors.wallHeight ?? inputs.floorHeight - d.h;
      const wall = (carriedWall(bm) ? DEAD_FACTOR * (carriedWall(bm) / 1000) * (wallH / 1000) * inputs.wallUnitWeight : 0) + (kLoads.get(bm.id) ?? 0);
      const pieces = Math.max(1, Math.round(bm.length / STEP));
      for (let p = 0; p < pieces; p++) {
        const f = (p + 0.5) / pieces;
        beamLoadOf[nearestCol(bm.a.x + (bm.b.x - bm.a.x) * f, bm.a.y + (bm.b.y - bm.a.y) * f)] += ((self + wall) * bm.length) / 1000 / pieces;
      }
    }
    // a terrace along a sloped façade: on the columns at the ends of the beam under it
    for (const c of layout.cantilevers ?? []) {
      if (!c.line) continue;
      const total = (designCantilever(c, t, inputs).beamLoad * c.length) / 1000;
      for (let p = 0; p < 40; p++) { const f = (p + 0.5) / 40; beamLoadOf[nearestCol(c.line.a.x + (c.line.b.x - c.line.a.x) * f, c.line.a.y + (c.line.b.y - c.line.a.y) * f)] += total / 40; }
    }
  }

  const gms = gravityMoments(layout, beams, t, inputs, wuSlab);
  const twisted = inputs.twistNeeds?.columns;

  return layout.columns.map((c, ci) => {
    const trib = tribOf[ci];
    const beamLoad = beamLoadOf[ci];
    const floorSum = trib * wuSlab + beamLoad, floorLive = trib * LIVE_FACTOR * inputs.liveLoad;
    const perFloor = governing(floorSum, floorLive);
    // Column moments of the typical and the top storey: from the frame analysis
    // when there is one, else the floor moment of the coefficients shared ½ / all.
    const fm = frame?.get(c.id);
    // (…and what a balcony gives it by twisting its beam: balconyBeams.ts)
    // (…and what standing inside the façade's face gives it: columnFace.ts)
    const t1 = twisted?.[c.id], t2 = inputs.faceNeeds?.[c.id], tw = t1 && t2 ? { mX: t1.mX + t2.mX, mY: t1.mY + t2.mY, mXTop: t1.mXTop + t2.mXTop, mYTop: t1.mYTop + t2.mYTop } : t1 ?? t2, plus = (m: number, by = 0) => m + (m < 0 ? -by : by);
    const typ0 = fm ? { mX: fm.mX, mY: fm.mY } : { mX: gms[ci].mX / 2, mY: gms[ci].mY / 2 };
    const roof0 = fm ? { mX: fm.mXTop, mY: fm.mYTop } : { mX: gms[ci].mX, mY: gms[ci].mY };
    const typ = tw ? { mX: plus(typ0.mX, tw.mX), mY: plus(typ0.mY, tw.mY) } : typ0, roof = tw ? { mX: plus(roof0.mX, tw.mXTop), mY: plus(roof0.mY, tw.mYTop) } : roof0;
    const low = inputs.floors > 1 ? typ : roof; // one floor: the only storey is the top one
    const gm = { id: c.id, ...low, position: gms[ci].position };
    const gmTop = { id: c.id, ...roof, position: gms[ci].position };
    const share = 1;

    // Floor by floor: the typical floors and, on top, the roof (its own lighter
    // load); the columns' own weight with the lowest storey at its own height.
    const n = Math.max(1, inputs.floors);
    const roofPer = floors.roofLoad?.get(c.id);
    const floorsLoad = (roofPer !== undefined && n > 1 ? (n - 1) * perFloor + roofPer : n * perFloor) + (floors.extraLoad?.get(c.id) ?? 0);
    // every storey at its own height (storeys.ts); the tallest one decides the slenderness
    const Hg = tallestStorey(inputs) > inputs.floorHeight || storeyHeightsGiven(inputs) ? tallestStorey(inputs) : inputs.groundHeight ?? inputs.floorHeight;
    const lastStorey = storeyHeights(inputs)[n - 1];
    // (its own weight is dead load too: at the dead-alone factor, less what the floors' live load already has over it)
    const spare = (n > 1 && roofPer !== undefined ? n - 1 : n) * Math.max(0, floorSum - governing(floorSum - floorLive, 0));
    const colSelf = (bb: number, tv: number) => {
      const own = DEAD_FACTOR * (bb / 1000) * (tv / 1000) * ((buildingHeight(inputs) + (floors.extraHeight ?? 0)) / 1000) * CONCRETE_UNIT;
      return own + Math.max(0, governing(own, 0) - own - spare);
    };
    const puFor = (bb: number, tv: number) => 1.1 * (floorsLoad + colSelf(bb, tv));
    // the lowest storey's height decides its slenderness — or, for a column that passes a floor unheld (a hall open to
    // the floor below), the storeys together: nothing holds it at the gallery's level
    const tall = floors.unbraced?.get(c.id);
    const Hs = tall !== undefined && tall > Hg ? tall : Hg;
    const lowInputs = Hs !== inputs.floorHeight ? { ...inputs, floorHeight: Hs } : inputs;

    // Size: start at 250 wide, ECP short tied column with 1% steel, +10% for eccentricity.
    // The architect's column size is the starting (minimum) section.
    const archB = c.arch ? Math.max(200, up(Math.min(c.arch.w, c.arch.h), 50)) : 250;
    // no column shorter than 50 cm (practice: the designed projects used 20×50 to
    // 40×60, never 25×40 — the same lesson as the 50 cm beams)
    const archT = c.arch ? Math.max(400, up(Math.max(c.arch.w, c.arch.h), 50)) : PRACTICE_MIN_COLUMN_LENGTH;
    let b = archB;
    let tt = archT;
    let pu = 0;
    for (let iter = 0; iter < 20; iter++) {
      pu = puFor(b, tt);
      const acReq = columnAreaFor(pu, inputs.fcu, inputs.fy);
      const tNeed = Math.max(archT, up(acReq / b, 50));
      // (no longer than four times its width — of what the design adds: a wall the architect drew 30 × 416 keeps his 30, P-322)
      if (tNeed > 4 * b && tNeed > archT) {
        b += 50;
        continue;
      }
      if (tNeed === tt) break;
      tt = tNeed;
    }
    // Edge / corner columns: axial load + the moment of the unbalanced spans
    // (biaxial at corners), at the lowest storey (most load, half the floor
    // moment) and the top storey (one floor of load, all the roof moment).
    // the top storey carries the roof only
    const perFloorWith = (bb: number, tv: number) => (roofPer ?? perFloor) + DEAD_FACTOR * (bb / 1000) * (tv / 1000) * (inputs.floorHeight / 1000) * CONCRETE_UNIT;
    // The top storey sizes the section (≤ 3 % steel there too) but its steel goes
    // only on the top floors, in the floor-by-floor schedule (levels.ts); this
    // design is the lowest storey's.
    const topSteel = (bb: number, tv: number) =>
      inputs.floors > 1 ? gravityColumnSteel(c, bb, tv, 1.1 * perFloorWith(bb, tv), gmTop, 1, atStorey(tall !== undefined && tall > Hg ? lowInputs : { ...inputs, floorHeight: lastStorey }, "typical")).steel : 0;
    let demand = gravityColumnSteel(c, b, tt, pu, gm, share, atStorey(lowInputs, "low"));
    let top = topSteel(b, tt);
    // like an engineer: widen before going past 3 % steel, not only when 4 % fails
    const over = (s: number | null) => s === null || s > PREFERRED_MAX_STEEL * b * tt;
    for (let grow = 0; (over(demand.steel) || over(top)) && grow < 12; grow++) {
      if (b + 50 <= tt) b += 50;
      else tt += 50;
      pu = puFor(b, tt);
      demand = gravityColumnSteel(c, b, tt, pu, gm, share, atStorey(lowInputs, "low"));
      top = topSteel(b, tt);
    }
    const ac = b * tt;
    const asAxial = Math.max(0, columnAxialSteel(pu, inputs.fcu, inputs.fy, ac));
    const asReq = Math.max(asAxial, demand.steel ?? 0.04 * ac);
    const as = Math.max(asReq, COLUMN_MIN_STEEL * ac);
    // (the old loop here stopped at 12 bars and kept 4Φ16 when more were needed)
    const bars = columnBars(as, b, tt);
    const notes: string[] = [];
    if (c.inRoom) notes.push("in-room");
    if (demand.steel === null || top === null) notes.push("gravity-moment-failed");
    else if (Math.max(demand.steel, top) > Math.max(asAxial, COLUMN_MIN_STEEL * ac)) notes.push("gravity-moment");
    if (demand.slender) notes.push("slender");
    if (tall !== undefined && tall > Hg) {
      notes.push("double-height");
      // far beyond a short column (twice its limit): the code's own maximum is to be checked, and the section enlarged
      if (slenderness(Hs, Math.min(b, tt), flexibleFraming(inputs)) > 2 * SHORT_COLUMN_LIMIT) notes.push("very-slender");
    }
    return {
      id: c.id,
      type: "",
      b,
      t: tt,
      pu,
      // what goes down to the foundation: the loads themselves, without the 10 % design allowance
      axial: Math.round((pu / 1.1) * 10) / 10,
      tribArea: trib,
      bars,
      ties: `Φ${TIE_DIA} @ ${columnTieSpacing(bars.dia, b)}`,
      ok: demand.steel !== null && top !== null && bars.area >= as - 1e-6,
      notes,
      ...(tall !== undefined && tall > Hg ? { unbraced: Math.round(tall) } : {}),
      perFloor: Math.round(perFloor * 10) / 10,
      gravity: {
        mX: Math.round(typ.mX * 10) / 10,
        mY: Math.round(typ.mY * 10) / 10,
        mXTop: Math.round(roof.mX * 10) / 10,
        mYTop: Math.round(roof.mY * 10) / 10,
        dX: Math.round(demand.mX * 10) / 10,
        dY: Math.round(demand.mY * 10) / 10,
        position: gm.position,
        slender: demand.slender,
        xIsLong: demand.xIsLong,
        source: fm ? "frame" : "coefficients",
      },
    };
  });
}

/**
 * Beams and columns from the frame analysis: sized first with the code
 * coefficients, then the floor is analysed as sub-frames and everything is
 * redesigned with the analysis moments — twice, so the second analysis sees
 * the sizes the first one produced. A frame that cannot be solved falls back
 * to the coefficients with a warning.
 */
/** Two analyses of the same floor, force by force the larger of the two (by size, keeping its sign). */
function worseOf(a: GravityAnalysis, b: GravityAnalysis): GravityAnalysis {
  const big = (x: number, y: number) => (Math.abs(y) > Math.abs(x) ? y : x);
  const beams = new Map(a.beams);
  for (const [id, f] of b.beams) {
    const g = beams.get(id);
    beams.set(id, g ? { mNegStart: big(g.mNegStart, f.mNegStart), mNegEnd: big(g.mNegEnd, f.mNegEnd), mPos: big(g.mPos, f.mPos), vu: big(g.vu, f.vu), w: Math.max(g.w, f.w) } : f);
  }
  const columns = new Map(a.columns);
  for (const [id, f] of b.columns) {
    const g = columns.get(id);
    columns.set(id, g ? { mX: big(g.mX, f.mX), mY: big(g.mY, f.mY), mXTop: big(g.mXTop, f.mXTop), mYTop: big(g.mYTop, f.mYTop) } : f);
  }
  return { ...b, beams, columns, solves: a.solves + b.solves };
}

export function designByFrames(layout: Layout, t: number, inputs: DesignInputs, beamOpts: BeamOptions = {}, wuSlab?: number, floors: FloorOptions = {}) {
  beamOpts = { ...beamOpts, wallHeight: floors.wallHeight, storeyUnder: floors.storeyUnder ?? inputs.floorHeight };
  let beams = designBeams(layout, t, inputs, beamOpts);
  let columns = designColumns(layout, beams, t, inputs, wuSlab, undefined, floors);
  let analysis: GravityAnalysis | null = null;
  const warnings: string[] = [];
  try {
    // what rests on the grid's beams from outside the grid: the reactions of the beams under sloped walls and of the
    // beams the engineer drew (none on a floor that has neither)
    const onGrid = slopedLoadsOnGrid(layout, t, inputs);
    // and the stairs' flights on the floor beam at their foot
    for (const [id, list] of stairLoadsOnGrid(layout, inputs, designStair)) onGrid.set(id, [...(onGrid.get(id) ?? []), ...list]);
    for (let pass = 0; pass < 2; pass++) {
      analysis = analyzeGravityFrames(layout, beams, columns, t, inputs, { unbraced: floors.unbraced });
      // With the concentrated reactions, AND without them: each force is the worse of the two. A load added on one
      // span relieves the next span and can relieve a column of its unbalanced moment — and the reaction is a load
      // that is partly counted twice (the wall is also on the slab), so no relief is taken from it.
      if (onGrid.size) analysis = worseOf(analysis, analyzeGravityFrames(layout, beams, columns, t, inputs, { extraPoints: onGrid, unbraced: floors.unbraced }));
      beams = designBeams(layout, t, inputs, { ...beamOpts, forces: analysis.beams });
      columns = designColumns(layout, beams, t, inputs, wuSlab, analysis.columns, floors);
    }
  } catch (e) {
    if (!(e instanceof FrameError)) throw e;
    warnings.push("frame-analysis-failed");
    analysis = null;
  }
  return { beams, columns, warnings, analysis: analysis ? { frames: analysis.frames, solves: analysis.solves } : undefined };
}

/**
 * Groups beams into at most `maxTypes` types: same section first, then the
 * merges that add the least concrete. A type takes the biggest section and
 * the most steel of its members, so no beam gets less than it needs.
 */
export function standardizeBeams(beams: BeamDesign[], maxTypes = 12, firstNumber = 1) {
  type G = { b: number; h: number; members: BeamDesign[] };
  let groups: G[] = [];
  for (const bm of beams) {
    const g = groups.find((x) => x.b === bm.b && x.h === bm.h);
    if (g) g.members.push(bm);
    else groups.push({ b: bm.b, h: bm.h, members: [bm] });
  }
  const len = (g: G) => g.members.reduce((s, m) => s + m.length, 0);
  while (groups.length > maxTypes) {
    let best: [number, number, number] | null = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = 0; j < groups.length; j++) {
        if (i === j) continue;
        const b = Math.max(groups[i].b, groups[j].b), h = Math.max(groups[i].h, groups[j].h);
        const cost = len(groups[i]) * (b * h - groups[i].b * groups[i].h) + len(groups[j]) * (b * h - groups[j].b * groups[j].h);
        if (!best || cost < best[2]) best = [i, j, cost];
      }
    }
    if (!best) break;
    const [i, j] = best;
    const merged: G = { b: Math.max(groups[i].b, groups[j].b), h: Math.max(groups[i].h, groups[j].h), members: [...groups[i].members, ...groups[j].members] };
    groups = groups.filter((_, k) => k !== i && k !== j);
    groups.push(merged);
  }
  groups.sort((p, q) => q.b * q.h - p.b * p.h);
  groups.forEach((g, k) => {
    const bottom = beamBars(Math.max(...g.members.map((m) => m.bottom.area)), g.b);
    const top = beamBars(Math.max(...g.members.map((m) => m.top.area)), g.b);
    // the most stirrup steel of the members (count, diameter and legs), with the legs the type's width asks for
    const most = mostStirrups(g.members.map((m) => m.stirrups)), set = parseStirrups(most);
    const stirrups = set && set.legs < stirrupLegs(g.b) ? stirrupLabel({ ...set, legs: stirrupLegs(g.b) }) : most;
    const ok = g.members.every((m) => m.ok);
    // one type, one drawing: the side bars of the beam that asks for the most
    const side = g.members.reduce<BeamDesign["side"]>((a, m) => (m.side && (!a || m.side.count * m.side.dia ** 2 > a.count * a.dia ** 2) ? m.side : a), undefined);
    for (const m of g.members) Object.assign(m, { type: `B${k + firstNumber}`, b: g.b, h: g.h, bottom, top, stirrups, ok, ...(side ? { side } : {}) });
  });
}

/** Column bars for a section: ≥ required steel and ≥ 0.8 % of the concrete. */
export function columnBars(asReq: number, b: number, t: number): BarSet {
  const as = Math.max(asReq, COLUMN_MIN_STEEL * b * t);
  // Bars no more than 25 cm apart along each face (ECP 203): a 30×90 column
  // cannot do with six bars. The count along the long and the short side:
  const along = (side: number) => Math.max(2, Math.ceil((side - 80) / 250) + 1);
  const minCount = Math.max(4, 2 * along(Math.max(b, t)) + 2 * (along(Math.min(b, t)) - 2));
  // up to 16 bars of one diameter: the choice closest above the steel needed
  // (the first that fitted gave 16Φ20 = 5027 mm² for 4500, past the 4 % limit of a 25×50; 12Φ22 = 4561 does it)
  let best: BarSet | null = null;
  for (const dia of [16, 18, 20, 22, 25]) {
    let n = Math.max(minCount, Math.ceil(as / area(dia)));
    if (n % 2) n++;
    if (n <= Math.max(16, minCount) && (!best || n * area(dia) < best.area - 1)) best = { count: n, dia, label: `${n}Φ${dia}`, area: n * area(dia) };
  }
  if (best) return best;
  let n = Math.ceil(as / area(25));
  if (n % 2) n++;
  return { count: n, dia: 25, label: `${n}Φ25`, area: n * area(25) };
}

/**
 * Engineers use a handful of column types, not one per column. Merges the
 * sections into at most `maxTypes` types, always rounding a column up to the
 * bigger section, choosing the merges that add the least concrete.
 */
export function standardizeColumns(columns: ColumnDesign[], maxTypes = 6) {
  type G = { b: number; t: number; steel: number; members: ColumnDesign[] };
  let groups: G[] = [];
  for (const c of columns) {
    const g = groups.find((x) => x.b === c.b && x.t === c.t);
    if (g) {
      g.members.push(c);
      g.steel = Math.max(g.steel, c.bars.area);
    } else groups.push({ b: c.b, t: c.t, steel: c.bars.area, members: [c] });
  }
  while (groups.length > maxTypes) {
    let best: { i: number; j: number; cost: number } | null = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = 0; j < groups.length; j++) {
        if (i === j) continue;
        const b = Math.max(groups[i].b, groups[j].b);
        const t = Math.max(groups[i].t, groups[j].t);
        const cost =
          groups[i].members.length * (b * t - groups[i].b * groups[i].t) +
          groups[j].members.length * (b * t - groups[j].b * groups[j].t);
        if (!best || cost < best.cost) best = { i, j, cost };
      }
    }
    if (!best) break;
    const a = groups[best.i], o = groups[best.j];
    const merged: G = {
      b: Math.max(a.b, o.b),
      t: Math.max(a.t, o.t),
      steel: Math.max(a.steel, o.steel),
      members: [...a.members, ...o.members],
    };
    groups = groups.filter((_, k) => k !== best!.i && k !== best!.j);
    groups.push(merged);
  }
  groups.sort((p, q) => p.b * p.t - q.b * q.t);
  groups.forEach((g, k) => {
    const bars = columnBars(g.steel, g.b, g.t);
    for (const c of g.members) {
      c.b = g.b;
      c.t = g.t;
      c.bars = bars;
      c.ties = `Φ${TIE_DIA} @ ${columnTieSpacing(bars.dia, g.b)}`;
      c.type = `C${k + 1}`;
    }
  });
}

/**
 * Earthquake / wind moments about a column's strong and weak axis plus 0.75 of
 * its gravity moments in the same directions. When the long side's direction
 * is not known, the larger gravity moment is added to both.
 */
export function withGravity(
  m: { strong: number; weak: number },
  c: Pick<ColumnDesign, "b" | "t" | "gravity">,
  col: Pick<Column, "arch"> | undefined,
  ratio = 1,
): { strong: number; weak: number } {
  const g = c.gravity;
  if (!g) return m;
  const share = seismicAxial().high, gx = share * g.dX * ratio, gy = share * g.dY * ratio;
  const a = col?.arch;
  if (c.b === c.t) return { strong: m.strong + Math.max(gx, gy), weak: m.weak + Math.max(gx, gy) };
  if (a && a.w !== a.h) return a.w > a.h ? { strong: m.strong + gx, weak: m.weak + gy } : { strong: m.strong + gy, weak: m.weak + gx };
  return { strong: m.strong + Math.max(gx, gy), weak: m.weak + Math.max(gx, gy) };
}

/**
 * The columns that hold a transfer beam and do not carry what it gives them, even at 4 % steel — by the project's own
 * code (the check stood outside it, and was made by the Egyptian code in every project).
 */
export function failedUnderTransfers(columns: ColumnDesign[], inputs: DesignInputs): string[] {
  return withCode(inputs.profile, () =>
    columns.filter((c) => c.transferM && columnSteelWithMoments(c.b, c.t, Math.max(c.pu, c.transferM.n), c.transferM.strong, c.transferM.weak, inputs.fcu, inputs.fy) === null).map((c) => c.id));
}

/** Gravity design of the chosen system, then earthquake + wind (ECP 201) and core walls. */
export function designStructure(layout: Layout, given0: DesignInputs, building: BuildingFloors = {}) : DesignResult {
  // the beams that frame the columns, as the floors really have them (never what a caller left there from another design)
  const flexible = framingOf(given0.system, [layout, ...(building.otherFloors ?? []).map((o) => o.layout), ...(building.roof ? [building.roof.layout] : [])]);
  const inputs = given0.flexible === flexible ? given0 : { ...given0, flexible };
  // (a flat slab's punching is checked last, on every floor, with the columns the building ended with)
  // (…and a hollow-block floor's ribs, with the beams and columns the building ended with: designed again where they take more)
  // (…and a flat floor's strips, thickness and columns' loads, from the floor as one plate)
  // (…and the beams a balcony twists, with the columns at their ends)
  // (…and the columns that stand inside the façade's outer face, off the beams' axis)
  // (…and those the windows beside them hold at their jambs; what still stands in a window is said: P-318)
  return withWindowsSaid(layout, settleFaces(layout, inputs, (faced) => settleTwist(layout, faced, (twisted) => settleFlat(layout, twisted, (flat) => withPunchingSaid(layout, punchEveryFloor(layout, settleRibs(layout, flat, (given) => designWhole(layout, given, building)), flat), flat))), (quick) => designWhole(layout, quick, building)));
}

/**
 * The validation and the calculation records of a flat building again, once its punching is the final one: they were
 * made before every floor was checked with the columns that really stand under it, and named ratios that were no
 * longer the design's (P-288).
 */
function withPunchingSaid(layout: Layout, d: DesignResult, inputs: DesignInputs): DesignResult {
  const inRibs = [d, d.roof, d.basement, ...(d.otherFloors ?? [])].some((f) => f?.punching?.some((p) => p.ribs));
  if ((inputs.system !== "flat" || !d.punching) && !inRibs) return d;
  return { ...d, validation: validateDesign(layout, d, inputs), records: traceDesign(d, inputs) };
}

function designWhole(layout: Layout, inputs: DesignInputs, building: BuildingFloors): DesignResult {
  const r = withCode(inputs.profile, () => designStructureImpl(layout, inputs, building));
  // …and the columns of the pocket balconies: down to the foundations, or on the ground floor's beam (pocketCorner.ts)
  const n = Math.max(1, inputs.floors), given = building.planted ?? [];
  const pockets = n < 2 ? [] : standingPockets(layout), down = pockets.filter((p) => p.down).map((p) => p.column.id);
  if (down.length) r.warnings = [...r.warnings, `pocket-corner-down:${down.join(",")}`];
  const onBeam = pockets.filter((p) => !p.down && !given.some((q) => q.id === p.column.id)).map((p) => ({ id: p.column.id, share: (n - 1) / n }));
  if (onBeam.length) building = { ...building, planted: [...given, ...onBeam] };
  // …and the corners of the rooms on the roof
  const posts = n < 2 ? [] : layout.columns.filter((c) => c.roofPost).map((c) => ({ id: c.id, share: 1 / n }));
  if (posts.length) building = { ...building, planted: [...(building.planted ?? []), ...posts] };
  // a column that starts in mid-air: the beam that must carry it to the columns that go down (transferBeams.ts)
  if (!building.planted?.length) return r;
  let transfers = designTransferBeams(layout, r, inputs, building.planted);
  if (!transfers.length) return r;
  // The building again with those beams in its 3-D model and the columns gone from under them: the columns that hold
  // a beam, and their footings, take its reactions. (They were left to the engineer: a corner column of a hall was
  // designed for 514 kN and given 309 kN more by the beam beside it.) The beam is then sized for no less than that
  // analysis finds in it, until its section stands.
  let whole = r;
  for (let k = 0; k < 4 && transfers.some((t) => t.ok && t.below > 0); k++) {
    whole = withCode(inputs.profile, () => designStructureImpl(layout, inputs, { ...building, transfers }));
    const next = designTransferBeams(layout, r, inputs, building.planted, whole.model3d?.transfers);
    const same = next.every((t, q) => t.ok === transfers[q].ok && t.h === transfers[q].h);
    transfers = next;
    if (same) break;
  }
  const bad = transfers.filter((t) => !t.ok);
  const weak = failedUnderTransfers(whole.columns, inputs);
  return {
    ...whole,
    ...(weak.length ? { columns: whole.columns.map((c) => (weak.includes(c.id) ? { ...c, ok: false } : c)) } : {}),
    transfers,
    // the calculation records again, with the transfer beams in them
    records: traceDesign({ ...whole, transfers }, inputs),
    warnings: [...whole.warnings, ...(down.length && whole !== r ? [`pocket-corner-down:${down.join(",")}`] : []), ...(weak.length ? [`transfer-column-failed:${weak.join("، ")}`] : []), `transfer-beams:${transfers.map((t) => t.column).join(",")}`, ...(onBeam.length ? [`pocket-corner:${onBeam.map((p) => p.id).join(",")}`] : []), ...(bad.length ? [`transfer-failed:${bad.map((t) => t.column).join(",")}`] : [])],
  };
}

/** columns × storeys above which the building is not run in 3-D (a 200-column tower of 12 storeys still is) */
export const MAX_3D_COLUMN_STOREYS = 2600;

/** The floors of the building that differ from the design floor (floorDesign.ts). */
export interface BuildingFloors {
  otherFloors?: OtherFloorLayout[];
  /** the roof's own plan, when the engineer edited the floors one by one (floorEdits.ts); left out: the plan of the floor under it */
  roof?: Pick<OtherFloorLayout, "layout" | "ids" | "ended">;
  /** columns that start in mid-air (a floor below does not reach them), with the share of the building's floors standing on each */
  planted?: import("./transferBeams").PlantedColumn[];
  /**
   * The ground floor's own plan on the building's columns: the slab over a basement carries the ground floor, and is
   * made from it. It was made from the plan the columns start from — an upper floor's stair well and bathrooms under
   * the ground floor's shops (P-317).
   */
  ground?: Pick<OtherFloorLayout, "layout" | "ids" | "ended"> & { title: string };
  /** the ground floor has a plan of its own that could not be laid over the building: said with the design */
  groundUnlaid?: boolean;
  /** the beams already sized for them: in the 3-D model, their reactions on the columns that hold them */
  transfers?: import("./transferBeams").TransferBeamDesign[];
}

/**
 * Each different floor designed from its own plan (one floor of gravity
 * design on the building's columns), and what it changes on every column:
 * `count` floor slabs carry this floor's load instead of the design floor's.
 */
function designOtherFloors(layout: Layout, inputs: DesignInputs, n: number, building: BuildingFloors) {
  const list = (building.otherFloors ?? []).filter((o) => o.layout.slabs.length > 0);
  if (n < 2 || (!list.length && !building.roof)) return null;
  const { others: counts } = shareFloorSlabs(n, list.map((o) => o.count));
  // (slabs named one by one: the building may have fewer storeys now than when they were edited)
  list.forEach((o, k) => { if (o.levels) counts[k] = o.levels.filter((l) => l < n).length; });
  // the design floor's own load on each column (one floor)
  const typical = designGravity(layout, { ...inputs, floors: 1, faceNeeds: undefined, twistNeeds: inputs.twistNeeds && { beams: inputs.twistNeeds.beams } });
  const typicalLoad = new Map(typical.columns.map((c) => [c.id, c.perFloor ?? 0]));
  const change: Record<string, number> = {};
  const floors: OtherFloorDesign[] = [];
  const tops: (OtherFloorLayout["top"])[] = [];
  const ribsOf = (k: number) => ({ ribNeeds: inputs.ribNeedsOf?.[`O${k}`] });
  const add = (o: OtherFloorLayout, count: number) => {
    const under = (o.levels ?? []).map((l) => storeyHeights({ ...inputs, floors: n })[l - 1]).filter((h) => h > 0);
    const g = designGravity(o.layout, { ...inputs, floors: 1, faceNeeds: undefined, twistNeeds: inputs.twistNeeds?.floors?.[floors.length], ...ribsOf(floors.length) }, { storeyUnder: under.length ? Math.min(...under) : inputs.floorHeight });
    const columnLoads: Record<string, number> = {};
    for (const c of g.columns) {
      const id = o.ids[c.id];
      if (id) columnLoads[id] = (columnLoads[id] ?? 0) + (c.perFloor ?? 0);
    }
    // this floor's own sloped walls have their own beams
    // (…and the beams the engineer drew on it, less those he took out)
    const out = new Set(o.layout.skipSloped ?? []);
    const sloped = o.layout.slopedWalls?.length || o.layout.freeBeams?.length ? designSlopedBeams(o.layout, g.slabThickness, inputs, o.layout.slopedWalls ?? [], o.layout.freeBeams ?? []).filter((b) => b.freeUid || !out.has(slopedKey(b))) : [];
    for (const c of layout.columns) change[c.id] = (change[c.id] ?? 0) + count * ((columnLoads[c.id] ?? 0) - (typicalLoad.get(c.id) ?? 0));
    floors.push({
      title: o.title,
      count,
      below: !!o.below,
      ...(o.levels && count > 0 ? { levels: o.levels } : {}),
      slabThickness: g.slabThickness,
      thinSlabThickness: g.thinSlabThickness,
      system: g.system,
      slabs: g.slabs,
      beams: g.beams,
      quantities: g.quantities,
      ...(g.punching ? { punching: g.punching } : {}),
      floorLoad: Math.round(g.columns.reduce((s, c) => s + (c.perFloor ?? 0), 0)),
      columnLoads,
      ended: o.ended,
      ...(o.terrace ? { terrace: o.terrace } : {}),
      layout: o.layout,
      ids: o.ids,
      ...(sloped.length ? { slopedBeams: sloped } : {}),
      ...(o.layout.cantilevers?.length ? { cantilevers: onSlopedBeams(o.layout, designBalconies(o.layout, g.slabs, g.slabThickness, inputs), sloped) } : {}),
      beamWalls: o.layout.beams.filter((b) => carriedWall(b)).map((b) => ({ t: carriedWall(b), len: b.length })),
      warnings: g.warnings,
    });
    tops.push(o.top);
  };
  list.forEach((o, k) => { if (counts[k] > 0) add(o, counts[k]); });
  if (!floors.length && !building.roof) return null;
  // the roof over a floor whose slab also covers rooms of the floor below: a plan of its own (no floor slab has it)
  const topPlan = floorSequence(n, floors)[n - 2] ?? null;
  const top = topPlan !== null ? tops[topPlan] : undefined;
  let roofOn: number | undefined;
  if (building.roof) { add({ title: topPlan !== null ? floors[topPlan].title : "", count: 0, below: topPlan !== null ? floors[topPlan].below : false, ...building.roof }, 0); roofOn = floors.length - 1; }
  else if (topPlan !== null && top) { const f = floors[topPlan]; add({ title: f.title, count: 0, below: f.below, ...top }, 0); roofOn = floors.length - 1; }
  return { floors, change, roofOn };
}

function designStructureImpl(layout: Layout, inputs: DesignInputs, building: BuildingFloors = {}): DesignResult {
  // Essential data is never assumed: no design without it.
  const { missing } = checkDesignInputs(inputs);
  if (missing.length) throw new MissingDataError(missing);
  // The roof first (lighter: no partitions, a parapet, roof finishes): its load
  // on each column goes on top of the typical floors. A one-storey building's
  // only slab is its roof.
  const n = Math.max(1, inputs.floors);
  const roofIn = roofInputsOf(inputs);
  const roofLay = roofLayoutOf(layout);
  const parapet = { wallHeight: ROOF.parapetHeight * 1000, storeyUnder: storeyHeights(inputs)[n - 1] };
  // floors that differ from the design floor: their own loads replace the design floor's on `count` slabs
  const other = designOtherFloors(layout, inputs, n, building);
  // The roof is built on the floor under it. Over a set-back floor it has that floor's plan, and the columns that
  // ended below carry none of it; over a gallery round an open hall it is the building's own (the hall's roof).
  const topPlan = other ? other.roofOn ?? floorSequence(n, other.floors)[n - 2] ?? null : null;
  const under = topPlan !== null && other && (building.roof || !galleryFloor(other.floors[topPlan].layout)) ? other.floors[topPlan] : null;
  const overLay = under ? roofLayoutOf(under.layout) : roofLay;
  const roofDesign = n > 1 && layout.slabs.length ? designGravity(overLay, { ...roofIn, floors: 1, ribNeeds: inputs.ribNeedsOf?.roof }, parapet) : null;
  const roofLoad = roofDesign ? new Map(under ? layout.columns.map((c) => [c.id, 0] as [string, number]) : []) : undefined;
  if (roofDesign && roofLoad) for (const c of roofDesign.columns) { const id = under ? under.ids[c.id] : c.id; if (id) roofLoad.set(id, c.perFloor ?? 0); }
  // A basement: the ground floor slab over it (the ground floor's own use and
  // walls) is one more floor on the columns, and the basement one more storey.
  const bm = inputs.basement;
  const groundLive = bm ? Math.max(bm.groundLive, BASEMENT.groundLiveMin) : 0;
  // …from the ground floor's own plan, where it has one (P-317)
  const ownGround = bm && building.ground?.layout.slabs.length ? building.ground : undefined;
  const groundSlab = bm && layout.slabs.length ? designGravity(ownGround?.layout ?? layout, { ...inputs, liveLoad: groundLive, floors: 1, ribNeeds: inputs.ribNeedsOf?.ground }, { storeyUnder: bm.height }) : null;
  // (by the building's column ids; a column that plan does not reach carries none of it)
  const basementLoad = groundSlab ? new Map(layout.columns.map((c) => [c.id, 0] as [string, number])) : undefined;
  if (groundSlab && basementLoad) for (const c of groundSlab.columns) { const id = ownGround ? ownGround.ids[c.id] : c.id; if (id) basementLoad.set(id, (basementLoad.get(id) ?? 0) + (c.perFloor ?? 0)); }
  // The stair room and water tanks on the roof: straight down the core columns, every storey.
  const room = roofRoomLoads(layout, inputs);
  // the special elements: a dome over the hall on the columns round it (every storey below)
  const special = specialElements(layout, inputs);
  // the boundary wall, the ramp, the entrances' slabs, the pool: the pool's beams stand on the building's columns
  const site = designSite(layout, inputs);
  const roofExtras: Record<string, number> = { ...(room?.perColumn ?? {}) };
  for (const [id, kN] of [...Object.entries(special?.perColumn ?? {}), ...Object.entries(site?.pool?.perColumn ?? {})]) roofExtras[id] = (roofExtras[id] ?? 0) + kN;
  // (a dome is all dead load)
  const onRoof = (room?.mass ?? 0) + Object.values(special?.perColumn ?? {}).reduce((s, v) => s + v, 0) / DEAD_FACTOR;
  const extraLoad = mergeLoads(mergeLoads(basementLoad, Object.keys(roofExtras).length ? roofExtras : undefined), other?.change);
  const below = { extraLoad, extraHeight: bm?.height };
  // columns of a hall open to the floor below pass the gallery's level unheld: their unbraced height is the storeys together
  const unbraced = n > 1 && building.otherFloors?.length ? unbracedHeights(layout.columns, storeyHeights(inputs), building.otherFloors.filter((o) => o.layout.slabs.length > 0)) : undefined;
  const gravity = (sway?: Sway) => (n > 1 ? designGravity(layout, { ...inputs, sway }, { roofLoad, ...below, ...(unbraced?.size ? { unbraced } : {}) }) : designGravity(roofLay, { ...roofIn, sway }, { ...parapet, ...below }));
  let r = gravity();
  // Held by walls or not (bracing.ts): the columns sized once say how far a storey moves, and are sized again with it.
  if (inputs.flexible !== undefined) r = { ...r, flexible: inputs.flexible };
  if (family === "ECP" && r.columns.length) {
    const deep = r.beams.filter((b) => b.h > 0).map((b) => b.h), service = r.columns.reduce((s, c) => s + (c.axial ?? c.pu / 1.1), 0) / 1.45;
    const sway = swayOf(layout, r.columns, deep.length && !flexibleFraming(inputs) ? Math.min(...deep) : r.slabThickness, tallestStorey(inputs), inputs, { height: buildingHeight(inputs) + (bm?.height ?? 0), storeys: n + (bm ? 1 : 0), service });
    if (sway) r = { ...gravity(sway), sway, ...(inputs.flexible !== undefined ? { flexible: inputs.flexible } : {}) };
  }
  if (bm && groundSlab) {
    const wall = designRetainingWall(bm, inputs, outlineLength(layout));
    // concrete of every storey above the basement floor: typical floors, the roof, the ground slab
    const storeys = n > 1
      ? (n - 1) * r.quantities.concrete + (roofDesign?.quantities.concrete ?? r.quantities.concrete) + groundSlab.quantities.concrete
      : r.quantities.concrete + groundSlab.quantities.concrete;
    const uplift = checkUplift(bm, inputs, layout, { floors: storeys, wall, columns: r.columns });
    r = {
      ...r,
      basement: {
        slabThickness: groundSlab.slabThickness,
        slabs: groundSlab.slabs,
        beams: groundSlab.beams,
        ...(groundSlab.punching ? { punching: groundSlab.punching } : {}),
        floorLoad: Math.round(groundSlab.columns.reduce((s, c) => s + (c.perFloor ?? 0), 0)),
        columnLoads: Object.fromEntries(basementLoad ?? []),
        ...(ownGround ? { layout: ownGround.layout, ids: ownGround.ids, plan: ownGround.title } : {}),
        wall,
        ...(uplift ? { uplift } : {}),
      },
    };
    if (uplift && !uplift.ok) r = { ...r, warnings: [...r.warnings, uplift.needsAnchors ? "uplift-anchors" : "uplift-fails"] };
    else if (uplift) r = { ...r, warnings: [...r.warnings, "uplift-floor"] };
  }
  if (roofDesign)
    r = {
      ...r,
      roof: {
        slabThickness: roofDesign.slabThickness,
        ...(roofDesign.thinSlabThickness !== undefined ? { thinSlabThickness: roofDesign.thinSlabThickness } : {}),
        ...(under && topPlan !== null ? { layout: overLay, ids: under.ids, floor: topPlan } : {}),
        slabs: roofDesign.slabs,
        beams: roofDesign.beams,
        ...(roofDesign.punching ? { punching: roofDesign.punching } : {}),
        quantities: roofDesign.quantities,
        floorLoad: Math.round(roofDesign.columns.reduce((s, c) => s + (c.perFloor ?? 0), 0)),
        columnLoads: Object.fromEntries(roofLoad ?? []),
      },
    };
  if (other) {
    const bad = other.floors.flatMap((f, k) => (f.slopedBeams ?? []).filter((b) => !b.ok).map((b) => `F${k + 1}-${b.id}`));
    const open = other.floors.flatMap((f, k) => (f.slopedBeams ?? []).filter((b) => b.supports.some((s) => s.kind === "new")).map((b) => `F${k + 1}-${b.id}`));
    const past = other.floors.flatMap((f) => (f.count > 0 ? f.layout.cantilevers ?? [] : []).filter((c) => c.projects)), far = Math.max(0, ...past.map((c) => c.projection));
    const bare = other.floors.flatMap((f, k) => (f.count > 0 && f.layout.warnings.some((w) => w.startsWith("terrace-bare:")) ? [f.title || `F${k + 1}`] : []));
    r = { ...r, otherFloors: other.floors, warnings: [...r.warnings, ...(past.length ? [`floor-stands-out:${(far / 1000).toFixed(2)}`] : []), ...(other.floors.some((f) => f.count > 0 && f.layout.warnings.some((w) => w.startsWith("open-corner:"))) ? [`open-corner-above:${other.floors.filter((f) => f.count > 0 && f.layout.warnings.some((w) => w.startsWith("open-corner:"))).length}`] : []), ...(bare.length ? [`terrace-bare:${bare.join("، ")}`] : []), ...new Set(other.floors.flatMap((f) => (f.count > 0 ? f.layout.warnings.filter((w) => w.startsWith("yard-cover:") || w.startsWith("panel-level:") || w.startsWith("edge-lines-outside:") || w === "ramp-not-designed").map((w) => (w.startsWith("edge-lines-outside:") && f.title ? `edge-lines-outside:${f.title} — ${w.slice(19)}` : w)) : []))), ...archApartOf(layout, other.floors), `other-floors:${other.floors.filter((f) => f.count > 0).length}`, ...(bad.length ? [`sloped-beam-failed:${bad.join(",")}`] : []), ...(open.length ? [`sloped-beam-support:${open.join(",")}`] : [])] };
  }
  // a different floor was given (a mezzanine's plan) but the number of floors leaves it no slab: it is NOT designed — said,
  // so that it is not taken as part of the design (a mosque: ground plan + mezzanine plan, floors = 1)
  else if ((building.otherFloors ?? []).some((o) => o.layout.slabs.length > 0)) r = { ...r, warnings: [...r.warnings, `other-floors-left:${(building.otherFloors ?? []).filter((o) => o.layout.slabs.length > 0).map((o) => o.title).join("، ")}`] };
  if (room) r = { ...r, roofRoom: room, warnings: [...r.warnings, `roof-room:${Object.keys(room.perColumn).join(",")}`] };
  if (site) {
    const seen: NonNullable<DesignResult["floorStairs"]> = [], centre = (s: Stair) => ({ x: (s.min.x + s.max.x) / 2, y: (s.min.y + s.max.y) / 2 }), same = (a: Stair, b: Stair) => Math.hypot(centre(a).x - centre(b).x, centre(a).y - centre(b).y) < 1200;
    for (const o of building.otherFloors ?? []) for (const s of o.layout.stairs ?? []) {
      if ((layout.stairs ?? []).some((q) => same(q, s))) continue;
      const was = seen.find((q) => same(q.stair, s));
      if (was) { was.count += o.count; continue; }
      const id = `ST${(layout.stairs?.length ?? 0) + seen.length + 1}`;
      seen.push({ stair: { ...s, id }, design: { ...designStair(s, inputs), id }, count: o.count });
    }
    r = { ...r, site, ...(seen.length ? { floorStairs: seen } : {}), warnings: [...r.warnings, ...site.notes] };
  }
  if (ownGround && groundSlab && r.basement) {
    // its plan stands among the floors' own plans, with no floor slab to its name (as the roof's own plan does): the
    // analysis model, the 3-D building and the sheets take every plan from there
    const entry: OtherFloorDesign = {
      title: ownGround.title, count: 0, below: true,
      slabThickness: groundSlab.slabThickness, thinSlabThickness: groundSlab.thinSlabThickness, system: groundSlab.system,
      slabs: r.basement.slabs, beams: r.basement.beams, quantities: groundSlab.quantities,
      ...(r.basement.punching ? { punching: r.basement.punching } : {}),
      floorLoad: r.basement.floorLoad, columnLoads: r.basement.columnLoads, ended: ownGround.ended,
      layout: ownGround.layout, ids: ownGround.ids,
      beamWalls: ownGround.layout.beams.filter((b) => carriedWall(b)).map((b) => ({ t: carriedWall(b), len: b.length })),
      warnings: groundSlab.warnings,
    };
    const list = [...(r.otherFloors ?? []), entry];
    r = { ...r, otherFloors: list, basement: { ...r.basement, floor: list.length - 1 } };
  }
  if (bm && building.groundUnlaid) r = { ...r, warnings: [...r.warnings, "ground-plan-unlaid"] };
  if (special) {
    r = { ...r, special: special.result };
    if (special.result.dome) r = { ...r, warnings: [...r.warnings, special.result.dome.columns.length ? `special-dome:${special.result.dome.columns.length}` : "special-dome-unplaced"] };
  }
  if (!layout.slabs.length) return r;
  const lateralOf = (d: DesignResult, secondOrder?: { x: number; y: number }, wallThickness?: number) =>
    designLateral(layout, d, inputs, {
      planted: !!building.planted?.length,
      secondOrder,
      wallThickness,
      onRoof,
      pool: site?.pool?.mass,
      zone: inputs.seismicZone ?? 1,
      soil: inputs.soilClass ?? soilClassFor(inputs.soilSource),
      windSpeed: inputs.windSpeed ?? 33, // listed as an assumption when not given (ECP)
      windTerrain: inputs.windTerrain ?? "B", // listed as an assumption when not given (ECP)
      ss: inputs.ss,
      s1: inputs.s1,
      sds: inputs.sds,
      sd1: inputs.sd1,
      siteClass: inputs.siteClass ?? "D", // listed as an assumption when not given (SBC / ASCE)
      agR: inputs.agR,
      groundType: inputs.groundType ?? "C", // listed as an assumption when not given (EN 1998)
    });
  let lateral = lateralOf(r);
  // Too much drift: stiffen the frames the way an engineer would — widen the
  // columns 50 mm at a time (narrow side first), up to +300 mm.
  let enlarged = 0;
  while (lateral.warnings.includes("drift") && enlarged < MAX_DRIFT_ENLARGE) {
    enlarged += 50;
    r = {
      ...r,
      columns: r.columns.map((c) => (c.b < c.t ? { ...c, b: c.b + 50 } : { ...c, t: c.t + 50 })),
    };
    lateral = lateralOf(r);
  }
  const warnings = [...r.warnings];
  if (enlarged) warnings.push(`columns-enlarged-drift:+${enlarged / 10}`);
  // Columns for axial load + the earthquake / wind moments of the frames (ground storey).
  const colById = new Map(layout.columns.map((k) => [k.id, k]));
  /** the columns' steel for their axial load with the lateral moments of `lat`: raised where needed, never lowered */
  const withLateralMoments = (cols: ColumnDesign[], lat: LateralResult, warn: string[]): ColumnDesign[] => {
    const mOf = new Map(lat.columnMoments.map((m) => [m.id, m]));
    const out = cols.map((c) => {
      const m = mOf.get(c.id), cases = lat.columnCases?.[c.id];
      if (!cases && (!m || (m.strong <= 0 && m.weak <= 0))) return c;
      // the gravity moment is there during the earthquake too: 0.75 of it (as Pu)
      const byHand = () => { const g = withGravity(m!, c, colById.get(c.id)); return columnSteelWithMoments(c.b, c.t, c.pu, g.strong, g.weak, inputs.fcu, inputs.fy); };
      // from the analysis (the lowest storey here, the others in the schedule: levels.ts); with walls, the frames' own part as well
      const inModel = cases ? swaySteel(c.b, c.t, cases[0] ?? [], inputs.fcu, inputs.fy) : 0, hand = m && (!cases || lat.walls.length) ? byHand() : 0;
      const as = inModel === null || hand === null ? null : Math.max(inModel, hand);
      if (as === null) {
        if (!warn.some((w) => w.startsWith("column-pm-failed"))) warn.push("column-pm-failed");
        return { ...c, ok: false, notes: c.notes.includes("pm") ? c.notes : [...c.notes, "pm"] };
      }
      if (as <= c.bars.area) return c;
      return { ...c, bars: columnBars(as, c.b, c.t), notes: c.notes.includes("pm") ? c.notes : [...c.notes, "pm"] };
    });
    // one reinforcement per column type: the heaviest member decides
    const heaviest = new Map<string, BarSet>();
    for (const c of out) if (!heaviest.has(c.type) || heaviest.get(c.type)!.area < c.bars.area) heaviest.set(c.type, c.bars);
    for (const c of out) c.bars = heaviest.get(c.type) ?? c.bars;
    return out;
  };
  const fromModel = inputs.columnsFromModel !== false;
  const handWarnings: string[] = [], byHand = withLateralMoments(r.columns, lateral, handWarnings);
  const analysed = fromModel && layout.columns.length * n <= MAX_3D_COLUMN_STOREYS;
  const columns = analysed ? r.columns : byHand;
  if (!analysed) warnings.push(...handWarnings);
  if (columns.some((c) => c.notes.includes("pm"))) warnings.push("lateral-column-moment");
  if (columns.some((c) => c.notes.includes("gravity-moment-failed"))) warnings.push("column-gravity-failed");
  else if (columns.some((c) => c.notes.includes("gravity-moment"))) warnings.push("column-gravity-moment");
  if (columns.some((c) => c.notes.includes("slender"))) warnings.push("column-slender");
  {
    const tallIds = columns.filter((c) => c.notes.includes("double-height")).map((c) => c.id), very = columns.filter((c) => c.notes.includes("very-slender")).map((c) => c.id);
    if (tallIds.length) warnings.push(`column-double-height:${tallIds.join("، ")}`);
    if (very.length) warnings.push(`column-very-slender:${very.join("، ")}`);
  }
  if (r.beams.some((b) => b.notes.includes("deflection"))) warnings.push("beam-deflection");
  for (const b of r.beams) if (b.notes.includes("hidden-dropped")) warnings.push(`hidden-dropped:${b.id}`);
  // slabs that are not rectangles: designed from their own plate analysis — or, with no outline to analyse, as their rectangle
  { const plated = r.slabs.filter((s) => s.plate).map((s) => s.id), assumed = r.slabs.filter((s) => s.notes.includes("rectangle-assumed")).map((s) => s.id);
    if (plated.length) warnings.push(`plate-slabs:${plated.join(",")}`);
    if (assumed.length) warnings.push(`slab-rectangle-assumed:${assumed.join(",")}`); }
  // stairs found on the plan: their waist slabs
  const stairs = (layout.stairs ?? []).map((s) => { const d = designStair(s, inputs); return { ...d, supports: stairSupports(s, d, layout) }; });
  { // what the plan does not show under a stair: said by name, no support is invented
    const foot = stairs.filter((s) => s.supports && (!s.supports.floor || s.supports.floor.gap > FOOT_ON)).map((s) => s.id);
    const ends = stairs.filter((s) => s.supports?.ends.some((e) => !e.held)).map((s) => s.id), unknown = stairs.filter((s) => !s.supports).map((s) => s.id);
    if (foot.length) warnings.push(`stair-foot:${foot.join("، ")}`);
    if (ends.length) warnings.push(`stair-landing-support:${ends.join("، ")}`);
    if (unknown.length) warnings.push(`stair-supports-unknown:${unknown.join("، ")}`); }
  if (stairs.length) warnings.push(`stairs-found:${stairs.length}`);
  if (stairs.some((s) => s.notes.includes("stair-riser"))) warnings.push("stair-riser");
  if (stairs.some((s) => !s.ok)) warnings.push("stair-thicken");
  // balconies: their slabs (their loads are already on the beams and columns)
  const cantilevers = designBalconies(layout, r.slabs, r.slabThickness, inputs);
  // the balconies of the floors with a plan of their own are named by their floor (F1-K2)
  const everyBalcony = [...cantilevers, ...(r.otherFloors ?? []).flatMap((f, k) => (f.count > 0 ? f.cantilevers ?? [] : []).map((c) => ({ ...c, id: `F${k + 1}-${c.id}` })))];
  if (cantilevers.length) warnings.push(`cantilevers-found:${cantilevers.length}`);
  // a balcony with no slab behind its beam twists the beam: found and said — torsion is not designed here
  { const twist = everyBalcony.filter((c) => !c.backed).map((c) => `${c.id} (${c.beamId})`);
    if (twist.length) warnings.push(`balcony-torsion:${twist.join("، ")}`);
    const added = everyBalcony.filter((c) => c.ribsAdded).map((c) => `${c.id} (${c.beamId})`);
    if (added.length) warnings.push(`balcony-ribs-added:${added.join("، ")}`); }
  if (stairs.some((s) => s.notes.includes("stair-landing-beam"))) warnings.push("stair-landing-beam");
  if (everyBalcony.some((c) => !c.ok)) warnings.push("cantilever-thicken");
  // what is still by the Egyptian code's rules in a project of another code: said (codes/methods.ts)
  if (family !== "ECP") warnings.push(`${family === "ACI" ? "code-preliminary" : "code-mixed"}:${codeNames().concrete}`);
  if (lateral.needsDynamic) warnings.push("lateral-dynamic");
  for (const why of lateral.reasons) warnings.push(`lateral-${why}`);
  for (const w of lateral.warnings) warnings.push(`lateral-${w}`);
  // A beam under every sloped wall (slopedBeams.ts). Designed here — it used to be added by the page after the
  // design was finished, so the beams stood on the sheets and in the bar schedule and in neither the analysis
  // model nor the 3-D view (a mosque: ten of them, the longest 9.4 m).
  const everySloped = layout.slopedWalls?.length || layout.freeBeams?.length ? designSlopedBeams(layout, r.slabThickness, inputs, layout.slopedWalls ?? [], layout.freeBeams ?? []) : [];
  // The beams under sloped walls the engineer took out: not designed, not in the model, not on the sheets. The walls
  // stay — their weight is on the slab panels they stand on, as it always was — and the design says which were left
  // without a beam. The others keep their names (SB3 stays SB3).
  const skip = new Set(layout.skipSloped ?? []);
  const slopedBeams = skip.size ? everySloped.filter((b) => b.freeUid || !skip.has(slopedKey(b))) : everySloped;
  if (slopedBeams.length < everySloped.length) warnings.push(`sloped-beam-removed:${everySloped.filter((b) => !slopedBeams.includes(b)).map((b) => b.id).join("، ")}`);
  const underWalls = slopedBeams.filter((b) => !b.freeUid).length, drawnBeams = slopedBeams.filter((b) => b.freeUid);
  // a small building beside this one on the same plan (P-230): it is still designed as part of it, floor over floor — said
  for (const ids of blocksApart([layout, ...(r.otherFloors ?? []).map((f) => f.layout)])) warnings.push(`block-apart:${ids.join("، ")}`);
  // sloped walls standing beside the building (a minaret's base): not this floor's, no beam — said
  const detached = layout.slopedWalls?.length ? detachedSlopedWalls(layout, layout.slopedWalls) : [];
  if (detached.length) warnings.push(`sloped-detached:${detached.length}`);
  // short sloped walls in the middle of a slab, with no support near: on the slab, without a beam — said
  const onSlab = layout.slopedWalls?.length ? slopedWallsOnSlab(layout, inputs, layout.slopedWalls) : [];
  if (onSlab.length) warnings.push(`sloped-on-slab:${onSlab.length}`);
  // the engineer's own beams: listed, and what they do not carry said (the slab is not divided by them)
  if (drawnBeams.length) warnings.push(`free-beams:${drawnBeams.map((b) => b.id).join("، ")}`);
  if (slopedBeams.length) {
    if (underWalls) warnings.push(`sloped-beams:${underWalls}`);
    const failed = slopedBeams.filter((b) => !b.ok).map((b) => b.id);
    if (failed.length) warnings.push(`sloped-beam-failed:${failed.join(",")}`);
    // an end that rests on nothing: the engineer adds a column there, or the beam is a cantilever he must check
    const open = slopedBeams.filter((b) => b.supports.some((s) => s.kind === "new")).map((b) => b.id);
    if (open.length) warnings.push(`sloped-beam-support:${open.join(",")}`);
    // the grid beams designed for a concentrated reaction of one of them
    const onBeams = [...new Set(slopedBeams.flatMap((b) => b.supports.filter((s) => s.kind === "beam" && s.ref).map((s) => s.ref!)))];
    if (onBeams.length) warnings.push(`sloped-on-beams:${onBeams.join("، ")}`);
  }
  // columns the architect drew turned: kept at their angle in the analysis, the 3-D view and on the sheets
  { const turned = layout.columns.filter((c) => c.arch?.angle).map((c) => c.id); if (turned.length) warnings.push(`column-turned:${turned.join(",")}`); }
  const pre = { ...r, columns, lateral, warnings, stairs, cantilevers: onSlopedBeams(layout, cantilevers, slopedBeams), ...(slopedBeams.length ? { slopedBeams } : {}), ...(building.transfers ? { transfers: building.transfers } : {}) };
  // the whole building in 3-D (as in ETABS): the design is raised wherever the analysis needs more
  // A plan read as hundreds of columns (a site plan, several buildings on one sheet, a wrong scale)
  // would keep the 3-D solver busy for many minutes and freeze the engineer's browser: such a
  // model is not analysed, the design says so, and the sanity check stops the drawings.
  const tooLarge = layout.columns.length * n > MAX_3D_COLUMN_STOREYS;
  // The geometry is checked before the model goes to the analysis (geometryCheck.ts): slabs' outlines,
  // overlaps, gaps, beams' supports, columns up the building, levels, units. A failure there means the
  // model is not what was drawn: it is not analysed in 3-D, and the design says why.
  const geometry = checkGeometry(layout, { inputs, sloped: slopedBeams.map((b) => ({ id: b.id, supports: b.supports.map((s) => ({ at: s.at, kind: s.kind })) })), floors: (building.otherFloors ?? []).filter((o) => o.layout.columns.length > 0).map((o) => ({ title: o.title, layout: o.layout })), built: (r.otherFloors ?? []).map((f) => ({ layout: f.layout, sloped: f.slopedBeams ?? [] })) });
  if (!geometry.ok) warnings.push(`geometry-failed:${geometry.items.filter((i) => i.status === "fail").map((i) => i.id).join(",")}`);
  const helpers3d = { flexureSteel, beamBars, columnBars, columnAxialSteel, standardizeBeams };
  type Checked = NonNullable<ReturnType<typeof check3d>>;
  /** one more round of the check on top of another: what both raised */
  const onTop = (was: Checked["check"], now: Checked["check"]): Checked["check"] => {
    const both = (p: string[], q: string[]) => [...new Set([...p, ...q])];
    return { ...now, before: was.before, worst: was.worst, dropped: both(was.dropped, now.dropped), upgraded: { beams: both(was.upgraded.beams, now.upgraded.beams), columns: both(was.upgraded.columns, now.upgraded.columns) } };
  };
  // The concrete walls, the drift and the columns' moments from the analysis itself (wallDesign.ts, P-211). The walls of a
  // shaft known by its opening alone are made thicker while they or the drift fail; a drawn wall keeps its thickness.
  const settleWalls = (c: Checked, so?: { x: number; y: number }): Checked => {
    let at = c;
    for (let k = 0; ; k++) {
      const lat = designWalls(at.results, at.design, inputs);
      if (!lat.analysed) return at;
      const guessed = lat.walls.filter((w) => !(at.results.model.joined?.has(w.id))), t = Math.max(0, ...guessed.map((w) => w.thickness));
      const more = k < 4 && guessed.length && t < 400 && (guessed.some((w) => !w.ok) || !lat.drift.ok) ? check3d(layout, { ...at.design, lateral: lateralOf(at.design, so, t + 50) }, inputs, helpers3d) : null;
      if (more) { at = { ...more, check: onTop(at.check, more.check) }; continue; }
      const warn = at.design.warnings.filter((w) => w !== "lateral-drift" && w !== "lateral-wall-failed" && w !== "lateral-inadequate" && w !== "lateral-dynamic");
      const cols = withLateralMoments(at.design.columns, lat, warn);
      if (cols.some((q) => q.notes.includes("pm")) && !warn.includes("lateral-column-moment")) warn.push("lateral-column-moment");
      if (lat.needsDynamic) warn.push("lateral-dynamic");
      for (const w of [...lat.reasons, ...lat.warnings]) if (!warn.includes(`lateral-${w}`)) warn.push(`lateral-${w}`);
      return { ...at, design: { ...at.design, columns: cols, lateral: lat, warnings: warn } };
    }
  };
  const first3 = tooLarge || !geometry.ok ? null : check3d(layout, pre, inputs, helpers3d);
  // not analysed: the walls' forces are the simple method's, too small in a tall building
  if (!first3 && lateral.walls.length) { warnings.push("lateral-walls-not-analysed"); if (!warnings.includes("lateral-dynamic")) warnings.push("lateral-dynamic"); pre.lateral = { ...lateral, needsDynamic: true }; }
  // The columns from the analysis' own forces (columnSway.ts, P-215): more steel, and where more than 3 % would be asked at any
  // storey a longer section (as scheduleSteel does), with the building analysed again: a larger column draws more.
  const swayGrown = new Set<string>();
  // …and where the frames alone hold the building, stiffer columns while the analysis finds more drift than the code lets (P-313)
  const driftGrown = new Set<string>();
  const settleColumns = (c: Checked, so?: { x: number; y: number }): Checked => {
    let at = settleWalls(c, so);
    if (!fromModel) return at;
    for (let k = 0, stiffer = 0, heavier = 0; ; k++) {
      const lat = columnsFromModel(at.results, at.design);
      if (!lat.columnCases) return at;
      const tooMuch = (b: number, t: number, of: ColumnDesign[]) => of.some((q) => (lat.columnCases![q.id] ?? []).some((cs) => cs.length && (swaySteel(b, t, cs, inputs.fcu, inputs.fy) ?? Infinity) > PREFERRED_MAX_STEEL * b * t));
      const size = new Map<string, { b: number; t: number }>();
      if (k < 6) for (const type of new Set(at.design.columns.map((q) => q.type))) {
        const of = at.design.columns.filter((q) => q.type === type);
        let { b, t } = of[0];
        for (let s = 0; s < 3 && tooMuch(b, t, of); s++) { if (t >= b) t += 50; else b += 50; }
        if (b !== of[0].b || t !== of[0].t) size.set(type, { b, t });
      }
      if (size.size) {
        const columns = at.design.columns.map((q) => { const s = size.get(q.type); return s ? { ...q, ...s, bars: columnBars(Math.max(q.bars.area, COLUMN_MIN_STEEL * s.b * s.t), s.b, s.t), notes: q.notes.includes("resized") ? q.notes : [...q.notes, "resized"] } : q; });
        const more = check3d(layout, { ...at.design, columns }, inputs, helpers3d);
        for (const q of size.keys()) swayGrown.add(q);
        if (more) { at = settleWalls({ ...more, check: onTop(at.check, more.check) }, so); continue; }
      }
      // sections that grew weigh more, and the earthquake with them: its force is taken again from the building as it is now
      const guess = Math.max(0, ...(at.design.lateral?.walls ?? []).filter((w) => !at.results.model.joined?.has(w.id)).map((w) => w.thickness));
      const again = heavier < 6 ? lateralOf(at.design, so, guess) : null;
      if (again && at.design.lateral && again.weight > 1.01 * at.design.lateral.weight) {
        heavier++;
        const more = check3d(layout, { ...at.design, lateral: again }, inputs, helpers3d);
        if (more) { at = settleWalls({ ...more, check: onTop(at.check, more.check) }, so); continue; }
      }
      const swayed = withModelDrift(lat, at.results);
      if (!swayed.drift.ok && !at.results.model.walled && stiffer++ < 12) {
        const was = new Map(pre.columns.map((q) => [q.id, q])), start = new Map<string, { b: number; t: number }>();
        for (const q of at.design.columns) if (!start.has(q.type)) start.set(q.type, was.get(q.id) ?? q);
        const to = stiffenForDrift(at.results, at.design.columns, lat, start, MAX_DRIFT_ENLARGE);
        if (to) {
          const columns = at.design.columns.map((q) => { const s = to.get(q.type); return s ? { ...q, ...s, bars: columnBars(Math.max(q.bars.area, COLUMN_MIN_STEEL * s.b * s.t), s.b, s.t) } : q; });
          const more = check3d(layout, { ...at.design, columns }, inputs, helpers3d);
          if (more) { for (const q of to.keys()) driftGrown.add(q); at = settleWalls({ ...more, check: onTop(at.check, more.check) }, so); continue; }
        }
      }
      const warn = at.design.warnings.filter((w) => !w.startsWith("column-pm-failed") && (at.results.model.walled || (w !== "lateral-drift" && w !== "lateral-inadequate"))), cols = withLateralMoments(at.design.columns, lat, warn);
      if (!at.results.model.walled) for (const w of [...swayed.reasons, ...swayed.warnings]) if ((w === "drift" || w === "inadequate") && !warn.includes(`lateral-${w}`)) warn.push(`lateral-${w}`);
      if (cols.some((q) => q.notes.includes("pm")) && !warn.includes("lateral-column-moment")) warn.push("lateral-column-moment");
      return { ...at, design: { ...at.design, columns: cols, lateral: swayed, warnings: warn } };
    }
  };
  let c3 = first3 && settleColumns(first3);
  if (!first3 && analysed) { pre.columns = byHand; warnings.push(...handWarnings); }
  if (tooLarge) {
    const big = scheduleSteel(layout, { ...pre, warnings: [...warnings, `3d-too-large:${layout.columns.length}`] }, inputs);
    return { ...big, records: traceDesign(big, inputs), validation: validateDesign(layout, big, inputs), geometry };
  }
  // Second-order effects (stability.ts): where a storey's stability coefficient is past the limit the code lets
  // pass, the code multiplies the seismic effects by 1/(1 − θ). The platform used to say the factor and leave it
  // to the engineer — on real drawings more than half the designs needed it and went out without it. It is
  // applied now: the lateral design is made again with the factor of each direction (the columns' frame moments,
  // the walls' shears and moments), and the columns' steel is raised wherever the larger moments need more.
  let secondOrder: { x: number; y: number } | null = null;
  // The beams carry the earthquake as well where the frames alone hold the building, so the whole building is checked
  // again with the factor and raised as before (P-189: only the columns and the walls were given it, and the check's
  // "all ≥ 95 %" was of the design before it). Bigger sections sway less and draw more: again until the factor given
  // covers the sway of the final sections — it only grows, so it settles.
  for (let round = 0; c3 && round < 4; round++) {
    const sb = c3.check.stability;
    if (!sb || (sb.verdict !== "amplify" && sb.verdict !== "second-order")) break;
    const factor = (theta: number) => (theta > sb.limits.ignore && theta < 1 ? Math.round((1 / (1 - theta)) * 100) / 100 : 1);
    const had: { x: number; y: number } = secondOrder ?? { x: 1, y: 1 };
    const x = Math.max(had.x, factor(Math.max(0, ...sb.storeys.map((s) => s.thetaX)))), y = Math.max(had.y, factor(Math.max(0, ...sb.storeys.map((s) => s.thetaY))));
    if (secondOrder && x === had.x && y === had.y) break;
    secondOrder = { x, y };
    const again = lateralOf(c3.design, secondOrder, Math.max(0, ...(c3.design.lateral?.walls ?? []).filter((w) => !c3!.results.model.joined?.has(w.id)).map((w) => w.thickness)));
    const warn = [...c3.design.warnings];
    // (with the forces of the analysis, the factor is in their combinations: settleColumns)
    const cols = fromModel ? c3.design.columns : withLateralMoments(c3.design.columns, again, warn);
    if (cols.some((c) => c.notes.includes("pm")) && !warn.includes("lateral-column-moment")) warn.push("lateral-column-moment");
    for (const w of again.warnings) if (!warn.includes(`lateral-${w}`)) warn.push(`lateral-${w}`);
    c3.design = { ...c3.design, columns: cols, lateral: again, warnings: warn };
    const more = check3d(layout, c3.design, inputs, helpers3d);
    if (!more) break;
    c3 = settleColumns({ ...more, check: onTop(c3.check, more.check) }, secondOrder);
  }
  const checked: DesignResult = c3
    ? {
        ...c3.design,
        model3d: c3.check,
        warnings: [
          ...c3.design.warnings,
          ...(c3.check.upgraded.beams.length || c3.check.upgraded.columns.length ? [`3d-upgraded:${[...c3.check.upgraded.columns, ...c3.check.upgraded.beams].join(",")}`] : []),
          ...(c3.check.failed.length ? [`3d-failed:${c3.check.failed.join(",")}`] : []),
          // second-order effects (stability.ts): the factor the seismic effects need, or a storey too soft to stand
          ...(secondOrder ? [`p-delta-applied:${Math.max(secondOrder.x, secondOrder.y)}`] : []),
          // past the limit of the factor: the code asks for a true second-order analysis, which the platform does not make
          ...(c3.check.stability?.verdict === "second-order" ? [`p-delta-second-order:${c3.check.stability.theta}`] : []),
          ...(c3.check.stability?.verdict === "unstable" ? [`p-delta-unstable:${c3.check.stability.theta}`] : []),
          ...(c3.check.dropped.length ? [`3d-dropped:${c3.check.dropped.join(",")}`] : []),
          // beams resting on nothing: left out of the 3-D model (the layout's own warning says where)
          ...c3.check.notes.filter((x) => x.startsWith("floating:")).map((x) => `3d-floating:${x.slice(9)}`),
        ],
      }
    : { ...pre, warnings: [...warnings, ...(geometry.ok ? ["3d-skipped"] : [])] };
  let result = scheduleSteel(layout, checked, inputs);
  // a section the schedule still had to lengthen draws other forces: analysed again, so the columns' forces are the final sections' own
  for (let k = 0; c3 && fromModel && k < 3; k++) {
    const was = new Map(c3.design.columns.map((q) => [q.id, q]));
    if (!result.columns.some((q) => q.b !== was.get(q.id)?.b || q.t !== was.get(q.id)?.t)) break;
    const more = check3d(layout, { ...result, lateral: c3.design.lateral }, inputs, helpers3d);
    if (!more) break;
    c3 = settleColumns({ ...more, check: onTop(c3.check, more.check) }, secondOrder ?? undefined);
    result = scheduleSteel(layout, { ...c3.design, model3d: c3.check, warnings: [...new Set([...result.warnings, ...c3.design.warnings])] }, inputs);
  }
  { // one line for the sections lengthened, here and in the schedule
    const own = result.warnings.filter((w) => w.startsWith("column-section-grown:")), all = [...new Set([...swayGrown, ...own.flatMap((w) => w.slice(21).split(","))])];
    if (all.length) result = { ...result, warnings: [...result.warnings.filter((w) => !own.includes(w)), `column-section-grown:${all.join(",")}`] };
  }
  if (driftGrown.size) result = { ...result, warnings: [...result.warnings, `columns-stiffened-drift:${[...driftGrown].join(",")}`] };
  // the frames alone carry the earthquake: a beam wider than its column, as it came out, can hold does not work with it as analysed (ECP 203 p. 6-81)
  if (family === "ECP" && result.lateral && !result.lateral.walls.length) { const wide = wideOnColumns(layout, result); if (wide.length) result = { ...result, warnings: [...result.warnings, `frame-wide-beams:${wide.join("، ")}`] }; }
  result = withStirrupZones(layout, result, inputs);
  return { ...result, records: traceDesign(result, inputs), validation: validateDesign(layout, result, inputs), geometry };
}

/**
 * The stirrups of the beams' middle halves (stirrupZones.ts), last of all: on the final sections and shears, floor by
 * floor, each with what the 3-D analysis found in its own beams. A building that was not analysed keeps one spacing
 * along every beam: the earthquake's shear in its beams is not known.
 */
function withStirrupZones(layout: Layout, r: DesignResult, inputs: DesignInputs): DesignResult {
  const shears = r.model3d?.comparison?.beamsShear ?? [];
  const zoned = (beams: BeamDesign[], lay: Layout, of: string, t: number) => {
    const found = new Map(shears.filter((x) => x.of === of).map((x) => [x.id.split(" ")[0], { model: x.model, lateral: x.lateral, split: x.split }]));
    // what loads a beam at a point, or holds it in its span: the beams off the grid and the stairs resting on it, a concrete wall under it
    const points = new Set<string>([...slopedLoadsOnGrid(lay, t, inputs).keys(), ...stairLoadsOnGrid(lay, inputs, designStair).keys(), ...beamsOnWalls(lay, beams, inputs).map((w) => w.beam)]);
    return zoneStirrups(beams, lay.beams, found, points, inputs.fcu);
  };
  return {
    ...r,
    beams: zoned(r.beams, layout, "F", r.slabThickness),
    ...(r.roof ? { roof: { ...r.roof, beams: zoned(r.roof.beams, roofPlan(layout, r), "R", r.roof.slabThickness) } } : {}),
    ...(r.otherFloors ? { otherFloors: r.otherFloors.map((f, k) => ({ ...f, beams: zoned(f.beams, f.layout, `O${k + 1}`, f.slabThickness) })) } : {}),
    ...(r.basement ? { basement: { ...r.basement, beams: zoned(r.basement.beams, r.basement.layout ?? layout, "GF", r.basement.slabThickness) } } : {}),
  };
}

/**
 * The design's columns carry the steel of the lowest storeys in the schedule
 * (levels.ts): what the plan tags, the tables and the report show is what the
 * column schedule on the sheet says. They differ when the lowest range reaches
 * the top storey (a one-storey building), whose roof moments need more steel.
 */
function scheduleSteel(layout: Layout, d: DesignResult, inputs: DesignInputs): DesignResult {
  // One column must not decide the steel of twenty: when a few columns of a
  // type need much more steel than the rest (a heavier bay, a long beam framing
  // in), they become a type of their own — C1 and C1a, the same section — as an
  // office would schedule them. (Real plan: one 25×50 column needing 3.6 % gave
  // 16Φ20 to all 22 columns of its type, 21 of which needed the minimum.)
  const minBars = (c: ColumnDesign) => columnBars(COLUMN_MIN_STEEL * c.b * c.t, c.b, c.t);
  const solo = { ...d, columns: d.columns.map((c) => ({ ...c, type: c.id, bars: minBars(c) })) };
  const own = new Map(columnLevels(layout, solo, inputs).map((r) => [r.type, r.levels[0].bars.area]));
  const types = [...new Set(d.columns.map((c) => c.type))];
  const splits = types
    .map((type) => {
      const members = d.columns.filter((c) => c.type === type).sort((p, q) => (own.get(p.id) ?? 0) - (own.get(q.id) ?? 0));
      const n = members.length, heavy = own.get(members[n - 1].id) ?? 0;
      let best = { k: 0, saving: 0 };
      for (let k = 1; k < n; k++) {
        const light = own.get(members[k - 1].id) ?? 0;
        if (heavy < 1.25 * light) break;
        const saving = k * (heavy - light);
        if (saving > best.saving) best = { k, saving };
      }
      return { type, heavy: members.slice(best.k).map((c) => c.id), saving: best.saving, worth: best.k > 0 && best.saving >= 0.2 * n * heavy };
    })
    .filter((s) => s.worth)
    .sort((p, q) => q.saving - p.saving)
    .slice(0, Math.max(0, MAX_COLUMN_TYPES - types.length));
  const heavyIds = new Set(splits.flatMap((s) => s.heavy));
  const splitTypes = new Set(splits.map((s) => s.type));
  const retyped = d.columns.map((c) =>
    splitTypes.has(c.type) ? { ...c, type: heavyIds.has(c.id) ? `${c.type}a` : c.type, bars: minBars(c) } : c,
  );
  // The design's columns carry the steel of the lowest storeys in the schedule
  // (levels.ts): what the plan tags, the tables and the report show is what the
  // column schedule on the sheet says.
  // A type whose lowest storeys would need more than 3 % steel gets a longer
  // section instead (5 cm at a time, as an engineer would size it): the 3-D
  // check raises a column's load after its section was chosen, and the moments
  // then ask for more steel than a column should carry.
  let sized = retyped;
  const grown: string[] = [];
  for (let pass = 0; pass < 8; pass++) {
    const over = columnLevels(layout, { ...d, columns: sized }, inputs)
      .filter((r) => r.levels[0].bars.area > PREFERRED_MAX_STEEL * r.levels[0].b * r.levels[0].t)
      .map((r) => r.type);
    if (!over.length) break;
    sized = sized.map((c) => {
      if (!over.includes(c.type)) return c;
      const next = c.t >= c.b ? { ...c, t: c.t + 50 } : { ...c, b: c.b + 50 };
      return { ...next, bars: minBars(next), notes: c.notes.includes("resized") ? c.notes : [...c.notes, "resized"] };
    });
    for (const k of over) if (!grown.includes(k)) grown.push(k);
  }
  const rows = columnLevels(layout, { ...d, columns: sized }, inputs);
  const low = new Map(rows.map((r) => [r.type, r.levels[0]]));
  // the top storey needs more steel than the storeys under it: the roof beams' unbalanced moment with one floor of load
  const topHeavy = rows.some((r) => r.levels.length > 1 && r.levels[r.levels.length - 1].bars.area > 1.2 * r.levels[0].bars.area);
  return {
    ...d,
    columns: sized.map((c) => {
      const l = low.get(c.type);
      if (!l || l.b !== c.b || l.t !== c.t) return c;
      // a type that was split takes the schedule's steel; the others never less than the design's
      const split = splitTypes.has(c.type.replace(/a$/, "")) || grown.includes(c.type);
      return split || l.bars.area > c.bars.area ? { ...c, bars: l.bars, ties: l.ties } : c;
    }),
    warnings: [...d.warnings, ...(splits.length ? [`column-types-split:${splits.map((s) => s.type).join(",")}`] : []), ...(grown.length ? [`column-section-grown:${grown.join(",")}`] : []), ...(topHeavy ? ["column-top-storey"] : [])],
  };
}

/** no more column types than an office puts in one schedule */
const MAX_COLUMN_TYPES = 9;
/** Two per-column load maps added together (either may be missing). */
export function mergeLoads(a?: Map<string, number>, b?: Record<string, number>): Map<string, number> | undefined {
  if (!a && !b) return undefined;
  const m = new Map(a ?? []);
  for (const [k, v] of Object.entries(b ?? {})) m.set(k, (m.get(k) ?? 0) + v);
  return m;
}

/** The roof's loads: roof finishes, roof live load, the parapet (set by the caller). */
export function roofInputsOf(inputs: DesignInputs): DesignInputs {
  return { ...inputs, faceNeeds: undefined, twistNeeds: inputs.twistNeeds?.roof, floorCover: ROOF.finishes, liveLoad: inputs.roofAccessible === false ? ROOF.liveInaccessible : ROOF.liveAccessible };
}

/** the terraces along sloped façades named by the beam that carries them; one with no such beam is not carried */
function onSlopedBeams(layout: Layout, list: CantileverDesign[], sloped: SlopedBeamDesign[]): CantileverDesign[] {
  return list.map((d) => {
    const line = layout.cantilevers?.find((c) => c.id === d.id)?.line;
    if (!line) return d;
    const by = sloped.find((b) => { const L = b.length || 1; return !b.freeUid && [line.a, line.b].every((p) => Math.abs((p.x - b.a.x) * -(b.b.y - b.a.y) + (p.y - b.a.y) * (b.b.x - b.a.x)) / L < 200); });
    return by ? { ...d, beamId: by.id } : { ...d, beamId: "—", ok: false };
  });
}

/** The roof's layout: no partitions on the inner beams, a brick parapet on the outline. */
export function roofLayoutOf(layout: Layout): Layout {
  return {
    ...layout,
    beams: layout.beams.map((b) =>
      isPerimeterBeam(layout, b) ? { ...b, carriesWall: true, wallThickness: ROOF.parapetThickness } : { ...b, carriesWall: false, wallThickness: 0, wallPart: undefined },
    ),
    // (over a floor that stands out the roof ends in its parapet, not in a wall)
    ...(layout.cantilevers?.some((c) => c.wall) ? { cantilevers: layout.cantilevers.map((c) => ({ ...c, wall: undefined })) } : {}),
  };
}

export function designGravity(layout: Layout, inputs: DesignInputs, floors: FloorOptions = {}): DesignResult {
  // a floor of several systems: chosen by the platform ("auto"), or the engineer set
  // some slabs apart from the floor's system
  const systemsOf = new Set(layout.slabs.map((p) => p.system).filter(Boolean));
  if (inputs.system === "auto" || inputs.system === "hidden" || (inputs.system !== "flat" && systemsOf.size > 1)) return designMixed(layout, inputs, floors);
  if (inputs.system === "hourdi") return designHourdi(layout, inputs, floors);
  if (inputs.system === "flat") return designFlatSlab(layout, inputs, floors);
  const warnings: string[] = [];
  const thick = layout.slabs.map(slabThicknessFor);
  let t = thick.length ? Math.max(...thick.map((s) => s.t)) : 120;
  // The span/depth ratios hold only where no brittle partition rests on the slab.
  // Each panel's long-term deflection is computed (a 1 m strip of the short span,
  // its share of the load in a two-way panel), and under brick walls the part
  // after the walls are built kept within L/480; a panel that fails thickens the floor.
  const slabFails = (tt: number) =>
    layout.slabs.filter((p) => {
      if (p.wet) return false;
      const sd = designSlab(p, tt, inputs);
      const r = sd.lb / sd.la, alpha = sd.type === "one-way" ? 1 : r ** 4 / (1 + r ** 4);
      const shortIsX = p.max.x - p.min.x <= p.max.y - p.min.y;
      const [c1, c2] = shortIsX ? [p.cont.left, p.cont.right] : [p.cont.bottom, p.cont.top];
      const wd = alpha * ((tt / 1000) * CONCRETE_UNIT + inputs.floorCover + partitionLoad(p)), wl = alpha * inputs.liveLoad;
      const L = sd.la / 1000, mEnd = ((wd + wl) * L * L) / 10;
      const df = beamDeflection({ b: 1000, h: tt, d: tt - inputs.cover - 6, as: sd.bottomShort.area, L: sd.la, wd, wl, m1: c1 ? mEnd : 0, m2: c2 ? mEnd : 0, fcu: inputs.fcu });
      return !df.ok || (partitionLoad(p) > 0 && df.afterWalls > sd.la / afterWallsLimit());
    });
  while (slabFails(t).length && t < 250) t += 10;
  const stillFail = slabFails(t);
  if (stillFail.length) warnings.push(`slab-deflection:${stillFail.map((p) => p.id).join(",")}`);
  if (t > 200) warnings.push("thick-slab");

  // bathrooms and kitchens: lowered 10 cm, the drop filled under the tiles (about
  // 1 kN/m² more cover), as in the engineers' sheets
  const slabs = layout.slabs.map((p) => {
    if (!p.wet) return designSlab(p, t, inputs);
    const sd = designSlab(p, t, { ...inputs, floorCover: inputs.floorCover + 1 });
    return { ...sd, notes: [...sd.notes, "wet-lowered"] };
  });
  // the columns carry the walls inside the panels too (the beams take each panel's own)
  const colLoad = DEAD_FACTOR * ((t / 1000) * CONCRETE_UNIT + inputs.floorCover + averagePartitionLoad(layout)) + LIVE_FACTOR * inputs.liveLoad;
  const framed = designByFrames(layout, t, inputs, {}, colLoad, floors);
  const { beams, columns } = framed;
  warnings.push(...framed.warnings);

  standardizeColumns(columns);
  standardizeBeams(beams);

  // Quantities for one typical floor.
  let concrete = 0;
  let steel = 0; // m³ of steel
  for (const s of slabs) {
    const a = s.area ?? (s.la / 1000) * (s.lb / 1000);
    concrete += a * (t / 1000);
    steel += (s.bottomShort.area / 1e6) * a + (s.bottomLong.area / 1e6) * a + (s.top.area / 1e6) * a * 0.5;
  }
  for (const b of beams) {
    const L = b.length / 1000;
    concrete += (b.b / 1000) * ((b.h - t) / 1000) * L;
    const stir = (2 * (b.b + b.h) / 1000) * area(8) / 1e6 * 5 * L;
    steel += ((b.bottom.area + b.top.area) / 1e6) * L * 1.1 + stir;
  }
  for (const c of columns) {
    const H = inputs.floorHeight / 1000;
    concrete += (c.b / 1000) * (c.t / 1000) * H;
    steel += (c.bars.area / 1e6) * H * 1.1 + (2 * (c.b + c.t) / 1000) * area(8) / 1e6 * 6 * H;
  }

  if (slabs.some((s) => !s.ok)) warnings.push("slab-failed");
  if (beams.some((b) => !b.ok)) warnings.push("beam-failed");

  return {
    slabThickness: t,
    slabs: slabs.map((s) => ({ ...s, kind: "solid" as const })),
    beams,
    columns,
    quantities: { concrete: Math.round(concrete * 10) / 10, steel: Math.round(steel * STEEL_DENSITY * 100) / 100, ...frameConcrete(slabs, beams, columns, inputs) },
    warnings,
    system: "solid",
    analysis: framed.analysis,
  };
}

/** the part of a floor's concrete that grows after it is counted: its columns and beams (seismicWeight.ts) */
const frameConcrete = (slabs: SlabDesign[], beams: BeamDesign[], columns: ColumnDesign[], inputs: DesignInputs) => ({
  columns: columns.reduce((s, c) => s + (c.b / 1000) * (c.t / 1000) * (inputs.floorHeight / 1000), 0),
  webs: websConcrete(slabs, beams),
});

/** Rough quantities for one floor (m³ concrete, t steel). */
export function floorQuantities(
  slabs: SlabDesign[],
  beams: BeamDesign[],
  columns: ColumnDesign[],
  inputs: DesignInputs,
  slabConcretePerM2: (s: SlabDesign) => number,
) {
  let concrete = 0, steel = 0;
  for (const s of slabs) {
    const a = s.area ?? (s.la / 1000) * (s.lb / 1000);
    concrete += a * slabConcretePerM2(s);
    steel += ((s.bottomShort.area + s.bottomLong.area + s.top.area * 0.5) / 1e6) * a;
  }
  for (const b of beams) {
    const L = b.length / 1000;
    const below = b.hidden ? 0 : b.h - (slabs[0]?.thickness ?? 0);
    concrete += (b.b / 1000) * (Math.max(0, below) / 1000) * L;
    // a solid width in a hollow floor
    const hollow = b.fill ? slabs.find((s) => s.kind === "ribbed") : undefined;
    if (hollow) concrete += (b.b / 1000) * Math.max(0, hollow.thickness / 1000 - slabConcretePerM2(hollow)) * L;
    steel += ((b.bottom.area + b.top.area) / 1e6) * L * 1.1 + ((2 * (b.b + b.h)) / 1000) * (area(8) / 1e6) * 5 * L;
  }
  for (const c of columns) {
    const H = inputs.floorHeight / 1000;
    concrete += (c.b / 1000) * (c.t / 1000) * H;
    steel += (c.bars.area / 1e6) * H * 1.1 + ((2 * (c.b + c.t)) / 1000) * (area(8) / 1e6) * 6 * H;
  }
  return { concrete: Math.round(concrete * 10) / 10, steel: Math.round(steel * STEEL_DENSITY * 100) / 100, ...frameConcrete(slabs, beams, columns, inputs) };
}

/** The architect's columns no floor's design has a column on, each place once: those the design plan already names are not said again. */
function archApartOf(layout: Layout, floors: { count: number; layout: { warnings: string[] } }[]): string[] {
  const key = "arch-columns-apart:", places = (ws: string[]) => ws.filter((w) => w.startsWith(key)).flatMap((w) => w.slice(key.length).match(/\([^)]*\)/g) ?? []);
  const said = new Set(places(layout.warnings)), more = [...new Set(floors.flatMap((f) => (f.count > 0 ? places(f.layout.warnings) : [])))].filter((q) => !said.has(q));
  return more.length ? [key + more.join(" ")] : [];
}
