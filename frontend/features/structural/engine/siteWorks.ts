// The structure outside the building and on its roof: the boundary wall holding the earth round a sunken yard, the car
// ramp, the slabs crossing the yard to the entrances, a swimming pool on the roof. Each by statics a hand can repeat
// (cantilever, propped cantilever, one-way strip, simple beam), on the safe side, with the same materials, factors and
// bar rules as the rest of the design.
//
// How it stands: the raft runs to the plot's boundary wall (never past it: a footing under the neighbour is not the
// owner's to build), so the wall is fixed in the raft. Its sliding and overturning are the raft's, which weighs a
// thousand times more; there is no toe of its own to check.
import type { BarSet, Column, DesignInputs, Layout, Pt } from "./types";
import { beamStirrups, shearDepth } from "./stirrups";
import { BASEMENT, BEAM_COVER, CONCRETE_UNIT, DEAD_FACTOR, LIVE_FACTOR, earthCoefficient, family, shearQcu, slabMinSteel } from "./codes/active";
import { flexureSteel, slabBars } from "./design";
import { CRACK_LIMIT, crackWidth } from "./crackWidth";
import { areaOf, insideOf, toSide } from "./siteRead";

export interface RampInput { min: Pt; max: Pt; /** the side its high end is on */ high: "N" | "S" | "E" | "W"; /** from its high end to its low one, mm */ drop: number }
/** a slab from the boundary wall (its edge there: a–b) to the building, `span` mm across the yard */
export interface SiteBridge { a: Pt; b: Pt; span: number }
export interface PoolInput { min: Pt; max: Pt; /** the water's depth, mm: never read from a plan */ depth: number; /** the engineer gave the depth: it is no longer the platform's own figure */ depthSaid?: boolean }
/** the pool on the roof, with the site's works or without them */
export const poolOf = (i: { site?: SiteInputs; pool?: PoolInput }): PoolInput | undefined => i.site?.pool ?? i.pool;
/** a pool alone as the site it is drawn and built with: no wall, no yard */
export const poolSite = (pool: PoolInput): SiteInputs => ({ outer: [], inner: [], t: 0, yard: 0, pool });
export interface SiteInputs {
  /** the project before the site works were asked for: given back when they are turned off (siteInputs.ts) */
  was?: Partial<import("./types").DesignInputs>;
  /** the boundary wall's two faces, and its drawn thickness, mm */
  outer: Pt[]; inner: Pt[]; t: number;
  /** the street above the yard, mm */
  yard: number;
  ramp?: RampInput;
  bridges?: SiteBridge[];
  pool?: PoolInput;
  /** the building's last storey is the rooms on its roof: their ceiling is the highest slab (roofRooms.ts) */
  rooms?: boolean;
  /** the fence on the wall, above the street, mm (2 m when not given) */
  fence?: number;
  /** the ground floor's slab above the street, mm: it props the wall where the building stands on it */
  ground?: number;
}

/** what the drawings do not say and the design had to take; each is printed on the sheets */
export const SITE = {
  fence: 2000, fenceWeight: 5, wind: 1.0, // kN/m of fence and m; wind on it, kN/m²
  cover: 50, below: 100, // the raft's top under the yard's finished level, mm
  rampLive: 5, bridgeLive: 5, finish: 1.5, water: 10, // kN/m², kN/m³
  slopeGood: 0.15, slopeMost: 0.18, // practice for a private garage, not a clause
  poolWall: 200, freeboard: 150,
  entry: 150, going: 300, riser: 160, // the entrances' level over the street; the steps up from it, mm
} as const;

