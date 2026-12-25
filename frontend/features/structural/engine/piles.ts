// Preliminary pile foundations: piles under every column and their caps.
//
// Used when the soil cannot carry the building on footings or on a raft (the
// raft's pressure is above the allowable one), or when the engineer asks for
// piles. The pile's diameter and its safe working load come from the soil
// report — the platform never assumes them — and so does the pile length.
//
// Each column: the number of piles for its working load (+10 % for the cap),
// set out symmetrically at 3 diameters; the cap's plan from the piles, its
// depth from the usual rule (IStructE manual: 2D + 100 mm up to 550 mm piles,
// (8D − 600)/3 above) checked for the 45° strut, punching round the column and
// wide-beam shear; its bottom steel from bending at the column faces.
import type { BarSet, Column, DesignInputs, DesignResult, Layout } from "./types";
import { load, type FootingDesign } from "./footings";
import { flexureSteel } from "./design";
import { WORKING_DIVISOR, punchingQcupFooting, shearQcu, slabMinSteel } from "./codes/active";

export interface PileInputs {
  /** pile diameter, mm */
  diameter: number;
  /** safe working load of one pile, kN — from the soil report */
  capacity: number;
}

export interface PileCap {
  /** the column it carries */
  id: string;
  type: string; // PC1, PC2 …
  at: { x: number; y: number };
  /** pile centres from the column centre, mm */
  piles: { dx: number; dy: number }[];
  /** plan along X and along Y, and depth, mm */
  L: number;
  B: number;
  h: number;
  /** bottom bars running along X and along Y, per metre */
  bottomX: BarSet;
  bottomY: BarSet;
  /** working load of the column, kN */
  pWork: number;
  /** ultimate load on one pile, kN */
  pileUlt: number;
  ok: boolean;
  /** a cap under several columns: each column from the cap's centre, its size along X and Y, mm */
  parts?: { id: string; dx: number; dy: number; w: number; d: number }[];
  /** top bars of a cap under several columns, both ways, per metre */
  top?: BarSet;
}

export interface PileFoundation {
  diameter: number;
  capacity: number;
  spacing: number;
  caps: PileCap[];
  /** piles in the whole building */
  total: number;
  /** the pile's own reinforcement */
  pileBars: string;
  pileSpiral: string;
  warnings: string[];
}

const area = (d: number) => (Math.PI * d * d) / 4;
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;
/** clear concrete beyond the pile's face to the cap edge, mm */
export const PILE_EDGE = 150;
/** centre to centre of piles, in diameters */
export const PILE_SPACING = 3;

function capBars(asPerM: number): BarSet {
  for (const dia of [16, 18, 20, 22, 25, 28, 32]) {
    const n = Math.max(5, Math.ceil(asPerM / area(dia)));
    if (n <= 9) return { count: n, dia, label: `${n}Φ${dia}/m'`, area: n * area(dia) };
  }
  const n = Math.ceil(asPerM / area(32));
  return { count: n, dia: 32, label: `${n}Φ32/m'`, area: n * area(32) };
}

/** Symmetrical pile groups, centres in units of the spacing s (the column at the centroid). */
export function pilePattern(n: number, s: number): { dx: number; dy: number }[] {
  const h = (s * Math.sqrt(3)) / 2;
  const P = (pts: [number, number][]) => pts.map(([x, y]) => ({ dx: Math.round(x), dy: Math.round(y) }));
  switch (n) {
    case 1: return P([[0, 0]]);
    case 2: return P([[-s / 2, 0], [s / 2, 0]]);
    case 3: return P([[-s / 2, -h / 3], [s / 2, -h / 3], [0, (2 * h) / 3]]);
    case 4: return P([[-s / 2, -s / 2], [s / 2, -s / 2], [-s / 2, s / 2], [s / 2, s / 2]]);
    case 5: { const q = s / Math.SQRT2; return P([[-q, -q], [q, -q], [0, 0], [-q, q], [q, q]]); }
    case 6: return P([[-s, -s / 2], [0, -s / 2], [s, -s / 2], [-s, s / 2], [0, s / 2], [s, s / 2]]);
    case 7: return P([[0, 0], ...[0, 1, 2, 3, 4, 5].map((k): [number, number] => [s * Math.cos((k * Math.PI) / 3), s * Math.sin((k * Math.PI) / 3)])]);
    case 8: return P([[-s, -h], [0, -h], [s, -h], [-s / 2, 0], [s / 2, 0], [-s, h], [0, h], [s, h]]);
    case 9: return P([-1, 0, 1].flatMap((j) => [-1, 0, 1].map((i): [number, number] => [i * s, j * s])));
    default: {
      // a larger group: a grid as square as it can be, centred
      const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
      const pts: [number, number][] = [];
      for (let r = 0; r < rows; r++) {
        const inRow = Math.min(cols, n - r * cols); // a short last row is centred under the others
        for (let k = 0; k < inRow; k++) pts.push([(k - (inRow - 1) / 2) * s, r * s]);
      }
      // the column at the centroid of the piles: no eccentricity
      const gx = pts.reduce((a, p) => a + p[0], 0) / n, gy = pts.reduce((a, p) => a + p[1], 0) / n;
      return P(pts.map(([x, y]): [number, number] => [x - gx, y - gy]));
    }
  }
}

