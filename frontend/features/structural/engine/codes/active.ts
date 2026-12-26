// The code the engine designs with right now. Every engine file reads its code
// values and equations from here (never from ecp203 / aci318 directly), so a
// project designed to the Saudi or American profile uses SBC 304 / ACI 318
// everywhere, and an Egyptian one ECP 203 everywhere.
//
// The bindings below are `let`: ES modules give importers live bindings, so
// `setCodeFamily()` switches every file at once. designStructure and buildDrawingSet
// switch to the project's profile on entry and back on exit (`withCode`).
import * as ECP from "./ecp203";
import * as ACI from "./aci318";
import * as EC from "./en1992";
import type { ProfileId } from "./index";

export type CodeFamily = "ECP" | "ACI" | "EC";
/** which family of equations a profile designs with */
export const familyOf = (profile?: ProfileId): CodeFamily => (profile === "SA" || profile === "US" ? "ACI" : profile === "UK" ? "EC" : "ECP");

// ---- values that do not depend on the code family (platform data, practice) ----
export const { BASEMENT, UPLIFT, CANTILEVER, STAIR, TIE_BEAM, ROOF, ROOF_ROOM, SPAN_DEPTH, SEISMIC_AXIAL, DEFLECTION, GRAVITY_MOMENT, EFFECTIVE_HEIGHT_BRACED, EFFECTIVE_HEIGHT_FLEXIBLE, minEccentricity } = ECP;
/** additional moment of a long braced column, from the limit of the code in force (15 ECP, 10 ACI, 6 EC2) */
export const slenderMoment = (pu: number, lambda: number, side: number) => ECP.slenderMoment(pu, lambda, side, SHORT_COLUMN_LIMIT);
/** least live load of a stair, kN/m²: ASCE 7 / SBC 301 ask 4.8 except inside houses */
export const stairLiveMin = (building: string, floors: number) => (family === "ACI" && building !== "villa" && !(building === "residential" && floors <= 2) ? 4.8 : ECP.STAIR.liveMin);

// ---- the code family's values (live bindings) ----
export let family: CodeFamily = "ECP";
/** the profile in force (the same family serves Saudi Arabia and the USA under different code names) */
export let profileId: ProfileId = "EG";
/** names of the codes in force, for notes, titles and reports */
export const codeNames = (p: ProfileId = profileId) =>
  p === "SA"
    ? { concrete: "SBC 304", loads: "SBC 301", basis: { en: "built on ACI 318 / ASCE 7", ar: "مبنيان على ACI 318 / ASCE 7" } }
    : p === "US"
      ? { concrete: "ACI 318", loads: "ASCE 7", basis: { en: "American codes", ar: "الأكواد الأمريكية" } }
      : p === "UK"
        ? { concrete: "EN 1992-1-1", loads: "EN 1998-1", basis: { en: "Eurocodes with the UK National Annex", ar: "اليوروكود مع الملحق البريطاني" } }
        : { concrete: "ECP 203", loads: "ECP 201", basis: { en: "Egyptian codes", ar: "الأكواد المصرية" } };