export interface WallDesign {
  kind: "free" | "propped"; mark: string;
  /** earth held over the raft, and the wall's own height (to its prop, or to the street), mm */
  H: number; Hw: number; t: number; length: number; // m
  p: number; q: number; // working pressure of the earth at the base, and of the surcharge, kN/m²
  m: number; mSpan: number; v: number; prop: number; // ultimate, per metre
  earth: BarSet; inner: BarSet; horizontal: BarSet; crack: number; ok: boolean;
}
export interface StripDesign { span: number; t: number; wu: number; mu: number; vu: number; main: BarSet; top: BarSet; spread: BarSet; deflection: number; ok: boolean }
export interface RampDesign extends StripDesign { width: number; length: number; drop: number; slope: number; /** length needed for 18 % and for 15 % */ need: [number, number]; walls: { t: number; bars: BarSet; load: number }; steep: boolean; /** the flat at its head, at the street's level, mm */ flat?: number }
export interface PoolBeam { mark: string; span: number; b: number; h: number; mu: number; vu: number; bottom: BarSet; top: BarSet; stirrups: string; ends: [string | null, string | null]; /** where it runs */ from: Pt; to: Pt; ok: boolean }
export interface PoolDesign { lx: number; ly: number; depth: number; wall: { h: number; t: number; m: number; bars: BarSet; horizontal: BarSet }; base: StripDesign & { short: number }; beams: PoolBeam[]; weight: number; /** the pool, its water and its beams, unfactored, kN */ mass: number; perColumn: Record<string, number>; ok: boolean }
export interface SiteDesign {
  walls: WallDesign[];
  /** what the walls ask of the raft's edge, kN·m/m, and their weight on it, kN */
  raftEdge: number; wallWeight: number;
  ramp?: RampDesign;
  /** …each on the wall and on a beam of its own dropped to the entrance's level, with the steps from there up to the ground slab */
  bridges: (StripDesign & { width: number; mark: string; steps: number; beam?: PoolBeam })[];
  pool?: PoolDesign;
  plot: number; // m²
  notes: string[];
  /** the sheet each is drawn on (siteSheets.ts) */
  sheets?: Partial<Record<"walls" | "ramp" | "bridges" | "pool", string>>;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const barArea = (d: number) => (Math.PI * d * d) / 4;
const more = (b: BarSet): BarSet => { const next: Record<number, number> = { 10: 12, 12: 16, 16: 20, 20: 25 }; const c = b.count < 8 ? b.count + 1 : 6, dia = b.count < 8 ? b.dia : next[b.dia] ?? 25; return { count: c, dia, label: `${c}Φ${dia}/m'`, area: c * barArea(dia) }; };

/** bars for a moment, more of them until the crack at working load is no wider than the limit */
function bars(mu: number, mWork: number, t: number, d: number, inputs: DesignInputs): { bars: BarSet; crack: number } | null {
  const as = flexureSteel(mu, 1000, d, inputs.fcu, inputs.fy);
  if (as === null) return null;
  let b = slabBars(Math.max(as, slabMinSteel(inputs.fy, 1000, d, t, inputs.fcu)));
  const fck = family === "ECP" ? 0.8 * inputs.fcu : inputs.fcu;
  for (let k = 0; k < 14; k++) {
    const c = crackWidth(mWork, 1000, t, d, b.area, b.dia, SITE.cover, fck);
    if (c.whole || c.w <= CRACK_LIMIT) return { bars: b, crack: c.whole ? 0 : Math.round(c.w * 100) / 100 };
    b = more(b);
  }
  return null;
}

/**
 * A cantilever or, propped at `Hw` by the ground slab, a propped one: earth to height H (triangle p, uniform q).
 * The prop by the unit-load integral; moments per metre of wall for loads as given. Positive: tension on the earth face.
 */
export function wallForces(H: number, Hw: number, p: number, q: number, propped: boolean): { base: number; span: number; v: number; prop: number } {
  // moment at height z of the earth above it
  const free = (z: number) => { const h = Math.max(0, H - z); return (p / H) * (h * h * h) / 6 + (q * h * h) / 2; };
  const N = 400, dz = Hw / N;
  let num = 0, den = 0;
  if (propped) for (let i = 0; i < N; i++) { const z = (i + 0.5) * dz, a = Hw - z; num += free(z) * a * dz; den += a * a * dz; }
  const prop = propped ? num / den : 0;
  let span = 0;
  for (let i = 0; i <= N; i++) { const z = i * dz; span = Math.max(span, prop * (Hw - z) - free(z)); }
  return { base: free(0) - prop * Hw, span, v: (p * H) / 2 + q * H - prop, prop };
}

function designWall(kind: "free" | "propped", mark: string, length: number, site: SiteInputs, inputs: DesignInputs): WallDesign {
  const H = (site.yard + SITE.below) / 1000, Hw = kind === "free" ? H : H + (site.ground ?? 900) / 1000;
  const K = earthCoefficient(inputs.soilSource === "clay"), p = K * BASEMENT.soilUnit * H, q = K * BASEMENT.surcharge, f = BASEMENT.factor;
  const w = wallForces(H, Hw, p, q, kind === "propped"), fence = (site.fence ?? SITE.fence) / 1000;
  const wind = kind === "free" ? SITE.wind * fence * (H + fence / 2) : 0; // pushing the same way as the earth
  const work = w.base + wind, m = f * work, mSpan = f * w.span, v = f * (w.v + (kind === "free" ? SITE.wind * fence : 0));
  for (let t = Math.max(BASEMENT.minWall, site.t); t <= 600; t += 50) {
    const d = t - SITE.cover - 8, e = bars(m, work, t, d, inputs), i = bars(Math.max(mSpan, 0.01), w.span, t, d, inputs);
    if (!e || !i || (v * 1000) / (1000 * d) > shearQcu(inputs.fcu)) continue;
    const horizontal = slabBars(Math.max(0.00125 * 1000 * t, 0.2 * e.bars.area)); // 0.25 % of the wall, half each face; a fifth of the main
    return { kind, mark, H: Math.round(H * 1000), Hw: Math.round(Hw * 1000), t, length, p: r1(p), q: r1(q), m: r1(m), mSpan: r1(mSpan), v: r1(v), prop: r1(f * w.prop), earth: e.bars, inner: i.bars, horizontal, crack: Math.max(e.crack, i.crack), ok: true };
  }
  const b = slabBars(3000);
  return { kind, mark, H: Math.round(H * 1000), Hw: Math.round(Hw * 1000), t: 600, length, p: r1(p), q: r1(q), m: r1(m), mSpan: r1(mSpan), v: r1(v), prop: r1(f * w.prop), earth: b, inner: b, horizontal: slabBars(750), crack: 0, ok: false };
}

/** a one-way strip on two walls: span mm, live kN/m²; simply supported for its bottom bars, wl²/16 at its ends for its top ones */
export function strip(span: number, dead: number, live: number, inputs: DesignInputs, least = 150, cover = 25): StripDesign {
  const L = span / 1000;
  for (let t = least; ; t += 10) {
    const g = (t / 1000) * CONCRETE_UNIT + dead, wu = DEAD_FACTOR * g + LIVE_FACTOR * live, mu = (wu * L * L) / 8, vu = (wu * L) / 2, d = t - cover - 6;
    const as = flexureSteel(mu, 1000, d, inputs.fcu, inputs.fy), min = slabMinSteel(inputs.fy, 1000, d, t, inputs.fcu);
    // five eighths of a simple span's sag on a section cracked to a quarter, twice it for creep
    const E = 4400 * Math.sqrt(inputs.fcu), I = (1000 * t ** 3) / 12 / 4, sag = ((5 * (g + live) * span ** 4) / (384 * E * I)) * 2;
    const ok = as !== null && (vu * 1000) / (1000 * d) <= shearQcu(inputs.fcu) && span / t <= 25 && sag <= span / 250;
    if (!ok && t < 500) continue;
    const main = slabBars(Math.max(as ?? 0, min));
    return { span, t, wu: r1(wu), mu: r1(mu), vu: r1(vu), main, top: slabBars(Math.max(flexureSteel(mu / 2, 1000, d, inputs.fcu, inputs.fy) ?? 0, min)), spread: slabBars(Math.max(0.2 * main.area, min / 2)), deflection: r1(sag), ok };
  }
}

/** the plot's sides, end to end */
export const outerRing = (site: Pick<SiteInputs, "outer">): { a: Pt; b: Pt }[] => site.outer.map((a, i) => ({ a, b: site.outer[(i + 1) % site.outer.length] }));

/**
 * The ramp made as long as the engineer says, mm: its head stays at the gate and its foot moves (P-280: its slope came
 * from the drawing alone, and a ramp too steep could not be made longer). Never shorter than 2 m.
 */
export function rampOfLength(r: RampInput, length: number): RampInput {
  const l = Math.max(2000, Math.round(length));
  return r.high === "N" ? { ...r, min: { ...r.min, y: r.max.y - l } } : r.high === "S" ? { ...r, max: { ...r.max, y: r.min.y + l } } : r.high === "E" ? { ...r, min: { ...r.min, x: r.max.x - l } } : { ...r, max: { ...r.max, x: r.min.x + l } };
}

/** The flat between the ramp's head and the plot's wall, at the street's level, as wide as the ramp; null where the ramp reaches the wall (P-271). */
export function rampFlat(site: Pick<SiteInputs, "outer" | "inner" | "ramp">): { min: Pt; max: Pt; run: number } | null {
  const r = site.ramp;
  if (!r) return null;
  const V = r.high === "N" || r.high === "S", up = r.high === "N" || r.high === "E", head = V ? (up ? r.max.y : r.min.y) : up ? r.max.x : r.min.x;
  const mid = V ? (r.min.x + r.max.x) / 2 : (r.min.y + r.max.y) / 2, ring = site.inner.length >= 4 ? site.inner : site.outer;
  const hits = ring.flatMap((p, k) => { const q = ring[(k + 1) % ring.length], [a, b, c, d] = V ? [p.x, q.x, p.y, q.y] : [p.y, q.y, p.x, q.x]; return (a <= mid) !== (b <= mid) ? [(c + ((d - c) * (mid - a)) / (b - a) - head) * (up ? 1 : -1)] : []; }).filter((v) => v > 0);
  const run = hits.length ? Math.min(...hits) : 0;
  if (run < 100 || run > 5000) return null;
  const [lo, hi] = up ? [head, head + run] : [head - run, head];
  return { run: Math.round(run), min: V ? { x: r.min.x, y: lo } : { x: lo, y: r.min.y }, max: V ? { x: r.max.x, y: hi } : { x: hi, y: r.max.y } };
}

/** Where the ramp's inner wall stands across it: the outer face and the way out of the ramp, on the side away from the plot's wall. */
export function rampInner(site: Pick<SiteInputs, "outer" | "ramp">): { face: number; out: 1 | -1 } | null {
  const r = site.ramp;
  if (!r) return null;
  const V = r.high === "N" || r.high === "S", v = site.outer.map((p) => (V ? p.x : p.y)), [lo, hi] = V ? [r.min.x, r.max.x] : [r.min.y, r.max.y];
  return lo - Math.min(...v) >= Math.max(...v) - hi ? { face: lo, out: -1 } : { face: hi, out: 1 };
}

function designRamp(r: RampInput, inputs: DesignInputs): RampDesign {
  const V = r.high === "N" || r.high === "S", width = V ? r.max.x - r.min.x : r.max.y - r.min.y, length = V ? r.max.y - r.min.y : r.max.x - r.min.x;
  const slope = r.drop / length, s = strip(width + 200, SITE.finish, SITE.rampLive, inputs, 180);
  const t = 200, d = t - SITE.cover - 6;
  return { ...s, width: Math.round(width), length: Math.round(length), drop: r.drop, slope, need: [Math.round(r.drop / SITE.slopeMost), Math.round(r.drop / SITE.slopeGood)], walls: { t, bars: slabBars(Math.max(slabMinSteel(inputs.fy, 1000, d, t, inputs.fcu), 0.00125 * 1000 * t)), load: s.vu }, steep: slope > SITE.slopeMost + 0.002 };
}

/** a simple beam: its own section grown until it carries */
function beam(mark: string, span: number, wu: number, points: { at: number; p: number }[], inputs: DesignInputs, ends: [string | null, string | null], from: Pt, to: Pt): PoolBeam & { ra: number; rb: number } {
  const L = span / 1000, b = 300;
  for (let h = 500; ; h += 50) {
    const w = wu + DEAD_FACTOR * (b / 1000) * (h / 1000) * CONCRETE_UNIT;
    const rb = (w * L) / 2 + points.reduce((s, q) => s + (q.p * q.at) / span, 0), ra = w * L + points.reduce((s, q) => s + q.p, 0) - rb;
    let mu = 0;
    for (let k = 0; k <= 100; k++) { const x = (L * k) / 100; mu = Math.max(mu, ra * x - (w * x * x) / 2 - points.reduce((s, q) => s + q.p * Math.max(0, x - q.at / 1000), 0)); }
    const d = h - BEAM_COVER - 18, vu = Math.max(ra, rb), as = flexureSteel(mu, b, d, inputs.fcu, inputs.fy);
    const need = Math.max(as ?? 1e9, (1.1 / inputs.fy) * b * d, 0.0015 * b * d);
    const set = [16, 18, 20, 22].map((dia) => ({ dia, count: Math.max(3, Math.ceil(need / barArea(dia))) })).find((q) => q.count * q.dia + (q.count - 1) * Math.max(25, q.dia) <= b - 2 * BEAM_COVER - 20);
    // the stirrups by the rule and the steel of every other beam (they were taken at the main bars' yield: P-262)
    const st = beamStirrups((vu * 1000) / (b * shearDepth(h)), b, shearDepth(h), inputs.fcu);
    const ok = !!set && !!st && as !== null;
    if (!ok && h < 1200) continue;
    const q = set ?? { count: 5, dia: 22 }, bottom: BarSet = { ...q, label: `${q.count}Φ${q.dia}`, area: q.count * barArea(q.dia) }, topN = Math.max(2, Math.ceil((0.25 * bottom.area) / barArea(16)));
    return { mark, span, b, h, mu: r1(mu), vu: r1(vu), bottom, top: { count: topN, dia: 16, label: `${topN}Φ16`, area: topN * barArea(16) }, stirrups: st ?? "10Φ12/m'", ends, from, to, ok, ra, rb };
  }
}

/** the pool stands on four raised beams of its own between the building's columns: no slab of the roof carries it */
function designPool(p: PoolInput, layout: Layout, inputs: DesignInputs): PoolDesign {
  const lx = p.max.x - p.min.x, ly = p.max.y - p.min.y, tw = SITE.poolWall, h = p.depth + SITE.freeboard, hm = h / 1000;
  const f = Math.max(LIVE_FACTOR, 1.6), mWork = (SITE.water * hm ** 3) / 6, d = tw - 40 - 6, wb = bars(f * mWork, mWork, tw, d, inputs)!;
  const short = lx + tw, base = { ...strip(short, SITE.finish, (SITE.water * p.depth) / 1000, inputs, 200, 40), short };
  // (the water with the liquid's factor, 1.6, and the cover of a face in water, 40 mm)
  const water = (SITE.water * p.depth) / 1000, area = ((lx + tw) / 1000) * ((ly + tw) / 1000), wallLine = (tw / 1000) * hm * CONCRETE_UNIT;
  const floorU = DEAD_FACTOR * ((base.t / 1000) * CONCRETE_UNIT + SITE.finish) + f * water, wallU = DEAD_FACTOR * wallLine;
  // its rim on lines between columns: south and north beams from column to column, west and east beams between those
  const near = (x: number, y: number) => layout.columns.filter((c) => !c.roofPost).map((c) => ({ id: c.id, at: c.at, d: Math.hypot(c.at.x - x, c.at.y - y) })).sort((a, b) => a.d - b.d)[0];
  const standing = layout.columns.filter((c) => !c.roofPost);
  const nearest = (y: number, from = standing) => [...from].sort((a, b) => Math.abs(a.at.y - y) - Math.abs(b.at.y - y))[0]?.at.y;
  // two different lines, one under each rim: a narrow pool may have one line of columns nearest to both
  let ys = nearest(p.min.y) ?? p.min.y, yn = nearest(p.max.y) ?? p.max.y;
  if (yn - ys < 500) {
    const up = nearest(p.max.y, standing.filter((c) => c.at.y > ys + 500)), down = nearest(p.min.y, standing.filter((c) => c.at.y < yn - 500));
    if (up !== undefined && (down === undefined || Math.abs(up - p.max.y) <= Math.abs(down - p.min.y))) yn = up; else if (down !== undefined) ys = down;
  }
  const row = (best: number) => {
    return standing.filter((c) => Math.abs(c.at.y - best) < 300).sort((a, b) => a.at.x - b.at.x);
  };
  const perColumn: Record<string, number> = {}, beams: PoolBeam[] = [];
  const give = (id: string | null, v: number) => { if (id) perColumn[id] = (perColumn[id] ?? 0) + v; };
  const S = row(ys), N = row(yn), x0 = p.min.x - tw / 2, x1 = p.max.x + tw / 2;
  const hold = (r: typeof S, x: number) => { for (let k = 0; k + 1 < r.length; k++) if (x >= r[k].at.x - 400 && x <= r[k + 1].at.x + 400) return [r[k], r[k + 1]] as const; return null; };
  const yS = S[0]?.at.y ?? p.min.y, yN = N[0]?.at.y ?? p.max.y, cross = yN - yS;
  // the floor spans from the one to the other; the wall over each stands on it, and the two walls between them bring their half
  const half = (floorU * (lx + tw)) / 2000 + wallU, brought = (wallU * lx) / 2000;
  const sideLoads: { x: number; s: number; n: number }[] = [];
  for (const [mark, x] of cross >= 500 ? ([["PB1", x0], ["PB2", x1]] as const) : []) {
    const g = beam(mark, cross, half, [p.min.y - tw / 2, p.max.y + tw / 2].map((y) => ({ at: Math.min(cross, Math.max(0, y - yS)), p: brought })), inputs, [null, null], { x, y: yS }, { x, y: yN });
    sideLoads.push({ x, s: g.ra, n: g.rb });
    beams.push(g);
  }
  let k = 3, held = S.length > 1 && N.length > 1 && cross >= 500;
  for (const [r, key] of [[S, "s"], [N, "n"]] as const) {
    const byBay = new Map<string, { a: (typeof S)[number]; b: (typeof S)[number]; pts: { at: number; p: number }[] }>();
    for (const l of sideLoads) {
      const on = near(l.x, r[0]?.at.y ?? 0);
      if (on && on.d <= 400) { give(on.id, l[key]); continue; } // straight on a column
      const bay = hold(r, l.x);
      if (!bay) { held = false; give(on?.id ?? null, l[key]); continue; } // (its weight is never lost: on the nearest column, and said)
      const id = `${bay[0].id}-${bay[1].id}`, b = byBay.get(id) ?? { a: bay[0], b: bay[1], pts: [] };
      b.pts.push({ at: l.x - bay[0].at.x, p: l[key] });
      byBay.set(id, b);
    }
    for (const { a, b, pts } of byBay.values()) {
      const g = beam(`PB${k++}`, b.at.x - a.at.x, 0, pts, inputs, [a.id, b.id], a.at, b.at);
      give(a.id, g.ra); give(b.id, g.rb); beams.push(g);
    }
  }
  const weight = floorU * area + (2 * wallU * (lx + ly + 2 * tw)) / 1000;
  if (cross < 500) give(near((p.min.x + p.max.x) / 2, (p.min.y + p.max.y) / 2)?.id ?? null, weight);
  return {
    lx: Math.round(lx), ly: Math.round(ly), depth: p.depth, wall: { h, t: tw, m: r1(f * mWork), bars: wb.bars, horizontal: slabBars(0.00175 * 1000 * tw) }, base, beams, weight: r1(weight),
    mass: r1(((base.t / 1000) * CONCRETE_UNIT + SITE.finish + water) * area + (2 * wallLine * (lx + ly + 2 * tw)) / 1000 + beams.reduce((s, b) => s + ((b.span / 1000) * b.b * b.h * CONCRETE_UNIT) / 1e6, 0)),
    perColumn: Object.fromEntries(Object.entries(perColumn).map(([id, v]) => [id, r1(v)])), ok: held && base.ok && beams.every((b) => b.ok),
  };
}

export const entranceSteps = (site: Pick<SiteInputs, "ground">) => Math.max(1, Math.round(((site.ground ?? 900) - SITE.entry) / SITE.riser));

/** the two columns of the building's edge an entrance comes in between */
export function entranceColumns(b: SiteBridge, layout: Layout): { left?: Column; right?: Column } {
  const width = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y), u = { x: (b.b.x - b.a.x) / width, y: (b.b.y - b.a.y) / width };
  const mid = { x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 };
  const edge = layout.columns.filter((c) => !c.roofPost).map((c) => ({ c, along: (c.at.x - mid.x) * u.x + (c.at.y - mid.y) * u.y, off: Math.abs((c.at.x - mid.x) * u.y - (c.at.y - mid.y) * u.x) })).filter((q) => q.off > b.span * 0.5 && q.off < b.span + 1400);
  return {
    left: edge.filter((q) => q.along < 0).sort((p, q) => q.along - p.along)[0]?.c,
    right: edge.filter((q) => q.along > 0).sort((p, q) => p.along - q.along)[0]?.c,
  };
}

