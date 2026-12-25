// Columns placed the way an engineer places them on a plan the architect left
// without columns. Compared with five designed projects (benchmark B1–B5), the
// engineers did not lay the columns on axes running through the whole
// building: they put them where walls meet — corners, T and cross junctions —
// and at the ends of walls, the thicker and the more walls meeting the better,
// keeping them a couple of metres apart. The chosen points are then treated as
// if the architect had drawn them, so the grid follows them and long beams get
// an extra column or rest on another beam (the path that matched the engineer
// 93–100 % where the architect drew the columns).
import type { Pt, Wall } from "./types";
import type { ArchColumn } from "./archColumns";
import { cubicleWalls, wallRuns } from "./walls";

interface Node {
  at: Pt;
  /** wall arms leaving the point: +X, −X, +Y, −Y */
  arms: [boolean, boolean, boolean, boolean];
  /** thickest wall at the point, mm */
  t: number;
  /** a wall of the building's outline passes here */
  outline: boolean;
}

export interface AutoColumnOptions {
  /** least distance between two columns, mm */
  minGap?: number;
  /** most distance between two columns along a wall (the beam span), mm */
  maxSpan?: number;
  /** thinner walls are partitions the columns do not follow, mm */
  minWall?: number;
}

/** Where the walls meet or end, with what meets there. */
export function wallNodes(walls: Wall[], minWall = 100): Node[] {
  const cubicle = cubicleWalls(walls);
  const W = walls.filter((w) => !cubicle.has(w) && w.thickness >= minWall && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) >= 400);
  const H = W.filter((w) => w.orientation === "H").map((w) => ({ y: w.a.y, x0: Math.min(w.a.x, w.b.x), x1: Math.max(w.a.x, w.b.x), t: w.thickness }));
  const V = W.filter((w) => w.orientation === "V").map((w) => ({ x: w.a.x, y0: Math.min(w.a.y, w.b.y), y1: Math.max(w.a.y, w.b.y), t: w.thickness }));
  const pts: Pt[] = [];
  for (const h of H) pts.push({ x: h.x0, y: h.y }, { x: h.x1, y: h.y });
  for (const v of V) pts.push({ x: v.x, y: v.y0 }, { x: v.x, y: v.y1 });
  for (const h of H)
    for (const v of V) {
      const tol = Math.max(h.t, v.t);
      if (v.x >= h.x0 - tol && v.x <= h.x1 + tol && h.y >= v.y0 - tol && h.y <= v.y1 + tol) pts.push({ x: v.x, y: h.y });
    }
  // one node per place (within 300 mm)
  const nodes: Pt[] = [];
  for (const p of pts) if (!nodes.some((q) => Math.abs(q.x - p.x) < 300 && Math.abs(q.y - p.y) < 300)) nodes.push(p);
  const minX = Math.min(...W.flatMap((w) => [w.a.x, w.b.x])), maxX = Math.max(...W.flatMap((w) => [w.a.x, w.b.x]));
  const minY = Math.min(...W.flatMap((w) => [w.a.y, w.b.y])), maxY = Math.max(...W.flatMap((w) => [w.a.y, w.b.y]));
  return nodes.map((p) => {
    const tol = 250;
    const arm = (dx: number, dy: number) =>
      dx !== 0
        ? H.some((h) => Math.abs(h.y - p.y) <= Math.max(tol, h.t) && (dx > 0 ? h.x1 >= p.x + 600 && h.x0 <= p.x + tol : h.x0 <= p.x - 600 && h.x1 >= p.x - tol))
        : V.some((v) => Math.abs(v.x - p.x) <= Math.max(tol, v.t) && (dy > 0 ? v.y1 >= p.y + 600 && v.y0 <= p.y + tol : v.y0 <= p.y - 600 && v.y1 >= p.y - tol));
    const near = W.filter((w) => (w.orientation === "H" ? Math.abs(w.a.y - p.y) <= 300 && p.x >= Math.min(w.a.x, w.b.x) - 300 && p.x <= Math.max(w.a.x, w.b.x) + 300 : Math.abs(w.a.x - p.x) <= 300 && p.y >= Math.min(w.a.y, w.b.y) - 300 && p.y <= Math.max(w.a.y, w.b.y) + 300));
    const t = Math.max(0, ...near.map((w) => w.thickness));
    const outline = Math.abs(p.x - minX) < 600 || Math.abs(p.x - maxX) < 600 || Math.abs(p.y - minY) < 600 || Math.abs(p.y - maxY) < 600;
    return { at: p, arms: [arm(1, 0), arm(-1, 0), arm(0, 1), arm(0, -1)], t, outline };
  });
}