/** clear cover to the stirrups of beams and the ties of columns, mm (ACI 318 Table 20.5.1.3.1: 40; ECP / EC2 indoors: 25) */
export let BEAM_COVER = 25;
/** ultimate load ÷ working load of a usual building (dead : live about 5 : 2) with the code's own load factors */
export let WORKING_DIVISOR = 1.45;
/** the least tie bar of a column, mm (ACI 318 25.7.2.2: No. 10) */
export let TIE_DIA = 8;
export let GAMMA_C: number = ECP.GAMMA_C;
export let GAMMA_S: number = ECP.GAMMA_S;
export let CONCRETE_UNIT: number = ECP.CONCRETE_UNIT;
export let DEAD_FACTOR: number = ECP.DEAD_FACTOR;
export let LIVE_FACTOR: number = ECP.LIVE_FACTOR;
export let WIND_FACTOR: number = ECP.WIND_FACTOR;
export let COLUMN_MIN_STEEL: number = ECP.COLUMN_MIN_STEEL;
export let SHORT_COLUMN_LIMIT: number = ECP.SHORT_COLUMN_LIMIT;
/** dead load on the unloaded spans of the pattern cases, as a share of the factored dead load */
export let PATTERN_UNLOADED_DEAD: number = ECP.PATTERN_UNLOADED_DEAD;
/** modulus of rupture factor: fr = k √fc */
export let RUPTURE_FACTOR: number = ECP.DEFLECTION.ruptureFactor;
export let gravityUltimate: (dead: number, live: number) => number = ECP.gravityUltimate;
export let stressBlock: (fc: number) => number = ECP.stressBlock;
/** depth of the stress block over the neutral-axis depth (ECP 0.8, ACI β1, EC2 λ = 0.8) */
export let blockDepthRatio: (fc: number) => number = () => 0.8;
export let cMaxRatio: (fy: number) => number = ECP.cMaxRatio;
export let fyd: (fy: number) => number = ECP.fyd;
/** design yield of the stirrups in shear */
export let stirrupFyd: (fyt: number) => number = (fyt) => fyt / ECP.GAMMA_S;
export let shearQcu: (fc: number, d?: number, rho?: number) => number = ECP.shearQcu;
export let shearQcuCracked: (fc: number) => number = ECP.shearQcuCracked;
export let ribShearQcu: (fc: number, d?: number, rho?: number) => number = ECP.ribShearQcu;
export let shearQmax: (fc: number) => number = ECP.shearQmax;
export let punchingQcup: (fc: number, a: number, b: number, alpha: number, d: number, b0: number) => number = ECP.punchingQcup;
export let punchingQcupFooting: (fc: number, a: number, b: number, d?: number) => number = ECP.punchingQcupFooting;
export let columnAxial: (fc: number, fy: number, ac: number, as: number) => number = ECP.columnAxial;
export let columnAxialSteel: (pu: number, fc: number, fy: number, ac: number) => number = ECP.columnAxialSteel;
export let columnAreaFor: (pu: number, fc: number, fy: number) => number = ECP.columnAreaFor;
/** stress block and yield used in the column P–M diagram */
export let columnStressBlock: (fc: number) => number = ECP.stressBlock;
export let columnFyd: (fy: number) => number = ECP.fyd;
export let concreteE: (fc: number) => number = ECP.concreteE;
/** least tension steel of a beam, mm² */
export let beamMinSteel: (fc: number, fy: number, b: number, d: number) => number = (fc, fy, b, d) => Math.max((0.225 * Math.sqrt(fc)) / fy, 1.1 / fy) * b * d;
/** least steel of a slab / footing / wall over width b, mm² */
export let slabMinSteel: (fy: number, b: number, d: number, h?: number, fc?: number) => number = ECP.slabMinSteel;
/** least beam steel that the 1.3 × required relaxation never goes below, mm² (ECP 203-2025: 0.15–0.25 % of b·h; 0 for ACI / EC) */
export let beamFloorSteel: (fc: number, fy: number, b: number, h: number) => number = ECP.beamFloorSteel;
/**
 * The least top steel of a beam as a share of its bottom steel: ECP 203-2025
 * §4-2-1-2-د 10 % (compression steel); UK NA to EN 1992-1-1 9.2.1.2 (1): top steel
 * at end supports for β1 = 0.25 of the span moment; ACI: none beyond 2 bars.
 */
export let BEAM_TOP_SHARE = 0.1;
/** development / lap length in bar diameters */
export let lapDiameters: (fc: number, fy: number) => number = (fc, fy) => Math.ceil(((fy / 1.15) / (4 * 0.3 * Math.sqrt(fc / 1.5))) / 5) * 5;