/** The usual depth of a pile cap for a pile diameter, mm (IStructE manual). */
export const capDepthRule = (dia: number) => (dia <= 550 ? 2 * dia + 100 : (8 * dia - 600) / 3);

export function designPiles(
  layout: Layout,
  design: DesignResult,
  inputs: DesignInputs,
  pile: PileInputs,
  orient: (c: Column) => "X" | "Y",
): PileFoundation {
  const D = pile.diameter, Q = Math.max(1, pile.capacity);
  const s = PILE_SPACING * D;
  const byId = new Map(layout.columns.map((c) => [c.id, c]));
  const warnings: string[] = [];

  /** one column as the cap sees it: its place, its size along X and Y, its loads */
  interface Stand { id: string; at: { x: number; y: number }; cx: number; cy: number; b: number; t: number; pu: number; o: "X" | "Y" }
  const stands: Stand[] = [];
  for (const cd of design.columns) {
    const col = byId.get(cd.id);
    if (!col) continue;
    const long = Math.max(cd.b, cd.t), shortSide = Math.min(cd.b, cd.t);
    const o = orient(col);
    stands.push({ id: cd.id, at: col.at, cx: o === "X" ? long : shortSide, cy: o === "X" ? shortSide : long, b: cd.b, t: cd.t, pu: load(cd), o });
  }

  /**
   * The cap under one column, or under several whose own caps would run into
   * each other: the piles for their total load, set out round the resultant of
   * the loads (no eccentricity), and the columns' outline as the loaded area.
   */
  const capFor = (group: Stand[]): PileCap => {
    const pu = group.reduce((a, g) => a + g.pu, 0);
    const pWork = pu / WORKING_DIVISOR;
    const n = Math.max(1, Math.ceil((1.1 * pWork) / Q));
    const at = { x: group.reduce((a, g) => a + g.at.x * g.pu, 0) / pu, y: group.reduce((a, g) => a + g.at.y * g.pu, 0) / pu };
    // faces of the loaded area (the column, or the outline of the columns), from the resultant
    const x0 = Math.min(...group.map((g) => g.at.x - g.cx / 2)) - at.x, x1 = Math.max(...group.map((g) => g.at.x + g.cx / 2)) - at.x;
    const y0 = Math.min(...group.map((g) => g.at.y - g.cy / 2)) - at.y, y1 = Math.max(...group.map((g) => g.at.y + g.cy / 2)) - at.y;
    const cx = x1 - x0, cy = y1 - y0;
    // two piles in line with the longer side of the loaded area; the other groups are symmetrical
    let pts = pilePattern(n, s);
    const longY = group.length > 1 ? cy > cx : group[0].o === "Y";
    const wide = Math.max(...pts.map((p) => Math.abs(p.dx))) >= Math.max(...pts.map((p) => Math.abs(p.dy)));
    if (longY === wide && n !== 1) pts = pts.map((p) => ({ dx: p.dy, dy: p.dx }));
    const L = up(Math.max(2 * Math.max(...pts.map((p) => Math.abs(p.dx))) + D + 2 * PILE_EDGE, 2 * Math.max(-x0, x1) + 300), 50);
    const B = up(Math.max(2 * Math.max(...pts.map((p) => Math.abs(p.dy))) + D + 2 * PILE_EDGE, 2 * Math.max(-y0, y1) + 300), 50);
    const Ru = pu / n;
    // Between its columns a shared cap is a footing on the piles' pressure: it hogs
    // between them like a combined footing (wL²/10 over the widest column spacing).
    let between = 0; // m
    for (const a of group) for (const b of group) between = Math.max(between, Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) / 1000);
    const qCap = pu / ((L / 1000) * (B / 1000)); // kN/m²
    // how far a pile centre lies beyond the loaded area, each way
    const outX = (p: { dx: number }) => Math.max(p.dx - x1, x0 - p.dx, 0), outY = (p: { dy: number }) => Math.max(p.dy - y1, y0 - p.dy, 0);
    // the furthest pile centre from the faces: the strut to it stays within 45°
    const reach = Math.max(0, ...pts.map((p) => Math.max(outX(p), outY(p))));
    let h = up(Math.max(600, capDepthRule(D), reach + 150), 50);
    let ok = true;
    for (; h <= 3000; h += 50) {
      const d = h - 100; // piles are cut 75 mm into the cap, the mesh rests on them
      // punching round the loaded area at d/2: the piles whose centres lie outside that perimeter
      const outside = pts.filter((p) => outX(p) > d / 2 || outY(p) > d / 2).length;
      const qp = (outside * Ru * 1000) / (2 * (cx + d + cy + d) * d);
      const punch = qp <= punchingQcupFooting(inputs.fcu, Math.min(cx, cy), Math.max(cx, cy), d);
      // wide-beam shear across the cap at d from each face
      const asMin0 = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), 0.0015 * 1000 * h * 0.5);
      const lim = shearQcu(inputs.fcu, d, asMin0 / (1000 * d));
      const vX = (Math.max(pts.filter((p) => p.dx > x1 + d).length, pts.filter((p) => p.dx < x0 - d).length) * Ru * 1000) / (B * d);
      const vY = (Math.max(pts.filter((p) => p.dy > y1 + d).length, pts.filter((p) => p.dy < y0 - d).length) * Ru * 1000) / (L * d);
      // a cap under several columns also spans between them (see below): deep enough for that bending
      const span = between === 0 || flexureSteel((qCap * between * between) / 10, 1000, d, inputs.fcu, inputs.fy) !== null;
      if (punch && vX <= lim && vY <= lim && span) break;
      if (h === 3000) ok = false;
    }
    const d = h - 100;
    // bending at the faces: the piles on one side times their lever arms
    const mX = Math.max(pts.reduce((m, p) => m + Math.max(0, p.dx - x1) * Ru, 0), pts.reduce((m, p) => m + Math.max(0, x0 - p.dx) * Ru, 0)) / 1000; // kN·m
    const mY = Math.max(pts.reduce((m, p) => m + Math.max(0, p.dy - y1) * Ru, 0), pts.reduce((m, p) => m + Math.max(0, y0 - p.dy) * Ru, 0)) / 1000;
    const asMin = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), 0.0015 * 1000 * h * 0.5);
    const per = (M: number, width: number) => {
      const as = flexureSteel(M, width, d, inputs.fcu, inputs.fy);
      if (as === null) ok = false;
      return Math.max((as ?? 0) / (width / 1000), asMin);
    };
    // top steel of a shared cap, both ways; its bottom steel is never less
    const asSpan = between > 0 ? Math.max(flexureSteel((qCap * between * between) / 10, 1000, d, inputs.fcu, inputs.fy) ?? 0, asMin) : 0;
    return {
      id: group[0].id, type: "", at, piles: pts, L, B, h,
      bottomX: capBars(Math.max(per(mX, B), asSpan)),
      bottomY: capBars(Math.max(per(mY, L), asSpan)),
      ...(between > 0 ? { top: capBars(asSpan) } : {}),
      pWork: Math.round(pWork), pileUlt: Math.round(Ru), ok,
      ...(group.length > 1 ? { parts: group.map((g) => ({ id: g.id, dx: g.at.x - at.x, dy: g.at.y - at.y, w: g.cx, d: g.cy })) } : {}),
    };
  };

  // A cap for every column; caps that run into each other are cast as one cap
  // under their columns (a stair core, two columns a metre apart) — and again
  // while the joined cap runs into a neighbour.
  const rect = (c: PileCap) => ({ x0: c.at.x - c.L / 2, x1: c.at.x + c.L / 2, y0: c.at.y - c.B / 2, y1: c.at.y + c.B / 2 });
  const groups: Stand[][] = stands.map((g) => [g]);
  const caps = groups.map(capFor);
  let tooMany = false;
  for (let round = 0; round < stands.length; round++) {
    let hit: [number, number] | null = null;
    find: for (let i = 0; i < caps.length; i++)
      for (let j = i + 1; j < caps.length; j++) {
        const a = rect(caps[i]), b = rect(caps[j]);
        if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) { hit = [i, j]; break find; }
      }
    if (!hit) break;
    const [i, j] = hit;
    // More than six columns on one cap is a piled raft, not a cap: the joining
    // stops there and the sheet says the piles are too many for caps (a plan
    // on weak piles once grew a single cap of 900 piles, 14 m deep).
    if (groups[i].length + groups[j].length > 6) { tooMany = true; break; }
    groups[i] = [...groups[i], ...groups[j]];
    groups.splice(j, 1);
    caps.splice(j, 1);
    caps[i] = capFor(groups[i]);
  }
  // Types: caps with the same columns, piles, plan and depth share a name; the heaviest steel is used.
  const byType = new Map<string, PileCap[]>();
  for (const c of caps) {
    const k = `${c.parts?.length ?? 1}|${c.piles.length}|${c.L}|${c.B}|${c.h}`;
    byType.set(k, [...(byType.get(k) ?? []), c]);
  }
  [...byType.values()]
    .sort((a, b) => (a[0].parts?.length ?? 1) - (b[0].parts?.length ?? 1) || a[0].piles.length - b[0].piles.length || a[0].L * a[0].B - b[0].L * b[0].B || a[0].h - b[0].h)
    .forEach((g, k) => {
      const bx = g.reduce((m, c) => (c.bottomX.area > m.area ? c.bottomX : m), g[0].bottomX);
      const by = g.reduce((m, c) => (c.bottomY.area > m.area ? c.bottomY : m), g[0].bottomY);
      const top = g.reduce<BarSet | undefined>((m, c) => (c.top && (!m || c.top.area > m.area) ? c.top : m), undefined);
      for (const c of g) Object.assign(c, { type: `PC${k + 1}`, bottomX: bx, bottomY: by, ...(top ? { top } : {}) });
    });
  const big = caps.filter((c) => c.piles.length > 9).length;
  if (big) warnings.push(`pile-group-large:${big}`);
  if (caps.some((c) => !c.ok)) warnings.push("pile-cap-failed");
  const joined = caps.filter((c) => c.parts).length;
  if (joined) warnings.push(`pile-caps-combined:${joined}`);
  // most of the columns share caps: the piles are too many for caps — a piled raft, or a stronger pile
  const inJoined = caps.reduce((a, c) => a + (c.parts?.length ?? 0), 0);
  if (tooMany || inJoined > 0.6 * stands.length) warnings.push(`pile-caps-overlap:${joined}`);
  // the pile itself: at least 0.5 % of its section and six bars; a spiral
  const asPile = Math.max(0.005 * area(D), 6 * area(16));
  let pileBars = "";
  for (const dia of [16, 18, 20, 22, 25]) {
    const n = Math.max(6, Math.ceil(asPile / area(dia)));
    if (n <= 12 || dia === 25) { pileBars = `${n}Φ${dia}`; break; }
  }
  return {
    diameter: D, capacity: Q, spacing: s, caps,
    total: caps.reduce((a, c) => a + c.piles.length, 0),
    pileBars, pileSpiral: `Φ${D < 600 ? 8 : 10}@150`, warnings,
  };
}

/** The caps as footings (plan, depth, bottom steel), for the bar schedule, the tie beams and the 3-D view. */
export function capsAsFootings(p: PileFoundation): FootingDesign[] {
  return p.caps.map((c) => ({ id: c.id, type: c.type, at: c.at, L: c.L, B: c.B, h: c.h, orient: "X" as const, meshL: c.bottomX, meshB: c.bottomY, pWork: c.pWork, ...(c.parts ? { parts: c.parts } : {}), ...(c.top ? { top: c.top } : {}) }));
}
