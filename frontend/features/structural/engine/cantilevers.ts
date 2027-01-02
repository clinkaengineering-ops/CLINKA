// Cantilever slabs (balconies / terraces projecting beyond the façade beams)
// and their design.
//
// Found by their outline: a parapet line parallel to an outer beam, 0.7–2.5 m
// out from it, with return lines at its two ends coming back to the façade —
// the U shape of a balcony on the plan. The slab cantilevers from the outer
// beam, which carries it (and its moment goes into the floor slab behind).
import type { BarSet, DesignInputs, Layout, ParsedDrawing, Pt, SlabDesign, Wall } from "./types";
import { cantileverDeflection } from "./deflection";
import { pointInPolygon } from "./polygon";
import { CANTILEVER, CONCRETE_UNIT, balconyLive, balconySpanDepth, DEAD_FACTOR, gravityUltimate, slabMinSteel } from "./codes/active";
import { flexureSteel, slabBars } from "./design";
import { RIB_SPACING, RIB_W, SOLID_FROM_AXIS, type Side } from "./hourdi";

export interface Cantilever {
  id: string;
  /** the outer beam it hangs from */
  beamId: string;
  /** which way it projects from the beam */
  side: "+X" | "-X" | "+Y" | "-Y";
  /** plan rectangle, mm */
  min: Pt;
  max: Pt;
  /** projection from the beam line, mm */
  projection: number;
  /** length along the beam, mm */
  length: number;
  /** the floor itself stands out here (findProjections), not a balcony beyond its wall: the roof covers it too */
  projects?: boolean;
  /** the wall on its tip, mm: thickness and height — left out: a balcony's parapet */
  wall?: { t: number; h: number };
  /** part of a terrace that runs on round the building (terraceBands.ts) */
  band?: boolean;
  /** along a sloped façade: its outline (min–max is the box round it), and the slab's edge it stands out from, on the beam under that façade */
  poly?: Pt[];
  line?: { a: Pt; b: Pt };
  /** posts standing at its tip, mm, and how high they are */
  posts?: { at: Pt; w: number; h: number; high: number }[];
}

/** is a point of the plan on the balcony? */
export const onBalcony = (c: Cantilever, p: Pt) => p.x >= c.min.x && p.x <= c.max.x && p.y >= c.min.y && p.y <= c.max.y && (!c.poly || pointInPolygon(p, c.poly));

/** the line load (kN/m, ultimate) the terraces along a sloped beam a–b put on it */
export function bandLoadOn(layout: Pick<Layout, "cantilevers">, a: Pt, b: Pt, floorT: number, inputs: DesignInputs): number {
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, off = (p: Pt) => Math.abs((p.x - a.x) * -(b.y - a.y) + (p.y - a.y) * (b.x - a.x)) / L, at = (p: Pt) => ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L;
  return (layout.cantilevers ?? []).reduce((s, c) => {
    if (!c.line || off(c.line.a) > 200 || off(c.line.b) > 200) return s;
    const t = [at(c.line.a), at(c.line.b)].sort((p, q) => p - q);
    if (Math.min(L, t[1]) - Math.max(0, t[0]) < 0.5 * (t[1] - t[0])) return s;
    return s + (designCantilever(c, floorT, inputs).beamLoad * c.length) / L;
  }, 0);
}

export interface CantileverDesign {
  /** the sag of its tip under service loads in the long run, mm, where it has to be worked out (a wall or a post on it, or past 2 m): its root taken as not turning */
  deflection?: { total: number; allowed: number; ok: boolean };
  id: string;
  beamId: string;
  projection: number; // mm
  length: number; // mm
  t: number; // mm
  wu: number; // kN/m² on the slab
  parapet: number; // kN/m at the tip (ultimate)
  mu: number; // kN·m per metre at the support
  /** line load it puts on its beam, kN/m (ultimate) */
  beamLoad: number;
  top: BarSet; // main, over the support, anchored back into the floor slab
  bottom: BarSet; // distribution / bottom mesh
  /** length the top bars run back into the floor slab from the beam, mm */
  anchorBack: number;
  /** where along its beam that length is free behind it (a stair or a shaft stops the bars elsewhere), mm on the plan */
  anchorAt?: number;
  ok: boolean;
  /**
   * false: no floor slab behind the beam for the balcony's top bars to run back into (a stair, an opening, the
   * outside). The balcony's moment then twists its beam — equilibrium torsion (balconyBeams.ts).
   * Left out when not examined.
   */
  backed?: boolean;
  /** its beam, and the columns at the beam's ends, are designed for that torsion */
  twisted?: boolean;
  /** the hollow-block floor behind it had its ribs along the façade: ribs were added across, from its beam to the next one */
  ribsAdded?: boolean;
  /** along a sloped façade: the hollow-block floor is solid this far behind its beam, mm */
  solidBehind?: number;
}

