// Concrete walls joined into one section (a U, an L, a box) under an axial load and a moment either way, at the ultimate
// limit state: plane sections, the code's rectangular stress block, every bar at its own place. A leg of a core taken
// alone would be asked to carry the push and the pull of the whole core's bending by itself (P-211).
//
// The bars gathered at the two ends of every leg are counted, and those of the web between them (the schedule gives the web
// the same bars upright as level).
import { fyd, stressBlock, blockDepthRatio } from "./codes/active";
import { barArea } from "./lateral";
import type { Pt } from "./types";

const ES = 200_000; // N/mm²
const EPS_CU = 0.003; // as in columnPM.ts
const TURNS = 48, DEPTHS = 90;

export interface SectionLeg {
  a: Pt;
  b: Pt;
  t: number;
  endLength: number;
  /** upright bars of the web between the ends, both faces, mm² a metre */
  web?: number;
}
export interface EndBars { n: number; d: number }
/** kN and kN·m; n: compression +; mx: the moment that presses the side of larger x, my: of larger y; about the centroid */
export interface SectionForce { n: number; mx: number; my: number }

interface Fibre { x: number; y: number; a: number }

/** the centroid of the legs' concrete, mm */
export function centroidOf(legs: { a: Pt; b: Pt; t: number }[]): Pt {
  let A = 0, x = 0, y = 0;
  for (const l of legs) { const a = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) * l.t; A += a; x += (a * (l.a.x + l.b.x)) / 2; y += (a * (l.a.y + l.b.y)) / 2; }
  return { x: x / A, y: y / A };
}

/** `faces`: the corners of the legs' own outlines, which the depths are measured from */
function fibres(legs: SectionLeg[], bars: EndBars[]): { concrete: Fibre[]; steel: Fibre[]; faces: Pt[] } {
  const c = centroidOf(legs), concrete: Fibre[] = [], steel: Fibre[] = [], faces: Pt[] = [];
  legs.forEach((l, k) => {
    const L = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y), ux = (l.b.x - l.a.x) / L, uy = (l.b.y - l.a.y) / L;
    const at = (s: number, off: number): Pt => ({ x: l.a.x + ux * s - uy * off - c.x, y: l.a.y + uy * s + ux * off - c.y });
    for (const q of [0, L]) for (const o of [-l.t / 2, l.t / 2]) faces.push(at(q, o));
    const n = Math.max(4, Math.round(L / 50)), m = 6;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) concrete.push({ ...at(((i + 0.5) * L) / n, ((j + 0.5) / m - 0.5) * l.t), a: (L * l.t) / (n * m) });
    // the end bars: two rows, one at each face, spread along the end's length
    const rows = bars[k].n / 2, off = l.t / 2 - 50, a = barArea(bars[k].d), room = Math.min(l.endLength, L / 2) - 100;
    for (let i = 0; i < rows; i++) for (const side of [-off, off]) {
      const s = 50 + (rows > 1 ? (room * i) / (rows - 1) : 0);
      steel.push({ ...at(s, side), a }, { ...at(L - s, side), a });
    }
    const e = Math.min(l.endLength, L / 2), clear = L - 2 * e;
    if (l.web && clear > 200) {
      const k = Math.max(2, Math.round(clear / 200));
      for (let i = 0; i < k; i++) steel.push({ ...at(e + ((i + 0.5) * clear) / k, 0), a: (l.web * clear) / 1000 / k });
    }
  });
  return { concrete, steel, faces };
}

