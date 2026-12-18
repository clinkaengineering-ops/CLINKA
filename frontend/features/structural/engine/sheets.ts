// One DWG often holds every floor (and elevations, details…) as separate
// sheets side by side. Splits the drawing into sheets by the empty gaps between
// them, names each from its title text, and crops the drawing to one sheet.
import type { ParsedDrawing, Pt, Segment } from "./types";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";

export interface Sheet {
  id: number;
  min: Pt;
  max: Pt;
  title: string;
  segments: number;
  /** looks like a floor plan (has walls/doors and a plan-like title) */
  plan: boolean;
}

interface Box {
  lo: Pt;
  hi: Pt;
}

function bbox(boxes: Box[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.lo.x); y0 = Math.min(y0, b.lo.y);
    x1 = Math.max(x1, b.hi.x); y1 = Math.max(y1, b.hi.y);
  }
  return { lo: { x: x0, y: y0 }, hi: { x: x1, y: y1 } };
}

/** Splits boxes at empty bands wider than minGap along one axis. */
function splitAxis(boxes: Box[], axis: "x" | "y", minGap: number): Box[][] {
  const sorted = [...boxes].sort((a, b) => a.lo[axis] - b.lo[axis]);
  const groups: Box[][] = [];
  let cur: Box[] = [];
  let reach = -Infinity;
  for (const b of sorted) {
    if (cur.length && b.lo[axis] - reach > minGap) {
      groups.push(cur);
      cur = [];
    }
    cur.push(b);
    reach = Math.max(reach, b.hi[axis]);
  }
  if (cur.length) groups.push(cur);
  return groups;
}

function cut(boxes: Box[], minGap: number, depth: number, out: Box[][]) {
  if (depth > 8) return void out.push(boxes);
  for (const axis of ["y", "x"] as const) {
    const g = splitAxis(boxes, axis, minGap);
    if (g.length > 1) {
      for (const part of g) cut(part, minGap, depth + 1, out);
      return;
    }
  }
  out.push(boxes);
}

const PLAN_TITLE = /مسقط|دور|بدروم|سطح|تسليح|اساسات|أساسات|قواعد|اعمدة|أعمدة|كمرات|plan|floor|level|basement|roof|foundation/i;
/** a title naming one floor plan */
const ONE_PLAN = /مسقط|plan/i;
/** lines that tie neighbouring plans together without being part of either */
const CONNECTOR_LAYER = /(^|[-_ .])(cen|center|axis|axes|grid|dim|dims|dimension|border|frame)([-_ .]|$)|محاور|ابعاد|أبعاد/i;

/**
 * Two (or more) floor plans drawn side by side are often tied together by long
 * axis and dimension lines, so no empty gap separates them. When a sheet holds
 * more than one plan title, cut it again without those lines; keep the cut only
 * if it puts the titles in different parts. Seen on the dataset: a typical and
 * a ground floor side by side were designed as one 58 m building.
 */
function splitSideBySidePlans(
  d: ParsedDrawing,
  s: Box & { n: number },
  texts: { text: string; at: Pt; height: number }[],
  minSegs: number,
): (Box & { n: number })[] {
  const w = s.hi.x - s.lo.x, h = s.hi.y - s.lo.y;
  const inBox = (p: Pt, b: Box, pad = 0) => p.x >= b.lo.x - pad && p.x <= b.hi.x + pad && p.y >= b.lo.y - pad && p.y <= b.hi.y + pad;
  const titles = texts.filter((t) => t.text.length <= 60 && ONE_PLAN.test(t.text) && inBox(t.at, s, 0.1 * Math.max(w, h)));
  if (titles.length < 2) return [s];
  const longest = 0.35 * Math.max(w, h);
  const boxes: Box[] = d.segments
    .filter((g) => inBox(g.a, s) && inBox(g.b, s) && !CONNECTOR_LAYER.test(g.layer) && Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y) < longest)
    .map((g) => ({ lo: { x: Math.min(g.a.x, g.b.x), y: Math.min(g.a.y, g.b.y) }, hi: { x: Math.max(g.a.x, g.b.x), y: Math.max(g.a.y, g.b.y) } }));
  const parts: Box[][] = [];
  cut(boxes, Math.max(0.02 * Math.max(w, h), 500), 0, parts);
  const big = parts.filter((p) => p.length >= minSegs).map((p) => ({ ...bbox(p), n: p.length }));
  if (big.length < 2) return [s];
  // the titles must land on different parts: each title belongs to the nearest part
  const dist = (p: Pt, b: Box) => Math.hypot(Math.max(b.lo.x - p.x, 0, p.x - b.hi.x), Math.max(b.lo.y - p.y, 0, p.y - b.hi.y));
  const owners = new Set(titles.map((t) => big.reduce((k, b, i) => (dist(t.at, b) < dist(t.at, big[k]) ? i : k), 0)));
  if (owners.size < 2) return [s];
  // grow each part back with every non-connector line nearest to it (long outer
  // walls were left out of the cut but belong to their plan)
  const grown = big.map((b) => ({ lo: { ...b.lo }, hi: { ...b.hi }, n: 0 }));
  const overlaps = (g: Segment, b: Box) =>
    Math.max(g.a.x, g.b.x) >= b.lo.x && Math.min(g.a.x, g.b.x) <= b.hi.x && Math.max(g.a.y, g.b.y) >= b.lo.y && Math.min(g.a.y, g.b.y) <= b.hi.y;
  for (const g of d.segments) {
    if (!inBox(g.a, s) || !inBox(g.b, s) || CONNECTOR_LAYER.test(g.layer)) continue;
    const mid = { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
    const k = big.reduce((best, b, i) => (dist(mid, b) < dist(mid, big[best]) ? i : best), 0);
    // a line reaching into another plan (sheet border, long ties) belongs to neither
    if (big.some((b, i) => i !== k && overlaps(g, b))) continue;
    // and only lines close to the plan grow it (outer walls yes, frames far away no)
    const c = big[k], ex = 0.3 * (c.hi.x - c.lo.x), ey = 0.3 * (c.hi.y - c.lo.y);
    const near = { lo: { x: c.lo.x - ex, y: c.lo.y - ey }, hi: { x: c.hi.x + ex, y: c.hi.y + ey } };
    if (!inBox(g.a, near) || !inBox(g.b, near)) continue;
    const p = grown[k];
    p.lo.x = Math.min(p.lo.x, g.a.x, g.b.x); p.lo.y = Math.min(p.lo.y, g.a.y, g.b.y);
    p.hi.x = Math.max(p.hi.x, g.a.x, g.b.x); p.hi.y = Math.max(p.hi.y, g.a.y, g.b.y);
    p.n++;
  }
  return grown;
}