const NOT_EDGE = /text|txt|dim|axis|axes|grid|cen|hatch|title|frame|border|furn|اثاث|أثاث|نص|ابعاد|أبعاد|محور/i;
const TOL = 200; // mm, how close the returns must meet the façade and the parapet

export function findCantilevers(d: ParsedDrawing, layout: Layout): Cantilever[] {
  const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j];
  const segs = d.segments.filter((s) => !NOT_EDGE.test(s.layer));
  const out: Cantilever[] = [];
  for (const bm of layout.beams) {
    // outer beams only: building on one side, which side is outside
    let inBefore = false, inAfter = false;
    for (let k = bm.from; k < bm.to; k++) {
      if (bm.axis === "X") { inBefore ||= cellIn(k, bm.line - 1); inAfter ||= cellIn(k, bm.line); }
      else { inBefore ||= cellIn(bm.line - 1, k); inAfter ||= cellIn(bm.line, k); }
    }
    if (inBefore === inAfter) continue;
    const sign = inAfter ? -1 : 1; // outside is the side without building
    const along0 = bm.axis === "X" ? Math.min(bm.a.x, bm.b.x) : Math.min(bm.a.y, bm.b.y);
    const along1 = bm.axis === "X" ? Math.max(bm.a.x, bm.b.x) : Math.max(bm.a.y, bm.b.y);
    const line = bm.axis === "X" ? bm.a.y : bm.a.x;
    // parapet candidates: parallel, outside, 0.7–2.5 m away, overlapping the beam ≥ 1 m
    for (const p of segs) {
      const horiz = Math.abs(p.b.y - p.a.y) < 15, vert = Math.abs(p.b.x - p.a.x) < 15;
      if (bm.axis === "X" ? !horiz : !vert) continue;
      const off = ((bm.axis === "X" ? p.a.y : p.a.x) - line) * sign;
      if (off < CANTILEVER.minProjection || off > CANTILEVER.maxProjection) continue;
      const p0 = bm.axis === "X" ? Math.min(p.a.x, p.b.x) : Math.min(p.a.y, p.b.y);
      const p1 = bm.axis === "X" ? Math.max(p.a.x, p.b.x) : Math.max(p.a.y, p.b.y);
      const lo = Math.max(p0, along0 - 300), hi = Math.min(p1, along1 + 300);
      if (hi - lo < 1000) continue;
      // returns at both ends: a line from the parapet's end back to the façade —
      // square, or slanted (bay balconies with 45° corners)
      const outer = line + sign * off;
      const across = (q: Pt) => (bm.axis === "X" ? q.y : q.x);
      const alongOf = (q: Pt) => (bm.axis === "X" ? q.x : q.y);
      const isReturn = (at: number, dirOut: -1 | 1) =>
        segs.some((r) => {
          for (const [e, o] of [[r.a, r.b], [r.b, r.a]] as const) {
            // one end at the parapet's end, the other stopping on the façade
            // line (a wall running on past it is the building, not a balcony);
            // square, or slanting outward at most 45° (bays are wider at the façade)
            if (Math.abs(across(e) - outer) > TOL || Math.abs(alongOf(e) - at) > 300) continue;
            if (Math.abs(across(o) - line) > 2 * TOL) continue;
            const spread = (alongOf(o) - at) * dirOut;
            if (spread < -TOL || spread > off + TOL) continue;
            return true;
          }
          return false;
        });
      if (!isReturn(p0, -1) || !isReturn(p1, 1)) continue;
      const projection = Math.round(off);
      const [a0, a1] = [Math.max(p0, along0 - 300), Math.min(p1, along1 + 300)];
      const side = bm.axis === "X" ? (sign > 0 ? "+Y" : "-Y") : sign > 0 ? "+X" : "-X";
      const rect = bm.axis === "X"
        ? { min: { x: a0, y: Math.min(line, outer) }, max: { x: a1, y: Math.max(line, outer) } }
        : { min: { x: Math.min(line, outer), y: a0 }, max: { x: Math.max(line, outer), y: a1 } };
      // one balcony per beam and side: keep the deepest outline found
      const prev = out.findIndex((c) => c.beamId === bm.id && c.side === side);
      const cand: Cantilever = { id: "", beamId: bm.id, side, ...rect, projection, length: Math.round(a1 - a0) };
      if (prev < 0) out.push(cand);
      else if (out[prev].projection < projection) out[prev] = cand;
    }
  }
  return out.map((c, k) => ({ ...c, id: `K${k + 1}` }));
}

