// One DWG often holds every floor (and elevations, details…) as separate
// sheets side by side. Splits the drawing into sheets by the empty gaps between
// them, names each from its title text, and crops the drawing to one sheet.
import { levelAngle, rotateDrawing } from "./level";
import { symbolAt } from "./symbols";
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
  /** drawn by the engineer on the sheets step (the platform had split the file wrongly), not found by the platform */
  manual?: boolean;
}

interface Box {
  lo: Pt;
  hi: Pt;
  /** layer of the line the box came from */
  layer?: string;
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

/**
 * Sheet frames: rectangles of long lines (top and bottom with the same ends,
 * and sides at both ends) at least 15 m wide. The outermost ones that do not
 * overlap split the group: every line goes to the frame holding its middle.
 */
function splitByFrames(g: Box[], gs: number): Box[][] {
  const minW = Math.max(15_000, 0.05 * gs);
  const tol = 500;
  const flatH = g.filter((q) => q.hi.y - q.lo.y < 1 && q.hi.x - q.lo.x >= minW);
  const flatV = g.filter((q) => q.hi.x - q.lo.x < 1 && q.hi.y - q.lo.y >= 0.5 * minW);
  const frames: Box[] = [];
  for (let i = 0; i < flatH.length; i++)
    for (let j = i + 1; j < flatH.length; j++) {
      const a = flatH[i], c = flatH[j];
      if (Math.abs(a.lo.x - c.lo.x) > tol || Math.abs(a.hi.x - c.hi.x) > tol) continue;
      const y0 = Math.min(a.lo.y, c.lo.y), y1 = Math.max(a.lo.y, c.lo.y), x0 = Math.min(a.lo.x, c.lo.x), x1 = Math.max(a.hi.x, c.hi.x);
      if (y1 - y0 < 0.3 * (x1 - x0)) continue;
      const side = (x: number) => flatV.some((v) => Math.abs(v.lo.x - x) <= tol && v.lo.y <= y0 + tol && v.hi.y >= y1 - tol);
      if (side(x0) && side(x1)) frames.push({ lo: { x: x0, y: y0 }, hi: { x: x1, y: y1 } });
    }
  const within = (p: Box, q: Box, pad = 0) => p.lo.x >= q.lo.x - pad && p.hi.x <= q.hi.x + pad && p.lo.y >= q.lo.y - pad && p.hi.y <= q.hi.y + pad;
  const outer = frames.filter((f, i) => !frames.some((o, k) => k !== i && within(f, o, tol) && !(within(o, f, tol) && k > i)));
  const apart = outer.filter((f, i) => outer.every((o, k) => k === i || f.hi.x <= o.lo.x + tol || o.hi.x <= f.lo.x + tol || f.hi.y <= o.lo.y + tol || o.hi.y <= f.lo.y + tol));
  if (apart.length < 2) return [g];
  // a line belongs to the frame it lies in whole; lines running across frames
  // (an axis through every sheet) belong to none
  const parts: Box[][] = apart.map(() => []);
  for (const q of g) {
    const k = apart.findIndex((f) => within(q, f, tol));
    if (k >= 0) parts[k].push(q);
  }
  return parts;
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

// "دور" as a word (الدور، للدور، دور): "دورات المياه" and "دورة مياه" are rooms, not floors
const PLAN_TITLE = /مسقط|(?<![\u0600-\u06FF])(?:ال|لل|بال)?دور(?![\u0600-\u06FF])|بدروم|سطح|تسليح|اساسات|أساسات|قواعد|اعمدة|أعمدة|كمرات|plan|floor|level|basement|roof|foundation/i;
/** a title naming one floor plan */
const ONE_PLAN = /مسقط|plan/i;
/** a floor's name standing alone under its plan, as many offices title it: "أرضي", "متكرر", "الأول" */
const FLOOR_NAME = /^(?:ال)?(?:[أا]رض[يى]|متكرر|نموذج[يى]|[أا]ول|ثان[يى]|ثالث|رابع|خامس|بدروم|ميزانين)$|^(?:ground|typical|first|second|third|mezzanine|basement)$/i;
/** a floor's name is a title only when written larger than the drawing's ordinary texts: "أرضي" is a note's word too */
const titleHeight = (texts: { height: number }[]) => {
  const h = texts.map((t) => t.height).sort((a, b) => a - b);
  return 2 * (h[h.length >> 1] ?? 0);
};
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
  const large = titleHeight(texts);
  const titles = texts.filter((t) => t.text.length <= 60 && (ONE_PLAN.test(t.text) || (FLOOR_NAME.test(t.text) && t.height >= large)) && inBox(t.at, s, 0.1 * Math.max(w, h)));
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
  // a sheet's title block repeats its title ("المسقط الأفقي للدور المتكرر"): small beside the plan, it is no second plan
  const area = (b: Box) => (b.hi.x - b.lo.x) * (b.hi.y - b.lo.y), most = Math.max(...big.map(area));
  // the two copies are often typed differently ("الأفقي", "لأفقي"): alefs, lams and spacing are not compared
  const plainTitle = (t: string) => t.replace(/ى/g, "ي").replace(/[اأإآل]|[^\u0621-\u064Aa-z0-9]/gi, "").toLowerCase();
  const share = new Set(titles.map((t) => plainTitle(t.text))).size < 2 ? LIKE_SIZE : PLAN_SHARE;
  const block = (b: Box) => Math.max(b.hi.x - b.lo.x, b.hi.y - b.lo.y) < TITLE_BLOCK && area(b) < share * most;
  if ([...owners].filter((k) => !block(big[k])).length < 2 && !samePlanTwice(d, big)) return [s];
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

// Two plans side by side with only one titled (project 11) are NOT split by
// the gap alone: inside one building the stair core leaves empty bands as
// wide as the gap between two plans (2 m on the dataset), so a cut by walls
// halves real buildings. They are split when the same walls stand in both,
// moved by one distance; otherwise the engineer is asked (`plansApart`).

/** a line long enough to be a wall's face, on a layer that is not axes, dimensions or a border */
const wallish = (g: Segment) => !CONNECTOR_LAYER.test(g.layer) && Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y) >= 500;
/** a part this much smaller than the largest one is a title block or a detail, not another plan */
const PLAN_SHARE = 0.15;
/** and no title block is larger than this on the drawing (mm): 10 cm of paper at 1:100 */
const TITLE_BLOCK = 10_000;
/** floors of one building are of like size: only then is the engineer asked about parts nothing names */
const LIKE_SIZE = 0.4;
/** plans of different floors stand at least this far apart (mm); like units closer than that may be one building */
const PLANS_GAP = 2000;
/** this share of the smaller plan's lines found again in the other one, moved by one distance */
const SAME_SHARE = 0.4;

/** as large as a floor and with doors in it: an elevation, a detail or a schedule has none */
function asFloor(d: ParsedDrawing, p: Box): boolean {
  return Math.min(p.hi.x - p.lo.x, p.hi.y - p.lo.y) >= 6000
    && d.arcs.filter((a) => a.r >= 500 && a.r <= 1500 && a.c.x >= p.lo.x && a.c.x <= p.hi.x && a.c.y >= p.lo.y && a.c.y <= p.hi.y).length >= 2;
}

/**
 * Do two parts stand apart: an empty band of PLANS_GAP between them that no wall runs across? The parts were cut
 * without the drawing's long lines, so the outer walls are looked for here: they narrow the band, or tie the two into
 * one building.
 */
function standApart(d: ParsedDrawing, a: Box, b: Box): boolean {
  const side = a.hi.x < b.lo.x || b.hi.x < a.lo.x;
  const [p, q] = (side ? a.lo.x < b.lo.x : a.lo.y < b.lo.y) ? [a, b] : [b, a];
  const from = side ? p.hi.x : p.hi.y, to = side ? q.lo.x : q.lo.y;
  const lo = side ? Math.max(p.lo.y, q.lo.y) : Math.max(p.lo.x, q.lo.x), hi = side ? Math.min(p.hi.y, q.hi.y) : Math.min(p.hi.x, q.hi.x);
  const edge = Math.max(300, 0.1 * (hi - lo));
  // what stands in the band, as stretches across it
  const across = d.segments.filter(wallish).flatMap((g) => {
    const [u1, u2, v1, v2] = side ? [g.a.x, g.b.x, g.a.y, g.b.y] : [g.a.y, g.b.y, g.a.x, g.b.x];
    // a border far above or below both plans is not theirs
    if (Math.max(v1, v2) < lo - edge || Math.min(v1, v2) > hi + edge) return [];
    const s = Math.max(from, Math.min(u1, u2)), e = Math.min(to, Math.max(u1, u2));
    return e >= s ? [[s, e]] : [];
  }).sort((x, y) => x[0] - y[0]);
  let at = from, widest = 0;
  for (const [s, e] of across) { widest = Math.max(widest, s - at); at = Math.max(at, e); }
  return Math.max(widest, to - at) >= PLANS_GAP;
}

/** Two parts of one sheet that are the same plan drawn twice (ground and typical): the walls of one stand in the other, all moved by one distance. */
function samePlanTwice(d: ParsedDrawing, parts: Box[]): boolean {
  const inside = (g: Segment, b: Box) => [g.a, g.b].every((p) => p.x >= b.lo.x - 1 && p.x <= b.hi.x + 1 && p.y >= b.lo.y - 1 && p.y <= b.hi.y + 1);
  const lines = parts.map((b) => d.segments.filter((g) => wallish(g) && inside(g, b)).map((g) => {
    const fwd = g.a.x < g.b.x - 1 || (Math.abs(g.a.x - g.b.x) <= 1 && g.a.y < g.b.y), [p, q] = fwd ? [g.a, g.b] : [g.b, g.a];
    return { p, dx: q.x - p.x, dy: q.y - p.y, len: Math.hypot(q.x - p.x, q.y - p.y) };
  }));
  return parts.some((a, i) => parts.some((b, k) => {
    if (k <= i || !asFloor(d, a) || !asFloor(d, b) || !standApart(d, a, b)) return false;
    const [A, B] = [lines[i], lines[k]], sum = (l: typeof A) => l.reduce((n, g) => n + g.len, 0), least = Math.min(sum(A), sum(B));
    if (A.length < 12 || B.length < 12) return false;
    const by = new Map<string, typeof B>();
    for (const g of B) { const key = `${Math.round(g.dx / 20)}|${Math.round(g.dy / 20)}`; by.set(key, [...(by.get(key) ?? []), g]); }
    const votes = new Map<string, number>();
    for (const g of A) {
      const seen = new Set<string>();
      for (const m of by.get(`${Math.round(g.dx / 20)}|${Math.round(g.dy / 20)}`) ?? []) {
        const key = `${Math.round((m.p.x - g.p.x) / 50)}|${Math.round((m.p.y - g.p.y) / 50)}`;
        if (!seen.has(key)) { seen.add(key); votes.set(key, (votes.get(key) ?? 0) + g.len); }
      }
    }
    return Math.max(0, ...votes.values()) >= SAME_SHARE * least;
  }));
}

/**
 * The parts of ONE sheet that may be plans of their own: each as large as a floor and with doors in it, an empty band
 * between them and no wall running across it. Nothing says they are two plans (no titles, not the same walls), so the
 * sheet is not split: the engineer is asked. Empty when there is nothing to ask.
 */
export function plansApart(d: ParsedDrawing): Box[] {
  const b = d.bounds, size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y), parts: Box[][] = [];
  cut(d.segments.filter((g) => !CONNECTOR_LAYER.test(g.layer) && Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y) < 0.35 * size)
    .map((g) => ({ lo: { x: Math.min(g.a.x, g.b.x), y: Math.min(g.a.y, g.b.y) }, hi: { x: Math.max(g.a.x, g.b.x), y: Math.max(g.a.y, g.b.y) } })),
  Math.max(0.02 * size, PLANS_GAP), 0, parts);
  const area = (p: Box) => (p.hi.x - p.lo.x) * (p.hi.y - p.lo.y);
  const like = parts.map(bbox).filter((p) => asFloor(d, p)), most = Math.max(0, ...like.map(area));
  const floors = like.filter((p) => area(p) >= LIKE_SIZE * most);
  return floors.length >= 2 && floors.every((p, i) => floors.every((q, k) => k <= i || standApart(d, p, q))) ? floors : [];
}

