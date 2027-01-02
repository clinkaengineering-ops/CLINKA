// A reinforced concrete dome (a spherical cap) on a ring beam — preliminary
// design by the membrane theory of shells of revolution, as in the shell
// chapters of the textbooks (Timoshenko, Billington) and ACI 318 Ch. 9 / ECP
// 203 for the minimum steel.
//
//   sphere radius        R = (a² + f²) / (2 f)          a: base radius, f: rise
//   opening half-angle   φ0: sin φ0 = a / R
//   uniform load w on the surface (own weight + finishes), live on plan as surface
//   meridional force     Nφ = − w R / (1 + cos φ)             (compression)
//   hoop force           Nθ = w R (1 / (1 + cos φ) − cos φ)   (tension below φ ≈ 51.8°)
//   at the base the thrust H = −Nφ cos φ0 per metre of ring pulls the ring beam:
//   ring tension         T = H a
//   buckling (Zoelly, reduced for imperfections and creep):
//                        w ≤ 0.05 E (t / R)²   (about a sixth of the classical 0.3 E (t/R)²)
// The membrane forces are small: the thickness comes from the buckling check and
// practice (≥ 10 cm, ≥ R/400), the steel from the minimum mesh and the hoop
// tension near the base, where a thickened edge and the ring take the bending
// the membrane theory leaves out.

import { CONCRETE_UNIT, concreteE, fyd, gravityUltimate } from "../codes/active";
import { beamBars, flexureSteel } from "../design";

export interface DomeInput {
  /** base diameter (the span of the dome), mm */
  span: number;
  /** rise from the ring to the crown, mm (half the span: a hemisphere) */
  rise: number;
  /** finishes on the dome, kN/m² of surface (screed, insulation, tiles / cladding) */
  finishes: number;
  /** live load on the dome, kN/m² (maintenance: 0.5 – 1.0) */
  live: number;
  fcu: number;
  fy: number;
  /** columns carrying the ring beam (0: a wall all round) */
  supports: number;
}

export interface DomeDesign {
  R: number; // sphere radius, mm
  phi0: number; // opening half-angle, degrees
  t: number; // shell thickness, mm
  /** service and ultimate surface loads, kN/m² */
  w: number;
  wu: number;
  /** membrane forces at the base, kN/m (ultimate): meridional (−: compression), hoop */
  nPhi: number;
  nTheta: number;
  /** the angle below which the hoop force is tension, degrees (51.8° for a uniform load) */
  tensionFrom: number;
  /** compressive stress at the base, N/mm², against the allowed */
  stress: number;
  stressAllowed: number;
  /** buckling: the load against 0.05 E (t/R)² */
  buckling: { load: number; allowed: number; ok: boolean };
  /** shell mesh both ways (minimum), and the extra hoop steel in the tension zone, mm²/m */
  mesh: number;
  hoopSteel: number;
  /** ring beam: tension, section, steel */
  /** (`face`: on columns, the bars of its top and the same at its bottom — the bending between the columns with half the tension) */
  ring: { T: number; b: number; h: number; as: number; bars: string; bending: number; face?: string };
  /** total weight on the ring (ultimate), kN, and per support */
  total: number;
  perSupport: number;
  ok: boolean;
  notes: string[];
}

const area = (d: number) => (Math.PI * d * d) / 4;
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