/** an entrance: its slab over the yard, the steps behind it, and the beam between them, from column to column along the building's edge */
function designBridge(b: SiteBridge, i: number, site: SiteInputs, layout: Layout, inputs: DesignInputs): SiteDesign["bridges"][number] {
  const s = strip(b.span + 250, SITE.finish, SITE.bridgeLive, inputs), width = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
  const steps = entranceSteps(site), run = steps * SITE.going;
  // the building's edge there: the columns about the slab's length behind the wall
  const { left, right } = entranceColumns(b, layout);
  const w = (s.wu * (b.span + 250)) / 2000 + (s.wu * 1.25 * run) / 2000; // half the slab, half the steps (a quarter heavier for them)
  const g = left && right ? beam(`DB${i + 1}`, Math.hypot(right.at.x - left.at.x, right.at.y - left.at.y), w, [], inputs, [left.id, right.id], left.at, right.at) : undefined;
  return { ...s, width: Math.round(width), mark: `EB${i + 1}`, steps, ...(g ? { beam: { mark: g.mark, span: Math.round(g.span), b: g.b, h: g.h, mu: g.mu, vu: g.vu, bottom: g.bottom, top: g.top, stirrups: g.stirrups, ends: g.ends, from: g.from, to: g.to, ok: g.ok } } : {}) };
}

