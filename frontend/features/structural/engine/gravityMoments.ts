// Column moments under gravity loads. A column is loaded off-centre when the
// beams (or the slab, in flat slabs) on its two sides do not balance: an edge
// column has a span on one side only, a corner column in both directions. The
// axial formula of the code covers only the minimum eccentricity, so these
// columns are checked for axial load + bending (biaxial at corners).
//
// Approximate frame coefficients (draft, pending check against the ECP 203
// frame method): each direction is a strip of floor between neighbouring
// columns on the grid line, loaded with the slab over its width plus the beam
// self weight and walls on it.
//   exterior column: M = w·L² / 16 (beams), 0.30·w·L²/8 (flat slab)
//   interior column: M = 0.07 ((fD + ½fL)·w1·L1² − fD·w2·L2²), L1 the heavier
//                    side, fD / fL the dead / live share of the load (half the
//                    live load on the heavy side only)
// The floor moment is shared by the column above and the one below (½ each);
// the top storey takes all of it.
import { carriedWall } from "./beamWall";
import { beamOwn } from "./beamSelf";
import type { BeamDesign, Column, DesignInputs, Layout } from "./types";
import {
  CONCRETE_UNIT, COLUMN_MIN_STEEL, DEAD_FACTOR, effectiveHeight, columnMoment, GRAVITY_MOMENT, LIVE_FACTOR, SHORT_COLUMN_LIMIT, governing,
  columnAxial, family, minEccentricity, slenderLeast,
} from "./codes/active";
import { UNBRACED } from "./codes/ecp203";
import { swayAdded, swaySlenderness } from "./bracing";
import { pmCapacitySafe, sideShare } from "./columnPM";

export type ColumnPosition = "interior" | "edge" | "corner";

/** The flat-slab design caps spans here (mm); a longer gap is not a slab span. */
const FLAT_MAX_SPAN = 12000;

export interface GravityMoment {
  id: string;
  /** floor moment from the frame running along X (bends the column's X side), kN·m */
  mX: number;
  /** floor moment from the frame running along Y, kN·m */
  mY: number;
  position: ColumnPosition;
}

