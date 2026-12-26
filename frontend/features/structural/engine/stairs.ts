// Stairs from the architect's plan, and their structural design.
//
// Architects rarely name the stair layer (in the 24 sample projects none did),
// so flights are found by their geometry: a run of parallel lines of the same
// length (the flight width, 0.8–1.8 m) at a regular spacing (the going of a
// step, 0.22–0.35 m). Two flights side by side with a landing make the usual
// dog-leg stair of Egyptian buildings.
//
// Three things a real mosque showed were not read (its architect drew seven
// stairs on a layer he named "stairs"; one was found):
//   · a flight whose treads run at an angle — a stair along a sloped wall —
//     was not seen at all, and the closed box round it was taken for a shaft:
//     treads are read in any direction now;
//   · steps drawn 222 mm apart fell on the 220 mm limit and were lost: where
//     the architect's own layer says "stairs", the limits are wider;
//   · steps up to an entrance (fewer than eight treads) were dropped without a
//     word, and so was anything on the stairs layer the platform could not
//     read: both are listed now, for the engineer to see and decide.
import { outsideMap } from "./outside";
import type { BarSet, DesignInputs, ParsedDrawing, Pt, Segment } from "./types";
import { designLandingBeam } from "./landingBeam";
import { CONCRETE_UNIT, STAIR, family, stairLiveMin, stairSpanDepth, gravityUltimate, slabMinSteel } from "./codes/active";
import { flexureSteel, slabBars } from "./design";
import { storeyHeights } from "./storeys";

export interface StairDesign {
  id: string;
  /** clear horizontal span the waist slab carries (flight + one landing), mm */
  span: number;
  /** waist slab thickness, mm */
  t: number;
  risers: number;
  riser: number; // mm
  /** the height of the storey the riser is taken for, mm */
  storey?: number;
  going: number; // mm
  width: number; // mm
  wu: number; // kN/m² on plan
  mu: number; // kN·m per metre
  main: BarSet; // bottom, along the flight
  distribution: BarSet; // across
  top: BarSet; // over the supports
  ok: boolean;
  notes: string[];
  /** service loads on plan, kN/m²: dead (waist on its slope, steps, finishes) and live */
  wd: number;
  wl: number;
  /** the beam at the landing that carries the flights' far end (landingBeam.ts) */
  landingBeam: import("./landingBeam").LandingBeamDesign;
  /** risers of the flight designed, where the plan shows both its ends (flightRisers); absent: one more than its tread lines */
  flightRisers?: number;
  /** the floor beam and the columns near its two ends (stairSupports.ts); null: not known from this plan */
  supports?: import("./stairSupports").StairSupports | null;
}

/**
 * The waist slab of each flight spans along the flight from the floor beam to
 * the landing (landing included: it is carried with the flight), simply
 * supported (wL²/8, on the safe side), loaded with its own weight on the
 * slope, the steps (half the riser on average), finishes and the stair live
 * load.
 */