/**
 * The architect's columns, completed where they are too few: an architect
 * sometimes draws only the main columns (benchmark U2: 17 for a whole floor,
 * which made 60×240 columns and a 21 cm slab). When there is more than
 * `maxArea` of floor per column, columns where the walls meet are added,
 * away from the architect's.
 */
export function completeArchitectColumns(arch: ArchColumn[], walls: Wall[], o: AutoColumnOptions & { maxArea?: number } = {}): ArchColumn[] {
  if (!walls.length) return arch;
  const xs = walls.flatMap((w) => [w.a.x, w.b.x]), ys = walls.flatMap((w) => [w.a.y, w.b.y]);
  const area = ((Math.max(...xs) - Math.min(...xs)) / 1000) * ((Math.max(...ys) - Math.min(...ys)) / 1000);
  if (area / Math.max(1, arch.length) <= (o.maxArea ?? 30)) return arch;
  // only the holes: a wall-junction column where no column stands within most of a span
  const hole = 0.8 * (o.maxSpan ?? 5000);
  const extra: ArchColumn[] = [];
  for (const c of autoColumns(walls, o)) {
    const all = [...arch, ...extra];
    if (all.some((a) => Math.hypot(a.at.x - c.at.x, a.at.y - c.at.y) < hole)) continue;
    extra.push(c);
  }
  return [...arch, ...extra];
}

const SERVED = 7500; // mm: a wall this near a drawn column is in the part of the building the columns were drawn for

/**
 * Are the drawn columns those of a part only? A real villa: four columns drawn in the annex, none in the
 * house — taken for the whole building's, they gave four 10.8 m beams and 94 % of the floor under no slab.
 * So: most of the walls are far from every drawn column, AND the walls call for at least twice as many
 * columns as were drawn. One of the two alone is not enough: beside a full column grid, a fence or a sheet's
 * frame read as walls leaves most of the walls far too, but calls for few columns.
 */
export function columnsOfPartOnly(arch: ArchColumn[], walls: Wall[], o: AutoColumnOptions = {}): boolean {
  if (!arch.length) return false;
  const cubicle = cubicleWalls(walls);
  let total = 0, served = 0;
  for (const w of walls) {
    if (cubicle.has(w)) continue;
    const length = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), n = Math.max(1, Math.round(length / 500));
    for (let k = 0; k < n; k++) {
      const s = (k + 0.5) / n, x = w.a.x + (w.b.x - w.a.x) * s, y = w.a.y + (w.b.y - w.a.y) * s;
      total += length / n;
      if (arch.some((c) => Math.hypot(c.at.x - x, c.at.y - y) <= SERVED)) served += length / n;
    }
  }
  if (total === 0 || served >= 0.5 * total) return false;
  return completeArchitectColumns(arch, walls, o).length >= 3 * arch.length;
}
/**
 * The columns: corners and junctions first (more walls meeting, thicker
 * walls, the outline), then the ends of walls, each at least `minGap` from
 * the others. Sized 250 × 500 along the longer wall through the point (the
 * design then sizes them).
 */
export function autoColumns(walls: Wall[], o: AutoColumnOptions = {}): ArchColumn[] {
  const minGap = o.minGap ?? 2200;
  const nodes = wallNodes(walls, o.minWall ?? 100);
  const score = (n: Node) => {
    const armsN = n.arms.filter(Boolean).length;
    const corner = (n.arms[0] || n.arms[1]) && (n.arms[2] || n.arms[3]); // walls both ways
    return (corner ? 10 : 0) + armsN * 3 + (n.outline ? 4 : 0) + n.t / 100;
  };
  const ranked = nodes.filter((n) => n.arms.some(Boolean)).sort((a, b) => score(b) - score(a));
  const chosen: { at: Pt; alongX: boolean }[] = [];
  for (const n of ranked) {
    if (chosen.some((c) => Math.hypot(c.at.x - n.at.x, c.at.y - n.at.y) < minGap)) continue;
    chosen.push({ at: n.at, alongX: (n.arms[0] || n.arms[1]) && !(n.arms[2] || n.arms[3]) });
  }
  // No beam longer than the span: along every wall, where two neighbouring
  // columns (or a column and the wall's end) are further apart than the span,
  // columns go in between, evenly (a long façade with no wall meeting it).
  const maxSpan = o.maxSpan ?? 5000;
  const W = walls.filter((w) => w.thickness >= (o.minWall ?? 100) && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) > maxSpan);
  for (const w of W) {
    const alongX = w.orientation === "H";
    const lo = alongX ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y);
    const hi = alongX ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y);
    const line = alongX ? w.a.y : w.a.x;
    const on = (p: Pt) => Math.abs((alongX ? p.y : p.x) - line) <= Math.max(400, w.thickness) && (alongX ? p.x : p.y) >= lo - 400 && (alongX ? p.x : p.y) <= hi + 400;
    const stops = [lo, hi, ...chosen.filter((c) => on(c.at)).map((c) => (alongX ? c.at.x : c.at.y))].sort((a, b) => a - b);
    for (let k = 0; k + 1 < stops.length; k++) {
      const gap = stops[k + 1] - stops[k];
      if (gap <= maxSpan * 1.05) continue;
      const n = Math.ceil(gap / maxSpan);
      for (let s = 1; s < n; s++) {
        const v = stops[k] + (gap * s) / n;
        const at = alongX ? { x: v, y: line } : { x: line, y: v };
        if (!chosen.some((c) => Math.hypot(c.at.x - at.x, c.at.y - at.y) < minGap * 0.6)) chosen.push({ at, alongX });
      }
    }
  }
  return chosen.map((c) => ({ at: c.at, w: c.alongX ? 500 : 250, h: c.alongX ? 250 : 500 }));
}