/** Floor moments (not yet shared between storeys) for every column. */
export function gravityMoments(layout: Layout, beams: BeamDesign[], t: number, inputs: DesignInputs, wuSlab: number): GravityMoment[] {
  const cols = layout.columns;
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const inside = (i: number, j: number) => !!layout.inside[i]?.[j];
  const dById = new Map(beams.map((b) => [b.id, b]));
  // dead share of the slab load: beam self weight and walls (all dead) are left
  // out, so the real share is higher — a smaller fD gives a larger moment
  const dead = DEAD_FACTOR * ((t / 1000) * CONCRETE_UNIT + inputs.floorCover);
  const fD = dead / Math.max(1e-9, dead + LIVE_FACTOR * inputs.liveLoad);
  const exterior = inputs.system === "flat" ? GRAVITY_MOMENT.exteriorFlat : GRAVITY_MOMENT.exterior;

  // the building lies on at least one side of a grid line between i0 and i1
  const spanInsideX = (yi: number, i0: number, i1: number) => {
    for (let k = Math.min(i0, i1); k < Math.max(i0, i1); k++) if (!inside(k, yi - 1) && !inside(k, yi)) return false;
    return true;
  };
  const spanInsideY = (xi: number, j0: number, j1: number) => {
    for (let k = Math.min(j0, j1); k < Math.max(j0, j1); k++) if (!inside(xi - 1, k) && !inside(xi, k)) return false;
    return true;
  };
  const flat = inputs.system === "flat";
  const colAt = new Map(cols.map((k) => [`${k.xi},${k.yi}`, k]));
  // The column at the other end of the span on one side. With beams: only a
  // beam that really joins the two columns makes a span (a column far away on
  // the same grid line with no beam between is not one — the first version
  // took those and found moments of 800 kN·m that do not exist). Flat slab:
  // the next column on the grid line, the slab between, up to the flat-slab
  // span limit.
  const neighbour = (c: Column, dir: "X" | "Y", side: -1 | 1): Column | null => {
    if (!flat) {
      const line = dir === "X" ? c.yi : c.xi, idx = dir === "X" ? c.xi : c.yi;
      for (const bm of layout.beams) {
        if (bm.axis !== dir || bm.line !== line) continue;
        const other = bm.from === idx ? bm.to : bm.to === idx ? bm.from : null;
        if (other === null || Math.sign(other - idx) !== side) continue;
        const o = colAt.get(dir === "X" ? `${other},${line}` : `${line},${other}`);
        if (o) return o;
      }
      return null;
    }
    let best: Column | null = null;
    for (const o of cols) {
      if (o === c) continue;
      if (dir === "X" ? o.yi !== c.yi : o.xi !== c.xi) continue;
      const d = dir === "X" ? o.xi - c.xi : o.yi - c.yi;
      if (Math.sign(d) !== side) continue;
      if (!best || Math.abs(d) < Math.abs(dir === "X" ? best.xi - c.xi : best.yi - c.yi)) best = o;
    }
    if (!best) return null;
    const ok = dir === "X" ? spanInsideX(c.yi, c.xi, best.xi) : spanInsideY(c.xi, c.yi, best.yi);
    const L = Math.hypot(best.at.x - c.at.x, best.at.y - c.at.y);
    return ok && L <= FLAT_MAX_SPAN ? best : null;
  };
  // Width of floor a span carries: half of each slab panel along it, either side.
  const stripWidth = (c: Column, o: Column, dir: "X" | "Y") => {
    const lo = dir === "X" ? Math.min(c.at.x, o.at.x) : Math.min(c.at.y, o.at.y);
    const hi = dir === "X" ? Math.max(c.at.x, o.at.x) : Math.max(c.at.y, o.at.y);
    const at = dir === "X" ? c.at.y : c.at.x;
    let below = 0, above = 0;
    for (const p of layout.slabs) {
      const [p0, p1] = dir === "X" ? [p.min.x, p.max.x] : [p.min.y, p.max.y];
      if (Math.min(p1, hi) - Math.max(p0, lo) < 0.25 * (hi - lo)) continue; // panel not along this span
      const [q0, q1] = dir === "X" ? [p.min.y, p.max.y] : [p.min.x, p.max.x];
      if (Math.abs(q1 - at) < 50) below = Math.max(below, (q1 - q0) / 2);
      else if (Math.abs(q0 - at) < 50) above = Math.max(above, (q1 - q0) / 2);
    }
    return (below + above) / 1000; // m
  };
  // beam self weight + wall load (kN/m, ultimate) averaged over a span on a grid line
  const lineLoad = (dir: "X" | "Y", line: number, from: number, to: number) => {
    const lo = Math.min(from, to), hi = Math.max(from, to);
    let total = 0, len = 0;
    for (const bm of layout.beams) {
      if (bm.axis !== dir || bm.line !== line) continue;
      const a = Math.min(bm.from, bm.to), b = Math.max(bm.from, bm.to);
      if (a < lo || b > hi) continue;
      const d = dById.get(bm.id);
      const self = d ? DEAD_FACTOR * beamOwn(d, t) : 0;
      const hb = d?.h ?? t;
      const wall = carriedWall(bm) ? DEAD_FACTOR * (carriedWall(bm) / 1000) * (Math.max(0, inputs.floorHeight - hb) / 1000) * inputs.wallUnitWeight : 0;
      total += (self + wall) * (bm.length / 1000);
      len += bm.length / 1000;
    }
    const span = dir === "X" ? Math.abs(xs[hi] - xs[lo]) / 1000 : Math.abs(ys[hi] - ys[lo]) / 1000;
    return span > 0 && len > 0 ? total / span : 0;
  };

  return cols.map((c) => {
    const frame = (dir: "X" | "Y") => {
      const pos = (k: Column) => (dir === "X" ? k.at.x : k.at.y);
      const spans = ([-1, 1] as const).map((side) => {
        const o = neighbour(c, dir, side);
        if (!o) return null;
        const L = Math.abs(pos(o) - pos(c)) / 1000;
        const line = dir === "X" ? c.yi : c.xi;
        const strip = stripWidth(c, o, dir);
        const w = governing(wuSlab * strip + lineLoad(dir, line, dir === "X" ? c.xi : c.yi, dir === "X" ? o.xi : o.yi), LIVE_FACTOR * inputs.liveLoad * strip);
        return { w, L };
      });
      const [a, b] = spans;
      if (!a && !b) return { m: 0, edge: false };
      if (!a || !b) {
        const s = (a ?? b)!;
        return { m: exterior * s.w * s.L * s.L, edge: true };
      }
      const [hi, lo] = a.w * a.L * a.L >= b.w * b.L * b.L ? [a, b] : [b, a];
      return { m: Math.max(0, GRAVITY_MOMENT.interior * ((fD + 0.5 * (1 - fD)) * hi.w * hi.L * hi.L - fD * lo.w * lo.L * lo.L)), edge: false };
    };
    const fx = frame("X"), fy = frame("Y");
    const position: ColumnPosition = fx.edge && fy.edge ? "corner" : fx.edge || fy.edge ? "edge" : "interior";
    return { id: c.id, mX: fx.m, mY: fy.m, position };
  });
}