/** Is a side of the plot the building's own edge (its columns stand on it, and the ground slab reaches it)? */
export const propped = (a: Pt, b: Pt, columns: Pt[]) => columns.filter((c) => toSide(c, a, b) <= 700).length >= 2;

export interface WallRun { a: Pt; b: Pt; kind: "free" | "propped" }
/** a piece shorter than this beyond the slab is held by the wall round the corner, mm */
const SHORT_RUN = 600;
/**
 * The boundary wall in its runs. The ground slab props a side only as far as the slab goes: the wall of a plot 20 m wide
 * behind a building of 14.5 m stands free in its other 5.5 m, and was given the propped wall's bars there (P-263).
 */
export function wallRuns(outer: Pt[], columns: Pt[]): WallRun[] {
  return outer.flatMap((a, i): WallRun[] => {
    const b = outer[(i + 1) % outer.length];
    if (!propped(a, b, columns)) return [{ a, b, kind: "free" }];
    const L = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const on = columns.filter((c) => toSide(c, a, b) <= 700).map((c) => (c.x - a.x) * u.x + (c.y - a.y) * u.y);
    let lo = Math.max(0, Math.min(...on)), hi = Math.min(L, Math.max(...on));
    if (lo < SHORT_RUN) lo = 0;
    if (L - hi < SHORT_RUN) hi = L;
    const at = (t: number) => (t === 0 ? a : t === L ? b : { x: a.x + u.x * t, y: a.y + u.y * t });
    return ([[0, lo, "free"], [lo, hi, "propped"], [hi, L, "free"]] as const).filter(([p, q]) => q - p > 1).map(([p, q, kind]) => ({ a: at(p), b: at(q), kind }));
  });
}

