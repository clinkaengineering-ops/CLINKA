// A minaret: a hollow reinforced concrete tube standing as a cantilever from its
// foundation — preliminary design under wind and earthquake.
//
//   wind, slice by slice up the height:  F(z) = q(z) · Cf · D, Cf ≈ 0.7 (round)
//     ECP 201:  q = ½ ρ V² · Ce(z)           ρ = 1.25 kg/m³, Ce from the terrain table
//     SBC 301 / ASCE 7:  q = 0.613 Kz Kd V² · G   Kd 0.95 (round chimneys), G 0.85
//     EN 1991-1-4:  qp(z)
//   earthquake: base shear V = Cs W, distributed as the first mode of a
//     cantilever (a triangle up the height): base moment ≈ V · 2H/3
//   the wall: a thin ring of steel at radius r carries M = As fy · 2r/π
//     (each half ring As/2 at its centroid 2r/π from the axis), concrete ignored
//     in tension and, on the safe side, in compression too
//   foundation: a square raft B so that the soil pressure under the service
//     moment and the weight stays within 1.33 × the allowable (wind / quake)
//
// Minimum steel: vertical 0.5 % of the wall (two faces), horizontal 0.2 %
// (ACI 307 orders of magnitude for chimneys); wall ≥ 15 cm.

import { CONCRETE_UNIT, WIND_FACTOR, family, fyd, shearQcu, slabMinSteel } from "../codes/active";
import { flexureSteel } from "../design";
import { TEMPORARY_SOIL, foundationShare, pressure } from "../footingQuake";
import { windExposure } from "../codes/ecp201";
import { peakPressure } from "../codes/en1998";

export interface MinaretInput {
  /** height above the foundation, m */
  height: number;
  /** outer diameter, mm */
  diameter: number;
  /** wall thickness, mm */
  wall: number;
  /** basic wind speed, m/s (the code's own definition) */
  windSpeed: number;
  /** seismic coefficient for a cantilever (Cs, with its low behaviour factor), g */
  cs: number;
  /** extra weight at the top (balcony, cap, finial), kN */
  topWeight: number;
  fcu: number;
  fy: number;
  /** allowable soil pressure, kN/m² */
  soilBearing: number;
}

export interface MinaretDesign {
  weight: number; // kN
  wind: { shear: number; moment: number }; // service, base
  quake: { shear: number; moment: number }; // ultimate, base
  mu: number; // design base moment, kN·m
  governs: "wind" | "earthquake";
  /** vertical steel all round, mm², and the bars (two faces) */
  as: number;
  bars: string;
  ratio: number; // %
  /** horizontal (ring) steel per metre of height, each face */
  hoop: string;
  /** compressive stress at the base under P + M (service), N/mm² */
  stress: number;
  /** the raft: side m, depth mm, the soil's largest and least pressure, the part of it that stays on the soil, and its bars both ways (bottom) */
  foundation: { B: number; t: number; qmax: number; qmin: number; contact: number; bars: string };
  ok: boolean;
  notes: string[];
}

const area = (d: number) => (Math.PI * d * d) / 4;
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

/** Wind pressure on the minaret at height z, kN/m² (velocity pressure, before Cf). */
export function minaretWindPressure(z: number, V: number): number {
  if (family === "ACI") {
    const zz = Math.max(4.57, z);
    const kz = 2.01 * Math.pow(zz / 275, 2 / 9.5); // exposure C
    return (0.613 * kz * 0.95 * V * V * 0.85) / 1000;
  }
  if (family === "EC") return peakPressure(z, V);
  return (0.5 * 1.25 * V * V * windExposure(z)) / 1000;
}