type Limit = { n: number; mx: number; my: number };
/** the section at its limit, turned every way (TURNS) and with the neutral axis at every depth (DEPTHS), least pressed first */
function surface(f: ReturnType<typeof fibres>, fcu: number, fy: number): Limit[][] {
  const fc = stressBlock(fcu), fs = fyd(fy), beta = blockDepthRatio(fcu), out: Limit[][] = [];
  for (let k = 0; k < TURNS; k++) {
    const th = (2 * Math.PI * k) / TURNS, cx = Math.cos(th), cy = Math.sin(th), along = (q: Pt) => q.x * cx + q.y * cy;
    const cells = f.concrete.map((q) => ({ q, s: along(q) })).sort((p, q) => q.s - p.s), bars = f.steel.map((q) => ({ q, s: along(q) }));
    const top = Math.max(...f.faces.map(along)), deep = top - Math.min(cells[cells.length - 1].s, ...bars.map((b) => b.s));
    const row: Limit[] = [];
    let N = 0, mx = 0, my = 0, at = 0;
    for (let i = 0; i <= DEPTHS; i++) {
      const c = 5 * Math.pow((10 * deep) / 5, i / DEPTHS);
      while (at < cells.length && top - cells[at].s <= beta * c) { const { q } = cells[at++], F = fc * q.a; N += F; mx += F * q.x; my += F * q.y; }
      let n = N, x = mx, y = my;
      for (const { q, s } of bars) { const F = q.a * Math.max(-fs, Math.min(fs, (ES * EPS_CU * (c - (top - s))) / c)); n += F; x += F * q.x; y += F * q.y; }
      row.push({ n: n / 1000, mx: x / 1e6, my: y / 1e6 });
    }
    out.push(row);
  }
  return out;
}

/** the part of the strength a force uses (1: at the limit; Infinity: the axial load alone is too much) */
function ratioOf(s: Limit[][], force: SectionForce): number {
  const ring: { mx: number; my: number }[] = [];
  for (const row of s) {
    if (row[0].n > force.n || row[row.length - 1].n < force.n) return Infinity;
    let lo = 0, hi = row.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (row[mid].n <= force.n) lo = mid; else hi = mid; }
    const p = row[lo], q = row[hi], w = q.n > p.n ? (force.n - p.n) / (q.n - p.n) : 0;
    ring.push({ mx: p.mx + w * (q.mx - p.mx), my: p.my + w * (q.my - p.my) });
  }
  const M = Math.hypot(force.mx, force.my);
  if (M < 1e-6) return 0;
  const ux = force.mx / M, uy = force.my / M;
  // where the ray of the moment leaves the ring
  let reach = Infinity;
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k], q = ring[(k + 1) % ring.length], ex = q.mx - p.mx, ey = q.my - p.my, den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const r = (p.mx * ey - p.my * ex) / den, t = (p.mx * uy - p.my * ux) / den;
    if (r > 0 && t >= -1e-9 && t <= 1 + 1e-9) reach = Math.min(reach, r);
  }
  return reach === Infinity ? Infinity : M / reach;
}

export const sectionUse = (legs: SectionLeg[], bars: EndBars[], force: SectionForce, fcu: number, fy: number): number => ratioOf(surface(fibres(legs, bars), fcu, fy), force);

/** the end bars a leg can hold, least first: from 1 % of its end, no closer than 100 mm */
export function barChoices(l: SectionLeg): EndBars[] {
  const least = 0.01 * l.endLength * l.t, most = Math.max(4, Math.floor(l.endLength / 100) * 2), out: EndBars[] = [];
  for (const d of [12, 16, 18, 20, 22, 25]) for (let n = 4; n <= most; n += 2) if (n * barArea(d) >= least) out.push({ n, d });
  return out.sort((p, q) => p.n * barArea(p.d) - q.n * barArea(q.d));
}

/** the least end bars that carry every force, as much of each leg's room as the others'; `ok` false: the most it holds is not enough */
export function designSection(legs: SectionLeg[], forces: SectionForce[], fcu: number, fy: number): { bars: EndBars[]; use: number; ok: boolean } {
  const lists = legs.map(barChoices), STEPS = 12;
  let last = { bars: lists.map((l) => l[l.length - 1]), use: Infinity, ok: false };
  for (let k = 0; k <= STEPS; k++) {
    const bars = lists.map((l) => {
      const lo = l[0].n * barArea(l[0].d), hi = l[l.length - 1].n * barArea(l[l.length - 1].d), want = lo + ((hi - lo) * k) / STEPS;
      return l.find((q) => q.n * barArea(q.d) >= want - 1e-6) ?? l[l.length - 1];
    });
    const s = surface(fibres(legs, bars), fcu, fy), use = Math.max(0, ...forces.map((q) => ratioOf(s, q)));
    last = { bars, use, ok: use <= 1 };
    if (last.ok) return last;
  }
  return last;
}