export function designSite(layout: Layout, inputs: DesignInputs): SiteDesign | null {
  const site = inputs.site;
  if (!site || site.outer.length < 4) {
    // a pool on the roof of a building with no works round it: its beams stand on the building's columns all the same (P-315)
    if (site || !inputs.pool) return null;
    const pool = designPool(inputs.pool, layout, inputs);
    return { walls: [], bridges: [], pool, raftEdge: 0, wallWeight: 0, plot: 0, notes: [...(inputs.pool.depthSaid ? [] : [`site-pool-depth:${pool.depth}`]), ...(pool.ok ? [] : ["site-pool-review"])] };
  }
  const columns = layout.columns.map((c) => c.at), sums = { free: 0, propped: 0 };
  for (const r of wallRuns(site.outer, layout.columns.filter((c) => !c.roofPost).map((c) => c.at))) sums[r.kind] += Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y) / 1000;
  const walls: WallDesign[] = [];
  if (sums.free > 0) walls.push(designWall("free", "RW1", r1(sums.free), site, inputs));
  if (sums.propped > 0) walls.push(designWall("propped", "RW2", r1(sums.propped), site, inputs));
  const flat = rampFlat(site)?.run, ramp0 = site.ramp ? designRamp(site.ramp, inputs) : undefined, ramp = ramp0 && flat ? { ...ramp0, flat } : ramp0, pool = site.pool ? designPool(site.pool, layout, inputs) : undefined;
  const bridges = (site.bridges ?? []).map((b, i) => designBridge(b, i, site, layout, inputs));
  const fence = ((site.fence ?? SITE.fence) / 1000) * SITE.fenceWeight;
  const notes = [
    ...(ramp?.steep ? [`site-ramp-steep:${(ramp.slope * 100).toFixed(1)}`] : []),
    ...(pool && !site.pool?.depthSaid ? [`site-pool-depth:${pool.depth}`] : []), ...(pool && !pool.ok ? ["site-pool-review"] : []),
    ...(walls.some((w) => !w.ok) ? ["site-wall-review"] : []), ...(bridges.some((b) => !b.beam?.ok) ? ["site-entrance-beam"] : []), ...(columns.some((c) => !insideOf(c, site.outer)) ? ["site-column-outside"] : []),
  ];
  return {
    walls, ...(ramp ? { ramp } : {}), bridges, ...(pool ? { pool } : {}), raftEdge: Math.max(0, ...walls.map((w) => w.m)),
    // (with the ramp, its inner wall and the entrances' slabs, which stand on the same raft)
    wallWeight: r1(walls.reduce((s, w) => s + w.length * ((w.t / 1000) * (w.Hw / 1000) * CONCRETE_UNIT + (w.kind === "free" ? fence : 0)), 0)
      + (ramp ? ((ramp.flat ?? 0) / 1000) * ((ramp.width / 1000) * ((ramp.t / 1000) * CONCRETE_UNIT + SITE.finish) + (ramp.walls.t / 1000) * (ramp.drop / 1000) * CONCRETE_UNIT) + (ramp.length / 1000) * ((ramp.width / 1000) * ((ramp.t / 1000) * CONCRETE_UNIT + SITE.finish) + (ramp.walls.t / 1000) * (ramp.drop / 2000) * CONCRETE_UNIT) : 0)
      + bridges.reduce((s, b) => s + (b.width / 1000) * (b.span / 1000) * ((b.t / 1000) * CONCRETE_UNIT + SITE.finish), 0)),
    plot: r1(Math.abs(areaOf(site.outer)) / 1e6), notes,
  };
}