export function findSheets(d: ParsedDrawing): Sheet[] {
  const boxes: Box[] = d.segments.map((s) => ({
    lo: { x: Math.min(s.a.x, s.b.x), y: Math.min(s.a.y, s.b.y) },
    hi: { x: Math.max(s.a.x, s.b.x), y: Math.max(s.a.y, s.b.y) },
    layer: s.layer,
  }));
  if (boxes.length === 0) return [];
  // a polyline's curved sides are part of the drawing as its straight ones are
  for (const a of d.arcs) if (a.side) {
    const [p, q] = [a.start, a.end].map((g) => ({ x: a.c.x + a.r * Math.cos((g * Math.PI) / 180), y: a.c.y + a.r * Math.sin((g * Math.PI) / 180) }));
    boxes.push({ lo: { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, hi: { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) }, layer: a.layer });
  }
  const all = bbox(boxes);
  const span = Math.max(all.hi.x - all.lo.x, all.hi.y - all.lo.y);
  const groups: Box[][] = [];
  cut(boxes, Math.max(span * 0.004, 300), 0, groups);

  const minSegs = Math.max(30, boxes.length * 0.01);
  const keyCoded = fileUsesKeyCodedArabic(d.texts);
  const texts = d.texts.map((t) => ({ ...t, text: decodeArabic(t.text, keyCoded).trim() })).filter((t) => t.text);
  const large = titleHeight(texts);

  // A file whose drawings are scattered far apart (a Saudi office file spans
  // 3 km of model space) sets the gap so wide that framed sheets 8 m apart stay
  // together. Each group is cut again with a gap from its own size — at least
  // 3 m, wider than the empty bands a stair core leaves inside one building.
  // Only groups wider than any one building (100 m) are re-cut: on 414 drawings a
  // re-cut of every group split single buildings (a mosque into its toilets).
  // A part counts as a sheet by its share of the FILE's lines, or — a plain plan of 800 lines beside elevations full of
  // trees (V28, V25, M04: two to six plans designed as one) — by its share of its group, when it is as large as a
  // floor and carries a plan title of its own: a detached block without one stays with its building.
  const least = (g: Box[]) => Math.min(minSegs, Math.max(150, 0.02 * g.length));
  const isSheet = (p: Box[], g: Box[]) => {
    if (p.length >= minSegs) return true;
    if (p.length < least(g)) return false;
    const b = bbox(p), w = b.hi.x - b.lo.x, h = b.hi.y - b.lo.y;
    return Math.min(w, h) >= 6000 && texts.some((t) => t.text.length <= 60 && ONE_PLAN.test(t.text) && t.at.x >= b.lo.x && t.at.x <= b.hi.x && t.at.y >= b.lo.y - 0.25 * h && t.at.y <= b.hi.y);
  };
  const refine = (g: Box[], depth: number): Box[][] => {
    if (depth > 6 || g.length < 2 * least(g)) return [g];
    const b = bbox(g);
    const gs = Math.max(b.hi.x - b.lo.x, b.hi.y - b.lo.y);
    if (gs < 100_000) return [g];
    // framed sheets in a row closer than any safe gap (V13: five A1 frames 2 m
    // apart, 271 m in all): split by the frames themselves
    const framed = splitByFrames(g, gs).filter((p) => isSheet(p, g));
    if (framed.length >= 2) return framed.flatMap((p) => refine(p, depth + 1)); // a frame round several sheets is cut again
    const parts: Box[][] = [];
    // a stray line longer than half the group ties drawings that are apart
    // (B03: one 162 m line on the DOOR layer down the edge of the file)
    // and axis / dimension / border lines tie plans drawn side by side (Saudi
    // villas: ground, first and roof in one 267 m row) without being part of any
    const short = g.filter((q) => Math.max(q.hi.x - q.lo.x, q.hi.y - q.lo.y) < 0.5 * gs && !CONNECTOR_LAYER.test(q.layer ?? ""));
    cut(short, Math.max(gs * 0.02, 3000), 0, parts);
    const big = parts.filter((p) => isSheet(p, g));
    // one part with nearly all the lines and small ones far from it (V15, V25: the far ones made the gap 20 m wide, and
    // the plans inside stayed together): cut inside it, and keep the far ones large enough to be a sheet
    if (big.length === 1 && big[0].length < g.length) {
      const inner = refine(big[0], depth + 1);
      if (inner.length >= 2) return [...inner, ...parts.filter((p) => p !== big[0] && p.length >= least(g))];
    }
    if (big.length < 2) return [g];
    return big.flatMap((p) => refine(p, depth + 1));
  };
  const kept = groups
    .filter((g) => g.length >= minSegs)
    .flatMap((g) => refine(g, 0))
    .map((g) => ({ ...bbox(g), n: g.length }))
    .flatMap((s) => splitSideBySidePlans(d, s, texts, minSegs))
    // top-to-bottom, then left-to-right, like reading the sheets
    .sort((a, b) => b.hi.y - a.hi.y || a.lo.x - b.lo.x);
  const doorish = d.arcs.filter((a) => a.r >= 500 && a.r <= 1500);
  // a building's overall dimension beside its plan, its digits plotted as dozens of strokes: a line, not a sheet
  const strip = (s: { lo: Pt; hi: Pt }) => { const w = s.hi.x - s.lo.x, h = s.hi.y - s.lo.y; return Math.min(w, h) < 1200 && Math.max(w, h) > 10 * Math.min(w, h); };
  const sheets = kept.some((s) => !strip(s)) ? kept.filter((s) => !strip(s)) : kept;
  return sheets.map((s, id) => {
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
        // a line that adds floors up ("أرضي + دور علوي + دور متكرر") is the title block's description of the
        // BUILDING, the same on every sheet: never the sheet's own title
        .filter((t) => (inside(t.at) || inBand(t.at)) && t.text.length <= 60 && (PLAN_TITLE.test(t.text) || (FLOOR_NAME.test(t.text) && t.height >= large)) && !t.text.includes("+"))
        .sort((a, b) => b.height - a.height || Number(inside(b.at)) - Number(inside(a.at)))[0]?.text ?? "";
    const doors = doorish.filter((a) => inside(a.c)).length;
    return { id, min: s.lo, max: s.hi, title, segments: s.n, plan: doors >= 2 || /مسقط|plan/i.test(title) };
  });
}