export function designMinaret(i: MinaretInput): MinaretDesign {
  const notes: string[] = [];
  const D = i.diameter / 1000, tw = i.wall / 1000, H = i.height;
  if (i.wall < 150) notes.push("minaret-thin-wall");
  if (H / D > 15) notes.push("minaret-slender");
  const Ac = (Math.PI / 4) * (D * D - (D - 2 * tw) ** 2); // m²
  const weight = Ac * H * CONCRETE_UNIT + i.topWeight;

  // wind, 1 m slices
  const Cf = 0.7;
  let shear = 0, moment = 0;
  for (let z = 0.5; z < H; z += 1) {
    const F = minaretWindPressure(z, i.windSpeed) * Cf * D; // kN per m
    shear += F;
    moment += F * z;
  }
  // earthquake: first-mode triangle, the top weight at the top
  const V = i.cs * weight;
  const mq = i.cs * (Ac * H * CONCRETE_UNIT) * ((2 * H) / 3) + i.cs * i.topWeight * H;

  const mWind = WIND_FACTOR * moment;
  const mu = Math.max(mWind, mq);
  const governs = mWind >= mq ? "wind" : "earthquake";
  const r = (i.diameter - i.wall) / 2; // mm, the steel ring's radius
  const asNeed = (mu * 1e6) / (fyd(i.fy) * ((2 * r) / Math.PI));
  const asMin = 0.005 * Ac * 1e6;
  const as = Math.max(asNeed, asMin);
  // two faces of bars, Φ16 at least, ≤ 25 cm apart round the outer face
  const dia = as / area(16) / 2 > (Math.PI * i.diameter) / 100 ? 20 : 16;
  const perFace = Math.max(Math.ceil((Math.PI * i.diameter) / 250), Math.ceil(as / area(dia) / 2));
  const bars = `2 × ${perFace}Φ${dia}`;
  const ratio = (2 * perFace * area(dia)) / (Ac * 1e6) * 100;
  if (ratio > 4) notes.push("minaret-steel-heavy");
  // horizontal: 0.2 % of the wall, both faces
  const hoopPerFace = (0.002 * i.wall * 1000) / 2; // mm²/m
  const hoopN = Math.max(4, Math.ceil(hoopPerFace / area(10)));
  const hoop = `${hoopN}Φ10/m`;

  // service stress at the base: P/A + M/S (thin ring S ≈ π r² t)
  const S = Math.PI * (r / 1000) ** 2 * tw; // m³
  const mServ = Math.max(moment, mq / 1.4);
  const stress = (weight / Ac + mServ / S) / 1000; // N/mm²
  if (stress > 0.35 * i.fcu) notes.push("minaret-stress");

  // foundation: a square raft. The soil only pushes: past the middle third a part of the raft lifts, and the rest carries
  // it all. Pressure ≤ 1.33 q_allow with at least half of it on the soil (which is 1.5 against overturning), as the footings.
  let B = Math.max(up(D + 1.5, 0.25), 3), t = 0.8, raft = { label: "", ok: false };
  const press = (b: number) => {
    const P = weight + b * b * t * CONCRETE_UNIT, p = pressure(P, mServ, b, b);
    return { max: p.q, min: p.contact < 1 ? 0 : (2 * P) / (b * b) - p.q, contact: p.contact };
  };
  const holds = () => press(B).max <= TEMPORARY_SOIL * i.soilBearing && press(B).contact >= 0.5;
  for (; t < 3; t += 0.1) {
    while (!holds() && B < 20) B += 0.25;
    // its steel and its depth: the part beyond the shaft, under the hardest pressure all over (safe side), ultimate
    const d = t * 1000 - 80, reach = (B - D) / 2, qu = 1.4 * press(B).max * (governs === "earthquake" ? foundationShare() : 1);
    const need = flexureSteel((qu * reach * reach) / 2, 1000, d, i.fcu, i.fy), least = slabMinSteel(i.fy, 1000, d, t * 1000, i.fcu), v = (qu * Math.max(0, reach - d / 1000)) / d;
    const asRaft = Math.max(need ?? 0, least), size = [16, 18, 20, 22, 25].find((s) => asRaft / area(s) <= 8) ?? 25, n = Math.max(5, Math.ceil(asRaft / area(size)));
    raft = { label: `${n}Φ${size}/m'`, ok: need !== null && n <= 10 && v <= shearQcu(i.fcu, d, asRaft / (1000 * d)) };
    if (raft.ok && holds()) break;
  }
  t = Math.round(t * 10) / 10;
  const q = press(B);
  if (!raft.ok || !holds()) notes.push("minaret-raft");

  return {
    weight: Math.round(weight),
    wind: { shear: Math.round(shear * 10) / 10, moment: Math.round(moment) },
    quake: { shear: Math.round(V * 10) / 10, moment: Math.round(mq) },
    mu: Math.round(mu), governs, as: Math.round(as), bars, ratio: Math.round(ratio * 100) / 100, hoop,
    stress: Math.round(stress * 100) / 100,
    foundation: { B, t: Math.round(t * 1000), qmax: Math.round(q.max), qmin: Math.round(q.min), contact: Math.round(q.contact * 100) / 100, bars: raft.label },
    ok: !notes.some((n) => n === "minaret-stress" || n === "minaret-steel-heavy" || n === "minaret-raft"),
    notes,
  };
}