/**
 * Effective height over the side (braced column, both ends framed). With
 * flexible beams (hidden beams, flat slab) He = Ho, ECP 203-2025 Eq. 6-33.
 */
export const slenderness = (height: number, side: number, flexible = false) => (effectiveHeight(flexible) * height) / side;
/** Floors framed by flexible beams: the columns' effective height is the full height. */
export const flexibleFraming = (inputs: DesignInputs) => inputs.flexible ?? flexibleByName(inputs.system);
const flexibleByName = (s: DesignInputs["system"]) => s === "flat" || s === "hourdi" || s === "hidden" || s === "auto";

/**
 * What frames the columns is read from the slabs, not from the system's name: an "auto" building whose slabs all came
 * out solid stands on dropped beams, and a "solid" one with a hourdi slab the engineer chose has beams hidden in it.
 * One such slab on any floor and the whole building is taken as framed by flexible beams. Undefined where the name says it.
 */
export function framingOf(system: DesignInputs["system"], floors: Layout[]): boolean | undefined {
  if (system === "flat" || system === "hourdi" || system === "hidden") return undefined;
  const hidden = floors.some((l) => l.slabs.some((p) => p.system === "hourdi" || p.system === "hidden"));
  return hidden === flexibleByName(system) ? undefined : hidden;
}

/**
 * Steel (mm², total, bars on all four faces) for a column of sides dx (along X)
 * and dy (along Y) under Pu with moments mX (bending the X side) and mY.
 * Biaxial check, linear interaction (conservative):
 *   mX / MuX + mY / MuY ≤ 1, with MuX, MuY the capacities at Pu about each axis.
 * Each bar at its own depth: those on the side faces count with their shorter arm.
 * null when even 4 % is not enough.
 */
export function biaxialSteel(dx: number, dy: number, pu: number, mX: number, mY: number, fcu: number, fy: number): number | null {
  const ac = dx * dy;
  for (let ratio = COLUMN_MIN_STEEL; ratio <= 0.04 + 1e-9; ratio += 0.002) {
    const as = ratio * ac;
    if (biaxialUse(dx, dy, as, pu, mX, mY, fcu, fy) <= 1 + 1e-9) return as;
  }
  return null;
}

export interface ColumnMomentDemand {
  /** design moments at this storey, kN·m (with the storey share, slenderness) */
  mX: number;
  mY: number;
  /** steel needed for them, mm² (0 when the axial formula already covers them) */
  steel: number | null;
  slender: boolean;
  /** the long side runs along X in this check */
  xIsLong: boolean;
}