const NOT_CONTENT = /cen|center|centre|axis|axes|grid|dim|text|txt|hatch|محور|ابعاد|أبعاد|نص/i;

/** what a sheet's own title says it is: a floor plan, an elevation or a section */
const ANY_SHEET_TITLE = /واجه|قطاع|elevation|facade|façade|section/i;

/**
 * A sheet the engineer drew a rectangle round, when the platform had split the file wrongly. Its title is the
 * biggest short text INSIDE the rectangle that names a plan, an elevation or a section — the engineer bounded the
 * sheet, so nothing outside it is looked at, and an elevation's title counts (the platform's own sheets take plan
 * titles only). The platform then says what the sheet is as for any other, and the engineer corrects it.
 */
export function sheetOfArea(d: ParsedDrawing, area: { min: Pt; max: Pt }, id: number): Sheet {
  const inside = (p: Pt) => p.x >= area.min.x && p.x <= area.max.x && p.y >= area.min.y && p.y <= area.max.y;
  const keyCoded = fileUsesKeyCodedArabic(d.texts);
  const title =
    d.texts
      .filter((t) => inside(t.at))
      .map((t) => ({ ...t, text: decodeArabic(t.text, keyCoded).trim() }))
      .filter((t) => t.text && t.text.length <= 60 && !t.text.includes("+") && (PLAN_TITLE.test(t.text) || ANY_SHEET_TITLE.test(t.text)))
      .sort((a, b) => b.height - a.height)[0]?.text ?? "";
  const doors = d.arcs.filter((a) => a.r >= 500 && a.r <= 1500 && inside(a.c)).length;
  return {
    id, min: area.min, max: area.max, title, manual: true,
    segments: d.segments.filter((g) => inside({ x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 })).length,
    plan: doors >= 2 || /مسقط|plan/i.test(title),
  };
}