export function designStair(s: Stair, inputs: DesignInputs): StairDesign {
  const f = s.flights.reduce((a, b) => (b.treads * b.going > a.treads * a.going ? b : a));
  const run = f.treads * f.going; // horizontal length of the steps, mm
  const landing = f.width; // the landing beyond the flight, about one flight width
  const span = run + landing;
  const each = flightRisers(s), known = bothEndsDrawn(s);
  const totalRisers = s.flights.length > 1 ? each.reduce((a, n) => a + n, 0) : 2 * (f.treads + 1);
  // the steps drawn climb one storey: the typical one, unless they only suit another (a taller ground storey's stair)
  const fits = (h: number) => h / totalRisers <= STAIR.riserMax && h / totalRisers >= STAIR.riserMin;
  const storey = s.flights.length > 1 ? [inputs.floorHeight, ...storeyHeights(inputs)].find(fits) ?? inputs.floorHeight : inputs.floorHeight;
  const riser = storey / Math.max(1, totalRisers);
  const notes: string[] = [];
  // the riser is only known when the whole stair was found (a single flight
  // may be half of a dog-leg or a straight stair)
  if (s.flights.length > 1 && (riser > STAIR.riserMax || riser < STAIR.riserMin)) notes.push("stair-riser");
  const slope = Math.hypot(riser, f.going) / f.going; // 1 / cos θ
  const t = Math.max(STAIR.minThickness, Math.ceil(span / stairSpanDepth(inputs.fy) / 10) * 10);
  const dead = (t / 1000) * CONCRETE_UNIT * slope + (riser / 2000) * CONCRETE_UNIT + inputs.floorCover;
  const live = Math.max(inputs.liveLoad, stairLiveMin(inputs.buildingType, inputs.floors));
  const wu = gravityUltimate(dead, live);
  const L = span / 1000;
  const mu = (wu * L * L) / 8;
  const d = t - inputs.cover - 6;
  const asMin = slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu);
  const as = flexureSteel(mu, 1000, d, inputs.fcu, inputs.fy);
  if (as === null) notes.push("stair-thicken");
  const main = slabBars(Math.max(as ?? asMin * 3, asMin));
  // (ACI 318 7.6.4.1: the shrinkage steel, whole, across a one-way slab)
  const distribution = slabBars(Math.max(0.2 * main.area, family === "ACI" ? asMin : asMin * 0.5));
  const top = slabBars(Math.max(0.5 * main.area, asMin));
  // the landing beam spans across the stair: its flights side by side and the well between them
  const across = Math.max(f.width, f.dir === "X" ? s.max.y - s.min.y : s.max.x - s.min.x);
  const landingBeam = designLandingBeam({ span, wd: dead, wl: live }, across, inputs);
  if (!landingBeam.ok) notes.push("stair-landing-beam");
  return {
    id: s.id, span: Math.round(span), t, risers: totalRisers, riser: Math.round(riser), storey, going: f.going, width: f.width,
    wu: Math.round(wu * 100) / 100, mu: Math.round(mu * 10) / 10, main, distribution, top, ok: as !== null, notes,
    wd: Math.round(dead * 100) / 100, wl: Math.round(live * 100) / 100, landingBeam,
    ...(known ? { flightRisers: each[s.flights.indexOf(f)] } : {}),
  };
}

/**
 * Where a stair's flights turn, each flight's last line lies on the side of the next one: it IS the landing's edge, and
 * the first line is the first riser. Every line drawn is then a riser (P-142).
 */
function bothEndsDrawn(s: Stair): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= 60;
  return s.flights.length > 1 && s.flights.every((f) => f.angle === undefined && s.flights.some((q) => q.dir !== f.dir && q.angle === undefined
    && (f.dir === "X" ? near(f.max.x, q.min.x) || near(f.min.x, q.max.x) : near(f.max.y, q.min.y) || near(f.min.y, q.max.y))));
}
/** The risers of each flight: the goings between its two ends and one, where the plan shows both ends; else one more than its tread lines. */
export function flightRisers(s: Stair): number[] {
  const known = bothEndsDrawn(s);
  return s.flights.map((f) => (known ? Math.max(2, Math.round((f.dir === "X" ? f.max.x - f.min.x : f.max.y - f.min.y) / f.going) + 1) : f.treads + 1));
}

/** an entrance's riser, mm: lower than this is a ramp's, higher nobody builds */
const ENTRANCE_RISER = { min: 100, max: 190 };
/**
 * How far the ground floor stands above the foot of the entrance's steps, mm (P-143). A stair drawn alike on every floor
 * climbs the typical storey; where the ground storey given is taller than its risers can climb, and what is left over is
 * just what the entrance's steps climb, the ground storey was measured from the street. Null: nothing to say so.
 */
export function groundRise(l: { stairs?: Stair[]; steps?: Steps[] }, inputs: DesignInputs): { rise: number; riser: number; risers: number } | null {
  const steps = (l.steps ?? []).filter((s) => s.entrance), stair = (l.stairs ?? []).find((s) => s.flights.length > 1);
  if (inputs.basement || steps.length !== 1 || !stair) return null;
  const n = flightRisers(stair).reduce((a, v) => a + v, 0), ground = storeyHeights(inputs)[0], rise = ground - inputs.floorHeight, riser = rise / steps[0].treads;
  const own = inputs.floorHeight / n;
  if (own < STAIR.riserMin || own > STAIR.riserMax || ground / n <= STAIR.riserMax || riser < ENTRANCE_RISER.min || riser > ENTRANCE_RISER.max) return null;
  return { rise, riser, risers: steps[0].treads };
}

