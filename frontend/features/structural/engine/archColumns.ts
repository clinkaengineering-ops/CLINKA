// Many architects already draw the columns (layer COL / COLUMN / أعمدة). When
// they do, the structural proposal starts from them instead of guessing.
import type { ParsedDrawing, Pt, Segment } from "./types";

export interface ArchColumn {
  at: Pt;
  /** size along X and along Y (mm) */
  w: number;
  h: number;
  /** circular column, diameter = w */
  round?: boolean;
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
    // a big square on the column layer is an elevator shaft or light well, not a column
    if (w > 1200 && h > 1200) continue;
    out.push({ at: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, w: Math.round(w / 10) * 10, h: Math.round(h / 10) * 10 });
  }
  // round columns: circles on the column layer (Ø 25–100 cm)
  for (const a of d.arcs) {
    if (!layers.has(a.layer)) continue;
    let sw = (a.end - a.start) % 360;
    if (sw <= 0) sw += 360;
    if (sw < 300 || a.r < 125 || a.r > 500) continue;
    const dia = Math.round((2 * a.r) / 50) * 50;
    out.push({ at: { ...a.c }, w: dia, h: dia, round: true });
  }
  // the same column drawn twice (outline + hatch border) → keep one
  return out.filter((c, i) => !out.some((o, j) => j < i && Math.hypot(o.at.x - c.at.x, o.at.y - c.at.y) < 100));
}

/** Big squares on the column layer: elevator shafts / light wells (openings in the slab). */
export function findShafts(d: ParsedDrawing): { at: Pt; w: number; h: number }[] {
  const layers = new Set(columnLayers(d));
  const segs = d.segments.filter((s) => layers.has(s.layer));
  const out: { at: Pt; w: number; h: number }[] = [];
  const done = new Set<number>();
  segs.forEach((s, i) => {
    if (done.has(i)) return;
    // gather segments of a closed loop by bounding boxes touching this one
    const box = { x0: Math.min(s.a.x, s.b.x), y0: Math.min(s.a.y, s.b.y), x1: Math.max(s.a.x, s.b.x), y1: Math.max(s.a.y, s.b.y) };
    let grew = true;
    while (grew) {
      grew = false;
      segs.forEach((o, k) => {
        if (done.has(k)) return;
        const near = [o.a, o.b].some((p) => p.x >= box.x0 - 20 && p.x <= box.x1 + 20 && p.y >= box.y0 - 20 && p.y <= box.y1 + 20);
        if (!near) return;
        done.add(k);
        box.x0 = Math.min(box.x0, o.a.x, o.b.x); box.y0 = Math.min(box.y0, o.a.y, o.b.y);
        box.x1 = Math.max(box.x1, o.a.x, o.b.x); box.y1 = Math.max(box.y1, o.a.y, o.b.y);
        grew = true;
      });
    }
    const w = box.x1 - box.x0, h = box.y1 - box.y0;
    if (w > 1200 && h > 1200 && w < 6000 && h < 6000) out.push({ at: { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, w, h });
  });
  return out;
}