const ECP_SET = {
  family: "ECP" as CodeFamily, GAMMA_C, GAMMA_S, CONCRETE_UNIT, DEAD_FACTOR, LIVE_FACTOR, WIND_FACTOR, COLUMN_MIN_STEEL, SHORT_COLUMN_LIMIT,
  PATTERN_UNLOADED_DEAD, RUPTURE_FACTOR, gravityUltimate, stressBlock, blockDepthRatio, cMaxRatio, fyd, stirrupFyd, shearQcu, shearQcuCracked,
  BEAM_COVER: 25, WORKING_DIVISOR: 1.45, TIE_DIA: 8,
  ribShearQcu, shearQmax, punchingQcup, punchingQcupFooting, columnAxial, columnAxialSteel, columnAreaFor, columnStressBlock, columnFyd,
  concreteE, beamMinSteel, slabMinSteel, beamFloorSteel, lapDiameters, BEAM_TOP_SHARE: 0.1,
};
type CodeSet = typeof ECP_SET;
const ACI_SET: CodeSet = {
  family: "ACI", BEAM_COVER: 40, WORKING_DIVISOR: 1.3, TIE_DIA: 10, GAMMA_C: ACI.GAMMA_C, GAMMA_S: ACI.GAMMA_S, CONCRETE_UNIT: ACI.CONCRETE_UNIT, DEAD_FACTOR: ACI.DEAD_FACTOR,
  LIVE_FACTOR: ACI.LIVE_FACTOR, WIND_FACTOR: ACI.WIND_FACTOR, COLUMN_MIN_STEEL: ACI.COLUMN_MIN_STEEL, SHORT_COLUMN_LIMIT: ACI.SHORT_COLUMN_LIMIT,
  PATTERN_UNLOADED_DEAD: 1.0 / ACI.DEAD_FACTOR, RUPTURE_FACTOR: ACI.RUPTURE_FACTOR, gravityUltimate: ACI.gravityUltimate,
  stressBlock: ACI.stressBlock, blockDepthRatio: ACI.beta1, cMaxRatio: ACI.cMaxRatio, fyd: ACI.fyd, stirrupFyd: ACI.stirrupFyd,
  shearQcu: ACI.shearQcu, shearQcuCracked: ACI.shearQcuCracked, ribShearQcu: ACI.ribShearQcu, shearQmax: ACI.shearQmax,
  punchingQcup: ACI.punchingQcup, punchingQcupFooting: ACI.punchingQcupFooting, columnAxial: ACI.columnAxial,
  columnAxialSteel: ACI.columnAxialSteel, columnAreaFor: ACI.columnAreaFor, columnStressBlock: ACI.columnStressBlock,
  columnFyd: ACI.columnFyd, concreteE: ACI.concreteE, beamMinSteel: ACI.beamMinSteel, slabMinSteel: ACI.slabMinSteel,
  beamFloorSteel: () => 0, lapDiameters: ACI.lapDiameters, BEAM_TOP_SHARE: 0,
};
const EC_SET: CodeSet = {
  family: "EC", BEAM_COVER: 25, WORKING_DIVISOR: 1.38, TIE_DIA: 8, GAMMA_C: EC.GAMMA_C, GAMMA_S: EC.GAMMA_S, CONCRETE_UNIT: EC.CONCRETE_UNIT, DEAD_FACTOR: EC.DEAD_FACTOR,
  LIVE_FACTOR: EC.LIVE_FACTOR, WIND_FACTOR: EC.WIND_FACTOR, COLUMN_MIN_STEEL: EC.COLUMN_MIN_STEEL, SHORT_COLUMN_LIMIT: EC.SHORT_COLUMN_LIMIT,
  PATTERN_UNLOADED_DEAD: EC.PATTERN_UNLOADED_DEAD, RUPTURE_FACTOR: EC.RUPTURE_FACTOR, gravityUltimate: EC.gravityUltimate,
  stressBlock: EC.stressBlock, blockDepthRatio: () => EC.LAMBDA, cMaxRatio: EC.cMaxRatio, fyd: EC.fyd, stirrupFyd: EC.stirrupFyd,
  shearQcu: EC.shearQcu, shearQcuCracked: EC.shearQcuCracked, ribShearQcu: EC.ribShearQcu, shearQmax: EC.shearQmax,
  punchingQcup: EC.punchingQcup, punchingQcupFooting: EC.punchingQcupFooting, columnAxial: EC.columnAxial,
  columnAxialSteel: EC.columnAxialSteel, columnAreaFor: EC.columnAreaFor, columnStressBlock: EC.columnStressBlock,
  columnFyd: EC.columnFyd, concreteE: EC.concreteE, beamMinSteel: EC.beamMinSteel, slabMinSteel: EC.slabMinSteel,
  beamFloorSteel: () => 0, lapDiameters: EC.lapDiameters, BEAM_TOP_SHARE: 0.25,
};

