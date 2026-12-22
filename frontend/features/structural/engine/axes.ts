// The architect's axes (layer CEN / AXIS / GRID / محاور): when the plan has
// them, the structural grid starts from them, as an engineer would. Seen on
// the dataset: plans with an axis layer the platform ignored, inventing an
// even 5.2 m grid instead.
import type { ParsedDrawing } from "./types";

const AXIS_LAYER = /(^|[-_ .])(cen|center|centre|cl|axis|axes|axe|ax\d*|grid|grids)([-_ .]|$)|محاور|محور/i;
const NOT_AXIS = /text|txt|dim|tag|bubble|نص/i;

export function axisLayers(d: ParsedDrawing): string[] {
  return d.layers.filter((l) => AXIS_LAYER.test(l) && !NOT_AXIS.test(l));
}

/** Positions (mm) of the architect's vertical (x) and horizontal (y) axes, or null. */
export function findAxes(d: ParsedDrawing): { x: number[]; y: number[] } | null {
  const layers = new Set(axisLayers(d));
  if (!layers.size) return null;
  const segs = d.segments.filter((s) => layers.has(s.layer));
  const vs: { pos: number; len: number }[] = [];
  const hs: { pos: number; len: number }[] = [];
  for (const s of segs) {
    const dx = Math.abs(s.b.x - s.a.x), dy = Math.abs(s.b.y - s.a.y);
    const len = Math.hypot(dx, dy);
    if (len < 3000) continue; // axes run across the plan
    if (dx <= len * 0.01) vs.push({ pos: (s.a.x + s.b.x) / 2, len });
    else if (dy <= len * 0.01) hs.push({ pos: (s.a.y + s.b.y) / 2, len });
  }
  const cluster = (v: { pos: number; len: number }[]) => {
    const sorted = [...v].sort((a, b) => a.pos - b.pos);
    const out: { pos: number; len: number }[] = [];
    for (const p of sorted) {
      const last = out[out.length - 1];
      if (last && p.pos - last.pos <= 150) {
        last.pos = (last.pos * last.len + p.pos * p.len) / (last.len + p.len);
        last.len += p.len;
      } else out.push({ ...p });
    }
    // axes cross most of the plan: drop short stray centre lines (doors, stairs)
    const longest = Math.max(0, ...out.map((o) => o.len));
    return out.filter((o) => o.len >= 0.35 * longest).map((o) => Math.round(o.pos));
  };
  const x = cluster(vs), y = cluster(hs);
  return x.length >= 2 && y.length >= 2 ? { x, y } : null;
}
