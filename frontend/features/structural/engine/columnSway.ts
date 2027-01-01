// The columns under the earthquake and the wind, from the 3-D analysis (P-215).
//
// The simple method gives a column its storey's shear times half the storey: right where the beams are very stiff beside
// it. With ordinary beams its foot takes 30 to 70 % more, and the analysis the platform makes says so. It also took the
// axial load of the earthquake as a fixed part of the full load, whatever the overturning, and one direction at a time.
//
// Here every column has, storey by storey, the forces that act together: its load and its moments both ways at the same
// instant, for every combination, with the whole earthquake one way and 30 % of it the other (ECP 201, 8-7-3-5-1;
// SBC 301 and ASCE 7, 12.5.3 and 12.5.4; EN 1998-1, 4.3.3.5.1), and a section checked for both moments at once.
import { lateralCombos, type ModelResults, type Pattern } from "./buildingModel";
import { COLUMN_MIN_STEEL, barCentre, blockDepthRatio, columnAxial, columnFyd, columnStressBlock, eccentricFactor, family, minEccentricity, profileId } from "./codes/active";
import { FRAME_MIN_SHARE } from "./codes/assumptions";
import type { LateralResult } from "./lateral";
import type { ColumnDesign, DesignResult } from "./types";

/** forces that act together on a column at one storey, ultimate: kN (compression +) and kN·m along its long and its short side */
export interface SwayCase { n: number; strong: number; weak: number }

const GRAVITY: Pattern[] = ["DEAD", "SDL", "LIVE"];
const CROSS = 0.3;
const ES = 200_000, EPS_CU = 0.003; // as in columnPM.ts
const TURNS = 12, DEPTHS = 60, CELLS = 24;
/** mm: a column narrower than this has no bars between the corners of its short faces */
const NARROW = 300;
const BAR16 = (Math.PI * 16 * 16) / 4;

/** American rules ask for the two directions together from seismic design category D up (and for some irregular buildings of C) */
const bothWays = (L: LateralResult) => family !== "ACI" || !L.sbc || ["D", "E", "F"].includes(L.sbc.sdc);

/** the combinations of the beams, the earthquake's with 30 % of the other direction's beside it, either way */
export function columnCombos(design: DesignResult, walled: boolean): Partial<Record<Pattern, number>>[] {
  const L = design.lateral;
  if (!L) return [];
  const so = { EQX: Math.max(1, L.secondOrder?.x ?? 1), EQY: Math.max(1, L.secondOrder?.y ?? 1) };
  return lateralCombos(design, walled).flatMap((f) => {
    const other = f.EQX ? "EQY" : f.EQY ? "EQX" : null;
    return other && bothWays(L) ? [1, -1].map((s) => ({ ...f, [other]: s * CROSS * so[other] })) : [f];
  });
}

/**
 * Only the cases that can decide: one is left out when, among the others, one with no more load and one with no less both
 * have at least its two moments. (What a section carries is convex: whatever carries those two carries what lies between.)
 */
export function deciding(cases: SwayCase[]): SwayCase[] {
  const kept: SwayCase[] = [];
  for (const c of [...cases].sort((p, q) => q.strong + q.weak - (p.strong + p.weak))) {
    const over = kept.filter((k) => k.strong >= c.strong - 1e-9 && k.weak >= c.weak - 1e-9);
    if (!(over.some((k) => k.n <= c.n + 1e-9) && over.some((k) => k.n >= c.n - 1e-9))) kept.push(c);
  }
  return kept;
}

// ---- the section, both ways at once

type Point = { n: number; s: number; w: number };
const surfaces = new Map<string, Point[][]>();