/**
 * The border architects draw around a sheet (often a double line, sometimes on
 * a layer called "WALL") is not a wall: read as one, it makes the whole sheet
 * look like the building. Long lines hugging the sheet's edges are a frame when
 * there is a clear empty margin between them and the drawing inside on at least
 * three sides; an outer wall at the edge of a frameless file has rooms right
 * behind it, so it is kept.
 */
export function dropSheetFrame(segments: Segment[], s: Pick<Sheet, "min" | "max">): Segment[] {
  const W = s.max.x - s.min.x, H = s.max.y - s.min.y;
  if (W <= 0 || H <= 0) return segments;
  const tol = Math.max(0.03 * Math.max(W, H), 500);
  const MARGIN = 1000;
  const side = (g: Segment): "L" | "R" | "B" | "T" | null => {
    const horiz = Math.abs(g.a.y - g.b.y) < 1e-6 * Math.max(W, H) + 1;
    const vert = Math.abs(g.a.x - g.b.x) < 1e-6 * Math.max(W, H) + 1;
    if (horiz && Math.abs(g.b.x - g.a.x) >= 0.4 * W) {
      if (g.a.y <= s.min.y + tol) return "B";
      if (g.a.y >= s.max.y - tol) return "T";
    }
    if (vert && Math.abs(g.b.y - g.a.y) >= 0.4 * H) {
      if (g.a.x <= s.min.x + tol) return "L";
      if (g.a.x >= s.max.x - tol) return "R";
    }
    return null;
  };
  const frame = new Map<Segment, "L" | "R" | "B" | "T">();
  for (const g of segments) {
    const k = side(g);
    if (k) frame.set(g, k);
  }
  if (frame.size === 0) return segments;
  // the drawing inside: everything else except axes, dimensions, text and hatching
  // (where most of it sits: a stray property line or a note must not hide the margin)
  const xs: number[] = [], ys: number[] = [];
  for (const g of segments) {
    if (frame.has(g) || NOT_CONTENT.test(g.layer)) continue;
    // short chamfers joining frame lines at the corners belong to the frame too
    const len = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    const nearEdge = (p: Pt) => p.x <= s.min.x + tol || p.x >= s.max.x - tol || p.y <= s.min.y + tol || p.y >= s.max.y - tol;
    if (len < 0.1 * Math.max(W, H) && nearEdge(g.a) && nearEdge(g.b)) continue;
    for (const p of [g.a, g.b]) { xs.push(p.x); ys.push(p.y); }
  }
  if (xs.length < 20) return segments;
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  const q = (v: number[], f: number) => v[Math.min(v.length - 1, Math.max(0, Math.round(f * (v.length - 1))))];
  const x0 = q(xs, 0.01), x1 = q(xs, 0.99), y0 = q(ys, 0.01), y1 = q(ys, 0.99);
  const inner = { L: -Infinity, R: Infinity, B: -Infinity, T: Infinity };
  for (const [g, k] of frame) {
    if (k === "L") inner.L = Math.max(inner.L, g.a.x);
    if (k === "R") inner.R = Math.min(inner.R, g.a.x);
    if (k === "B") inner.B = Math.max(inner.B, g.a.y);
    if (k === "T") inner.T = Math.min(inner.T, g.a.y);
  }
  const gap = { L: x0 - inner.L, R: inner.R - x1, B: y0 - inner.B, T: inner.T - y1 };
  const clear = (Object.keys(gap) as (keyof typeof gap)[]).filter((k) => Number.isFinite(gap[k]) && gap[k] >= MARGIN);
  if (clear.length < 3) return segments;
  return segments.filter((g) => {
    if (frame.has(g)) return false;
    const len = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    const nearEdge = (p: Pt) => p.x <= s.min.x + tol || p.x >= s.max.x - tol || p.y <= s.min.y + tol || p.y >= s.max.y - tol;
    return !(len < 0.1 * Math.max(W, H) && nearEdge(g.a) && nearEdge(g.b) && !NOT_CONTENT.test(g.layer));
  });
}