/** a wall this thick on the tip is a room's: a balcony's parapet is half a brick, mm */
const ROOM_WALL = 200;
/**
 * What stands out from a floor's outer beams: its balconies and its rooms. A room's outer wall with its two sides is the
 * same shape as a parapet with its returns, and was taken for one: a metre of parapet on the tip where a wall of the
 * storey's height stands (RD-13). `balconies`: as they were found.
 */
export function standingOut(walls: Wall[], layout: Layout, storey: number, balconies: Cantilever[], floor: FloorPast[] = []): { balconies: Cantilever[]; rooms: Cantilever[] } {
  const thick = findProjections(walls, layout, storey, [], true, floor).filter((c) => (c.wall?.t ?? 0) >= ROOM_WALL);
  const along = (c: Cantilever): [number, number] => (c.side.endsWith("Y") ? [c.min.x, c.max.x] : [c.min.y, c.max.y]);
  const isRoom = (b: Cantilever) => thick.some((c) => {
    if (c.beamId !== b.beamId || c.side !== b.side || Math.abs(c.projection - b.projection) > 300) return false;
    const [p, q] = [along(c), along(b)];
    return Math.min(p[1], q[1]) - Math.max(p[0], q[0]) >= 0.8 * (q[1] - q[0]);
  });
  const kept = balconies.filter((b) => !isRoom(b));
  return { balconies: kept, rooms: findProjections(walls, layout, storey, kept, true, floor) };
}

/** along this stretch of a side, mm, the floor is known to go on past the last axis: its own walls enclose it */
export interface FloorPast { side: Cantilever["side"]; from: number; to: number }

/** the walls of one line of a façade, with its windows and doors between them, mm */
const RUN_GAP = 3000;
/** a window or a cut corner between a bay's side and its outer wall, mm */
const CORNER_WINDOW = 800;
/** a floor standing out less than this is a wall drawn off its line, mm */
const MIN_STAND_OUT = 400;
/** a strip beside a balcony narrower than this is the wall between the two, mm */
const MIN_BESIDE = 300;
/**
 * Where an upper floor stands out past the floor under it — a metre over the street, with its balconies in it. The
 * building's axes are the lower floor's, so all that lay beyond the last one was cut away (P-132). Read from the
 * floor's own walls: a run of them parallel to an outer beam and outside it, closed at both ends by walls that come
 * back to the beam. The slab is carried from the beam, with that wall on its tip taken at its full height (a balcony's
 * parapet is drawn the same way, and is lighter). `windowed`: a bay whose corner is a window or cut off is a bay too: its
 * side may stop short of the outer wall, or at one end be a turn of that wall alone. `floor`: where the floor is known to
 * go on, the outer wall alone is enough: a corner all of glass draws no side.
 */