/** the section `small` × `big` with steel `as` round it, at its limit: the neutral axis turned from the strong way to the weak one, at every depth */
function surface(small: number, big: number, as: number, fcu: number, fy: number): Point[][] {
  const key = [small, big, Math.round(as), fcu, fy, profileId].join("|"), known = surfaces.get(key);
  if (known) return known;
  const fc = columnStressBlock(fcu), fs = columnFyd(fy), beta = blockDepthRatio(fcu), edge = barCentre();
  // the bars, each at its own place as the sheets draw them (columnBarLayout in drawings.ts): one at each corner, the others
  // in pairs along the faces by their length, and in a narrow column all on the long faces
  let count = Math.max(4, Math.ceil(as / BAR16 - 1e-6));
  if (count % 2) count++;
  const a = as / count, X = big / 2 - edge, Y = small / 2 - edge, steel: { x: number; y: number; a: number }[] = [];
  const pairs = (count - 4) / 2, long = small < NARROW ? pairs : Math.round((pairs * big) / (small + big)), short = pairs - long;
  for (const s of [-1, 1]) {
    for (let k = 0; k <= long + 1; k++) steel.push({ x: -X + (2 * X * k) / (long + 1), y: s * Y, a });
    for (let k = 1; k <= short; k++) steel.push({ x: s * X, y: -Y + (2 * Y * k) / (short + 1), a });
  }
  const rows: Point[][] = [];
  for (let k = 0; k <= TURNS; k++) {
    const th = (Math.PI / 2) * (k / TURNS), cx = Math.cos(th), cy = Math.sin(th), top = (big / 2) * cx + (small / 2) * cy;
    const cells: { d: number; x: number; y: number }[] = [];
    for (let i = 0; i < CELLS; i++) for (let j = 0; j < CELLS; j++) { const x = ((i + 0.5) / CELLS - 0.5) * big, y = ((j + 0.5) / CELLS - 0.5) * small; cells.push({ d: top - x * cx - y * cy, x, y }); }
    cells.sort((p, q) => p.d - q.d);
    const cell = (fc * big * small) / (CELLS * CELLS), row: Point[] = [];
    let N = 0, mx = 0, my = 0, at = 0;
    for (let i = 0; i <= DEPTHS; i++) {
      const c = 4 * Math.pow((6 * top) / 4, i / DEPTHS), reach = beta * c;
      while (at < cells.length && cells[at].d <= reach) { const q = cells[at++]; N += cell; mx += cell * q.x; my += cell * q.y; }
      let n = N, x = mx, y = my;
      for (const q of steel) { const F = q.a * Math.max(-fs, Math.min(fs, (ES * EPS_CU * (c - (top - q.x * cx - q.y * cy))) / c)); n += F; x += F * q.x; y += F * q.y; }
      row.push({ n: n / 1000, s: x / 1e6, w: y / 1e6 });
    }
    rows.push(row);
  }
  if (surfaces.size > 4000) surfaces.clear();
  surfaces.set(key, rows);
  return rows;
}

/** the part of the section's strength a case uses, with the usual material factors (Infinity: its load alone is too much) */
export function swayUse(b: number, t: number, as: number, c: SwayCase, fcu: number, fy: number): number {
  if (c.n > columnAxial(fcu, fy, b * t, as)) return Infinity;
  return shareUsed(b, t, as, c, fcu, fy);
}

/**
 * The same with the larger material factors of a small eccentricity (ECP 203-2025 Eq. 3-16; columnPM.ts): the same as a
 * larger load, by the eccentricity at which the section would be at its limit. What the columns are designed by.
 */
export function swayUseSafe(b: number, t: number, as: number, c: SwayCase, fcu: number, fy: number): number {
  let use = swayUse(b, t, as, c, fcu, fy), k = 1;
  const e = c.n > 0 ? (Math.max(c.strong / Math.max(b, t), c.weak / Math.min(b, t)) * 1000) / c.n : Infinity;
  for (let i = 0; i < 12 && Number.isFinite(use) && use > 0; i++) {
    const next = eccentricFactor(e / use);
    if (next <= k + 1e-4) break;
    k = next;
    use = shareUsed(b, t, as, { n: k * c.n, strong: k * c.strong, weak: k * c.weak }, fcu, fy);
  }
  return use;
}

function shareUsed(b: number, t: number, as: number, c: SwayCase, fcu: number, fy: number): number {
  const M = Math.hypot(c.strong, c.weak);
  if (M < 1e-6) return 0;
  const ring: { s: number; w: number }[] = [];
  for (const row of surface(Math.min(b, t), Math.max(b, t), as, fcu, fy)) {
    if (row[0].n > c.n || row[row.length - 1].n < c.n) return Infinity;
    let lo = 0, hi = row.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (row[mid].n <= c.n) lo = mid; else hi = mid; }
    const p = row[lo], q = row[hi], f = q.n > p.n ? (c.n - p.n) / (q.n - p.n) : 0;
    ring.push({ s: p.s + f * (q.s - p.s), w: p.w + f * (q.w - p.w) });
  }
  // where the ray of the moment leaves the ring (a quarter of it: the section is the same both ways round)
  const us = c.strong / M, uw = c.weak / M;
  let reach = Infinity;
  for (let k = 0; k + 1 < ring.length; k++) {
    const p = ring[k], q = ring[k + 1], es = q.s - p.s, ew = q.w - p.w, den = us * ew - uw * es;
    if (Math.abs(den) < 1e-9) continue;
    const r = (p.s * ew - p.w * es) / den, along = (p.s * uw - p.w * us) / den;
    if (r > 0 && along >= -1e-6 && along <= 1 + 1e-6) reach = Math.min(reach, r);
  }
  // past the first or the last point of the quarter: that way's own strength
  if (reach === Infinity) reach = uw < us ? ring[0].s : ring[ring.length - 1].w;
  return M / Math.max(1e-9, reach);
}