export function findSheets(d: ParsedDrawing): Sheet[] {
  const boxes: Box[] = d.segments.map((s) => ({
    lo: { x: Math.min(s.a.x, s.b.x), y: Math.min(s.a.y, s.b.y) },
    hi: { x: Math.max(s.a.x, s.b.x), y: Math.max(s.a.y, s.b.y) },
  }));
  if (boxes.length === 0) return [];
  const all = bbox(boxes);
  const span = Math.max(all.hi.x - all.lo.x, all.hi.y - all.lo.y);
  const groups: Box[][] = [];
  cut(boxes, Math.max(span * 0.004, 300), 0, groups);

  const minSegs = Math.max(30, d.segments.length * 0.01);
  const keyCoded = fileUsesKeyCodedArabic(d.texts);
  const texts = d.texts.map((t) => ({ ...t, text: decodeArabic(t.text, keyCoded).trim() })).filter((t) => t.text);

  const kept = groups
    .filter((g) => g.length >= minSegs)
    .map((g) => ({ ...bbox(g), n: g.length }))
    .flatMap((s) => splitSideBySidePlans(d, s, texts, minSegs))
    // top-to-bottom, then left-to-right, like reading the sheets
    .sort((a, b) => b.hi.y - a.hi.y || a.lo.x - b.lo.x);
  const doorish = d.arcs.filter((a) => a.r >= 500 && a.r <= 1500);
  return kept.map((s, id) => {
    const inside = (p: Pt) => p.x >= s.lo.x && p.x <= s.hi.x && p.y >= s.lo.y && p.y <= s.hi.y;
    // just under the sheet where plan titles usually go — and within its width,
    // so two plans side by side never take each other's title
    const padX = 0.1 * (s.hi.x - s.lo.x);
    const inBand = (p: Pt) =>
      p.y >= s.lo.y - Math.max(0.25 * (s.hi.y - s.lo.y), 7000) && p.y <= s.hi.y && p.x >= s.lo.x - padX && p.x <= s.hi.x + padX;
    // Titles are short and big; architects sometimes put the real one beside
    // the sheet and leave a stale copy in the title block, so the biggest wins.
    const title =
      texts
        .filter((t) => (inside(t.at) || inBand(t.at)) && t.text.length <= 60 && PLAN_TITLE.test(t.text))
        .sort((a, b) => b.height - a.height || Number(inside(b.at)) - Number(inside(a.at)))[0]?.text ?? "";
    const doors = doorish.filter((a) => inside(a.c)).length;
    return { id, min: s.lo, max: s.hi, title, segments: s.n, plan: doors >= 2 || /مسقط|plan/i.test(title) };
  });
}

/** The drawing restricted to one sheet. */
export function cropToSheet(d: ParsedDrawing, s: Pick<Sheet, "min" | "max">): ParsedDrawing {
  const tol = 1;
  const inside = (p: Pt) => p.x >= s.min.x - tol && p.x <= s.max.x + tol && p.y >= s.min.y - tol && p.y <= s.max.y + tol;
  const segments = d.segments.filter((g) => inside(g.a) && inside(g.b));
  return {
    ...d,
    segments,
    arcs: d.arcs.filter((a) => inside(a.c)),
    texts: d.texts.filter((t) => inside(t.at)),
    bounds: { min: { ...s.min }, max: { ...s.max } },
  };
}
