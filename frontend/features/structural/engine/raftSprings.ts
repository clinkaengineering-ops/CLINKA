// A raft as a plate on soil springs.
//
// The hand rule qL²/10 spreads a raft's bending evenly over its width. It is not
// even: the raft bends most in a strip under each column. Against an independent
// solution on springs the rule gave 8–20 % too little there. Here the raft is
// solved as a thin plate (plate.ts) on Winkler springs, loaded by its columns
// over their own footprints, and its moments are averaged over design strips.
//
// The springs' stiffness is not known without a soil report. The usual estimate
// from the allowable pressure is ks = 40 · SF · qa (J. E. Bowles, Foundation
// Analysis and Design), SF = 3; the raft is solved with half of it, with it and
// with twice it, and designed for the worst of the three. A spring pushes only:
// where the raft lifts, the soil lets go.
//
// What this is not: settlement (it needs the soil's layers, not a spring), the
// stiffness the building above lends the raft, or the bending the earthquake
// adds to it.
import type { Pt } from "./types";
import { solvePlate, type PlateMesh, type PlateResult } from "./plate";

type Rect = { x0: number; y0: number; x1: number; y1: number };

export interface RaftColumn {
  id: string;
  at: Pt;
  /** size along X and along Y, mm */
  w: number;
  d: number;
  /** ultimate load, kN */
  p: number;
}

export interface RaftField {
  /** the grid lines, mm: they pass by the columns' faces */
  xs: number[]; ys: number[];
  /**
   * kN·m/m, tension at the bottom positive. mx on every upright cell side ([line × rows + row]) and my on every
   * level one ([column × lines + line]); NaN off the raft. A Morley side has one moment across it, the same from
   * the cells on its two sides: it is read there, not interpolated between cell middles.
   */
  mx: Float64Array; my: Float64Array;
  /** the twist of every cell ([column × rows + row]), NaN off the raft */
  mxy: Float64Array;
  /** the displacement of every grid corner ([line × (rows + 1) + line]), mm downwards (ultimate loads), NaN off the raft */
  w: Float64Array;
  /** the largest and the smallest soil pressure, kN/m² (ultimate loads) */
  qMax: number; qMin: number;
  /** soil's push ÷ columns' load */
  equilibrium: number;
  /** part of the raft's area that lifts off the soil */
  lifted: number;
}

/** kN/m³, estimated from the allowable soil pressure (kN/m²) */
export const subgradeModulus = (qa: number) => 120 * qa;

/** cells of about 60 cm, larger on a large raft so it is still solved while the engineer waits */
const CELL = 600, MAX_CELLS = 2000, MOST_CELLS = 3200;

/** grid lines from `a` to `b` through the wanted places (those closer than `near` made one), none further apart than `size` */
export function gridLines(a: number, b: number, wanted: number[], size: number, near: number): number[] {
  const at: number[] = [a];
  for (const v of [...wanted].sort((p, q) => p - q)) if (v > at[at.length - 1] + near && v < b - near) at.push(v);
  at.push(b);
  const out: number[] = [a];
  for (let i = 1; i < at.length; i++) {
    const n = Math.max(1, Math.ceil((at[i] - at[i - 1]) / size - 0.15));
    for (let k = 1; k <= n; k++) out.push(at[i - 1] + ((at[i] - at[i - 1]) * k) / n);
  }
  return out;
}
/** the lines nearest a column's two faces */
const facesOn = (lines: number[], at: number, size: number): [number, number] => {
  const near = (v: number) => lines.reduce((m, q) => (Math.abs(q - v) < Math.abs(m - v) ? q : m), lines[0]);
  return [near(at - size / 2), near(at + size / 2)];
};
/** the last line at or before v */
const before = (lines: number[], v: number) => { let i = 0; while (i < lines.length - 2 && lines[i + 1] <= v) i++; return i; };

/** A plate on a grid: two triangles in every cell that is in it. `nodeOf`: grid corner → node; `triOf`: cell → its first triangle (−1: none); `share`: m² round every node. */
export function gridPlate(xs: number[], ys: number[], inside: (i: number, j: number) => boolean) {
  const nx = xs.length - 1, ny = ys.length - 1;
  const nodeOf = new Int32Array((nx + 1) * (ny + 1)).fill(-1);
  const mesh: PlateMesh = { nodes: [], tris: [] };
  const node = (i: number, j: number) => {
    const k = i * (ny + 1) + j;
    if (nodeOf[k] < 0) nodeOf[k] = mesh.nodes.push({ x: xs[i], y: ys[j] }) - 1;
    return nodeOf[k];
  };
  const share: number[] = [];
  const triOf = new Int32Array(nx * ny).fill(-1);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      if (!inside(i, j)) continue;
      const a = node(i, j), b = node(i + 1, j), c = node(i + 1, j + 1), d = node(i, j + 1);
      triOf[i * ny + j] = mesh.tris.length;
      for (const n of [a, b, c, d]) share[n] = (share[n] ?? 0) + ((xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j])) / 4e6;
      // the diagonal turns from cell to cell, so the mesh favours no direction
      if ((i + j) % 2) mesh.tris.push([a, b, d], [b, c, d]);
      else mesh.tris.push([a, b, c], [a, c, d]);
    }
  return { mesh, nodeOf, triOf, share };
}

