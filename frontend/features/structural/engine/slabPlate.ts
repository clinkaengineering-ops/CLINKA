// A slab panel that is not a rectangle, designed from its own plate analysis.
//
// The coefficients of the rectangular panels have no meaning in a triangle, a
// trapezoid, an L or a panel with a well in it. Such a panel is meshed on its
// real outline (plate.ts) and solved for a unit load; its moments and the share
// of its load that each side receives are then plain multiples of the load.
//
// Two analyses, as the engineer reasons about a panel in a floor:
//   · every side simply supported  — the most the slab can sag;
//   · the sides the slab runs on past (a neighbouring panel) fixed — the most
//     it can hog over them.
// Sagging steel is designed for the mean of the two where the continuous sides
// are known (a neighbour restrains the slab, never fully, and the live load is
// not on every panel at once), for the simply supported case where they are
// not; hogging steel for the fixed case. A side with a well's edge is free.
// Where the continuous sides are NOT known every side is taken fixed for the
// hogging — a fair value, not an upper bound (two fixed sides out of four draw
// more moment to themselves than four do): the design then says the continuity
// was not known. On the platform's own layouts it always is.
//
// The design moments are Wood–Armer's (Mx + |Mxy|, My + |Mxy|: reinforcement
// laid along X and Y must also carry the twisting moment). Peaks at a
// re-entrant corner or a well's corner are singular in theory and are not
// chased: the value exceeded over 2 % of the slab's area is taken.
//
// The share of the panel's load each side receives comes from the support
// reactions of the same analysis: that is what its beam carries — not the
// trapezoid of a rectangle scaled by the area.
//
// Limits, said once: elastic and uncracked; the beams do not deflect; the
// bars are assumed along X and Y; a column under the slab is not modelled here.
import type { Pt, SlabPanel } from "./types";
import { meshRegion, solvePlate, type EdgeSupport, type PlateResult } from "./plate";
import { clipRect, polygonArea, shapeName, type Region, type ShapeName } from "./polygon";

export interface PlatePanel {
  shape: ShapeName;
  /** m² of slab analysed (its outline less its wells) */
  area: number;
  /** design moments per kN/m² of load, kN·m/m: bottom steel along X and along Y, and top steel over the continuous sides */
  sagX: number;
  sagY: number;
  hog: number;
  /** per side of the outline: its length (mm), how it is held, and the share of the panel's load it receives (the shares add up to 1) */
  sides: { a: Pt; b: Pt; length: number; support: EdgeSupport; share: number }[];
  /** largest elastic deflection per kN/m² of load and unit stiffness D = 1 kN·m (multiply by q / D) — simply supported case, m */
  wUnit: number;
  /** reactions ÷ load of the analyses (1 when in equilibrium) */
  equilibrium: number;
  triangles: number;
  /** the continuous sides were known (else every side was taken simply supported for sagging and fixed for hogging) */
  continuityKnown: boolean;
}

/** Is this panel one the rectangle coefficients do not fit? */
export function isPlatePanel(p: SlabPanel): boolean {
  return !!p.poly && p.poly.length >= 3 && (p.cutFactor !== undefined || !!p.irregular) && shapeName(p.poly) !== "rectangle";
}

const CACHE = new WeakMap<Pt[], Map<string, PlatePanel | null>>();
const NU = 0.2; // concrete, uncracked
const PEAK_SHARE = 0.02; // of the area: the moment exceeded over this much of the slab is designed for

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** the value exceeded over `share` of the total weight (area or length) */
function exceeded(values: { v: number; w: number }[], share: number): number {
  const list = values.filter((x) => x.w > 0).sort((p, q) => q.v - p.v);
  const total = list.reduce((s, x) => s + x.w, 0);
  let acc = 0;
  for (const x of list) { acc += x.w; if (acc >= share * total) return x.v; }
  return list.length ? list[list.length - 1].v : 0;
}

/**
 * The panel's plate analysis for a unit load. `openings`: wells inside it (rectangles, mm).
 * Null when its outline cannot be meshed or the analysis is not in equilibrium — the caller then keeps the rectangle's design and says so.
 */
export function platePanel(p: SlabPanel, openings: { at: Pt; w: number; h: number }[] = []): PlatePanel | null {
  if (!p.poly) return null;
  const key = `${(p.edgeCont ?? []).map((c) => (c ? 1 : 0)).join("")}|${openings.map((o) => `${Math.round(o.at.x)},${Math.round(o.at.y)},${Math.round(o.w)},${Math.round(o.h)}`).join(";")}`;
  let per = CACHE.get(p.poly);
  if (!per) CACHE.set(p.poly, (per = new Map()));
  if (per.has(key)) return per.get(key)!;
  const made = analyse(p, openings);
  per.set(key, made);
  return made;
}