export function findProjections(walls: Wall[], layout: Layout, storey: number, known: Cantilever[] = [], windowed = false, floor: FloorPast[] = []): Cantilever[] {
  const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j];
  const out: Cantilever[] = [];
  for (const bm of layout.beams) {
    const X = bm.axis === "X";
    let before = false, after = false;
    for (let k = bm.from; k < bm.to; k++) {
      before ||= X ? cellIn(k, bm.line - 1) : cellIn(bm.line - 1, k);
      after ||= X ? cellIn(k, bm.line) : cellIn(bm.line, k);
    }
    if (before === after) continue;
    const sign = after ? -1 : 1, line = X ? bm.a.y : bm.a.x;
    const across = (p: Pt) => (X ? p.y : p.x), along = (p: Pt) => (X ? p.x : p.y);
    const from = Math.min(along(bm.a), along(bm.b)), to = Math.max(along(bm.a), along(bm.b));
    const spanOf = (w: Wall): [number, number] => [Math.min(along(w.a), along(w.b)), Math.max(along(w.a), along(w.b))];
    const parallel = walls.filter((w) => w.orientation === (X ? "H" : "V")).map((w) => ({ w, off: (across(w.a) - line) * sign, s: spanOf(w) }))
      .filter((q) => q.off >= MIN_STAND_OUT && q.off <= CANTILEVER.maxProjection).sort((p, q) => p.s[0] - q.s[0]);
    const returns = walls.filter((w) => w.orientation === (X ? "V" : "H"));
    // the walls of each line, end to end
    const runs: { off: number; a: number; b: number; t: number }[] = [];
    for (const { w, off, s } of parallel) {
      const r = runs.find((q) => Math.abs(q.off - off) < 150 && s[0] - q.b <= RUN_GAP);
      if (r) { r.b = Math.max(r.b, s[1]); r.t = Math.max(r.t, w.thickness); }
      else runs.push({ off, a: s[0], b: s[1], t: w.thickness });
    }
    const closed = (r: { off: number }, at: number) => returns.some((w) => {
      if (Math.abs(along(w.a) - at) > 300) return false;
      const o = [w.a, w.b].map((p) => (across(p) - line) * sign);
      return Math.min(...o) <= 400 && Math.max(...o) >= r.off - 300;
    });
    /** where the side near an end stands, and whether it leaves the building; null: there is none */
    const sideNear = (r: { off: number }, at: number): { at: number; joined: boolean } | null => {
      if (closed(r, at)) return { at, joined: true };
      if (!windowed) return null;
      let turn = false;
      for (const w of returns) {
        const o = [w.a, w.b].map((p) => (across(p) - line) * sign), away = Math.abs(along(w.a) - at);
        if (away <= CORNER_WINDOW && Math.min(...o) <= 400 && Math.max(...o) >= 0.5 * r.off) return { at: along(w.a), joined: true };
        if (away <= 300 && Math.max(...o) >= r.off - 300 && Math.max(...o) <= r.off + 300) turn = true;
      }
      return turn ? { at, joined: false } : null;
    };
    let best: Cantilever | null = null;
    const side: Cantilever["side"] = X ? (sign > 0 ? "+Y" : "-Y") : sign > 0 ? "+X" : "-X", sure = floor.filter((f) => f.side === side);
    /** the end of a run is where the floor is known to be */
    const within = (at: number) => (sure.some((f) => at >= f.from - 300 && at <= f.to + 300) ? { at, joined: true } : null);
    for (const r of runs) {
      const s0 = sideNear(r, r.a) ?? within(r.a), s1 = sideNear(r, r.b) ?? within(r.b);
      if (!s0 || !s1 || !(s0.joined || s1.joined)) continue;
      const lo = Math.max(Math.min(r.a, s0.at), from), hi = Math.min(Math.max(r.b, s1.at), to);
      if (hi - lo < 1000 || (best && best.projection >= r.off)) continue;
      const tip = line + sign * r.off, l = Math.min(line, tip), h = Math.max(line, tip);
      best = {
        id: "", beamId: bm.id, side,
        min: X ? { x: lo, y: l } : { x: l, y: lo }, max: X ? { x: hi, y: h } : { x: h, y: hi },
        projection: Math.round(r.off), length: Math.round(hi - lo), projects: true, wall: { t: r.t, h: storey },
      };
    }
    if (!best) continue;
    // beside a balcony on the same beam: what the balcony does not cover (P-150: all of it was dropped)
    const { min, max } = best;
    let parts: [number, number][] = [[along(min), along(max)]];
    for (const c of known) if (c.beamId === best.beamId && c.side === best.side)
      parts = parts.flatMap(([a, b]): [number, number][] => [[a, Math.min(b, along(c.min))], [Math.max(a, along(c.max)), b]]).filter(([a, b]) => b - a >= MIN_BESIDE);
    for (const [a, b] of parts) out.push({ ...best, min: X ? { x: a, y: min.y } : { x: min.x, y: a }, max: X ? { x: b, y: max.y } : { x: max.x, y: b }, length: Math.round(b - a) });
  }
  return out;
}