/** The moments of a plate on a grid, on the sides of its cells and in them (see RaftField). */
export function gridMoments(xs: number[], ys: number[], triOf: Int32Array, r: PlateResult): Pick<RaftField, "mx" | "my" | "mxy"> {
  const nx = xs.length - 1, ny = ys.length - 1;
  const out = { mx: new Float64Array((nx + 1) * ny).fill(NaN), my: new Float64Array(nx * (ny + 1)).fill(NaN), mxy: new Float64Array(nx * ny).fill(NaN) };
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const k = triOf[i * ny + j];
      if (k < 0) continue;
      const a = r.moments[k], b = r.moments[k + 1], turned = (i + j) % 2 === 1;
      // the first triangle holds the cell's lower side, the second its upper; left and right by the diagonal
      out.mx[i * ny + j] = turned ? a.mx : b.mx;
      out.mx[(i + 1) * ny + j] = turned ? b.mx : a.mx;
      out.my[i * (ny + 1) + j] = a.my;
      out.my[i * (ny + 1) + j + 1] = b.my;
      out.mxy[i * ny + j] = (a.mxy + b.mxy) / 2;
    }
  return out;
}

/** `cell`: the size of its cells, mm (a pad under a few columns takes smaller ones) */
export function solveRaft(rects: Rect[], h: number, E: number, ks: number, cols: RaftColumn[], cell = CELL): RaftField | null {
  if (!rects.length || !cols.length) return null;
  const x0 = Math.min(...rects.map((r) => r.x0)), x1 = Math.max(...rects.map((r) => r.x1));
  const y0 = Math.min(...rects.map((r) => r.y0)), y1 = Math.max(...rects.map((r) => r.y1));
  const size = Math.max(cell, Math.sqrt(((x1 - x0) * (y1 - y0)) / MAX_CELLS));
  // columns on many different lines: the lines nearest each other are made one, until the raft is quick to solve
  const lines = (near: number) => [
    gridLines(x0, x1, [...rects.flatMap((r) => [r.x0, r.x1]), ...cols.flatMap((c) => [c.at.x - c.w / 2, c.at.x + c.w / 2])], size, near),
    gridLines(y0, y1, [...rects.flatMap((r) => [r.y0, r.y1]), ...cols.flatMap((c) => [c.at.y - c.d / 2, c.at.y + c.d / 2])], size, near),
  ];
  let near = 120, [xs, ys] = lines(near);
  while ((xs.length - 1) * (ys.length - 1) > MOST_CELLS && near < size) [xs, ys] = lines((near *= 1.25));
  const nx = xs.length - 1, ny = ys.length - 1;
  const inside = new Uint8Array(nx * ny);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2;
      if (rects.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1)) inside[i * ny + j] = 1;
    }
  // `share`: m² of soil at every corner
  const { mesh, nodeOf, triOf, share } = gridPlate(xs, ys, (i, j) => !!inside[i * ny + j]);
  if (!mesh.tris.length) return null;
  const loads = new Float64Array(mesh.nodes.length);
  let total = 0;
  const put = (x: number, y: number, p: number) => {
    const i = before(xs, x), j = before(ys, y);
    const fu = Math.min(1, Math.max(0, (x - xs[i]) / (xs[i + 1] - xs[i]))), fv = Math.min(1, Math.max(0, (y - ys[j]) / (ys[j + 1] - ys[j])));
    const at = ([[0, 0, (1 - fu) * (1 - fv)], [1, 0, fu * (1 - fv)], [1, 1, fu * fv], [0, 1, (1 - fu) * fv]] as const)
      .map(([a, b, s]) => ({ n: nodeOf[(i + a) * (ny + 1) + j + b], s })).filter((k) => k.n >= 0 && k.s > 0);
    const sum = at.reduce((s, k) => s + k.s, 0);
    if (!sum) return;
    for (const k of at) loads[k.n] += (p * k.s) / sum;
    total += p;
  };
  const N = 6; // a column's load over its footprint, 6 × 6 points
  for (const c of cols) {
    // between the lines at its faces: where near columns' lines were made one, spreading it to the lines beyond
    // would flatten the moment under it
    const [ax, bx] = facesOn(xs, c.at.x, c.w), [ay, by] = facesOn(ys, c.at.y, c.d);
    for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) put(ax + ((a + 0.5) / N) * (bx - ax), ay + ((b + 0.5) / N) * (by - ay), c.p / N / N);
  }
  const r = solvePlate({ mesh, t: h, E, nu: 0.2, q: 0, support: () => "free", springs: share.map((a) => a * ks), loads, pushOnly: true });
  if (!r) return null;
  const out: RaftField = { xs, ys, ...gridMoments(xs, ys, triOf, r), w: Float64Array.from(nodeOf, (n) => (n < 0 ? NaN : r.w[n])), qMax: 0, qMin: Infinity, equilibrium: 0, lifted: 0 };
  let push = 0, lifted = 0, all = 0;
  for (let n = 0; n < share.length; n++) {
    const q = Math.max(0, (ks * r.w[n]) / 1000);
    out.qMax = Math.max(out.qMax, q); out.qMin = Math.min(out.qMin, q);
    push += q * share[n]; all += share[n];
    if (r.w[n] <= 0) lifted += share[n];
  }
  out.equilibrium = total > 0 ? push / total : 1;
  out.lifted = lifted / all;
  return out;
}