function analyse(p: SlabPanel, openings: { at: Pt; w: number; h: number }[]): PlatePanel | null {
  const poly = p.poly!;
  // wells wholly inside the panel are holes with free edges (one cut by the outline is left to the engineer)
  const holes: Pt[][] = [];
  for (const o of openings) {
    const rect = [{ x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 }, { x: o.at.x + o.w / 2, y: o.at.y - o.h / 2 }, { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 }, { x: o.at.x - o.w / 2, y: o.at.y + o.h / 2 }];
    const inside = clipRect(poly, rect[0], rect[2]);
    if (inside.length >= 3 && Math.abs(polygonArea(inside) - o.w * o.h) <= 0.01 * o.w * o.h && rect.every((c) => poly.every((_, i) => distToSeg(c, poly[i], poly[(i + 1) % poly.length]) > 200))) holes.push(rect);
  }
  const region: Region = { outer: poly, holes };
  const xs = poly.map((q) => q.x), ys = poly.map((q) => q.y);
  const span = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  // about eight divisions of the shorter span (a triangle's longest side is its diagonal), never under 30 cm
  const mesh = meshRegion(region, Math.max(300, (span / 8) * 1.45), 900);
  if (!mesh) return null;
  const sides = poly.map((a, i) => ({ a, b: poly[(i + 1) % poly.length] }));
  const sideOf = (a: Pt, b: Pt) => sides.findIndex((s) => distToSeg(a, s.a, s.b) <= 5 && distToSeg(b, s.a, s.b) <= 5);
  const known = !!p.edgeCont && p.edgeCont.length === sides.length;
  const run = (fixed: (side: number) => boolean): PlateResult | null =>
    // D = 1 kN·m: E t³ / (12 (1 − ν²)) = 1
    solvePlate({ mesh, t: 1000, E: 12 * (1 - NU * NU), nu: NU, q: 1, support: (a, b) => { const k = sideOf(a, b); return k < 0 ? "free" : fixed(k) ? "fixed" : "simple"; } });
  const simple = run(() => false);
  const cont = run((k) => (known ? p.edgeCont![k] : true));
  if (!simple || !cont) return null;
  if (Math.abs(simple.equilibrium - 1) > 0.01 || Math.abs(cont.equilibrium - 1) > 0.01) return null;
  const sag = (r: PlateResult, pick: (m: PlateResult["moments"][number]) => number) => Math.max(0, exceeded(r.moments.map((m) => ({ v: pick(m) + Math.abs(m.mxy), w: m.area })), PEAK_SHARE));
  const mix = (f: (r: PlateResult) => number) => (known ? (f(simple) + f(cont)) / 2 : f(simple));
  const sagX = mix((r) => sag(r, (m) => m.mx)), sagY = mix((r) => sag(r, (m) => m.my));
  // hogging over the fixed sides: the moment exceeded over 2 % of their length (as a positive number)
  const hog = Math.max(0, exceeded(cont.edgeMoments.map((e) => ({ v: -e.m, w: Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) })), PEAK_SHARE));
  // each side's share of the load, from the reactions: a corner's reaction is split between the two sides that meet there
  const share = (r: PlateResult) => {
    const s = sides.map(() => 0);
    for (const x of r.reactions) {
      const on = sides.map((sd, k) => (distToSeg(x.at, sd.a, sd.b) <= 5 ? k : -1)).filter((k) => k >= 0);
      for (const k of on) s[k] += x.r / on.length / r.load;
    }
    return s;
  };
  const s1 = share(simple), s2 = share(cont);
  const area = simple.load; // q = 1 kN/m²: the load is the area in m²
  return {
    shape: shapeName(poly), area: Math.round(area * 100) / 100, sagX, sagY, hog,
    sides: sides.map((sd, k) => ({ ...sd, length: Math.hypot(sd.b.x - sd.a.x, sd.b.y - sd.a.y), support: (known ? p.edgeCont![k] : false) ? "fixed" : "simple", share: known ? (s1[k] + s2[k]) / 2 : s1[k] })),
    wUnit: simple.wMax / 1000, equilibrium: Math.min(simple.equilibrium, cont.equilibrium), triangles: mesh.tris.length, continuityKnown: known,
  };
}

/**
 * The line load a panel puts on a beam lying along one of its sides, per kN/m² of the panel's load, kN/m —
 * or null when the point is on none of its sides (the caller keeps its own rule).
 */
export function plateEdgeLoad(pl: PlatePanel, at: Pt): number | null {
  let best = -1, bd = 300;
  pl.sides.forEach((s, k) => { const d = distToSeg(at, s.a, s.b); if (d < bd) { bd = d; best = k; } });
  if (best < 0) return null;
  const s = pl.sides[best];
  return (s.share * pl.area) / (s.length / 1000);
}
