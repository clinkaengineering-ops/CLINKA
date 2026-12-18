// Many architects already draw the columns (layer COL / COLUMN / أعمدة). When
// they do, the structural proposal starts from them instead of guessing.
import type { ParsedDrawing, Pt, Segment } from "./types";

export interface ArchColumn {
  at: Pt;
  /** size along X and along Y (mm) */
  w: number;
  h: number;
}

const COLUMN_LAYER = /(^|[-_ .])(col|cols|colm|column|columns|clmn)([-_ .]|$)|عمود|اعمدة|أعمدة/i;
const NOT_COLUMN = /text|txt|tag|dim|hatch|axis|grid|نص/i;

export function columnLayers(d: ParsedDrawing): string[] {
  return d.layers.filter((l) => COLUMN_LAYER.test(l) && !NOT_COLUMN.test(l));
}

/** Groups touching segments and keeps the small rectangles they form. */
export function findArchColumns(d: ParsedDrawing): ArchColumn[] {
  const layers = new Set(columnLayers(d));
  const segs = d.segments.filter((s) => layers.has(s.layer));
  if (segs.length < 8) return [];

  // union-find over segments sharing an endpoint (snap 20 mm)
  const parent = segs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const key = (p: Pt) => `${Math.round(p.x / 20)},${Math.round(p.y / 20)}`;
  const owner = new Map<string, number>();
  segs.forEach((s, i) => {
    for (const p of [s.a, s.b]) {
      const k = key(p);
      const o = owner.get(k);
      if (o === undefined) owner.set(k, i);
      else parent[find(i)] = find(o);
    }
  });
  const groups = new Map<number, Segment[]>();
  segs.forEach((s, i) => {
    const r = find(i);
    const g = groups.get(r) ?? [];
    g.push(s);
    groups.set(r, g);
  });

  const out: ArchColumn[] = [];
  for (const g of groups.values()) {
    if (g.length < 3) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of g) for (const p of [s.a, s.b]) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    const w = x1 - x0, h = y1 - y0;
    if (w < 150 || h < 150 || w > 2500 || h > 2500) continue;
    if (Math.max(w, h) / Math.min(w, h) > 8) continue;
    out.push({ at: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, w: Math.round(w / 10) * 10, h: Math.round(h / 10) * 10 });
  }
  // the same column drawn twice (outline + hatch border) → keep one
  return out.filter((c, i) => !out.some((o, j) => j < i && Math.hypot(o.at.x - c.at.x, o.at.y - c.at.y) < 100));
}