/** Each cantilever's line load (kN/m, ultimate) on the part of its beam it stands on, mm from the beam's start. */
export function cantileverStrips(layout: Layout, floorT: number, inputs: DesignInputs): { beamId: string; from: number; to: number; w: number }[] {
  return (layout.cantilevers ?? []).flatMap((c) => {
    const bm = layout.beams.find((b) => b.id === c.beamId);
    if (!bm) return [];
    const L = Math.max(1, bm.length), len = Math.min(L, c.length);
    const ux = (bm.b.x - bm.a.x) / L, uy = (bm.b.y - bm.a.y) / L;
    const mid = ((c.min.x + c.max.x) / 2 - bm.a.x) * ux + ((c.min.y + c.max.y) / 2 - bm.a.y) * uy;
    const from = Math.min(L - len, Math.max(0, mid - len / 2));
    return [{ beamId: c.beamId, from, to: from + len, w: designCantilever(c, floorT, inputs).beamLoad }];
  });
}

/**
 * Line load (kN/m, ultimate) the cantilevers put on each beam over its whole length: the average, which keeps the total
 * — or, to design the beam (`forBeam`), the even load that bends and shears it at least as much as the balcony does
 * where it stands: the worst of the mid-span moment, the end reaction and the fixed-end moments. A balcony along the
 * whole beam is the same either way.
 */
export function cantileverBeamLoads(layout: Layout, floorT: number, inputs: DesignInputs, forBeam = false): Map<string, number> {
  const m = new Map<string, number>(), strips = cantileverStrips(layout, floorT, inputs);
  for (const id of new Set(strips.map((s) => s.beamId))) {
    const L = Math.max(1, layout.beams.find((b) => b.id === id)!.length) / 1000;
    const on = strips.filter((s) => s.beamId === id).map((s) => ({ a: s.from / 1000, b: s.to / 1000, w: s.w }));
    const total = on.reduce((s, q) => s + q.w * (q.b - q.a), 0);
    if (!forBeam) { m.set(id, total / L); continue; }
    const right = on.reduce((s, q) => s + (q.w * (q.b ** 2 - q.a ** 2)) / 2 / L, 0), left = total - right;
    let mid = 0;
    for (let k = 1; k < 100; k++) {
      const x = (L * k) / 100;
      mid = Math.max(mid, left * x - on.reduce((s, q) => { const l = Math.max(0, Math.min(x, q.b) - q.a); return s + q.w * l * (x - q.a - l / 2); }, 0));
    }
    // fixed-end moments of a part load: ∫ w x (L − x)² / L² dx and its mirror
    const F = (x: number) => (L * L * x * x) / 2 - (2 * L * x ** 3) / 3 + x ** 4 / 4;
    const fixedA = on.reduce((s, q) => s + (q.w * (F(q.b) - F(q.a))) / (L * L), 0), fixedB = on.reduce((s, q) => s + (q.w * (F(L - q.a) - F(L - q.b))) / (L * L), 0);
    m.set(id, Math.max(total / L, (8 * mid) / (L * L), (2 * Math.max(left, right)) / L, (12 * Math.max(fixedA, fixedB)) / (L * L)));
  }
  return m;
}

/**
 * The cantilever slab: own weight, finishes, live load (≥ 3 kN/m²) and a
 * parapet at the tip; M = wL²/2 + P·L per metre; top bars over the beam
 * anchored back into the floor slab, a bottom mesh. Thickness ≥ L/10 and
 * not less than the floor slab.
 */
/**
 * Is there floor slab behind the balcony's beam, along at least two thirds of the balcony? Looked at 60 cm inside
 * the beam line, at five points along it: in a slab panel, and in no stair and no opening.
 */