export interface Flight {
  /** the direction people walk: along X or along Y */
  dir: "X" | "Y";
  /** plan rectangle of the steps, mm */
  min: Pt;
  max: Pt;
  /** number of tread lines found (≈ risers − 1) */
  treads: number;
  /** step going, mm */
  going: number;
  /** flight width, mm */
  width: number;
  /**
   * The treads' own direction, degrees from X (0–180), when they run neither along X nor along Y. `dir` is then
   * the nearer axis of the walking direction, `min`/`max` the box round the flight, and `poly` its four corners.
   */
  angle?: number;
  poly?: Pt[];
  /** found on a layer the architect named for stairs (wider limits), not by shape alone */
  byLayer?: boolean;
}

export interface Stair {
  id: string;
  flights: Flight[];
  /** plan rectangle of the whole stair (flights + landing), mm */
  min: Pt;
  max: Pt;
  /** its flights run at this angle (see Flight.angle) */
  angle?: number;
}

/** A few steps: up to an entrance, between two levels of a floor. Not a stair between floors — not designed, and told. */
export interface Steps {
  id: string;
  treads: number;
  going: number;
  width: number;
  min: Pt;
  max: Pt;
  angle?: number;
  /** a flight long enough to look like a stair, that climbs no storey (climbingStairs): the building's entrance — the way it is walked */
  entrance?: "X" | "Y";
}

/** Something the architect drew on his stairs layer, or named a stair, that the platform could not read as one. */
export interface UnreadStair {
  min: Pt;
  max: Pt;
  /** how it is known to be a stair: the layer's name, or a word written there */
  by: "layer" | "word";
  /** lines and arcs of it (0 for a word) */
  items: number;
  word?: string;
}

/** a layer the architect named for stairs */
export const STAIR_LAYER = /stair|سلم|سلالم|درج/i;
/** a word that names a stair on the plan (not a room that merely mentions one) */
const STAIR_WORD = /^\s*(?:ال)?(?:سلم|درج)(?:\s+\S+){0,2}\s*$|^\s*stairs?(?:\s+\S+){0,2}\s*$|^\s*(?:up|dn|down)\s*$/i;
/** on a stairs layer: steps as architects really draw them — narrower goings, wider and shorter flights */
const BY_LAYER = { going: { min: 180, max: 400 }, width: { min: 600, max: 4000 }, treads: 3, even: 60 };

const MIN_TREADS = 5;
/** fewer treads than this in the whole stair: steps, not a stair between floors */
const MIN_STAIR_TREADS = 8;
const GOING = { min: 220, max: 350 };
const WIDTH = { min: 800, max: 1800 };
const NOT_STAIR = /text|txt|dim|axis|axes|grid|cen|hatch|tile|title|frame|border|furn|اثاث|أثاث|نص|ابعاد|أبعاد|محور/i;