function apply(s: CodeSet) {
  family = s.family; BEAM_COVER = s.BEAM_COVER; WORKING_DIVISOR = s.WORKING_DIVISOR; TIE_DIA = s.TIE_DIA; GAMMA_C = s.GAMMA_C; GAMMA_S = s.GAMMA_S; CONCRETE_UNIT = s.CONCRETE_UNIT; DEAD_FACTOR = s.DEAD_FACTOR;
  LIVE_FACTOR = s.LIVE_FACTOR; WIND_FACTOR = s.WIND_FACTOR; COLUMN_MIN_STEEL = s.COLUMN_MIN_STEEL; SHORT_COLUMN_LIMIT = s.SHORT_COLUMN_LIMIT;
  PATTERN_UNLOADED_DEAD = s.PATTERN_UNLOADED_DEAD; RUPTURE_FACTOR = s.RUPTURE_FACTOR; gravityUltimate = s.gravityUltimate;
  stressBlock = s.stressBlock; blockDepthRatio = s.blockDepthRatio; cMaxRatio = s.cMaxRatio; fyd = s.fyd; stirrupFyd = s.stirrupFyd;
  shearQcu = s.shearQcu; shearQcuCracked = s.shearQcuCracked; ribShearQcu = s.ribShearQcu; shearQmax = s.shearQmax;
  punchingQcup = s.punchingQcup; punchingQcupFooting = s.punchingQcupFooting; columnAxial = s.columnAxial;
  columnAxialSteel = s.columnAxialSteel; columnAreaFor = s.columnAreaFor; columnStressBlock = s.columnStressBlock; columnFyd = s.columnFyd;
  concreteE = s.concreteE; beamMinSteel = s.beamMinSteel; slabMinSteel = s.slabMinSteel; beamFloorSteel = s.beamFloorSteel; lapDiameters = s.lapDiameters; BEAM_TOP_SHARE = s.BEAM_TOP_SHARE;
}

/** factored dead + live, before the dead-alone combination is looked at (for loads that are added up before it is: `governing`) */
export const factoredSum = (dead: number, live: number) => DEAD_FACTOR * dead + LIVE_FACTOR * live;
/**
 * The ultimate load a member is designed for, from its whole factored sum (DEAD_FACTOR·D + LIVE_FACTOR·L) and the
 * factored live part of it: ACI 318 / SBC 304 also ask for 1.4 D alone, which governs where the live load is under
 * an eighth of the dead load. The other codes have no such combination: their sum comes back untouched.
 */
export const governing = (sum: number, livePart: number) =>
  family === "ACI" ? Math.max(sum, (ACI.DEAD_ALONE_FACTOR / ACI.DEAD_FACTOR) * (sum - livePart)) : sum;
/** mm from the face of a beam or a column to the centre of its bars: cover, tie, half a bar (50 with a cover of 25) */
export const barCentre = () => BEAM_COVER + 25;

/** Switch every engine file to a code family. */
export function setCodeFamily(f: CodeFamily) {
  apply(f === "ACI" ? ACI_SET : f === "EC" ? EC_SET : ECP_SET);
}

/** Run `fn` with the project's code, and put the previous one back after. */
/** Switch to a profile: its family of equations, plus what its edition changes. */
function applyProfile(profile: ProfileId | undefined) {
  setCodeFamily(familyOf(profile));
  profileId = profile ?? "EG";
  // the American profile is ACI 318-19: the size effect on shear without stirrups and on punching
  if (profileId === "US") {
    shearQcu = ACI.shearQcu19;
    ribShearQcu = ACI.ribShearQcu19;
    punchingQcup = ACI.punchingQcup19;
    punchingQcupFooting = ACI.punchingQcupFooting19;
  }
}

export function withCode<T>(profile: ProfileId | undefined, fn: () => T): T {
  const beforeProfile = profileId;
  applyProfile(profile);
  try {
    return fn();
  } finally {
    applyProfile(beforeProfile);
  }
}
