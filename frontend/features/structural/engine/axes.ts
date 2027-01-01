// The architect's axes (layer CEN / AXIS / GRID / محاور): when the plan has
// them, the structural grid starts from them, as an engineer would. Seen on
// the dataset: plans with an axis layer the platform ignored, inventing an
// even 5.2 m grid instead.
import { fileUsesKeyCodedArabic } from "./arabicText";
import { bubbleAxes } from "./paperLines";
import type { ParsedDrawing } from "./types";

const AXIS_LAYER = /(^|[-_ .])(cen|center|centre|cl|axis|axes|axe|ax\d*|grid|grids)([-_ .]|$)|محاور|محور/i;
const NOT_AXIS = /text|txt|dim|tag|bubble|نص/i;

export function axisLayers(d: ParsedDrawing): string[] {
  return d.layers.filter((l) => AXIS_LAYER.test(l) && !NOT_AXIS.test(l));
}

/**
 * `names`: what is written in the axes' bubbles — given only for axes known by their bubbles, not by a layer's name.
 * A direction's list is empty when its letters cannot be told: in a file typed with an old Arabic font "X" is an أ.
 */
export interface FoundAxes { x: number[]; y: number[]; names?: { x: string[]; y: string[] } }

/** Positions (mm) of the architect's vertical (x) and horizontal (y) axes, or null. */
export function findAxes(d: ParsedDrawing): FoundAxes | null {
  return axesByLayer(d) ?? axesByBubble(d);
}

/** what is written in an axis' bubble: A, 12, B', أ — never a word or a level */
const AXIS_NAME = /^[A-Z\d]{1,3}['’]?$|^[\u0621-\u064a]{1,2}['’]?$/i;

/** the axes of a plan whose layers do not name them: lines that run into circles in a row, each with a short name in it */
function axesByBubble(d: ParsedDrawing): FoundAxes | null {
  const lines = bubbleAxes(d, d.segments);
  if (!lines.size) return null;
  const labels = d.texts.filter((t) => AXIS_NAME.test(t.text.trim()));
  const circles = d.arcs.filter((a) => Math.abs(a.end - a.start) >= 359 && a.r >= 80 && a.r <= 1500);
  const found = { x: [] as { pos: number; name: string }[], y: [] as { pos: number; name: string }[] };
  const first = [...lines][0];
  for (const s of lines) {
    if (!first) break;
    const dx = Math.abs(s.b.x - s.a.x), dy = Math.abs(s.b.y - s.a.y), len = Math.hypot(dx, dy);
    const axis = dx <= len * 0.01 ? "x" : dy <= len * 0.01 ? "y" : null;
    if (!axis) continue;
    const ring = circles.find((c) => [s.a, s.b].some((p) => Math.abs(Math.hypot(c.c.x - p.x, c.c.y - p.y) - c.r) <= 0.1 * c.r + 5));
    const name = ring && labels.find((t) => Math.abs(t.at.x - ring.c.x) <= 1.1 * ring.r && Math.abs(t.at.y - ring.c.y) <= 1.1 * ring.r)?.text.trim();
    const pos = wholeFrom((s.a[axis] + s.b[axis]) / 2, first.a[axis]);
    if (name && !found[axis].some((o) => Math.abs(o.pos - pos) <= 150)) found[axis].push({ pos, name });
  }
  const x = found.x.sort((p, q) => p.pos - q.pos), y = found.y.sort((p, q) => p.pos - q.pos);
  if (x.length < 2 || y.length < 2) return null;
  const coded = fileUsesKeyCodedArabic(d.texts), said = (l: { name: string }[]) => (coded && l.some((o) => /[A-Z]/i.test(o.name)) ? [] : l.map((o) => o.name));
  return { x: x.map((o) => o.pos), y: y.map((o) => o.pos), names: { x: said(x), y: said(y) } };
}

/**
 * p to the whole millimetre counted from rom, a drawn line of the plan, and not from the drawing's zero: an axis
 * must come out the same distance from its neighbours wherever the plan sits on the sheet (P-328).
 */
const wholeFrom = (p: number, from: number) => from + Math.round(p - from + 1e-7);

function axesByLayer(d: ParsedDrawing): FoundAxes | null {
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
    return out.filter((o) => o.len >= 0.35 * longest).map((o) => wholeFrom(o.pos, sorted[0].pos));
  };
  const x = cluster(vs), y = cluster(hs);
  return x.length >= 2 && y.length >= 2 ? { x, y } : null;
}
