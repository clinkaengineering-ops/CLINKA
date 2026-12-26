// Cantilever slabs (balconies / terraces projecting beyond the façade beams)
// and their design.
//
// Found by their outline: a parapet line parallel to an outer beam, 0.7–2.5 m
// out from it, with return lines at its two ends coming back to the façade —
// the U shape of a balcony on the plan. The slab cantilevers from the outer
// beam, which carries it (and its moment goes into the floor slab behind).
import type { BarSet, DesignInputs, Layout, ParsedDrawing, Pt, Wall } from "./types";
import { pointInPolygon } from "./polygon";
import { CANTILEVER, CONCRETE_UNIT, balconyLive, balconySpanDepth, DEAD_FACTOR, gravityUltimate, slabMinSteel } from "./codes/active";
import { flexureSteel, slabBars } from "./design";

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
}

export interface CantileverDesign {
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
  ok: boolean;
  /**
   * false: no floor slab behind the beam for the balcony's top bars to run back into (a stair, an opening, the
   * outside). The balcony's moment then twists its beam — equilibrium torsion, which the platform does not design.
   * Left out when not examined.
   */
  backed?: boolean;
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

/** the walls of one line of a façade, with its windows and doors between them, mm */
const RUN_GAP = 3000;
/** a floor standing out less than this is a wall drawn off its line, mm */
const MIN_STAND_OUT = 400;
/** a strip beside a balcony narrower than this is the wall between the two, mm */
const MIN_BESIDE = 300;
/**
 * Where an upper floor stands out past the floor under it — a metre over the street, with its balconies in it. The
 * building's axes are the lower floor's, so all that lay beyond the last one was cut away (P-132). Read from the
 * floor's own walls: a run of them parallel to an outer beam and outside it, closed at both ends by walls that come
 * back to the beam. The slab is carried from the beam, with that wall on its tip taken at its full height (a balcony's
 * parapet is drawn the same way, and is lighter).
 */
export function findProjections(walls: Wall[], layout: Layout, storey: number, known: Cantilever[] = []): Cantilever[] {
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
    let best: Cantilever | null = null;
    for (const r of runs) {
      const lo = Math.max(r.a, from), hi = Math.min(r.b, to);
      if (hi - lo < 1000 || !closed(r, r.a) || !closed(r, r.b) || (best && best.projection >= r.off)) continue;
      const tip = line + sign * r.off, l = Math.min(line, tip), h = Math.max(line, tip);
      best = {
        id: "", beamId: bm.id, side: X ? (sign > 0 ? "+Y" : "-Y") : sign > 0 ? "+X" : "-X",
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

/** Line load (kN/m, ultimate) the cantilevers put on each beam, averaged over the beam's length. */
export function cantileverBeamLoads(layout: Layout, floorT: number, inputs: DesignInputs): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of layout.cantilevers ?? []) {
    const bm = layout.beams.find((b) => b.id === c.beamId);
    if (!bm) continue;
    const share = Math.min(1, c.length / Math.max(1, bm.length));
    m.set(c.beamId, (m.get(c.beamId) ?? 0) + designCantilever(c, floorT, inputs).beamLoad * share);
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
  for (const v of pts) {
    const p = alongX ? { x: inner, y: v } : { x: v, y: inner };
    const inRect = (r: { min: Pt; max: Pt }) => p.x >= r.min.x && p.x <= r.max.x && p.y >= r.min.y && p.y <= r.max.y;
    const slab = layout.slabs.some((s) => inRect(s) && (!s.poly || pointInPolygon(p, s.poly)));
    const stair = (layout.stairs ?? []).some(inRect);
    const hole = (layout.openings ?? []).some((o) => Math.abs(p.x - o.at.x) <= o.w / 2 && Math.abs(p.y - o.at.y) <= o.h / 2);
    if (slab && !stair && !hole) hit++;
  }
  return hit >= 4;
}

export function designCantilever(c: Cantilever, floorT: number, inputs: DesignInputs): CantileverDesign {
  const L = c.projection / 1000;
  const t = Math.max(floorT, CANTILEVER.minThickness, Math.ceil(c.projection / balconySpanDepth(inputs.fy) / 10) * 10);
  const wu = gravityUltimate((t / 1000) * CONCRETE_UNIT + inputs.floorCover, balconyLive(inputs.liveLoad));
  const onTip = c.wall ? (c.wall.t / 1000) * Math.max(CANTILEVER.parapetHeight, (c.wall.h - t) / 1000) : CANTILEVER.parapetThickness * CANTILEVER.parapetHeight;
  const parapet = DEAD_FACTOR * onTip * inputs.wallUnitWeight; // kN/m
  const mu = (wu * L * L) / 2 + parapet * L;
  const d = t - inputs.cover - 6;
  const asMin = slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu);
  const as = flexureSteel(mu, 1000, d, inputs.fcu, inputs.fy);
  const top = slabBars(Math.max(as ?? asMin * 3, asMin));
  const bottom = slabBars(asMin);
  return {
    id: c.id, beamId: c.beamId, projection: c.projection, length: c.length, t,
    wu: Math.round(wu * 100) / 100, parapet: Math.round(parapet * 100) / 100, mu: Math.round(mu * 10) / 10,
    beamLoad: Math.round((wu * L + parapet) * 100) / 100,
    top, bottom, anchorBack: Math.round(Math.max(CANTILEVER.anchorBackRatio * c.projection, 1000)),
    ok: as !== null,
  };
}
