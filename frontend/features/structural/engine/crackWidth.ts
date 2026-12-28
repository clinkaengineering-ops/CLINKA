// How wide the cracks of a section in bending open under the working loads: EN 1992-1-1, 7.3.4, whatever the project's
// code — said as that method, not as the project's clause. It is a check of what was designed; it changes no steel.
const ES = 200000; // N/mm²

/** what a crack in reinforced concrete under the soil is commonly held to, mm (EN 1992-1-1, Table 7.1N) */
export const CRACK_LIMIT = 0.3;

export interface Crack {
  /** mm */
  w: number;
  /** the steel's stress under the working moment, N/mm² */
  stress: number;
  /** the largest spacing of the cracks, mm */
  spacing: number;
  /** the working moment is under the one that cracks the section */
  whole: boolean;
}

/**
 * @param m    working moment, kN·m on the width b
 * @param b    mm; h, d: the section's depth and its steel's, mm
 * @param as   tension steel, mm², of bars dia (mm) under `cover` (mm, to the bar)
 * @param fck  cylinder strength, N/mm²
 */
export function crackWidth(m: number, b: number, h: number, d: number, as: number, dia: number, cover: number, fck: number): Crack {
  const fctm = fck <= 50 ? 0.3 * fck ** (2 / 3) : 2.12 * Math.log(1 + (fck + 8) / 10);
  const Ecm = 22000 * ((fck + 8) / 10) ** 0.3;
  // the loads stay: concrete creeps to a third of its stiffness (φ = 2)
  const n = (ES / Ecm) * 3, r = (n * as) / b;
  const x = -r + Math.sqrt(r * r + 2 * r * d);
  const stress = (Math.abs(m) * 1e6) / (as * (d - x / 3));
  // the concrete in tension around the bars
  const rho = as / (b * Math.min(2.5 * (h - d), (h - x) / 3, h / 2));
  const near = b / Math.max(1, as / ((Math.PI * dia * dia) / 4)) <= 5 * (cover + dia / 2);
  const spacing = near ? 3.4 * cover + (0.8 * 0.5 * 0.425 * dia) / rho : 1.3 * (h - x);
  const strain = Math.max((stress - 0.4 * (fctm / rho) * (1 + (ES / Ecm) * rho)) / ES, (0.6 * stress) / ES);
  return { w: spacing * strain, stress, spacing, whole: Math.abs(m) * 1e6 <= (fctm * b * h * h) / 6 };
}
