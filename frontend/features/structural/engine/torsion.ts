// A beam in torsion with shear: a balcony hangs from it and no slab behind it takes the balcony's moment, so the beam
// takes it to its columns by twisting. The torque is needed for equilibrium: none of it may be let go by cracking.
//
// One model in the three codes, a thin closed tube with a strut: q = T / (2 Ao te), closed stirrups on the outside and
// bars spread around them.
//  · ECP 203: Ao = 0.85 Aoh, te = Aoh / ph; left out under 0.06 √(fcu/γc); √(qu² + qtu²) ≤ qu,max; spacing ≤ ph/8, 200
//  · ACI 318-19 §22.7, §9.6.4, §9.7.6.3 (SBC 304 the same): left out under φ 0.083 √fc' Acp²/pcp; ph/8, 300
//  · EC2 §6.3.2 with cot θ = 2.5, as the platform's shear: tef = A/u; T/TRd,max + V/VRd,max ≤ 1; spacing ≤ u/8
// To be read against the printed codes by an engineer, like every clause of the platform (the ECP ones above all: no
// open source was found for them).
import { family, fyd, shearQcuCracked, shearQmax, stirrupFyd } from "./codes/active";
import { leastStirrupRatio, shearDepth, stirrupGrade, stirrupLabel, stirrupLegs } from "./stirrups";

export interface TwistDesign {
  /** the torque designed for, kN·m */
  t: number;
  /** false: so small that the code lets it be left out */
  needed: boolean;
  /** the section stands (its strut), and stirrups no closer than 10 cm carry it */
  ok: boolean;
  /** the strut: the share of the section used by shear and torsion together */
  strut: number;
  /** closed stirrups for the shear and the torsion, every leg of the beam's counted */
  stirrups: string;
  /** bars around the section for the torsion, over those of bending, mm² in all */
  along: number;
}

const area = (d: number) => (Math.PI * d * d) / 4;
/** from the concrete's face to the centre of a closed stirrup, mm */
const toLink = (cover: number) => cover + 5;

/** the closed stirrups and the bars around them that a torque `t` (kN·m) and a shear `v` (kN) ask of a section b × h (mm) */
export function designTwist(t: number, v: number, b: number, h: number, cover: number, fc: number, fy: number): TwistDesign {
  const c = toLink(cover), x = b - 2 * c, y = h - 2 * c, d = shearDepth(h), T = Math.abs(t) * 1e6, V = Math.abs(v) * 1e3;
  const qu = V / (b * d), fyt = stirrupGrade(), Acp = b * h, pcp = 2 * (b + h);
  const Aoh = x * y, ph = 2 * (x + y);
  const none = { t, stirrups: "—", along: 0 };
  if (x <= 0 || y <= 0) return { ...none, needed: true, ok: false, strut: Infinity };
  let needed = T > 0, strut: number, leg: number, along: number, most: number;
  if (family === "EC") {
    const cot = 2.5, tef = Math.max(Acp / pcp, 2 * c), Ak = (b - tef) * (h - tef), uk = 2 * (b + h - 2 * tef);
    const fcd = fc / 1.5, nu = 0.6 * (1 - fc / 250);
    strut = T / (2 * nu * fcd * Ak * tef * (cot / (1 + cot * cot))) + qu / shearQmax(fc);
    leg = T / (2 * Ak * fyd(fyt) * cot); // mm² per mm, one leg
    along = (T * cot * uk) / (2 * Ak * fyd(fy));
    most = pcp / 8;
  } else {
    const Ao = 0.85 * Aoh, qt = (T * ph) / (2 * Ao * Aoh);
    if (family === "ACI") needed = T > (0.75 * 0.083 * Math.sqrt(fc) * Acp * Acp) / pcp;
    else needed = qt > 0.06 * Math.sqrt(fc / 1.5);
    strut = Math.hypot(qu, qt) / shearQmax(fc);
    leg = T / (2 * Ao * stirrupFyd(fyt));
    // the bars balance the strut at 45°, at the same stress in both; and the least of them
    const ratio = fyt / fy;
    const least = family === "ACI" ? (0.42 * Math.sqrt(fc) * Acp) / fy - Math.max(leg, (0.175 * b) / fyt) * ph * ratio : (0.4 * Math.sqrt(fc / 1.5) * Acp) / (fy / 1.15) - Math.max(leg, b / (6 * fyt)) * ph * ratio;
    along = Math.max(leg * ph * ratio, least, 0);
    most = Math.min(ph / 8, family === "ACI" ? 300 : 200);
  }
  if (!needed) return { ...none, needed, ok: true, strut };
  // the outer legs carry the torsion and their share of the shear: the legs are all one size
  const legs = stirrupLegs(b), qsu = Math.max(0, qu - shearQcuCracked(fc));
  const each = Math.max((qsu * b) / stirrupFyd(fyt) / legs + leg, (leastStirrupRatio(fc) * b) / legs);
  const apart = Math.min(most, 200, qsu > 0 ? Math.max(100, Math.floor(d / 2 / 25) * 25) : 200);
  for (const dia of [8, 10, 12]) {
    const spacing = Math.min(Math.floor(apart / 25) * 25, Math.floor(area(dia) / each / 25) * 25);
    if (spacing >= 100) return { t, needed, ok: strut <= 1, strut, stirrups: stirrupLabel({ legs, dia, perM: Math.ceil(1000 / spacing) }), along };
  }
  return { ...none, needed, ok: false, strut, along };
}

/** The torque a balcony's moment `m` (kN·m a metre) from `a` to `b` (m) puts on the two ends, held against turning, of a beam `L` long. */
export function twistEnds(m: number, a: number, b: number, L: number): { start: number; end: number } {
  const total = m * (b - a), end = (m * (b * b - a * a)) / (2 * L);
  return { start: total - end, end };
}