/**
 * Columns on axes, the way the engineers of the benchmark projects lay them:
 * lines are picked first — one through every long run of collinear walls, the
 * heavier (more wall along it) the better, 2.5 m to `maxSpan` apart, the outer
 * façades always — and the columns go where an X line crosses a Y line inside a
 * wall. Gaps longer than the span along a wall line get the line between.
 */
export function axisColumns(walls0: Wall[], o: AutoColumnOptions = {}): ArchColumn[] {
  const minWall = o.minWall ?? 100;
  const maxSpan = o.maxSpan ?? 5000;
  const minGap = o.minGap ?? 2500;
  const raw = walls0.filter((w) => w.thickness >= minWall && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) >= 300);
  if (raw.length < 4) return [];
  const runs = wallRuns(raw, 3500);
  const pick = (o2: "H" | "V") => {
    const pos = (w: Wall) => (o2 === "H" ? w.a.y : w.a.x);
    const len = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    // candidate lines: wall runs clustered within 300 mm, weighted by length
    const cands: { at: number; weight: number }[] = [];
    for (const w of runs.filter((r) => r.orientation === o2).sort((p, q) => len(q) - len(p))) {
      const c = cands.find((k) => Math.abs(k.at - pos(w)) < 300);
      if (c) c.weight += len(w);
      else cands.push({ at: pos(w), weight: len(w) });
    }
    if (!cands.length) return [];
    // the heaviest lines first. The outermost wall lines are not forced: a light
    // one (a balcony parapet, a façade of windows) is left to a cantilever
    const chosen: number[] = [];
    const minWeight = 2500;
    for (const k of [...cands].sort((p, q) => q.weight - p.weight)) {
      if (k.weight < minWeight) break;
      if (chosen.every((x) => Math.abs(x - k.at) >= minGap)) chosen.push(k.at);
    }
    if (!chosen.length) return [];
    // …but no cantilever longer than 2 m: the outermost line beyond it is taken
    const edge = 2000;
    for (const side of [-1, 1]) {
      const end = side < 0 ? Math.min(...chosen) : Math.max(...chosen);
      const beyond = cands.filter((k) => side * (k.at - end) > edge).sort((p, q) => side * (q.at - p.at))[0];
      if (beyond) chosen.push(beyond.at);
    }
    chosen.sort((a, b) => a - b);
    // no bay wider than the span: the heaviest line inside, else the middle
    for (let i = 0; i + 1 < chosen.length; i++) {
      const gap = chosen[i + 1] - chosen[i];
      if (gap <= maxSpan * 1.05) continue;
      const inside = cands.filter((k) => k.at > chosen[i] + 1500 && k.at < chosen[i + 1] - 1500).sort((p, q) => q.weight - p.weight)[0];
      chosen.splice(i + 1, 0, inside ? inside.at : chosen[i] + gap / Math.ceil(gap / maxSpan));
      i--;
    }
    return chosen;
  };
  const X = pick("V"), Y = pick("H");
  const tol = 250;
  const inWall = (p: Pt) =>
    raw.find((w) => {
      const along = w.orientation === "H" ? p.x : p.y, across = w.orientation === "H" ? p.y : p.x;
      const line = w.orientation === "H" ? w.a.y : w.a.x;
      const a = w.orientation === "H" ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y), b = w.orientation === "H" ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y);
      return Math.abs(across - line) <= w.thickness / 2 + tol && along >= a - tol && along <= b + tol;
    });
  const out: ArchColumn[] = [];
  for (const x of X)
    for (const y of Y) {
      const w = inWall({ x, y });
      if (!w) continue;
      const alongX = w.orientation === "H";
      out.push({ at: { x, y }, w: alongX ? 500 : 250, h: alongX ? 250 : 500 });
    }
  return out;
}