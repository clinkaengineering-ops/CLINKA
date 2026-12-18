// One DWG often holds every floor (and elevations, details…) as separate
// sheets side by side. Splits the drawing into sheets by the empty gaps between
// them, names each from its title text, and crops the drawing to one sheet.
import type { ParsedDrawing, Pt } from "./types";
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
  const kept = groups
    .filter((g) => g.length >= minSegs)
    .map((g) => ({ ...bbox(g), n: g.length }))
    // top-to-bottom, then left-to-right, like reading the sheets
    .sort((a, b) => b.hi.y - a.hi.y || a.lo.x - b.lo.x);

  const keyCoded = fileUsesKeyCodedArabic(d.texts);
  const texts = d.texts.map((t) => ({ ...t, text: decodeArabic(t.text, keyCoded).trim() })).filter((t) => t.text);
  const doorish = d.arcs.filter((a) => a.r >= 500 && a.r <= 1500);
  return kept.map((s, id) => {
    const inside = (p: Pt) => p.x >= s.lo.x && p.x <= s.hi.x && p.y >= s.lo.y && p.y <= s.hi.y;
    // beside the sheet, or just under it where plan titles usually go
    const inBand = (p: Pt) => p.y >= s.lo.y - 0.15 * (s.hi.y - s.lo.y) && p.y <= s.hi.y;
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