export function balconyBacked(c: Cantilever, layout: Layout): boolean {
  const alongX = c.side === "+X" || c.side === "-X", sign = c.side.startsWith("+") ? 1 : -1;
  const beamAt = alongX ? (sign > 0 ? c.min.x : c.max.x) : (sign > 0 ? c.min.y : c.max.y);
  const inner = beamAt - sign * 600;
  const lo = alongX ? c.min.y : c.min.x, hi = alongX ? c.max.y : c.max.x;
  let hit = 0;
  const pts = [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => lo + (hi - lo) * f);
  // along a sloped façade: square off that line, on the side away from the terrace
  const skewed = c.line && c.poly ? (() => {
    const { a, b } = c.line, L = Math.hypot(b.x - a.x, b.y - a.y) || 1, n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L }, g = { x: c.poly.reduce((s, q) => s + q.x, 0) / c.poly.length, y: c.poly.reduce((s, q) => s + q.y, 0) / c.poly.length };
    const s = (g.x - a.x) * n.x + (g.y - a.y) * n.y > 0 ? -600 : 600;
    return [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => ({ x: a.x + (b.x - a.x) * f + n.x * s, y: a.y + (b.y - a.y) * f + n.y * s }));
  })() : null;
  for (const [k, v] of pts.entries()) {
    const p = skewed ? skewed[k] : alongX ? { x: inner, y: v } : { x: v, y: inner };
    const inRect = (r: { min: Pt; max: Pt }) => p.x >= r.min.x && p.x <= r.max.x && p.y >= r.min.y && p.y <= r.max.y;
    const slab = layout.slabs.some((s) => inRect(s) && (!s.poly || pointInPolygon(p, s.poly)));
    const stair = (layout.stairs ?? []).some(inRect);
    const hole = (layout.openings ?? []).some((o) => Math.abs(p.x - o.at.x) <= o.w / 2 && Math.abs(p.y - o.at.y) <= o.h / 2);
    if (slab && !stair && !hole) hit++;
  }
  return hit >= 4;
}

export function designCantilever(c: Cantilever, floorT: number, inputs: DesignInputs): CantileverDesign {
  const first = cantileverOf(c, floorT, inputs, 0);
  // the codes' thickness ratio leaves out the sag of an ordinary balcony, not of one with a wall or a post on it, nor of a long one
  if (!c.wall && !c.posts?.length && c.projection <= 2000) return first;
  let d = first;
  for (let t = first.t + 10; d.ok && !d.deflection!.ok && t <= THICKEST; t += 10) d = cantileverOf(c, floorT, inputs, t);
  return d.deflection!.ok ? d : { ...d, ok: false };
}

/** past this a balcony's slab is no slab: beams are the engineer's to draw, mm */
const THICKEST = 400;

function cantileverOf(c: Cantilever, floorT: number, inputs: DesignInputs, least: number): CantileverDesign {
  const L = c.projection / 1000;
  const t = Math.max(floorT, least, CANTILEVER.minThickness, Math.ceil(c.projection / balconySpanDepth(inputs.fy) / 10) * 10);
  const wu = gravityUltimate((t / 1000) * CONCRETE_UNIT + inputs.floorCover, balconyLive(inputs.liveLoad));
  const onTip = c.wall ? (c.wall.t / 1000) * Math.max(CANTILEVER.parapetHeight, (c.wall.h - t) / 1000) : CANTILEVER.parapetThickness * CANTILEVER.parapetHeight;
  const parapet = DEAD_FACTOR * onTip * inputs.wallUnitWeight; // kN/m
  // a post at the tip: its weight on the strip that spreads from it to the beam at 45°, on one side only (a corner)
  const posts = (c.posts ?? []).map((q) => { const w = Math.min(q.w, q.h) / 1000, arm = L - w / 2, P = DEAD_FACTOR * w * (Math.max(q.w, q.h) / 1000) * (q.high / 1000) * inputs.wallUnitWeight; return { P, m: (P * arm) / (w + arm) }; });
  const mu = (wu * L * L) / 2 + parapet * L + Math.max(0, ...posts.map((q) => q.m));
  const d = t - inputs.cover - 6;
  const asMin = slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu);
  const as = flexureSteel(mu, 1000, d, inputs.fcu, inputs.fy);
  const top = slabBars(Math.max(as ?? asMin * 3, asMin));
  const bottom = slabBars(asMin);
  // a post bears on the strip under it, as its moment does
  const post = Math.max(0, ...posts.map((q) => q.m)) / DEAD_FACTOR / L;
  const sag = cantileverDeflection({ b: 1000, h: t, d, as: top.area, L: c.projection, wd: (t / 1000) * CONCRETE_UNIT + inputs.floorCover, wl: balconyLive(inputs.liveLoad), p: parapet / DEAD_FACTOR + post, fcu: inputs.fcu, brittle: !!c.wall });
  return {
    deflection: { total: Math.round(sag.total * 10) / 10, allowed: Math.round(sag.allowed * 10) / 10, ok: sag.ok },
    id: c.id, beamId: c.beamId, projection: c.projection, length: c.length, t,
    wu: Math.round(wu * 100) / 100, parapet: Math.round(parapet * 100) / 100, mu: Math.round(mu * 100) / 100,
    beamLoad: Math.round((wu * L + parapet + posts.reduce((s, q) => s + q.P, 0) / (c.length / 1000)) * 100) / 100,
    top, bottom, anchorBack: Math.round(Math.max(CANTILEVER.anchorBackRatio * c.projection, 1000)),
    ok: as !== null,
  };
}

