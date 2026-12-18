// Lateral loads (earthquake + wind) to the Egyptian code ECP 201, and a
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
import type { DesignInputs, DesignResult, Layout, Pt } from "./types";

const CONCRETE_UNIT = 25; // kN/m³
const GAMMA_C = 1.5;
const GAMMA_S = 1.15;

export type SeismicZone = 1 | 2 | 3 | 4 | "5A" | "5B";
export type SoilClass = "A" | "B" | "C" | "D";

/** ECP 201 coefficients (to be checked against the printed code — see VERIFY notes). */
export const ECP201 = {
  /** design ground acceleration ag/g per zone (ECP 201, seismic zone map / table) */
  ag: { 1: 0.1, 2: 0.125, 3: 0.15, 4: 0.2, "5A": 0.25, "5B": 0.3 } as Record<string, number>,
  /** elastic spectrum parameters S, TB, TC, TD (s) per soil class — Type 1 and Type 2 spectra.
   * VERIFY: values follow the EC8-based tables of ECP 201-2012; until checked we use
   * the larger of the two spectra (conservative). */
  spectrum: {
    1: { A: [1.0, 0.1, 0.2, 2.0], B: [1.35, 0.1, 0.25, 2.0], C: [1.5, 0.1, 0.25, 2.0], D: [1.8, 0.1, 0.3, 2.0] },
    2: { A: [1.0, 0.15, 0.4, 2.0], B: [1.2, 0.15, 0.5, 2.0], C: [1.15, 0.2, 0.6, 2.0], D: [1.35, 0.2, 0.8, 2.0] },
  } as Record<1 | 2, Record<SoilClass, [number, number, number, number]>>,
  /** importance factor γI by building use */
  importance: { hospital: 1.4, office: 1.0, residential: 1.0, villa: 1.0, factory: 1.0 } as Record<DesignInputs["buildingType"], number>,
  /** response modification factor R — RC wall system / dual system with limited ductility (conservative choice) */
  R: 5,
  /** period coefficient Ct (T1 = Ct·H^0.75, H in m): RC frames 0.075, other systems 0.05 */
  Ct: { frame: 0.075, walls: 0.05 },
  /** lower bound of the design spectrum: Sd ≥ 0.2·ag·γI */
  sdMinFactor: 0.2,
  /** part of the live load that counts as seismic mass */
  liveMass: { residential: 0.25, villa: 0.25, office: 0.25, hospital: 0.25, factory: 0.5 } as Record<DesignInputs["buildingType"], number>,
  /** storey drift limit: dr·ν ≤ 0.005·h with brittle partitions, ν = 0.5 */
  drift: { limit: 0.005, nu: 0.5 },
  /** cracked stiffness: walls 0.5·Ig, columns 0.7·Ig */
  cracked: { wall: 0.5, column: 0.7 },
  /** how much the beams restrain the columns (1 = rigid beams): dropped beams, hidden (hourdi) beams, flat slab */
  frameRestraint: { solid: 0.5, hourdi: 0.25, flat: 0.2 },
  /** wind: q = 0.5·ρ·V²·Ct·Cs, ρ = 1.25 kg/m³; Ce windward + leeward */
  wind: { rho: 1.25, Ce: 1.3 },
} as const;