/** the least steel, 1 % to 4 % of the section, that carries every case; null when 4 % does not */
export function swaySteel(b: number, t: number, cases: SwayCase[], fcu: number, fy: number): number | null {
  for (let ratio = COLUMN_MIN_STEEL; ratio <= 0.04 + 1e-9; ratio += 0.002) if (cases.every((c) => swayUseSafe(b, t, ratio * b * t, c, fcu, fy) <= 1)) return ratio * b * t;
  return null;
}

// ---- the forces, from the analysis

/** what a slender column's own bending adds to its gravity moments at its design load, by the frames along X and along Y */
function bow(c: ColumnDesign): { x: number; y: number } {
  const g = c.gravity;
  if (!g?.slender || !(c.pu > 0)) return { x: 0, y: 0 };
  const big = Math.max(c.b, c.t), small = Math.min(c.b, c.t), [dx, dy] = g.xIsLong ? [big, small] : [small, big];
  const x = Math.max(0, g.dX - Math.max(g.mX, (c.pu * minEccentricity(dx)) / 1000)), y = Math.max(0, g.dY - Math.max(g.mY, (c.pu * minEccentricity(dy)) / 1000));
  return { x, y };
}

/**
 * The lateral design with the columns' forces of the analysis in it: `columnCases`, by column and floor. A building held by
 * its frames also gets the moments its columns bring to the footings (`columnMoments`) from there: one that has walls has
 * them already (wallDesign.ts). Never less than a quarter of the simple method's, as with walls.
 */
export function columnsFromModel(res: ModelResults, design: DesignResult): LateralResult {
  const L = design.lateral!, { model } = res;
  if (L.walls.length && !model.walled) return L;
  const floors = model.storeys.map((s, i) => ({ s, i })).filter((q) => q.s.kind !== "ground").map((q) => q.i);
  const memberOf = new Map(model.members.flatMap((m, k) => (m.kind === "column" ? [[`${m.ref}|${m.storey}`, k] as const] : [])));
  const all = columnCombos(design, !!model.walled).map((f) => res.combine(f).ends);
  /** along the member's long side and its short one: its side b bends by Mz, h by My */
  const of = (k: number, q: number[]) => { const m = model.members[k], alongB = Math.abs(q[5]), alongH = Math.abs(q[4]); return m.b >= m.h ? [alongB, alongH] : [alongH, alongB]; };
  const columnCases: NonNullable<LateralResult["columnCases"]> = {};
  for (const c of design.columns) {
    const bent = bow(c);
    columnCases[c.id] = floors.map((si, at) => {
      // the column of the lowest floor goes down through the basement with the same section and bars: it carries both
      const cases = (at === 0 ? [...Array(si).keys(), si] : [si]).flatMap((s) => {
        const k = memberOf.get(`${c.id}|${s}`);
        if (k === undefined) return [];
        const add = model.members[k].b >= model.members[k].h ? { strong: bent.x, weak: bent.y } : { strong: bent.y, weak: bent.x };
        return all.flatMap((e) => [e[k].i, e[k].j].map((q) => {
          const n = e[k].i[0], [strong, weak] = of(k, q), part = Math.max(0, n) / Math.max(1, c.pu);
          return { n, strong: strong + part * add.strong, weak: weak + part * add.weak };
        }));
      });
      if (!cases.length) return [];
      return deciding(cases).map((q) => ({ n: Math.round(q.n * 10) / 10, strong: Math.ceil(q.strong * 10) / 10, weak: Math.ceil(q.weak * 10) / 10 }));
    });
  }
  if (L.walls.length) return { ...L, columnCases };
  // the earthquake or the wind by itself, one way at a time: the footings add the other way's 30 % themselves (footingQuake.ts)
  const seen = new Set<string>(), alone = lateralCombos(design).map((f) => Object.fromEntries(Object.entries(f).filter(([p]) => !GRAVITY.includes(p as Pattern))) as typeof f)
    .filter((f) => { const k = JSON.stringify(f); return seen.has(k) ? false : !!seen.add(k); }).map((f) => res.combine(f).ends);
  const columnMoments = L.columnMoments.map((m) => {
    const k = memberOf.get(`${m.id}|${floors[0]}`);
    let strong = FRAME_MIN_SHARE * m.strong, weak = FRAME_MIN_SHARE * m.weak;
    if (k !== undefined) for (const e of alone) for (const q of [e[k].i, e[k].j]) { const [s, w] = of(k, q); strong = Math.max(strong, s); weak = Math.max(weak, w); }
    return { id: m.id, strong: Math.round(strong), weak: Math.round(weak) };
  });
  return { ...L, columnCases, columnMoments, columnMoment: Math.max(0, ...columnMoments.map((m) => Math.max(m.strong, m.weak))) };
}