/**
 * How far the floor goes on behind a balcony before a stair, a shaft or a beam drawn there stops its top bars: the
 * longest free way along its beam, and where that is. The bars were taken to the panel's far side, through the stair's
 * well inside it (P-264).
 */
export function freeBehind(c: Cantilever, layout: Pick<Layout, "stairs" | "openings" | "freeBeams">, span: number): { depth: number; at: number } | null {
  if (c.line) return null;
  const alongX = c.side.endsWith("X"), sign = c.side.startsWith("+") ? 1 : -1;
  const beamAt = alongX ? (sign > 0 ? c.min.x : c.max.x) : sign > 0 ? c.min.y : c.max.y, lo = alongX ? c.min.y : c.min.x, hi = alongX ? c.max.y : c.max.x;
  // (a pipes' duct is trimmed by bars: the balcony's go round it)
  const wells = [...(layout.stairs ?? []).map((s) => ({ min: s.min, max: s.max })), ...(layout.openings ?? []).filter((o) => o.w > 700 && o.h > 700).map((o) => ({ min: { x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 }, max: { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 } }))];
  const across = (layout.freeBeams ?? []).filter((b) => Math.abs(alongX ? b.a.x - b.b.x : b.a.y - b.b.y) < 50);
  let best: { depth: number; at: number } | null = null;
  for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9]) {
    const at = lo + (hi - lo) * f, stops = [span];
    for (const w of wells) {
      if (at < (alongX ? w.min.y : w.min.x) || at > (alongX ? w.max.y : w.max.x)) continue;
      const near = sign > 0 ? beamAt - (alongX ? w.max.x : w.max.y) : (alongX ? w.min.x : w.min.y) - beamAt;
      if (near > 0) stops.push(near);
    }
    for (const b of across) {
      const [p, q] = alongX ? [b.a.y, b.b.y] : [b.a.x, b.b.x], way = sign * (beamAt - (alongX ? b.a.x : b.a.y));
      if (at > Math.min(p, q) && at < Math.max(p, q) && way > 600) stops.push(way);
    }
    const depth = Math.min(...stops);
    if (!best || depth > best.depth + 1) best = { depth, at };
  }
  return best;
}

/** the panels a balcony's top bars run back into, the side it stands on and the length of it on each, the widest first */
export function panelsBehind<P extends { min: Pt; max: Pt }>(c: Cantilever, panels: P[]): { p: P; side: Side; lo: number; hi: number }[] {
  if (c.line) return []; // (behind a sloped façade: designBalconies)
  const alongX = c.side.endsWith("X"), plus = c.side.startsWith("+");
  const at = alongX ? (plus ? c.min.x : c.max.x) : plus ? c.min.y : c.max.y;
  const side: Side = alongX ? (plus ? "right" : "left") : plus ? "top" : "bottom";
  return panels.flatMap((p) => {
    const edge = side === "right" ? p.max.x : side === "left" ? p.min.x : side === "top" ? p.max.y : p.min.y;
    const lo = Math.max(alongX ? c.min.y : c.min.x, alongX ? p.min.y : p.min.x), hi = Math.min(alongX ? c.max.y : c.max.x, alongX ? p.max.y : p.max.x);
    return Math.abs(edge - at) <= 300 && hi - lo > 100 ? [{ p, side, lo, hi }] : [];
  }).sort((a, b) => b.hi - b.lo - (a.hi - a.lo));
}

/**
 * A balcony's moment in the ribs that take it back from the façade beam to the next beam, `span` mm behind (a straight
 * line down to nothing there): the top steel one rib needs (mm²), and how far from the beam's axis the floor must be
 * solid (mm) because the 10 cm web alone cannot take the compression. null: no section of this depth takes it.
 */