export interface LateralOptions {
  zone: SeismicZone;
  soil: SoilClass;
  /** basic wind speed, m/s (33 for most of Egypt) */
  windSpeed: number;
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

export interface LateralResult {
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
  walls: WallDesign[];
  drift: { x: number; y: number; limit: number; ok: boolean };
  /** part of the lateral stiffness (and so of the force) taken by the column–beam frames */
  frameShare: { x: number; y: number };
  /** largest column moment from frame action at the ground storey, kN·m (preliminary) */
  columnMoment: number;
  /** ground-storey moments per column about its strong and weak axis, kN·m */
  columnMoments: { id: string; strong: number; weak: number }[];
  /** storey shear / base shear for floors 1…n (moments up the building scale with it) */
  shearRatio: number[];
  eccentricity: { x: number; y: number; ok: boolean }; // as a fraction of the plan size
  /** the static method is outside its limits or the building is too tall / irregular */
  needsDynamic: boolean;
  reasons: string[];
  warnings: string[];
}

/** Soil class from what the engineer told us about the ground. */
export function soilClassFor(source: DesignInputs["soilSource"]): SoilClass {
  if (source === "rock") return "A";
  if (source === "fill") return "D";
  return "C"; // sand / clay / report without class: medium dense — the usual case
}

/** Design spectrum ordinate Sd(T)/g (ECP 201, elastic spectrum reduced by R, 5 % damping). */
export function designSpectrum(T: number, ag: number, gI: number, R: number, p: [number, number, number, number]): number {
  const [S, TB, TC, TD] = p;
  const a = ag * gI * S;
  let sd: number;
  if (T <= TB) sd = a * (2 / 3 + (T / TB) * (2.5 / R - 2 / 3));
  else if (T <= TC) sd = (a * 2.5) / R;
  else if (T <= TD) sd = ((a * 2.5) / R) * (TC / T);
  else sd = ((a * 2.5) / R) * ((TC * TD) / (T * T));
  return T > TB ? Math.max(sd, ECP201.sdMinFactor * ag * gI) : sd;
}

/** Wind exposure factor k(z): 1.0 up to 10 m, then grows with height (open suburban terrain). VERIFY against ECP 201 table. */
const exposure = (z: number) => (z <= 10 ? 1.0 : Math.pow(z / 10, 0.28));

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

/** Core walls: the four sides of every elevator shaft / stair core opening. */
export function coreWalls(layout: Layout, t: number): Omit<WallDesign, "share" | "vu" | "mu" | "web" | "ends" | "endLength" | "ok" | "notes">[] {
  const walls: Omit<WallDesign, "share" | "vu" | "mu" | "web" | "ends" | "endLength" | "ok" | "notes">[] = [];
  let n = 0;
  for (const o of layout.openings ?? []) {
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

const barArea = (d: number) => (Math.PI * d * d) / 4;

/** Web steel for wall shear (ECP 203): qu = Vu/(0.8·L·t) against qcu and qu,max. */
function wallWeb(vu: number, L: number, t: number, fcu: number, fy: number) {
  const qu = (vu * 1000) / (0.8 * L * t); // N/mm²
  const qcu = 0.24 * Math.sqrt(fcu / GAMMA_C);
  const qmax = Math.min(0.7 * Math.sqrt(fcu / GAMMA_C), 4);
  const minRatio = 0.0025;
  const need = Math.max(minRatio * t * 1000, qu > qcu ? ((qu - qcu) * t * 1000) / (fy / GAMMA_S) : 0); // mm² per metre, both faces
  const perFace = need / 2;
  for (const d of [10, 12, 16]) {
    const s = Math.floor(((barArea(d) * 1000) / perFace) / 25) * 25;
    if (s >= 100) return { ok: qu <= qmax, qu, label: `Φ${d}@${Math.min(s, 200)}`, };
  }
  return { ok: false, qu, label: "Φ16@100" };
}

/** Bars at each wall end from the tension of the overturning couple. */
function wallEnds(mu: number, nu: number, L: number, t: number, fcu: number, fy: number) {
  const arm = 0.8 * L; // mm
  const T = (mu * 1e6) / arm - (nu * 1000) / 2; // N
  const C = (mu * 1e6) / arm + (nu * 1000) / 2;
  const endLength = Math.max(Math.round((0.15 * L) / 50) * 50, 2 * t, 400);
  const As = Math.max(T / (fy / GAMMA_S), 0.01 * endLength * t); // ≥ 1 % of the end zone
  const crush = C <= ((0.67 * fcu) / GAMMA_C) * endLength * t + As * (fy / GAMMA_S);
  for (const d of [12, 16, 18, 20, 22, 25]) {
    const n = Math.max(4, Math.ceil(As / barArea(d) / 2) * 2);
    if (n <= Math.max(4, Math.floor(endLength / 100) * 2)) return { ok: crush, label: `${n}Φ${d}`, endLength };
  }
  return { ok: false, label: "—", endLength };
}

export function designLateral(layout: Layout, design: DesignResult, inputs: DesignInputs, opts: LateralOptions): LateralResult {
  const warnings: string[] = [];
  const reasons: string[] = [];
  const plan = planExtent(layout);
  const n = Math.max(1, inputs.floors);
  const h = inputs.floorHeight / 1000;
  const H = n * h;

  // Seismic weight per floor: concrete of the floor + finishes + walls + part of the live load.
  const wallLoad = layout.beams
    .filter((b) => b.carriesWall)
    .reduce((s, b) => s + (b.length / 1000) * (b.wallThickness / 1000) * Math.max(0, h - 0.5) * inputs.wallUnitWeight, 0);
  const wFloor =
    design.quantities.concrete * CONCRETE_UNIT +
    plan.area * inputs.floorCover +
    wallLoad +
    ECP201.liveMass[inputs.buildingType] * inputs.liveLoad * plan.area;
  const W = wFloor * n;

  // Period and design spectrum.
  const walls0 = coreWalls(layout, 250);
  const hasCore = walls0.length > 0;
  const T = (hasCore ? ECP201.Ct.walls : ECP201.Ct.frame) * Math.pow(H, 0.75);
  const ag = ECP201.ag[String(opts.zone)];
  const gI = ECP201.importance[inputs.buildingType];
  const R = ECP201.R;
  const sd = Math.max(
    designSpectrum(T, ag, gI, R, ECP201.spectrum[1][opts.soil]),
    designSpectrum(T, ag, gI, R, ECP201.spectrum[2][opts.soil]),
  );
  const TC = Math.max(ECP201.spectrum[1][opts.soil][2], ECP201.spectrum[2][opts.soil][2]);
  const lambda = T <= 2 * TC && n > 2 ? 0.85 : 1.0;
  const Fb = sd * W * lambda;

  // Static method limits (regular buildings, T1 ≤ 4·TC and ≤ 2 s).
  if (T > Math.min(4 * TC, 2)) reasons.push("period");
  if (n > 10) reasons.push("height");

  // Storey forces: Fi = Fb·zi·Wi / Σ zj·Wj ; wind per storey on the facade.
  const q = (0.5 * ECP201.wind.rho * opts.windSpeed * opts.windSpeed) / 1000; // kN/m²
  const sumZW = Array.from({ length: n }, (_, i) => (i + 1) * h * wFloor).reduce((a, b) => a + b, 0);
  const storeys: StoreyForce[] = Array.from({ length: n }, (_, i) => {
    const z = (i + 1) * h;
    const trib = i === n - 1 ? h / 2 : h;
    const p = ECP201.wind.Ce * exposure(z) * q;
    return { level: i + 1, z, w: wFloor, fx: (Fb * z * wFloor) / sumZW, wx: p * plan.ly * trib, wy: p * plan.lx * trib };
  });
  const windX = storeys.reduce((s, f) => s + f.wx, 0);
  const windY = storeys.reduce((s, f) => s + f.wy, 0);
  // Factored lateral loads: seismic 1.0·S (with 1.12D + αL); wind 0.8·1.6·W.
  const vX = Math.max(Fb, 1.28 * windX), vY = Math.max(Fb, 1.28 * windY);
  const mX = Math.max(storeys.reduce((s, f) => s + f.fx * f.z, 0), 1.28 * storeys.reduce((s, f) => s + f.wx * f.z, 0));
  const mY = Math.max(storeys.reduce((s, f) => s + f.fx * f.z, 0), 1.28 * storeys.reduce((s, f) => s + f.wy * f.z, 0));

  // Frames: columns between floors restrained by the beams (shear-type storeys).
  const E = 4400 * Math.sqrt(inputs.fcu) * 1000; // kN/m²
  const beta = ECP201.frameRestraint[inputs.system ?? "solid"];
  // Column stiffness in each direction. The architect's columns tell us which
  // way the long side runs; for the others we take the average of the two.
  const archOf = new Map(layout.columns.map((c) => [c.id, c.arch]));
  const colI = design.columns.map((c) => {
    const lo = Math.min(c.b, c.t) / 1000, hi = Math.max(c.b, c.t) / 1000;
    const strong = (lo * hi * hi * hi) / 12, weak = (hi * lo * lo * lo) / 12;
    const a = archOf.get(c.id);
    if (!a || a.round || Math.abs(a.w - a.h) < 1) return { c, x: (strong + weak) / 2, y: (strong + weak) / 2, strongDir: null as "X" | "Y" | null };
    // long side along X → resists X-direction shear about its strong axis
    return a.w > a.h ? { c, x: strong, y: weak, strongDir: "X" as const } : { c, x: weak, y: strong, strongDir: "Y" as const };
  });
  const sumIc = { X: colI.reduce((s, k) => s + k.x, 0), Y: colI.reduce((s, k) => s + k.y, 0) };
  const kFrame = (dir: "X" | "Y") => (beta * 12 * E * ECP201.cracked.column * sumIc[dir]) / Math.pow(h, 3); // kN/m per storey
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
  const wallTop = (sumI: number) => (sumI > 0 ? (11 * Fb * Math.pow(H, 3)) / (60 * E * ECP201.cracked.wall * sumI) : Infinity);
  /** combined system: walls and frames in parallel at the top; storey drift ≈ 1.5 × average */
  const driftOf = (dir: "X" | "Y", sumI: number) => {
    const kw = 1 / wallTop(sumI), kf = 1 / frameTop(dir);
    const top = 1 / (kw + kf);
    return { dr: (1.5 * top * R * ECP201.drift.nu) / H, frame: kf / (kw + kf) };
  };

  // Walls: start at 200 mm and thicken until shear, flexure and drift work.
  let walls: WallDesign[] = [];
  let drift = { x: 0, y: 0, limit: ECP201.drift.limit, ok: true };
  let frameShare = { x: 1, y: 1 };
  let ecc = { x: 0, y: 0, ok: true };
  if (!hasCore) {
    if (n > 4) reasons.push("no-core");
    const dx = driftOf("X", 0), dy = driftOf("Y", 0);
    drift = { x: dx.dr, y: dy.dr, limit: ECP201.drift.limit, ok: dx.dr <= ECP201.drift.limit && dy.dr <= ECP201.drift.limit };
    if (!drift.ok) warnings.push("drift");
  } else {
    for (const t of [200, 250, 300, 350, 400]) {
      const base = coreWalls(layout, t);
      const I = (w: (typeof base)[number]) => (t / 1000) * Math.pow(w.length / 1000, 3) / 12; // m⁴, in plane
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
        const nu = 0.9 * n * ((w.length / 1000) * (t / 1000) * h * CONCRETE_UNIT + (w.length / 1000) * 1.5 * 5);
        const web = wallWeb(vu, w.length, t, inputs.fcu, inputs.fy);
        const ends = wallEnds(mu, nu, w.length, t, inputs.fcu, inputs.fy);
        const notes: string[] = [];
        if (!web.ok) notes.push("shear");
        if (!ends.ok) notes.push("flexure");
        return { ...w, share, vu: Math.round(vu), mu: Math.round(mu), web: web.label, ends: ends.label, endLength: ends.endLength, ok: web.ok && ends.ok, notes };
      });
      // Drift of walls + frames together; inelastic = elastic·R, reduced by ν.
      drift ={ x: dx.dr, y: dy.dr, limit: ECP201.drift.limit, ok: dx.dr <= ECP201.drift.limit && dy.dr <= ECP201.drift.limit };
      frameShare = { x: dx.frame, y: dy.frame };
      if (walls.every((w) => w.ok) && drift.ok) break;
    }
    // Torsion: centre of wall stiffness vs centre of the floor.
    const t = walls[0]?.thickness ?? 250;
    const I = (w: WallDesign) => (t / 1000) * Math.pow(w.length / 1000, 3) / 12;
    const mid = (w: WallDesign) => ({ x: (w.a.x + w.b.x) / 2 / 1000, y: (w.a.y + w.b.y) / 2 / 1000 });
    const ys = walls.filter((w) => w.dir === "X"), xs = walls.filter((w) => w.dir === "Y");
    const crY = ys.reduce((s, w) => s + I(w) * mid(w).y, 0) / Math.max(1e-9, ys.reduce((s, w) => s + I(w), 0));
    const crX = xs.reduce((s, w) => s + I(w) * mid(w).x, 0) / Math.max(1e-9, xs.reduce((s, w) => s + I(w), 0));
    ecc = { x: Math.abs(crX - plan.centre.x / 1000) / plan.lx, y: Math.abs(crY - plan.centre.y / 1000) / plan.ly, ok: true };
    ecc.ok = ecc.x <= 0.15 && ecc.y <= 0.15;
    if (!ecc.ok) reasons.push("torsion");
    if (walls.some((w) => !w.ok)) warnings.push("wall-failed");
    if (!drift.ok) warnings.push("drift");
  }
  if (warnings.includes("wall-failed") || warnings.includes("drift")) reasons.push("inadequate");

  // Columns: the frames take their stiffness share of the storey shear, at least
  // 25 % (dual system); each column by its stiffness; inflection at mid-height.
  // Moments at the ground storey; higher storeys scale with the storey shear.
  const share = { X: Math.max(0.25, Math.min(1, frameShare.x)), Y: Math.max(0.25, Math.min(1, frameShare.y)) };
  const columnMoments = colI.map((k) => {
    const mx = (share.X * vX * (k.x / Math.max(1e-12, sumIc.X)) * h) / 2; // from X shear
    const my = (share.Y * vY * (k.y / Math.max(1e-12, sumIc.Y)) * h) / 2; // from Y shear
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
    governs: { x: Fb >= 1.28 * windX ? "seismic" : "wind", y: Fb >= 1.28 * windY ? "seismic" : "wind" },
    storeys: storeys.map((s) => ({ ...s, w: Math.round(s.w), fx: Math.round(s.fx), wx: Math.round(s.wx), wy: Math.round(s.wy) })),
    walls,
    drift: { ...drift, x: Math.round(drift.x * 1e5) / 1e5, y: Math.round(drift.y * 1e5) / 1e5 },
    frameShare: { x: Math.round(frameShare.x * 100) / 100, y: Math.round(frameShare.y * 100) / 100 },
    columnMoment: Math.round(columnMoment),
    columnMoments,
    shearRatio: shearRatio.map((r) => Math.round(r * 1000) / 1000),
    eccentricity: { ...ecc, x: Math.round(ecc.x * 100) / 100, y: Math.round(ecc.y * 100) / 100 },
    needsDynamic: reasons.length > 0,
    reasons,
    warnings,
  };
}