/** The axial formula already allows for the minimum eccentricity: moments within it need no bending check. */
export const momentCovered = (dx: number, dy: number, pu: number, mX: number, mY: number) =>
  mX <= (pu * minEccentricity(dx)) / 1000 && mY <= (pu * minEccentricity(dy)) / 1000;

/** Steel above this share of the section: widen the column instead (bar congestion, laps). */
export const PREFERRED_MAX_STEEL = 0.03;

/** Biaxial use ratio (Mx/Mux + My/Muy) of a column with steel `as`; Infinity when it cannot carry Pu. */
export function biaxialUse(dx: number, dy: number, as: number, pu: number, mX: number, mY: number, fcu: number, fy: number): number {
  if (pu > columnAxial(fcu, fy, dx * dy, as)) return Infinity;
  // The bars go round the section: the 4 at the corners work both ways, the others are spread on the faces by
  // length. The side-face bars used to be left out altogether — two rows of a column carrying a hall's roof beams
  // in both directions came out 30Φ25 where 20Φ25 do (independent biaxial strain-compatibility check).
  const cx = mX > 0 ? pmCapacitySafe(dy, dx, as, fcu, fy, pu, sideShare(as, dy, dx)) : Infinity;
  const cy = mY > 0 ? pmCapacitySafe(dx, dy, as, fcu, fy, pu, sideShare(as, dx, dy)) : Infinity;
  if (cx === null || cy === null) return Infinity;
  return (mX > 0 ? mX / cx : 0) + (mY > 0 ? mY / cy : 0);
}

/**
 * Steel a column needs for its gravity moments at one storey. `share` is the
 * part of the floor moment this storey takes (½, or 1 at the top). When the
 * orientation is not known (no architect size) both ways are checked.
 */
export function gravityColumnSteel(
  col: Column | undefined,
  b: number,
  t: number,
  pu: number,
  gm: GravityMoment | undefined,
  share: number,
  inputs: DesignInputs,
): ColumnMomentDemand {
  const H = inputs.floorHeight, sway = family === "ECP" ? inputs.sway : undefined;
  const ways: [number, number][] = [];
  if (col?.arch && col.arch.w !== col.arch.h) ways.push(col.arch.w > col.arch.h ? [t, b] : [b, t]);
  else if (b === t) ways.push([b, t]);
  else ways.push([t, b], [b, t]);
  let worst: ColumnMomentDemand | null = null;
  for (const [dx, dy] of ways) {
    const flex = flexibleFraming(inputs);
    // in a direction no walls hold, every column moves with its storey (bracing.ts); held, a slender one bows by itself
    const along = (way: "X" | "Y", side: number, other: number, m: number) => {
      const w = sway?.[way];
      if (!w) return { m: columnMoment(pu, H, side, other, m, inputs.fcu, flex), lambda: slenderness(H, side, flex), short: SHORT_COLUMN_LIMIT, most: Infinity };
      return { m: m + (pu * swayAdded(sway!, w, H)) / 1000, lambda: swaySlenderness(sway!, w, H, side), short: UNBRACED.short, most: UNBRACED.most };
    };
    const X = along("X", dx, dy, (gm?.mX ?? 0) * share), Y = along("Y", dy, dx, (gm?.mY ?? 0) * share), mX = X.m, mY = Y.m;
    const slender = X.lambda > X.short || Y.lambda > Y.short;
    const covered = momentCovered(dx, dy, pu, mX, mY);
    const bent = X.lambda > X.most || Y.lambda > Y.most ? null : covered ? 0 : biaxialSteel(dx, dy, pu, mX, mY, inputs.fcu, inputs.fy);
    // a slender column's own least steel (0 under the codes that have none)
    const steel = bent === null ? null : slender ? Math.max(bent, slenderLeast(Math.max(X.lambda, Y.lambda)) * dx * dy) : bent;
    const d: ColumnMomentDemand = { mX, mY, steel, slender, xIsLong: dx >= dy };
    // keep the way that needs more steel (null = not enough even at 4 %)
    if (!worst || steel === null || (worst.steel !== null && steel > worst.steel)) worst = d;
    if (steel === null) break;
  }
  return worst!;
}
