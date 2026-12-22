// Stairs from the architect's plan, and their structural design.
//
// Architects rarely name the stair layer (in the 24 sample projects none did),
// so flights are found by their geometry: a run of parallel lines of the same
// length (the flight width, 0.8–1.8 m) at a regular spacing (the going of a
// step, 0.22–0.35 m). Two flights side by side with a landing make the usual
// dog-leg stair of Egyptian buildings.
import type { BarSet, DesignInputs, ParsedDrawing, Pt } from "./types";
import { CONCRETE_UNIT, STAIR, gravityUltimate, slabMinSteel } from "./codes/active";
import { flexureSteel, slabBars } from "./design";

export interface StairDesign {
  id: string;
  /** clear horizontal span the waist slab carries (flight + one landing), mm */
  span: number;
  /** waist slab thickness, mm */
  t: number;
  risers: number;
  riser: number; // mm
  going: number; // mm
  width: number; // mm
  wu: number; // kN/m² on plan
  mu: number; // kN·m per metre
  main: BarSet; // bottom, along the flight
  distribution: BarSet; // across
  top: BarSet; // over the supports
  ok: boolean;
  notes: string[];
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
  const totalRisers = s.flights.length > 1 ? s.flights.reduce((a, x) => a + x.treads + 1, 0) : 2 * (f.treads + 1);
  const riser = inputs.floorHeight / Math.max(1, totalRisers);
  const notes: string[] = [];
  // the riser is only known when the whole stair was found (a single flight
  // may be half of a dog-leg or a straight stair)
  if (s.flights.length > 1 && (riser > STAIR.riserMax || riser < STAIR.riserMin)) notes.push("stair-riser");
  const slope = Math.hypot(riser, f.going) / f.going; // 1 / cos θ
  const t = Math.max(STAIR.minThickness, Math.ceil(span / STAIR.spanDepth / 10) * 10);
  const dead = (t / 1000) * CONCRETE_UNIT * slope + (riser / 2000) * CONCRETE_UNIT + inputs.floorCover;
  const live = Math.max(inputs.liveLoad, STAIR.liveMin);
  const wu = gravityUltimate(dead, live);
  const L = span / 1000;
  const mu = (wu * L * L) / 8;
  const d = t - inputs.cover - 6;
  const asMin = slabMinSteel(inputs.fy, 1000, d);
  const as = flexureSteel(mu, 1000, d, inputs.fcu, inputs.fy);
  if (as === null) notes.push("stair-thicken");
  const main = slabBars(Math.max(as ?? asMin * 3, asMin));
  const distribution = slabBars(Math.max(0.2 * main.area, asMin * 0.5));
  const top = slabBars(Math.max(0.5 * main.area, asMin));
  return {
    id: s.id, span: Math.round(span), t, risers: totalRisers, riser: Math.round(riser), going: f.going, width: f.width,
    wu: Math.round(wu * 100) / 100, mu: Math.round(mu * 10) / 10, main, distribution, top, ok: as !== null, notes,
  };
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
}

export interface Stair {
  id: string;
  flights: Flight[];
  /** plan rectangle of the whole stair (flights + landing), mm */
  min: Pt;
  max: Pt;
}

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
  // tile grids: a "flight" crossed by a second flight the other way is a floor pattern
  const real = flights.filter((f) => !flights.some((g) => g !== f && g.dir !== f.dir && overlapArea(f, g) > 0.3 * area(f)));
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
 * Flights close together (side by side, or end to end) form one stair; the
 * stair box takes the flights and the landing between / beyond them.
 */
export function findStairs(d: ParsedDrawing): Stair[] {
  const flights = findFlights(d);
  const used = new Set<number>();
  const stairs: Stair[] = [];
  for (let i = 0; i < flights.length; i++) {
    if (used.has(i)) continue;
    const group = [flights[i]];
    used.add(i);
    for (let j = i + 1; j < flights.length; j++) {
      if (used.has(j) || flights[j].dir !== flights[i].dir) continue;
      const a = flights[i], b = flights[j];
      // side by side (dog-leg): same run along the walking direction, next to each other
      // across — with a stairwell between them up to 2 m (an eye, or a small lift)
      const gapAcross = a.dir === "X" ? Math.max(b.min.y - a.max.y, a.min.y - b.max.y) : Math.max(b.min.x - a.max.x, a.min.x - b.max.x);
      const alongOverlap = a.dir === "X" ? Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x) : Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
      if (gapAcross < 2000 && alongOverlap > 0.5 * Math.min(a.treads * a.going, b.treads * b.going)) {
        group.push(b);
        used.add(j);
      }
    }
    // a few steps (entrances, balconies, level changes) are not a stair between floors
    if (group.reduce((a, f) => a + f.treads, 0) < MIN_STAIR_TREADS) continue;
    const minX = Math.min(...group.map((f) => f.min.x)), minY = Math.min(...group.map((f) => f.min.y));
    const maxX = Math.max(...group.map((f) => f.max.x)), maxY = Math.max(...group.map((f) => f.max.y));
    // the landing beyond the steps: about one flight width at each end along the walking direction
    const f0 = group[0], land = f0.width;
    stairs.push({
      id: `ST${stairs.length + 1}`,
      flights: group,
      min: f0.dir === "X" ? { x: minX - land, y: minY } : { x: minX, y: minY - land },
      max: f0.dir === "X" ? { x: maxX + land, y: maxY } : { x: maxX, y: maxY + land },
    });
  }
  return stairs;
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