export function findFlights(d: ParsedDrawing): Flight[] {
  type L = { off: number; a: number; b: number; layer: string };
  const groups: Record<"X" | "Y", L[]> = { X: [], Y: [] };
  for (const s of d.segments) {
    if (NOT_STAIR.test(s.layer)) continue;
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy);
    if (len < WIDTH.min || len > WIDTH.max) continue;
    // a tread line across a flight that runs along X is vertical (constant x)
    if (Math.abs(dx) < 15) groups.X.push({ off: (s.a.x + s.b.x) / 2, a: Math.min(s.a.y, s.b.y), b: Math.max(s.a.y, s.b.y), layer: s.layer });
    else if (Math.abs(dy) < 15) groups.Y.push({ off: (s.a.y + s.b.y) / 2, a: Math.min(s.a.x, s.b.x), b: Math.max(s.a.x, s.b.x), layer: s.layer });
  }
  const flights: Flight[] = [];
  for (const dir of ["X", "Y"] as const) {
    // same extent across (± 60 mm) and same layer: candidate treads of one flight
    const buckets = new Map<string, L[]>();
    for (const l of groups[dir]) {
      const key = `${l.layer}|${Math.round(l.a / 120)}|${Math.round(l.b / 120)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(l);
    }
    for (const list of buckets.values()) {
      const sorted = [...new Map(list.map((l) => [Math.round(l.off / 10), l])).values()].sort((p, q) => p.off - q.off);
      let run: L[] = [];
      const flush = () => {
        if (run.length >= MIN_TREADS) {
          const steps = run.slice(1).map((l, k) => l.off - run[k].off);
          const going = steps.reduce((s, v) => s + v, 0) / steps.length;
          const a = Math.min(...run.map((l) => l.a)), b = Math.max(...run.map((l) => l.b));
          const o0 = run[0].off, o1 = run[run.length - 1].off;
          flights.push({
            dir,
            min: dir === "X" ? { x: o0, y: a } : { x: a, y: o0 },
            max: dir === "X" ? { x: o1, y: b } : { x: b, y: o1 },
            treads: run.length,
            going: Math.round(going),
            width: Math.round(b - a),
          });
        }
        run = [];
      };
      for (const l of sorted) {
        if (!run.length) { run.push(l); continue; }
        const step = l.off - run[run.length - 1].off;
        const prev = run.length > 1 ? run[run.length - 1].off - run[run.length - 2].off : step;
        if (step >= GOING.min && step <= GOING.max && Math.abs(step - prev) <= 40) run.push(l);
        else { flush(); run.push(l); }
      }
      flush();
    }
  }
  // treads at an angle (a stair along a sloped wall), by the same limits; and, on a layer named for stairs, every
  // direction again by the wider ones. A flight already found is not found twice.
  for (const f of [...ladders(d, { axis: false, layer: null, going: GOING, width: WIDTH, treads: MIN_TREADS, even: 40 }), ...ladders(d, { axis: true, layer: STAIR_LAYER, ...BY_LAYER })])
    if (!flights.some((g) => overlapArea(f, g) > 0.5 * Math.min(area(f), area(g)))) flights.push(f);
  // tile grids: a "flight" crossed by a second flight the other way is a floor pattern
  const real = flights.filter((f) => !flights.some((g) => g !== f && g.dir !== f.dir && g.angle === undefined && f.angle === undefined && overlapArea(f, g) > 0.3 * area(f)));
  // the same flight drawn twice (two layers, or lines doubled): keep one
  const kept: Flight[] = [];
  for (const f of real.sort((p, q) => q.treads - p.treads)) {
    if (!kept.some((k) => k.dir === f.dir && overlapArea(f, k) > 0.6 * Math.min(area(f), area(k)))) kept.push(f);
  }
  return kept;
}

const area = (r: { min: Pt; max: Pt }) => Math.max(0, r.max.x - r.min.x) * Math.max(0, r.max.y - r.min.y);
function overlapArea(p: { min: Pt; max: Pt }, q: { min: Pt; max: Pt }) {
  const w = Math.min(p.max.x, q.max.x) - Math.max(p.min.x, q.min.x);
  const h = Math.min(p.max.y, q.max.y) - Math.max(p.min.y, q.min.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Runs of parallel, equally spaced lines in any direction: `axis` false leaves the lines along X and Y out
 * (the pass above reads those), `layer` keeps to the layers of that name.
 */
function ladders(d: ParsedDrawing, o: { axis: boolean; layer: RegExp | null; going: { min: number; max: number }; width: { min: number; max: number }; treads: number; even: number }): Flight[] {
  interface T { a: number; b: number; off: number; len: number }
  const bins = new Map<string, { ang: number; lines: { s: ParsedDrawing["segments"][number]; len: number; ang: number }[] }>();
  for (const s of d.segments) {
    if (NOT_STAIR.test(s.layer) || (o.layer && !o.layer.test(s.layer))) continue;
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, len = Math.hypot(dx, dy);
    if (len < o.width.min || len > o.width.max) continue;
    const onAxis = Math.abs(dx) < 15 || Math.abs(dy) < 15;
    if (onAxis && !o.axis) continue;
    let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (ang < 0) ang += 180;
    if (ang >= 179.5) ang = 0;
    const bin = onAxis ? (Math.abs(dx) < 15 ? 90 : 0) : Math.round(ang / 3) * 3;
    const key = `${s.layer}|${bin}`;
    if (!bins.has(key)) bins.set(key, { ang: onAxis ? bin : ang, lines: [] });
    bins.get(key)!.lines.push({ s, len, ang });
  }
  const out: Flight[] = [];
  for (const bin of bins.values()) {
    if (bin.lines.length < o.treads) continue;
    // the bin's own direction: the middle one of its lines
    const ang = bin.ang === 0 || bin.ang === 90 ? bin.ang : [...bin.lines].sort((p, q) => p.ang - q.ang)[bin.lines.length >> 1].ang;
    const rad = (ang * Math.PI) / 180, ux = Math.cos(rad), uy = Math.sin(rad), nx = -uy, ny = ux;
    const ts: T[] = bin.lines.map(({ s, len }) => {
      const a = s.a.x * ux + s.a.y * uy, b = s.b.x * ux + s.b.y * uy;
      return { a: Math.min(a, b), b: Math.max(a, b), off: ((s.a.x + s.b.x) / 2) * nx + ((s.a.y + s.b.y) / 2) * ny, len };
    });
    // treads of one flight lie across the same strip: grouped by where their middles are along the tread
    const groups: T[][] = [];
    for (const t of [...ts].sort((p, q) => (p.a + p.b) - (q.a + q.b))) {
      const mid = (t.a + t.b) / 2;
      const g = groups.find((gr) => Math.abs((gr[0].a + gr[0].b) / 2 - mid) <= 0.35 * Math.min(gr[0].len, t.len));
      if (g) g.push(t); else groups.push([t]);
    }
    for (const g of groups) {
      const each = [...new Map(g.map((t) => [Math.round(t.off / 10), t])).values()].sort((p, q) => p.off - q.off);
      // a tread drawn as two lines a few centimetres apart (a timber tread's thickness, a nosing) is one tread
      const sorted: T[] = [];
      for (const t of each) if (!sorted.length || t.off - sorted[sorted.length - 1].off >= 100) sorted.push(t);
      let run: T[] = [];
      const flush = () => {
        if (run.length >= o.treads) {
          const steps = run.slice(1).map((t, k) => t.off - run[k].off);
          const going = steps.reduce((s, v) => s + v, 0) / steps.length;
          const a = Math.min(...run.map((t) => t.a)), b = Math.max(...run.map((t) => t.b));
          const o0 = run[0].off, o1 = run[run.length - 1].off;
          const P = (al: number, of: number): Pt => ({ x: ux * al + nx * of, y: uy * al + ny * of });
          const poly = [P(a, o0), P(b, o0), P(b, o1), P(a, o1)];
          const skew = ang !== 0 && ang !== 90;
          out.push({
            dir: Math.abs(nx) > Math.abs(ny) ? "X" : "Y",
            min: { x: Math.min(...poly.map((p) => p.x)), y: Math.min(...poly.map((p) => p.y)) },
            max: { x: Math.max(...poly.map((p) => p.x)), y: Math.max(...poly.map((p) => p.y)) },
            treads: run.length, going: Math.round(going), width: Math.round([...run.map((t) => t.len)].sort((p, q) => p - q)[run.length >> 1]),
            ...(skew ? { angle: Math.round(ang), poly } : {}),
            ...(o.layer ? { byLayer: true } : {}),
          });
        }
        run = [];
      };
      for (const t of sorted) {
        if (!run.length) { run.push(t); continue; }
        const step = t.off - run[run.length - 1].off;
        const prev = run.length > 1 ? run[run.length - 1].off - run[run.length - 2].off : step;
        if (step >= o.going.min && step <= o.going.max && Math.abs(step - prev) <= o.even) run.push(t);
        else { flush(); run.push(t); }
      }
      flush();
    }
  }
  return out;
}

/**
 * Flights close together (side by side, or end to end) form one stair; the
 * stair box takes the flights and the landing between / beyond them.
 */
export function findStairs(d: ParsedDrawing): Stair[] {
  return groupFlights(d).stairs;
}

/** Steps up to an entrance or between two levels: fewer treads than a stair between floors has. */
export function findSteps(d: ParsedDrawing): Steps[] {
  return groupFlights(d).steps;
}

/**
 * What stands on a layer named for stairs, or is named a stair by a word on the plan, and is none of the stairs,
 * steps or round stairs found (`known`: their boxes). The platform does not guess what it is: the engineer is asked.
 */
export function findUnreadStairs(d: ParsedDrawing, known: { min: Pt; max: Pt }[]): UnreadStair[] {
  interface B { x0: number; y0: number; x1: number; y1: number }
  const boxes: B[] = [];
  for (const s of d.segments) if (STAIR_LAYER.test(s.layer)) boxes.push({ x0: Math.min(s.a.x, s.b.x), y0: Math.min(s.a.y, s.b.y), x1: Math.max(s.a.x, s.b.x), y1: Math.max(s.a.y, s.b.y) });
  for (const a of d.arcs) if (STAIR_LAYER.test(a.layer)) boxes.push({ x0: a.c.x - a.r, y0: a.c.y - a.r, x1: a.c.x + a.r, y1: a.c.y + a.r });
  const out: UnreadStair[] = [];
  const hit = (b: B, k: { min: Pt; max: Pt }, grow = 0) => b.x0 < k.max.x + grow && b.x1 > k.min.x - grow && b.y0 < k.max.y + grow && b.y1 > k.min.y - grow;
  if (boxes.length && boxes.length <= 6000) {
    // pieces within 60 cm of each other are one drawing
    const parent = boxes.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const p = boxes[i], q = boxes[j];
      if (p.x0 - 600 <= q.x1 && q.x0 - 600 <= p.x1 && p.y0 - 600 <= q.y1 && q.y0 - 600 <= p.y1) parent[find(i)] = find(j);
    }
    const groups = new Map<number, B & { n: number }>();
    boxes.forEach((b, i) => {
      const r = find(i), g = groups.get(r);
      if (!g) groups.set(r, { ...b, n: 1 });
      else { g.x0 = Math.min(g.x0, b.x0); g.y0 = Math.min(g.y0, b.y0); g.x1 = Math.max(g.x1, b.x1); g.y1 = Math.max(g.y1, b.y1); g.n++; }
    });
    for (const g of groups.values()) {
      // six pieces at least, and a metre across: a break line or an arrow alone is not a stair
      if (g.n < 6 || Math.max(g.x1 - g.x0, g.y1 - g.y0) < 1000) continue;
      if (known.some((k) => hit(g, k))) continue;
      out.push({ min: { x: g.x0, y: g.y0 }, max: { x: g.x1, y: g.y1 }, by: "layer", items: g.n });
    }
  }
  for (const t of d.texts) {
    const w = t.text.trim();
    if (w.length > 24 || !STAIR_WORD.test(w)) continue;
    const b: B = { x0: t.at.x - 1500, y0: t.at.y - 1500, x1: t.at.x + 1500, y1: t.at.y + 1500 };
    if (known.some((k) => hit(b, k, 1000)) || out.some((u) => hit(b, u, 1000))) continue;
    out.push({ min: { x: b.x0, y: b.y0 }, max: { x: b.x1, y: b.y1 }, by: "word", items: 0, word: w.slice(0, 24) });
  }
  return out;
}

function groupFlights(d: ParsedDrawing): { stairs: Stair[]; steps: Steps[] } {
  const sameWay = (p: Flight, q: Flight) => p.dir === q.dir && (p.angle === undefined) === (q.angle === undefined) && Math.abs((p.angle ?? 0) - (q.angle ?? 0)) <= 6;
  const across = (p: Flight, q: Flight) => (p.dir === "X" ? Math.max(q.min.y - p.max.y, p.min.y - q.max.y) : Math.max(q.min.x - p.max.x, p.min.x - q.max.x));
  const span = (f: Flight): [number, number] => (f.dir === "X" ? [f.min.x, f.max.x] : [f.min.y, f.max.y]);
  // Two short flights touching side by side with their treads in line are ONE wide flight — the steps of a wide
  // entrance, drawn as two lines end to end — not the two flights of a dog-leg stair (a mosque's main entrance:
  // 6 + 6 treads 3 m wide were read as a stair of 12).
  const flights: Flight[] = [];
  for (const f of findFlights(d)) {
    const k = flights.findIndex((g) => sameWay(f, g) && f.treads < MIN_STAIR_TREADS && g.treads < MIN_STAIR_TREADS && Math.abs(across(f, g)) < 150
      && Math.abs(span(f)[0] - span(g)[0]) <= f.going && Math.abs(span(f)[1] - span(g)[1]) <= f.going && f.width + g.width >= 2400);
    if (k < 0) { flights.push(f); continue; }
    const g = flights[k];
    flights[k] = { ...g, min: { x: Math.min(f.min.x, g.min.x), y: Math.min(f.min.y, g.min.y) }, max: { x: Math.max(f.max.x, g.max.x), y: Math.max(f.max.y, g.max.y) }, treads: Math.max(f.treads, g.treads), width: f.width + g.width, poly: undefined };
  }
  const used = new Set<number>();
  const groups: Flight[][] = [];
  for (let i = 0; i < flights.length; i++) {
    if (used.has(i)) continue;
    const group = [flights[i]];
    used.add(i);
    for (let j = i + 1; j < flights.length; j++) {
      if (used.has(j) || !sameWay(flights[i], flights[j])) continue;
      const a = flights[i], b = flights[j];
      // side by side (dog-leg): same run along the walking direction, next to each other
      // across — with a stairwell between them up to 2 m (an eye, or a small lift)
      const gapAcross = across(a, b);
      const alongOverlap = a.dir === "X" ? Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x) : Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
      if (gapAcross < 2000 && alongOverlap > 0.5 * Math.min(a.treads * a.going, b.treads * b.going)) {
        group.push(b);
        used.add(j);
      }
    }
    groups.push(group);
  }
  // A stair that turns: a flight in another direction touching the stair (within 40 cm of its box) is part of it —
  // the third flight of a three-flight stair, the winders of a quarter turn, a flight along a sloped wall.
  const boxOf = (g: Flight[]) => ({ x0: Math.min(...g.map((f) => f.min.x)), y0: Math.min(...g.map((f) => f.min.y)), x1: Math.max(...g.map((f) => f.max.x)), y1: Math.max(...g.map((f) => f.max.y)) });
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      if (sameWay(groups[i][0], groups[j][0])) continue;
      const p = boxOf(groups[i]), q = boxOf(groups[j]);
      if (p.x0 - 400 <= q.x1 && q.x0 - 400 <= p.x1 && p.y0 - 400 <= q.y1 && q.y0 - 400 <= p.y1) {
        // the flight with the most treads leads: the stair's landings are laid along it
        const both = [...groups[i], ...groups[j]].sort((x, y) => y.treads - x.treads);
        groups.splice(j, 1);
        groups[i] = both;
        merged = true;
        break outer;
      }
    }
  }
  const stairs: Stair[] = [];
  const steps: Steps[] = [];
  for (const group of groups) {
    const { x0: minX, y0: minY, x1: maxX, y1: maxY } = boxOf(group);
    // a few steps (entrances, balconies, level changes) are not a stair between floors: listed apart, not designed
    if (group.reduce((a, f) => a + f.treads, 0) < MIN_STAIR_TREADS) {
      steps.push({ id: `STP${steps.length + 1}`, treads: group.reduce((a, f) => a + f.treads, 0), going: group[0].going, width: group[0].width, min: { x: minX, y: minY }, max: { x: maxX, y: maxY }, ...(group[0].angle !== undefined ? { angle: group[0].angle } : {}) });
      continue;
    }
    // the landing beyond the steps: about one flight width at each end along the walking direction
    // — but a stair whose flights turn has its landings at the corners between them, inside its own rectangle: with
    // more, its well ran on into the rooms beside it (P-139)
    const f0 = group[0], turns = group.some((f) => f.angle === undefined && f.dir !== f0.dir) && group.every((f) => f.angle === undefined), land = turns ? 0 : f0.width;
    const skew = group.find((f) => f.angle !== undefined);
    stairs.push({
      id: `ST${stairs.length + 1}`,
      flights: group,
      min: f0.dir === "X" ? { x: minX - land, y: minY } : { x: minX, y: minY - land },
      max: f0.dir === "X" ? { x: maxX + land, y: maxY } : { x: maxX, y: maxY + land },
      ...(skew ? { angle: skew.angle } : {}),
    });
  }
  return { stairs, steps };
}

/** the highest riser anyone climbs, mm: past it the steps drawn do not reach the floor above */
const RISER_CLIMBED = 220;
/**
 * The stairs that climb from floor to floor, and the flights that cannot: eight steps inside the entrance of a block
 * (P-130) were taken for a second stair and put on every floor. One flight alone may be half of a stair, the rest left
 * out of the plan — so it is only the entrance's when the same plan draws another stair whole, which does climb the
 * storey, and this one would need risers nobody climbs. They stay as steps: on the ground, told, not designed.
 */
export function climbingStairs(stairs: Stair[], storey: number): { stairs: Stair[]; steps: Steps[] } {
  const risers = (s: Stair) => flightRisers(s).reduce((a, n) => a + n, 0);
  const climbs = (s: Stair) => storey / risers(s) <= RISER_CLIMBED;
  if (!stairs.some((s) => s.flights.length > 1 && climbs(s))) return { stairs, steps: [] };
  const up: Stair[] = [], steps: Steps[] = [];
  for (const s of stairs) {
    if (s.flights.length > 1 || climbs(s)) { up.push(s); continue; }
    const f = s.flights[0];
    steps.push({ id: `STE${steps.length + 1}`, treads: f.treads, going: f.going, width: f.width, min: f.min, max: f.max, ...(f.angle !== undefined ? { angle: f.angle } : {}), entrance: f.dir });
  }
  return { stairs: up, steps };
}

/**
 * A stair's box takes a landing a flight wide beyond both ends of its steps, whether the plan has the room or not: past
 * the building's edge there is none (P-137: a stair drawn a metre out of the façade). The landing stops at that edge,
 * and the steps themselves are never cut. A landing in a bay the walls build out past the last axis keeps its room.
 */
export function stairsWithin(stairs: Stair[], layout: { grid: { x: { pos: number }[]; y: { pos: number }[] }; inside: boolean[][]; floorLines?: Segment[] }): Stair[] {
  const outline = layout.floorLines?.length ? outsideMap(layout.floorLines) : null;
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const cell = (v: number, axis: number[]) => { for (let k = 0; k + 1 < axis.length; k++) if (v >= axis[k] && v <= axis[k + 1]) return k; return -1; };
  return stairs.map((s) => {
    const X = s.flights[0].dir === "X", along = X ? xs : ys;
    const i0 = cell((s.min.x + s.max.x) / 2, xs), j0 = cell((s.min.y + s.max.y) / 2, ys);
    if (i0 < 0 || j0 < 0 || !layout.inside[i0]?.[j0]) return s;
    const isIn = (k: number) => k >= 0 && k + 1 < along.length && !!(X ? layout.inside[k]?.[j0] : layout.inside[i0]?.[k]);
    let a = X ? i0 : j0, b = a + 1;
    while (isIn(a - 1)) a--;
    while (isIn(b)) b++;
    const f0 = Math.min(...s.flights.map((f) => (X ? f.min.x : f.min.y))), f1 = Math.max(...s.flights.map((f) => (X ? f.max.x : f.max.y)));
    const cross = X ? (s.min.y + s.max.y) / 2 : (s.min.x + s.max.x) / 2;
    /** as far as the walls go on from an axis, towards the box's end */
    const bay = (from: number, to: number) => {
      let at = from;
      const step = to > from ? 100 : -100;
      while (outline && Math.abs(to - at) > 1) {
        const next = Math.abs(to - at) < 100 ? to : at + step;
        if (!outline.inside(X ? { x: next, y: cross } : { x: cross, y: next })) break;
        at = next;
      }
      return at;
    };
    const s0 = X ? s.min.x : s.min.y, s1 = X ? s.max.x : s.max.y;
    const lo = Math.max(s0, Math.min(f0, s0 < along[a] ? bay(along[a], s0) : along[a])), hi = Math.min(s1, Math.max(f1, s1 > along[b] ? bay(along[b], s1) : along[b]));
    if (lo === (X ? s.min.x : s.min.y) && hi === (X ? s.max.x : s.max.y)) return s;
    return { ...s, min: X ? { x: lo, y: s.min.y } : { x: s.min.x, y: lo }, max: X ? { x: hi, y: s.max.y } : { x: s.max.x, y: hi } };
  });
}

/**
 * Stairs inside the building, and those outside its floor: steps up to an
 * entrance (a mosque's, a villa's) stand on the ground, not between two floors.
 * They are not designed as a flight nor loaded on the slab — and are counted,
 * so that the engineer is told.
 */
export function splitOutsideStairs<T extends { min: Pt; max: Pt }>(stairs: T[], layout: { grid: { x: { pos: number }[]; y: { pos: number }[] }; inside: boolean[][] }): { inside: T[]; outside: T[] } {
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const cell = (v: number, axis: number[]) => { for (let k = 0; k + 1 < axis.length; k++) if (v >= axis[k] && v <= axis[k + 1]) return k; return -1; };
  const inside: T[] = [], outside: T[] = [];
  for (const s of stairs) {
    const i = cell((s.min.x + s.max.x) / 2, xs), j = cell((s.min.y + s.max.y) / 2, ys);
    (i >= 0 && j >= 0 && layout.inside[i]?.[j] ? inside : outside).push(s);
  }
  return { inside, outside };
}