export function designDome(i: DomeInput): DomeDesign {
  const a = i.span / 2, f = Math.min(i.rise, a); // a hemisphere at most
  const R = (a * a + f * f) / (2 * f);
  const phi0 = Math.asin(Math.min(1, a / R));
  const E = concreteE(i.fcu); // N/mm²
  const notes: string[] = [];

  // thickness: practice (10 cm, R/400) then buckling decides
  let t = Math.max(100, up(R / 400, 10));
  const loadOf = (tt: number) => (tt / 1000) * CONCRETE_UNIT + i.finishes; // dead, kN/m²
  const allowedOf = (tt: number) => 0.05 * E * 1000 * (tt / R) ** 2; // kN/m²
  while (gravityUltimate(loadOf(t), i.live) > allowedOf(t) && t < 300) t += 10;
  const w = loadOf(t) + i.live;
  const wu = gravityUltimate(loadOf(t), i.live);
  const bucklingOk = wu <= allowedOf(t);
  if (!bucklingOk) notes.push("dome-buckling");

  const Rm = R / 1000;
  const nPhi = -(wu * Rm) / (1 + Math.cos(phi0)); // kN/m
  const nTheta = wu * Rm * (1 / (1 + Math.cos(phi0)) - Math.cos(phi0));
  const tensionFrom = (Math.acos((Math.sqrt(5) - 1) / 2) * 180) / Math.PI; // cos φ = (√5 − 1)/2
  const stress = Math.abs(nPhi) / t; // kN/m ÷ mm = N/mm²
  const stressAllowed = 0.35 * i.fcu;

  // steel: the shell minimum both ways (0.18 % of the section, at least Φ8 @ 20 cm),
  // and in the hoop tension zone the tension itself
  const mesh = Math.max(0.0018 * 1000 * t, area(8) * 5);
  const hoopSteel = nTheta > 0 ? Math.max(mesh, (nTheta * 1000) / fyd(i.fy)) : mesh;

  // ring beam: the thrust of the shell, H = |Nφ| cos φ0, makes a hoop tension T = H a,
  // carried by steel alone (concrete in tension cracks); the section keeps the
  // steel ratio ordinary and takes the vertical load between the supports
  const H = Math.abs(nPhi) * Math.cos(phi0); // kN/m
  const T = H * (a / 1000); // kN
  const asRing = Math.max((T * 1000) / fyd(i.fy), 0.01 * 300 * 500 * 0.4);
  const V = Math.abs(nPhi) * Math.sin(phi0); // kN/m on the ring
  const total = V * Math.PI * (i.span / 1000);
  // between supports: a continuous beam of span = the arc between two columns
  const arc = i.supports > 0 ? (Math.PI * i.span) / i.supports / 1000 : 0;
  const bending = arc > 0 ? ((V + 1.4 * 0.3 * 0.6 * CONCRETE_UNIT) * arc * arc) / 10 : 0; // kN·m
  let b = 300, h = 500;
  while (asRing / (b * h) > 0.025 && h < 1200) { h += 100; if (h >= 800) b = 400; }
  while (bending > 0 && (bending * 1e6) / (0.12 * i.fcu * b * (h - 50) ** 2) > 1 && h < 1500) h += 50;
  // on columns the ring bends too, up over them and down between them: each face takes that bending and half the tension
  // (the bending was worked out, used for the depth, and given no steel: AN-10)
  const half = (T * 1000) / fyd(i.fy) / 2, bend = (hh: number) => flexureSteel(bending, b, hh - 50, i.fcu, i.fy);
  while (bending > 0 && (bend(h) === null || bend(h)! + half > 0.02 * b * (h - 50)) && h < 1500) h += 50;
  const need = bending > 0 ? bend(h) : 0;
  const face = bending > 0 ? beamBars(Math.max((need ?? 0.02 * b * (h - 50)) + half, asRing / 2), b) : null;
  const n = Math.max(6, Math.ceil(asRing / area(16) / 2) * 2);
  const bars = face ? `2×(${face.label})` : `${n}Φ16`;
  if (face) notes.push("dome-ring-shear"); // its shear and the twist of a curved beam: the engineer's
  if (need === null) notes.push("dome-ring-weak");
  if (i.rise < i.span / 10) notes.push("dome-flat"); // a very flat dome thrusts hard and buckles: not a membrane shell

  return {
    R: Math.round(R), phi0: Math.round(((phi0 * 180) / Math.PI) * 10) / 10, t,
    w: Math.round(w * 100) / 100, wu: Math.round(wu * 100) / 100,
    nPhi: Math.round(nPhi * 10) / 10, nTheta: Math.round(nTheta * 10) / 10, tensionFrom: Math.round(tensionFrom * 10) / 10,
    stress: Math.round(stress * 100) / 100, stressAllowed: Math.round(stressAllowed * 10) / 10,
    buckling: { load: Math.round(wu * 100) / 100, allowed: Math.round(allowedOf(t) * 100) / 100, ok: bucklingOk },
    mesh: Math.round(mesh), hoopSteel: Math.round(hoopSteel),
    ring: { T: Math.round(T), b, h, as: Math.round(face ? 2 * face.area : asRing), bars, bending: Math.round(bending), ...(face ? { face: face.label } : {}) },
    total: Math.round(total), perSupport: i.supports > 0 ? Math.round(total / i.supports) : 0,
    ok: bucklingOk && stress <= stressAllowed && !notes.includes("dome-flat") && !notes.includes("dome-ring-weak"),
    notes,
  };
}