export function balconyRib(mu: number, t: number, span: number, inputs: DesignInputs): { as: number; solid: number } | null {
  const d = t - 30, m = (mu * RIB_SPACING) / 1000;
  const web = flexureSteel(m, RIB_W, d, inputs.fcu, inputs.fy);
  if (web !== null) return { as: web, solid: SOLID_FROM_AXIS };
  const wide = flexureSteel(m, RIB_SPACING, d, inputs.fcu, inputs.fy);
  if (wide === null) return null;
  let lo = 0, hi = m;
  for (let k = 0; k < 30; k++) { const q = (lo + hi) / 2; if (flexureSteel(q, RIB_W, d, inputs.fcu, inputs.fy) !== null) lo = q; else hi = q; }
  const solid = Math.ceil((span * (1 - lo / m)) / 100) * 100;
  return solid > span / 2 ? null : { as: Math.max(wide, flexureSteel(lo, RIB_W, d, inputs.fcu, inputs.fy) ?? 0), solid: Math.max(SOLID_FROM_AXIS, solid) };
}

/** A floor's balconies: each slab, whether a floor slab holds it from behind, and in a hollow-block floor its bars in the ribs. */
export function designBalconies(layout: Layout, slabs: SlabDesign[], floorT: number, inputs: DesignInputs): CantileverDesign[] {
  const by = new Map(slabs.map((s) => [s.id, s]));
  return (layout.cantilevers ?? []).map((c) => {
    const d: CantileverDesign = { ...designCantilever(c, floorT, inputs), backed: balconyBacked(c, layout) };
    const across = c.side.endsWith("X") ? "X" : "Y";
    if (c.line) {
      // the slab behind a sloped façade: as deep as it goes from that line; its bars run back through all of it
      const { a, b } = c.line, L = Math.hypot(b.x - a.x, b.y - a.y) || 1, off = (p: Pt) => Math.abs((p.x - a.x) * -(b.y - a.y) + (p.y - a.y) * (b.x - a.x)) / L;
      for (const p of layout.slabs) {
        if (!p.poly?.some((q, k) => { const n = p.poly![(k + 1) % p.poly!.length]; return Math.hypot(n.x - q.x, n.y - q.y) > 1000 && off(q) < 60 && off(n) < 60; })) continue;
        const s = by.get(p.id), deep = Math.max(...p.poly.map(off));
        if (!s) continue;
        d.anchorBack = Math.max(d.anchorBack, Math.round(deep));
        if (!s.rib) continue;
        const rib = balconyRib(d.mu, s.thickness, deep, inputs);
        if (!rib) { d.ok = false; continue; }
        if ((rib.as * 1000) / RIB_SPACING > d.top.area) d.top = slabBars((rib.as * 1000) / RIB_SPACING);
        d.solidBehind = Math.max(d.solidBehind ?? 0, rib.solid);
      }
      return d;
    }
    for (const { p } of panelsBehind(c, layout.slabs)) {
      const s = by.get(p.id);
      const whole = across === "X" ? p.max.x - p.min.x : p.max.y - p.min.y, free = freeBehind(c, layout, whole), span = Math.max(1000, free?.depth ?? whole);
      if (free && span < whole) d.anchorAt = free.at;
      if (s && !s.rib && d.backed) {
        // The balcony's moment goes on into the slab behind and falls to nothing at the next beam, while the slab's own
        // weight turns it back: m (1 − x/S) = g x (S − x) / 2, so the top is in tension up to x = 2 m / (g S). The bars
        // run that far and an effective depth more; g is what is surely there, 0.9 of the dead load, and the share of it
        // a slab of two directions carries this way.
        const S = span / 1000, other = (across === "X" ? p.max.y - p.min.y : p.max.x - p.min.x) / 1000, share = other ** 4 / (other ** 4 + S ** 4);
        const g = 0.9 * share * ((s.thickness / 1000) * CONCRETE_UNIT + inputs.floorCover), x = g > 0 ? (2 * d.mu) / (g * S) : S;
        d.anchorBack = Math.max(d.anchorBack, Math.ceil(Math.min(span, x * 1000 + s.thickness) / 50) * 50);
      }
      if (!s?.rib) continue;
      const rib = balconyRib(d.mu, s.thickness, span, inputs);
      if (!rib) { d.ok = false; continue; }
      if ((rib.as * 1000) / RIB_SPACING > d.top.area) d.top = slabBars((rib.as * 1000) / RIB_SPACING);
      if (s.rib.crossAt?.length) d.ribsAdded = true;
      // to the next beam: nothing is counted on to turn the moment before it
      d.anchorBack = Math.max(d.anchorBack, Math.round(span));
    }
    return d;
  });
}