/** The drawing restricted to one sheet. */
export function cropToSheet(d: ParsedDrawing, s: Pick<Sheet, "min" | "max">): ParsedDrawing {
  const tol = 1;
  const inside = (p: Pt) => p.x >= s.min.x - tol && p.x <= s.max.x + tol && p.y >= s.min.y - tol && p.y <= s.max.y + tol;
  const segments = dropSheetFrame(d.segments.filter((g) => inside(g.a) && inside(g.b)), s);
  const crop: ParsedDrawing = {
    ...d,
    segments,
    arcs: d.arcs.filter((a) => inside(a.c)),
    texts: d.texts.filter((t) => inside(t.at)),
    fills: d.fills?.filter((f) => f.pts.every(inside)),
    ...(d.dims ? { dims: d.dims.filter((m) => inside(m.a) && inside(m.b)) } : {}),
    ...(d.symbols ? { symbols: d.symbols.filter((m) => inside(symbolAt(m))) } : {}),
    bounds: { min: { ...s.min }, max: { ...s.max } },
  };
  // a plan drawn at an angle as a whole is turned onto the axes; the angle is found once a sheet
  const key = `${s.min.x},${s.min.y},${s.max.x},${s.max.y}`;
  let known = LEVELS.get(d);
  if (!known) LEVELS.set(d, (known = new Map()));
  if (!known.has(key)) known.set(key, levelAngle(crop));
  const angle = known.get(key);
  return angle === null || angle === undefined ? crop : rotateDrawing(crop, angle);
}

const LEVELS = new WeakMap<ParsedDrawing, Map<string, number | null>>();