/**
 * The moment across a section, averaged over a strip of the raft: `dir` the
 * direction of the bars, `s` where along them, `line` the strip's middle and
 * `half` its half width (mm). Only the part of the strip on the raft counts;
 * null when none of it is.
 */
export function stripMoment(f: RaftField, dir: "X" | "Y", s: number, line: number, half: number): number | null {
  const X = dir === "X", along = X ? f.xs : f.ys, across = X ? f.ys : f.xs, rows = f.ys.length - 1;
  const m = (i: number, j: number) => (X ? f.mx[i * rows + j] : f.my[j * (rows + 1) + i]);
  if (s < along[0] - 1 || s > along[along.length - 1] + 1) return null;
  const i = before(along, s), t = (s - along[i]) / (along[i + 1] - along[i]);
  let sum = 0, width = 0;
  for (let j = 0; j + 1 < across.length; j++) {
    const w = Math.min(line + half, across[j + 1]) - Math.max(line - half, across[j]);
    if (w <= 0) continue;
    const a = m(i, j), b = m(i + 1, j);
    if (Number.isNaN(a) && Number.isNaN(b)) continue;
    sum += w * (Number.isNaN(b) ? a : Number.isNaN(a) ? b : a * (1 - t) + b * t);
    width += w;
  }
  return width > 0 ? sum / width : null;
}

/** The moment at a column's face (`side` −1 or 1), averaged over its strip: at the face, or at the grid line taken for it when that is larger. */
export function faceMoment(f: RaftField, dir: "X" | "Y", c: RaftColumn, side: -1 | 1, half: number): number {
  const X = dir === "X", at = X ? c.at.x : c.at.y, size = X ? c.w : c.d, line = X ? c.at.y : c.at.x;
  const on = facesOn(X ? f.xs : f.ys, at, size)[side < 0 ? 0 : 1];
  return Math.max(stripMoment(f, dir, at + (side * size) / 2, line, half) ?? -Infinity, stripMoment(f, dir, on, line, half) ?? -Infinity);
}

export interface RaftMoments {
  /** the soil springs solved with, kN/m³ */
  ks: number[];
  /** every column, each way: the half width of its strip, the moment at its face and how far the bottom tension above a given moment runs */
  under: { id: string; dir: "X" | "Y"; half: number; m: number; reach: (m: number) => { back: number; fore: number } }[];
  /** the largest bottom moment away from the columns, and the largest top moment, kN·m/m, twist included */
  bottomField: number;
  topField: number;
  /** the largest soil pressure ÷ the average */
  peak: number;
  /** the largest part of the raft that lifts, 0 when the whole of it presses the soil */
  lifted: number;
  equilibrium: number;
}

