// The landing beam of a stair, and the hanger stirrups where one beam rests on another: two members the sheets
// used to show without a design (a fixed 25 × 50 box; a reaction in kN "to be checked").
//
// LANDING BEAM. The waist slab of each flight spans from the floor beam to the landing beam (stairs.ts), so half of
// its load comes down on the landing beam. The beam spans ACROSS the stair, between the stair's side supports at
// mid-height. It is designed here as a simple beam under that load taken over its whole length (on the safe side:
// the well between the flights is counted as loaded). What holds its two ends at mid-height — columns of the
// stair core, or walls — is not known from a floor plan: its reactions are given and the sheet asks the engineer
// to confirm the supports.
//
// HANGER STIRRUPS. A beam that rests on another beam does not sit on it: it hangs from it, and the whole reaction
// must be lifted into the carrying beam's compression zone by closed stirrups placed at the crossing, beside the
// stirrups the carrying beam needs for its own shear.
import type { BarSet, DesignInputs } from "./types";
import { CONCRETE_UNIT, DEAD_FACTOR, LIVE_FACTOR, BEAM_TOP_SHARE, beamFloorSteel, beamMinSteel, family, shearQcuCracked, shearQmax, stirrupFyd } from "./codes/active";
import { beamBars, flexureSteel } from "./design";
import { beamDeflection } from "./deflection";

const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;
const area = (d: number) => (Math.PI * d * d) / 4;
const stirrupGrade = () => (family === "ACI" ? 420 : family === "EC" ? 500 : 240);

export interface LandingBeamDesign {
  b: number;
  h: number;
  /** its span across the stair, mm */
  span: number;
  /** ultimate load, kN/m; moment, kN·m; shear = each end's reaction, kN */
  wu: number;
  mu: number;
  vu: number;
  bottom: BarSet;
  top: BarSet;
  stirrups: string;
  deflection: { total: number; allowed: number; ok: boolean };
  ok: boolean;
}

/**
 * @param slab the waist slab: its span (mm) and its service loads on plan (kN/m²)
 * @param across the stair's size across its flights, mm: the beam's span
 */
export function designLandingBeam(slab: { span: number; wd: number; wl: number }, across: number, inputs: DesignInputs): LandingBeamDesign {
  const b = 250, L = across / 1000, half = slab.span / 2000;
  let last: LandingBeamDesign | null = null;
  for (let h = Math.max(500, up(across / 10, 50)); h <= 1000; h += 50) {
    const wd = slab.wd * half + (b / 1000) * (h / 1000) * CONCRETE_UNIT, wl = slab.wl * half; // service, kN/m
    const wu = DEAD_FACTOR * wd + LIVE_FACTOR * wl;
    const mu = (wu * L * L) / 8, vu = (wu * L) / 2;
    const d = h - 25 - 8 - 10;
    const as = flexureSteel(mu, b, d, inputs.fcu, inputs.fy);
    const qu = (vu * 1000) / (b * d);
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const none = beamBars(area(12) * 2, b);
    if (as === null || qu > shearQmax(inputs.fcu)) {
      last = { b, h, span: Math.round(across), wu: r1(wu), mu: r1(mu), vu: r1(vu), bottom: none, top: none, stirrups: "—", deflection: { total: 0, allowed: 0, ok: false }, ok: false };
      continue;
    }
    const asMin = beamMinSteel(inputs.fcu, inputs.fy, b, d), floor = beamFloorSteel(inputs.fcu, inputs.fy, b, h);
    const bottom = beamBars(Math.max(as, Math.min(asMin, 1.3 * as), floor, area(12) * 2), b);
    const top = beamBars(Math.max(area(12) * 2, BEAM_TOP_SHARE * bottom.area), b);
    const qsu = Math.max(0, qu - shearQcuCracked(inputs.fcu));
    let stirrups = "5Φ8/m'";
    if (qsu > 0)
      for (const dia of [8, 10, 12]) {
        const s = (2 * area(dia) * stirrupFyd(stirrupGrade())) / (qsu * b);
        const spacing = Math.min(200, Math.floor(s / 25) * 25);
        if (spacing >= 100) { stirrups = `${Math.ceil(1000 / spacing)}Φ${dia}/m'`; break; }
      }
    const defl = beamDeflection({ b, h, d, as: bottom.area, L: across, wd, wl, m1: 0, m2: 0, fcu: inputs.fcu });
    last = {
      b, h, span: Math.round(across), wu: r1(wu), mu: r1(mu), vu: r1(vu), bottom, top, stirrups,
      deflection: { total: r1(defl.total), allowed: r1(defl.allowed), ok: defl.ok }, ok: defl.ok,
    };
    if (defl.ok) break;
  }
  return last!;
}

export interface Hangers { count: number; dia: number; label: string }
/**
 * Closed two-leg stirrups that hang a reaction (kN, ultimate) up into the carrying beam: their legs carry all of
 * it at the stirrup steel's design stress. Never fewer than two.
 */
export function hangerStirrups(reaction: number): Hangers {
  const fyd = stirrupFyd(stirrupGrade());
  for (const dia of [8, 10, 12, 16]) {
    const count = Math.max(2, Math.ceil((reaction * 1000) / (2 * area(dia) * fyd)));
    if (count <= 6 || dia === 16) return { count, dia, label: `${count}Φ${dia}` };
  }
  return { count: 2, dia: 8, label: "2Φ8" };
}
