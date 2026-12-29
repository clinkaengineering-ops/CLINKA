// The stirrups of a beam, in one place for every beam the platform designs (the grid's beams, the beams off the
// grid, the stairs' landing beams, and the beams raised after the 3-D analysis).
//
// Three rules, on top of the shear the stirrups must carry:
//  · the legs across the width are no more than 25 cm apart, so a beam 40 cm wide or more has four legs or more
//    (a wide hidden beam with two legs leaves its middle without shear steel);
//  · never less than the code's least stirrups: ECP 0.4/fy, ACI 0.35/fyt, EC2 0.08 √fck / fyk (of b·s);
//  · never further apart than 200 mm, nor half the depth where the stirrups carry shear.
// A section whose stirrups would be closer than 10 cm with Φ12 is NOT given weaker ones: `null` says "a bigger
// section", and the caller takes the next size. (The rule before kept 5Φ8/m' there and called the beam safe.)
import { barCentre, family, shearQcuCracked, stirrupFyd } from "./codes/active";

const area = (d: number) => (Math.PI * d * d) / 4;
/** yield of the stirrup steel the notes ask for, N/mm² */
export const stirrupGrade = () => (family === "ACI" ? 420 : family === "EC" ? 500 : 240);

/** legs across a beam of width b, mm */
export const stirrupLegs = (b: number) => (b < 400 ? 2 : Math.max(4, 2 * Math.ceil((b - 50) / 500)));

/** least stirrup steel as a share of b·s */
export const leastStirrupRatio = (fc: number) =>
  family === "ACI" ? Math.max(0.062 * Math.sqrt(fc), 0.35) / stirrupGrade() : family === "EC" ? (0.08 * Math.sqrt(fc)) / stirrupGrade() : 0.4 / stirrupGrade();

export interface StirrupSet { legs: number; dia: number; perM: number }

export const stirrupLabel = (s: StirrupSet) => `${s.perM}Φ${s.dia}/m'${s.legs > 2 ? ` (${s.legs} legs)` : ""}`;

/** a label back to its numbers; a label that is not a stirrup ("—") gives null */
export function parseStirrups(label: string): StirrupSet | null {
  const m = /^(\d+)Φ(\d+)\/m'?(?:\s*\((\d+) legs\))?/.exec(label);
  return m ? { perM: Number(m[1]), dia: Number(m[2]), legs: Number(m[3] ?? 2) } : null;
}

/** steel of a stirrup label, mm² per metre of beam (every leg) */
export const stirrupArea = (label: string) => {
  const s = parseStirrups(label);
  return s ? s.legs * area(s.dia) * s.perM : 0;
};

/**
 * The depth a beam's shear is taken on: 50 mm less than its height under a cover of 25 — Φ12 stirrups with Φ25 bars
 * leave no more (the calculation records check it there; the design took 43 mm, and gave stirrups 2–3 % short of its
 * own check) — and 65 mm less under the 40 mm cover of ACI 318 / SBC 304.
 */
export const shearDepth = (h: number) => h - barCentre();

/**
 * Stirrups for a shear stress qu (N/mm²) in a beam b × d (mm); null when the section needs them closer than 10 cm.
 */
export function beamStirrups(qu: number, b: number, d: number, fc: number): string | null {
  const legs = stirrupLegs(b);
  for (const dia of [8, 10, 12]) {
    const set = stirrupsOfSize(qu, b, d, fc, dia, legs);
    if (set) return stirrupLabel(set);
  }
  return null;
}

/**
 * Stirrups of a given diameter and number of legs for a shear stress qu (N/mm²) in a beam b × d (mm): how many a
 * metre, by the same three rules; null when they would be closer than 10 cm. (The stirrups of a beam's middle half,
 * stirrupZones.ts, are the end ones' size.)
 */
export function stirrupsOfSize(qu: number, b: number, d: number, fc: number, dia: number, legs: number): StirrupSet | null {
  const qsu = Math.max(0, qu - shearQcuCracked(fc));
  const need = Math.max((qsu * b) / stirrupFyd(stirrupGrade()), leastStirrupRatio(fc) * b); // mm² per mm of beam
  // (never under 10 cm for the d/2 rule: a slab-deep beam has d/2 of about that)
  const most = qsu > 0 ? Math.max(100, Math.min(200, Math.floor(d / 2 / 25) * 25)) : 200;
  const spacing = Math.min(most, Math.floor((legs * area(dia)) / need / 25) * 25);
  return spacing >= 100 ? { legs, dia, perM: Math.ceil(1000 / spacing) } : null;
}

/** the shear a beam's stirrups and concrete carry together, kN */
export const shearCapacity = (label: string, b: number, d: number, fc: number) =>
  ((shearQcuCracked(fc) + (stirrupArea(label) / 1000 / b) * stirrupFyd(stirrupGrade())) * b * d) / 1000;

/** the stirrups for a whole type: of every member's, the ones with the most steel */
export const mostStirrups = (labels: string[]) => labels.reduce((a, s) => (stirrupArea(s) > stirrupArea(a) ? s : a), labels[0]);