/** The design moments of a raft: the worst of the soils (half the estimated stiffness, it, twice it) at every section. */
export function raftMoments(rects: Rect[], area: number, h: number, E: number, qa: number, cols: RaftColumn[], span: number, soils = [0.5, 1, 2], cell = CELL): RaftMoments | null {
  const ks0 = subgradeModulus(qa), ks = soils.map((s) => s * ks0);
  const fields: RaftField[] = [];
  for (const k of ks) { const f = solveRaft(rects, h, E, k, cols, cell); if (!f) return null; fields.push(f); }
  const total = cols.reduce((s, c) => s + c.p, 0);
  // the spacing round a column each way, from its neighbours; its strip is a quarter of the smaller one each side
  const spacing = (c: RaftColumn, k: "x" | "y") => {
    const o = k === "x" ? "y" : "x";
    const side = (sg: number) => Math.min(...cols.filter((q) => q !== c && sg * (q.at[k] - c.at[k]) > Math.abs(q.at[o] - c.at[o]) && sg * (q.at[k] - c.at[k]) > 100).map((q) => sg * (q.at[k] - c.at[k])));
    const v = [side(-1), side(1)].filter(Number.isFinite);
    return v.length ? v.reduce((s, q) => s + q, 0) / v.length : span;
  };
  const quarter = cols.map((c) => Math.max(0.25 * Math.min(spacing(c, "x"), spacing(c, "y"), 9000), Math.max(c.w, c.d) / 2 + h / 2));
  // two columns near each other across the bars bend the raft between them as one: their strips meet
  const strip = (dir: "X" | "Y") => cols.map((c, i) => {
    const a = dir === "X" ? "y" : "x", o = dir === "X" ? "x" : "y";
    const d = Math.min(...cols.filter((q) => q !== c && Math.abs(q.at[o] - c.at[o]) < quarter[i]).map((q) => Math.abs(q.at[a] - c.at[a])).filter((v) => v > 100));
    return d / 2 > quarter[i] && d / 2 <= 1.6 * quarter[i] ? d / 2 : quarter[i];
  });
  const halves = { X: strip("X"), Y: strip("Y") };
  const worst = (dir: "X" | "Y", s: number, line: number, half: number) => Math.max(...fields.map((f) => stripMoment(f, dir, s, line, half) ?? -Infinity));
  const under: RaftMoments["under"] = [];
  cols.forEach((c, i) => {
    for (const dir of ["X", "Y"] as const) {
      const strips = halves[dir];
      const s = dir === "X" ? c.at.x : c.at.y, line = dir === "X" ? c.at.y : c.at.x, face = (dir === "X" ? c.w : c.d) / 2;
      const m = Math.max(0, ...fields.flatMap((f) => [faceMoment(f, dir, c, -1, strips[i]), faceMoment(f, dir, c, 1, strips[i])]));
      const run = (m0: number, sg: number) => {
        let u = face;
        while (u < 9000 && worst(dir, s + sg * u, line, strips[i]) > m0) u += 150;
        return u;
      };
      under.push({ id: c.id, dir, half: strips[i], m, reach: (m0) => ({ back: run(m0, -1), fore: run(m0, 1) }) });
    }
  });
  // away from the columns: the moments of a strip as wide as a usual column strip, with the twist (Wood–Armer)
  const w = [...quarter].sort((a, b) => a - b)[quarter.length >> 1];
  let bottomField = 0, topField = 0;
  for (const f of fields)
    for (const dir of ["X", "Y"] as const) {
      const strips = halves[dir];
      const X = dir === "X", along = X ? f.xs : f.ys, across = X ? f.ys : f.xs, rows = f.ys.length - 1, na = across.length - 1;
      const side = (i: number, j: number) => (X ? f.mx[i * rows + j] : f.my[j * (rows + 1) + i]);
      const twist = (i: number, j: number) => (i < 0 || i >= along.length - 1 ? NaN : Math.abs(X ? f.mxy[i * rows + j] : f.mxy[j * rows + i]));
      for (let i = 0; i < along.length; i++) {
        const need = Array.from({ length: na }, (_, j) => {
          const v = side(i, j), mid = (across[j] + across[j + 1]) / 2;
          if (Number.isNaN(v)) return null;
          const p = twist(i - 1, j), q = twist(i, j), tw = Number.isNaN(p) ? q : Number.isNaN(q) ? p : (p + q) / 2;
          const near = cols.some((c, k) => Math.abs(mid - (X ? c.at.y : c.at.x)) <= strips[k] && Math.abs(along[i] - (X ? c.at.x : c.at.y)) <= Math.max(0.3 * span, strips[k]));
          return { bot: Math.max(0, v + tw), top: Math.max(0, tw - v), near };
        });
        for (let j = 0; j < na; j++) {
          if (!need[j]) continue;
          const mid = (across[j] + across[j + 1]) / 2;
          let bot = 0, top = 0, wb = 0, wt = 0;
          for (let k = 0; k < na; k++) {
            const n = need[k], g = Math.min(mid + w, across[k + 1]) - Math.max(mid - w, across[k]);
            if (!n || g <= 0) continue;
            top += g * n.top; wt += g;
            if (!n.near) { bot += g * n.bot; wb += g; }
          }
          if (wt) topField = Math.max(topField, top / wt);
          if (wb && !need[j]!.near) bottomField = Math.max(bottomField, bot / wb);
        }
      }
    }
  return {
    ks, under, bottomField, topField,
    peak: Math.max(...fields.map((f) => f.qMax)) / (total / area),
    lifted: Math.max(...fields.map((f) => f.lifted)),
    equilibrium: fields.reduce((e, f) => (Math.abs(f.equilibrium - 1) > Math.abs(e - 1) ? f.equilibrium : e), 1),
  };
}