/** the plot as rectangles that never leave it: strips between its corners, a sloped side in steps */
export function plotRects(poly: Pt[], step = 500): { x0: number; y0: number; x1: number; y1: number }[] {
  const corners = [...new Set(poly.map((p) => Math.round(p.x)))].sort((a, b) => a - b), xs: number[] = [];
  for (let i = 0; i + 1 < corners.length; i++) {
    const [a, b] = [corners[i], corners[i + 1]];
    if (b - a < 30) continue;
    const mid = (a + b) / 2, sloped = poly.some((p, k) => { const q = poly[(k + 1) % poly.length]; return Math.min(p.x, q.x) < mid && Math.max(p.x, q.x) > mid && Math.abs(p.y - q.y) > 50; });
    const n = sloped ? Math.ceil((b - a) / step) : 1;
    for (let k = 0; k < n; k++) xs.push(a + ((b - a) * k) / n);
    if (i + 2 === corners.length) xs.push(b);
  }
  const cut = (x: number) => poly.flatMap((p, k) => { const q = poly[(k + 1) % poly.length]; return (p.x <= x) !== (q.x <= x) ? [p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x)] : []; }).sort((a, b) => a - b);
  const out: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = cut(xs[i] + 1), b = cut(xs[i + 1] - 1);
    for (let k = 0; k + 1 < Math.min(a.length, b.length); k += 2) { const y0 = Math.max(a[k], b[k]), y1 = Math.min(a[k + 1], b[k + 1]); if (y1 > y0) out.push({ x0: xs[i], y0: Math.round(y0), x1: xs[i + 1], y1: Math.round(y1) }); }
  }
  return out;
}

