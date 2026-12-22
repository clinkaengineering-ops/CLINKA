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
import { punchingQcupFooting, shearQcu, slabMinSteel } from "./codes/active";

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
  const caps: PileCap[] = [];
  const warnings: string[] = [];
  for (const cd of design.columns) {
    const col = byId.get(cd.id);
    if (!col) continue;
    const pu = load(cd);
    const pWork = pu / 1.45;
    const n = Math.max(1, Math.ceil((1.1 * pWork) / Q));
    const long = Math.max(cd.b, cd.t), shortSide = Math.min(cd.b, cd.t);
    const o = orient(col);
    const cx = o === "X" ? long : shortSide, cy = o === "X" ? shortSide : long; // column size along X and Y
    // two piles in line with the column's long side; the other groups are symmetrical
    let pts = pilePattern(n, s);
    if (n === 2 && o === "Y") pts = pts.map((p) => ({ dx: p.dy, dy: p.dx }));
    const ext = (k: "dx" | "dy") => Math.max(...pts.map((p) => Math.abs(p[k])));
    const L = up(Math.max(2 * ext("dx") + D + 2 * PILE_EDGE, cx + 300), 50);
    const B = up(Math.max(2 * ext("dy") + D + 2 * PILE_EDGE, cy + 300), 50);
    const Ru = pu / n;
    // the furthest pile centre from the column's face: the strut to it stays within 45°
    const reach = Math.max(0, ...pts.map((p) => Math.max(Math.abs(p.dx) - cx / 2, Math.abs(p.dy) - cy / 2)));
    let h = up(Math.max(600, capDepthRule(D), reach + 150), 50);
    let ok = true;
    for (; h <= 3000; h += 50) {
      const d = h - 100; // piles are cut 75 mm into the cap, the mesh rests on them
      // punching round the column at d/2: the piles whose centres lie outside that perimeter
      const px = cx / 2 + d / 2, py = cy / 2 + d / 2;
      const outside = pts.filter((p) => Math.abs(p.dx) > px || Math.abs(p.dy) > py).length;
      const qp = (outside * Ru * 1000) / (2 * (cx + d + cy + d) * d);
      const punch = qp <= punchingQcupFooting(inputs.fcu, cd.b, cd.t, d);
      // wide-beam shear across the cap at d from each face of the column
      const asMin0 = Math.max(slabMinSteel(inputs.fy, 1000, d, h), 0.0015 * 1000 * h * 0.5);
      const lim = shearQcu(inputs.fcu, d, asMin0 / (1000 * d));
      const beyond = (k: "dx" | "dy", c: number) => Math.max(pts.filter((p) => p[k] > c / 2 + d).length, pts.filter((p) => -p[k] > c / 2 + d).length);
      const vX = (beyond("dx", cx) * Ru * 1000) / (B * d), vY = (beyond("dy", cy) * Ru * 1000) / (L * d);
      if (punch && vX <= lim && vY <= lim) break;
      if (h === 3000) ok = false;
    }
    const d = h - 100;
    // bending at the column's faces: the piles on one side times their lever arms
    const moment = (k: "dx" | "dy", c: number) =>
      Math.max(...[1, -1].map((sg) => pts.reduce((m, p) => m + Math.max(0, sg * p[k] - c / 2) * Ru, 0))) / 1000; // kN·m
    const asMin = Math.max(slabMinSteel(inputs.fy, 1000, d, h), 0.0015 * 1000 * h * 0.5);
    const per = (M: number, width: number) => {
      const as = flexureSteel(M, width, d, inputs.fcu, inputs.fy);
      if (as === null) ok = false;
      return Math.max((as ?? 0) / (width / 1000), asMin);
    };
    caps.push({
      id: cd.id, type: "", at: col.at, piles: pts, L, B, h,
      bottomX: capBars(per(moment("dx", cx), B)),
      bottomY: capBars(per(moment("dy", cy), L)),
      pWork: Math.round(pWork), pileUlt: Math.round(Ru), ok,
    });
  }
  // Types: caps with the same piles, plan and depth share a name; the heaviest steel is used.
  const groups = new Map<string, PileCap[]>();
  for (const c of caps) {
    const k = `${c.piles.length}|${c.L}|${c.B}|${c.h}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  [...groups.values()]
    .sort((a, b) => a[0].piles.length - b[0].piles.length || a[0].L * a[0].B - b[0].L * b[0].B || a[0].h - b[0].h)
    .forEach((g, k) => {
      const bx = g.reduce((m, c) => (c.bottomX.area > m.area ? c.bottomX : m), g[0].bottomX);
      const by = g.reduce((m, c) => (c.bottomY.area > m.area ? c.bottomY : m), g[0].bottomY);
      for (const c of g) Object.assign(c, { type: `PC${k + 1}`, bottomX: bx, bottomY: by });
    });
  const big = caps.filter((c) => c.piles.length > 9).length;
  if (big) warnings.push(`pile-group-large:${big}`);
  if (caps.some((c) => !c.ok)) warnings.push("pile-cap-failed");
  // caps running into each other: the piles are too many for separate caps
  const rect = (c: PileCap) => ({ x0: c.at.x - c.L / 2, x1: c.at.x + c.L / 2, y0: c.at.y - c.B / 2, y1: c.at.y + c.B / 2 });
  let overlap = 0;
  for (let i = 0; i < caps.length; i++)
    for (let j = i + 1; j < caps.length; j++) {
      const a = rect(caps[i]), b = rect(caps[j]);
      if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) overlap++;
    }
  if (overlap) warnings.push(`pile-caps-overlap:${overlap}`);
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
  return p.caps.map((c) => ({ id: c.id, type: c.type, at: c.at, L: c.L, B: c.B, h: c.h, orient: "X" as const, meshL: c.bottomX, meshB: c.bottomY, pWork: c.pWork }));
}
