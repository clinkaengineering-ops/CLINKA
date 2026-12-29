// What the lowest plan draws OUTSIDE the building: the wall on the plot's boundary, the sunken yard between it and the
// building, the car ramp going down to it and the slabs crossing it to the entrances.
//
// A basement is one of two very different things. Buried, the earth leans on the building's own walls and the ground
// slab props them (basement.ts). Open to a yard sunk to its level, nothing leans on the building: the earth is held by
// the wall on the plot's boundary, and the "basement" is a storey like the others (P-235). The plan tells which: a wall
// rings the building from outside, and the yard inside it has the garage's level.
//
// Everything here is a proposal from what is drawn; nothing is taken into a design unless it is put in the project's data.
import type { ParsedDrawing, Pt, Segment } from "./types";
import type { PoolInput, RampInput, SiteInputs, SiteBridge } from "./siteWorks";

const JOIN = 40; // mm: two lines' ends this near are one corner
const GATE = 6000; // the widest opening a boundary wall is carried across
const THICK: [number, number] = [120, 450]; // a boundary wall's two faces
const LONG = 1000;

const len = (s: { a: Pt; b: Pt }) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
const near = (p: Pt, q: Pt, d = JOIN) => Math.hypot(p.x - q.x, p.y - q.y) <= d;
export const areaOf = (p: Pt[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
export const insideOf = (p: Pt, poly: Pt[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};
/** distance from a point to a segment, mm */
export const toSide = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const sidesOf = (p: Pt[]) => p.map((a, i) => ({ a, b: p[(i + 1) % p.length] }));

/** corners that turn: points along a straight side are dropped, and the ring runs anticlockwise */
function tidy(p: Pt[]): Pt[] {
  const out = p.filter((q, i) => {
    const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return Math.abs((q.x - a.x) * (b.y - a.y) - (q.y - a.y) * (b.x - a.x)) / l > 20;
  });
  return areaOf(out) < 0 ? out.reverse() : out;
}

/**
 * Closed rings of drawn lines round all the columns. Pieces along one line are one side, a gate's opening between them
 * bridged; a corner is where one side ends on another's line (a gate may
 * stand right at it).
 */
export function rings(d: ParsedDrawing, columns: Pt[]): Pt[][] {
  const x0 = Math.min(...columns.map((c) => c.x)), x1 = Math.max(...columns.map((c) => c.x)), y0 = Math.min(...columns.map((c) => c.y)), y1 = Math.max(...columns.map((c) => c.y));
  const deep = (p: Pt) => p.x > x0 + 300 && p.x < x1 - 300 && p.y > y0 + 300 && p.y < y1 - 300;
  type Line = { ux: number; uy: number; off: number; spans: [number, number][]; ends: Pt[] };
  const lines: Line[] = [];
  for (const g of d.segments) {
    const l = len(g);
    if (l < LONG || deep(g.a) || deep(g.b)) continue;
    let ux = (g.b.x - g.a.x) / l, uy = (g.b.y - g.a.y) / l;
    if (ux < -1e-3 || (Math.abs(ux) <= 1e-3 && uy < 0)) { ux = -ux; uy = -uy; }
    const off = g.a.x * uy - g.a.y * ux, at = (p: Pt) => p.x * ux + p.y * uy, span: [number, number] = [Math.min(at(g.a), at(g.b)), Math.max(at(g.a), at(g.b))];
    const same = lines.find((q) => Math.abs(q.ux * uy - q.uy * ux) < 2e-3 && Math.abs(g.a.x * q.uy - g.a.y * q.ux - q.off) < 15 && Math.abs(g.b.x * q.uy - g.b.y * q.ux - q.off) < 15 && q.spans.some(([p, r]) => span[0] <= r + GATE && span[1] >= p - GATE));
    if (same) { same.spans.push(span); same.ends.push(g.a, g.b); } else lines.push({ ux, uy, off, spans: [span], ends: [g.a, g.b] });
  }
  const sides = lines.filter((q) => Math.max(...q.spans.map((r) => r[1])) - Math.min(...q.spans.map((r) => r[0])) >= 2500);
  // corners, and which sides each is on
  const meets = (p: Pt, q: Line) => { const at = p.x * q.ux + p.y * q.uy; return Math.abs(p.x * q.uy - p.y * q.ux - q.off) < 15 && q.spans.some(([r, t]) => at >= r - GATE && at <= t + GATE); };
  const nodes: { p: Pt; on: number[] }[] = [];
  for (let i = 0; i < sides.length; i++) for (let j = i + 1; j < sides.length; j++) {
    if (Math.abs(sides[i].ux * sides[j].uy - sides[i].uy * sides[j].ux) < 0.2) continue;
    for (const p of [...sides[i].ends.filter((q) => meets(q, sides[j])), ...sides[j].ends.filter((q) => meets(q, sides[i]))]) {
      const was = nodes.find((n) => near(n.p, p));
      if (!was) nodes.push({ p, on: [i, j] });
      else for (const k of [i, j]) if (!was.on.includes(k)) was.on.push(k);
      break;
    }
  }
  const found: Pt[][] = [];
  let steps = 0;
  const walk = (path: number[], via: number[]) => {
    if (++steps > 40000 || path.length > 10) return;
    const last = nodes[path[path.length - 1]];
    for (const l of last.on) {
      if (via.includes(l)) continue;
      nodes.forEach((n, k) => {
        if (!n.on.includes(l) || k === path[path.length - 1] || Math.hypot(n.p.x - last.p.x, n.p.y - last.p.y) < LONG) return;
        if (k === path[0]) { if (path.length >= 3) found.push(tidy(path.map((q) => nodes[q].p))); return; }
        if (k > path[0] && !path.includes(k)) walk([...path, k], [...via, l]);
      });
    }
  };
  nodes.forEach((_, k) => { steps = 0; walk([k], []); });
  const uniq = new Map<string, Pt[]>();
  for (const r of found) {
    if (r.length < 4) continue;
    // (a column on the boundary stands in the wall itself)
    // (a proposed column may stand past a plot's cut corner: one in ten at most; the design says it, site-column-outside)
    if (columns.filter((c) => !insideOf(c, r) && !sidesOf(r).some((q) => toSide(c, q.a, q.b) <= 150)).length > columns.length / 10) continue;
    uniq.set(`${Math.round(Math.abs(areaOf(r)) / 1e5)}|${r.length}`, r);
  }
  return [...uniq.values()].sort((p, q) => Math.abs(areaOf(q)) - Math.abs(areaOf(p)));
}

/**
 * The plot's boundary wall: two rings, one inside the other a wall's thickness away, round all the columns and clear of
 * them on two sides at least. (Dimension lines and axes make rings too, but no twin so near.)
 */
export function readPlotWall(d: ParsedDrawing, columns: Pt[]): { outer: Pt[]; inner: Pt[]; t: number } | null {
  if (columns.length < 4) return null;
  const list = rings(d, columns);
  for (const outer of list) for (const inner of list) {
    if (inner === outer || inner.length !== outer.length) continue;
    const gaps = inner.map((p) => Math.min(...sidesOf(outer).map((s) => toSide(p, s.a, s.b)))), t = Math.max(...gaps);
    if (Math.min(...gaps) < THICK[0] || t > THICK[1] || t - Math.min(...gaps) > 60 || !inner.every((p) => insideOf(p, outer))) continue;
    const clear = sidesOf(inner).filter((s) => Math.min(...columns.map((c) => toSide(c, s.a, s.b))) > 1000).length;
    if (clear < 2) continue;
    return { outer, inner, t: Math.round(t / 10) * 10 };
  }
  return null;
}

/**
 * A car ramp: the long triangle the office draws on it, two equal sides from the high end's middle to the low end's two
 * corners, the width of a car's way, standing outside the columns.
 */
export function readRamp(d: ParsedDrawing, columns: Pt[]): Omit<RampInput, "drop"> | null {
  const long = d.segments.filter((s) => len(s) >= 4500 && len(s) <= 40000);
  const x0 = Math.min(...columns.map((c) => c.x)), x1 = Math.max(...columns.map((c) => c.x)), y0 = Math.min(...columns.map((c) => c.y)), y1 = Math.max(...columns.map((c) => c.y));
  for (let i = 0; i < long.length; i++) for (let j = i + 1; j < long.length; j++) for (const [p, u] of [[long[i].a, long[i].b], [long[i].b, long[i].a]] as const) for (const [q, v] of [[long[j].a, long[j].b], [long[j].b, long[j].a]] as const) {
    if (!near(p, q) || Math.abs(len(long[i]) - len(long[j])) > 100) continue;
    const w = Math.hypot(u.x - v.x, u.y - v.y);
    if (w < 2200 || w > 7000) continue;
    const m = { x: (u.x + v.x) / 2, y: (u.y + v.y) / 2 }, L = Math.hypot(p.x - m.x, p.y - m.y);
    if (L < 1.6 * w) continue;
    const c = { x: (p.x + m.x) / 2, y: (p.y + m.y) / 2 };
    if (c.x > x0 && c.x < x1 && c.y > y0 && c.y < y1) continue;
    // square to the axes only: a bent or a curved ramp is not read
    if (Math.abs(p.x - m.x) > 60 && Math.abs(p.y - m.y) > 60) continue;
    const V = Math.abs(p.x - m.x) <= 60, up = V ? (p.y > m.y ? "N" : "S") : p.x > m.x ? "E" : "W";
    return { min: { x: Math.min(u.x, v.x, p.x), y: Math.min(u.y, v.y, p.y) }, max: { x: Math.max(u.x, v.x, p.x), y: Math.max(u.y, v.y, p.y) }, high: up };
  }
  return null;
}

/** the slabs crossing the yard to the entrances: two lines square to the boundary wall, from it to the building */
export function readBridges(d: ParsedDrawing, inner: Pt[], columns: Pt[], ramp: Omit<RampInput, "drop"> | null): SiteBridge[] {
  const out: SiteBridge[] = [];
  for (const s of sidesOf(inner)) {
    const L = len(s), ux = (s.b.x - s.a.x) / L, uy = (s.b.y - s.a.y) / L;
    if (Math.min(...columns.map((c) => toSide(c, s.a, s.b))) < 1000) continue; // the building stands on it: no yard
    const cuts: { at: number; far: number }[] = [];
    for (const g of d.segments) for (const [p, q] of [[g.a, g.b], [g.b, g.a]] as const) {
      const l = len(g);
      if (l < 800 || l > 4000 || toSide(p, s.a, s.b) > 60 || Math.abs((q.x - p.x) * ux + (q.y - p.y) * uy) > 0.06 * l || !insideOf({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, inner)) continue;
      const at = (p.x - s.a.x) * ux + (p.y - s.a.y) * uy;
      if (at < 300 || at > L - 300 || cuts.some((c) => Math.abs(c.at - at) < 400)) continue;
      cuts.push({ at, far: l });
    }
    cuts.sort((a, b) => a.at - b.at);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [p, q] = [cuts[k], cuts[k + 1]], w = q.at - p.at;
      if (w < 1000 || w > 8000 || Math.abs(p.far - q.far) > 400) continue;
      const a = { x: s.a.x + ux * p.at, y: s.a.y + uy * p.at }, b = { x: s.a.x + ux * q.at, y: s.a.y + uy * q.at }, mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (ramp && mid.x > ramp.min.x - 100 && mid.x < ramp.max.x + 100) continue;
      out.push({ a, b, span: Math.round(Math.max(p.far, q.far)) });
      k++;
    }
  }
  return out;
}

/**
 * The pool drawn on the roof's plan: the smallest rectangle of lines round its name, its water's edge. Its depth is
 * written on no plan: what is taken is said with the design (siteWorks.ts).
 */
export function readPool(d: ParsedDrawing, names: { at: Pt; text: string }[]): PoolInput | null {
  const flat = d.segments.filter((s) => len(s) >= 1800 && len(s) <= 15000 && Math.abs(s.a.y - s.b.y) < 5).map((s) => ({ y: s.a.y, x0: Math.min(s.a.x, s.b.x), x1: Math.max(s.a.x, s.b.x) }));
  const upright = d.segments.filter((s) => len(s) >= 1800 && len(s) <= 15000 && Math.abs(s.a.x - s.b.x) < 5).map((s) => ({ x: s.a.x, y0: Math.min(s.a.y, s.b.y), y1: Math.max(s.a.y, s.b.y) }));
  const side = (x: number, y0: number, y1: number) => upright.some((q) => Math.abs(q.x - x) < JOIN && Math.abs(q.y0 - y0) < JOIN && Math.abs(q.y1 - y1) < JOIN);
  let best: PoolInput | null = null;
  // (as decoded, and as written: Latin letters are not the file's key-coded Arabic)
  for (const n of [...names, ...d.texts]) {
    if (!/\bpool\b|سباح/i.test(n.text)) continue;
    const over = (q: { x0: number; x1: number }) => n.at.x > q.x0 && n.at.x < q.x1;
    for (const p of flat) if (p.y < n.at.y && over(p)) for (const q of flat) {
      if (q.y - p.y < 1800 || q.y <= n.at.y || Math.abs(q.x0 - p.x0) > JOIN || Math.abs(q.x1 - p.x1) > JOIN || !side(p.x0, p.y, q.y) || !side(p.x1, p.y, q.y)) continue;
      if (!best || (p.x1 - p.x0) * (q.y - p.y) < (best.max.x - best.min.x) * (best.max.y - best.min.y)) best = { min: { x: p.x0, y: p.y }, max: { x: p.x1, y: q.y }, depth: 1200 };
    }
  }
  return best;
}

/** a floor's drawing without the plot's boundary wall: it is no wall of the floor (its lines ran into the slabs' edge, P-235) */
export function withoutPlotWall(d: ParsedDrawing, site: Pick<SiteInputs, "outer" | "inner">): ParsedDrawing {
  const on = (p: Pt) => [...sidesOf(site.outer), ...sidesOf(site.inner)].some((s) => toSide(p, s.a, s.b) <= JOIN);
  const lies = (s: Segment) => on(s.a) && on(s.b) && on({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });
  return { ...d, segments: d.segments.filter((s) => !lies(s)) };
}

/** Everything read together. `levels`: the marks on this plan, m; the street is 0.00. Null when the basement is not an open one. */
export function readSite(d: ParsedDrawing, columns: Pt[], levels: number[]): SiteInputs | null {
  const wall = readPlotWall(d, columns), low = Math.min(0, ...levels);
  if (!wall || low > -0.8) return null;
  const drop = Math.round(-low * 1000), ramp = readRamp(d, columns);
  return { ...wall, yard: drop, ...(ramp ? { ramp: { ...ramp, drop } } : {}), bridges: readBridges(d, wall.inner, columns, ramp) };
}