/** the site works' concrete, m³, and formwork, m² */
export function siteConcrete(d: SiteDesign | undefined): [number, number] {
  if (!d) return [0, 0];
  let c = 0, f = 0;
  const take = (area: number, t: number, faces: number) => { c += (area * t) / 1000; f += area * faces; };
  for (const w of d.walls) take((w.length * w.Hw) / 1000, w.t, 2);
  if (d.ramp) { const on = Math.hypot(d.ramp.length, d.ramp.drop) / 1000; take((on * d.ramp.width) / 1000, d.ramp.t, 1); take((d.ramp.length * d.ramp.drop) / 2e6, d.ramp.walls.t, 2); if (d.ramp.flat) { take((d.ramp.flat * d.ramp.width) / 1e6, d.ramp.t, 1); take((d.ramp.flat * d.ramp.drop) / 1e6, d.ramp.walls.t, 2); } }
  const beams = [...d.bridges.flatMap((b) => (b.beam ? [b.beam] : [])), ...(d.pool?.beams ?? [])];
  for (const b of beams) { c += (b.b * b.h * b.span) / 1e9; f += ((b.b + 2 * b.h) * b.span) / 1e6; }
  for (const b of d.bridges) { take((b.width * b.span) / 1e6, b.t, 1); take((b.width * b.steps * 300 * 1.25) / 1e6, b.t * 1.5, 1); }
  if (d.pool) { const p = d.pool, w = p.wall.t; take(((p.lx + 2 * w) * (p.ly + 2 * w)) / 1e6, p.base.t, 1); take((2 * (p.lx + p.ly + 2 * w) * p.wall.h) / 1e6, w, 2); }
  return [c, f];
}
