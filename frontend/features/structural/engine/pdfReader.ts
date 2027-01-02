// Architectural plans as PDF. A PDF plotted from AutoCAD / Revit keeps the
// drawing as vector paths: walls are lines, door swings are Bézier curves,
// room names are text. We read those paths page by page (pdf.js operator
// list), turn circular Béziers back into arcs, convert paper points to
// millimetres at the drawing's scale, and write a plain DXF so the rest of the
// platform reads it like any CAD file. A scanned PDF (only a picture) has no
// paths: we say so instead of guessing.
//
// The pdf.js library is passed in, so the same code runs in the browser and
// in tests.

import { parseDxf } from "./dxfParser";
import { dimensionRuns } from "./paperLines";
import { findStairs } from "./stairs";

export interface PdfPathOps {
  /** pdf.js OPS codes needed here */
  save: number; restore: number; transform: number; constructPath: number;
  moveTo: number; lineTo: number; curveTo: number; curveTo2: number; curveTo3: number; closePath: number; rectangle: number;
  paintFormXObjectBegin: number; paintFormXObjectEnd: number; paintImageXObject: number;
  /** what says which layer and which pen a line was drawn with */
  beginMarkedContent?: number; beginMarkedContentProps?: number; endMarkedContent?: number;
  setLineWidth?: number; setStrokeRGBColor?: number; setFillRGBColor?: number;
  stroke?: number; closeStroke?: number; fill?: number; eoFill?: number;
  fillStroke?: number; eoFillStroke?: number; closeFillStroke?: number; closeEOFillStroke?: number; endPath?: number;
}

/** a layer of the CAD file kept in the PDF (an optional content group), by its id in the file */
export type PdfLayers = (id: string) => { name: string; visible: boolean } | null;

type M = [number, number, number, number, number, number];
type P = { x: number; y: number };

export interface PdfPage {
  /** paper millimetres, y up */
  /** layer: the CAD layer the line was plotted from; where the file keeps none, its pen (colour and width) */
  lines: { a: P; b: P; layer?: string }[];
  arcs: { c: P; r: number; start: number; end: number; layer?: string }[];
  texts: { at: P; h: number; text: string }[];
  width: number;
  height: number;
  /** the page holds a picture (a scan) */
  images: number;
}

const PT = 25.4 / 72; // mm per point
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: M, x: number, y: number): P => ({ x: (m[0] * x + m[2] * y + m[4]) * PT, y: (m[1] * x + m[3] * y + m[5]) * PT });

/** A cubic Bézier that is (nearly) a circular arc → the arc; else null. */
export function bezierArc(p0: P, p1: P, p2: P, p3: P): { c: P; r: number; start: number; end: number } | null {
  const at = (t: number): P => {
    const u = 1 - t;
    return {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    };
  };
  const m = at(0.5);
  // circle through p0, m, p3
  const ax = p0.x, ay = p0.y, bx = m.x, by = m.y, cx = p3.x, cy = p3.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return null;
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  if (r < 1e-6) return null;
  for (const t of [0.25, 0.75]) {
    const q = at(t);
    if (Math.abs(Math.hypot(q.x - ux, q.y - uy) - r) > 0.03 * r) return null;
  }
  let a0 = (Math.atan2(ay - uy, ax - ux) * 180) / Math.PI;
  let a1 = (Math.atan2(cy - uy, cx - ux) * 180) / Math.PI;
  const am = (Math.atan2(by - uy, bx - ux) * 180) / Math.PI;
  // DXF arcs run counter-clockwise from start to end: pick the direction through the middle point
  const norm = (a: number) => {
    const v = ((a % 360) + 360) % 360;
    return v > 359.95 ? 0 : v; // rounding drift just under a full turn is 0°
  };
  const ccwHas = (s: number, e: number, x: number) => norm(x - s) <= norm(e - s);
  if (!ccwHas(a0, a1, am)) [a0, a1] = [a1, a0];
  return { c: { x: ux, y: uy }, r, start: norm(a0), end: norm(a1) };
}

/** the layers of an open PDF, from pdf.js's optional content configuration */
export function pdfLayers(config: unknown): PdfLayers {
  const c = config as { getGroup?: (id: string) => { name?: string } | null; isVisible?: (g: { type: string; id: string }) => boolean } | null;
  return (id) => {
    const g = c?.getGroup?.(id);
    return g?.name ? { name: g.name, visible: c?.isVisible?.({ type: "OCG", id }) !== false } : null;
  };
}

const hex = (c: unknown): string => {
  // pdf.js gives "#rrggbb", or the three numbers (an array, or an object with keys 0 1 2)
  if (typeof c === "string") return c.replace("#", "");
  const v = c && typeof c === "object" ? Object.values(c as Record<string, number>) : [];
  return v.slice(0, 3).map((q) => Math.round(Number(q)).toString(16).padStart(2, "0")).join("");
};

/**
 * Geometry of one page, in paper millimetres.
 *
 * A PDF plotted from a CAD program says more of a line than where it is: the layer it was on, or at least its pen.
 * Read without that, a wall, a car and a stair are all alike, and the walls have to be guessed from the lines alone.
 */
export async function readPdfPage(
  page: {
    getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
    getTextContent(): Promise<{ items: unknown[] }>;
    getViewport(o: { scale: number }): { width: number; height: number };
  },
  OPS: PdfPathOps,
  layers?: PdfLayers,
): Promise<PdfPage> {
  const vp = page.getViewport({ scale: 1 });
  const ops = await page.getOperatorList();
  const lines: PdfPage["lines"] = [];
  const arcs: PdfPage["arcs"] = [];
  let images = 0;
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  let pen = { w: 1, stroke: "000000", fill: "000000" };
  const pens: (typeof pen)[] = [];
  /** the layer of every marked piece of the page the reader is inside; null: a mark that is no layer */
  const marks: (ReturnType<PdfLayers>)[] = [];
  let named = false;
  const isPaint = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke, OPS.endPath].filter((v) => v !== undefined));
  const fills = new Set([OPS.fill, OPS.eoFill]);
  /** the operator that paints the path at `i` (a clip may stand between them) */
  const paintOf = (i: number) => { for (let k = i + 1; k <= i + 2 && k < ops.fnArray.length; k++) if (isPaint.has(ops.fnArray[k])) return ops.fnArray[k]; return undefined; };
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i] as unknown[];
    if (fn === undefined) continue;
    if (fn === OPS.save) { stack.push(ctm); pens.push({ ...pen }); }
    else if (fn === OPS.restore) { ctm = stack.pop() ?? ctm; pen = pens.pop() ?? pen; }
    else if (fn === OPS.setLineWidth) pen.w = Number(args[0]);
    else if (fn === OPS.setStrokeRGBColor) pen.stroke = hex(args.length > 1 ? args : args[0] ?? args);
    else if (fn === OPS.setFillRGBColor) pen.fill = hex(args.length > 1 ? args : args[0] ?? args);
    else if (fn === OPS.beginMarkedContent) marks.push(null);
    else if (fn === OPS.beginMarkedContentProps) {
      const p = args[1] as { type?: string; id?: string } | null;
      marks.push(args[0] === "OC" && p?.type === "OCG" && p.id ? layers?.(p.id) ?? null : null);
    } else if (fn === OPS.endMarkedContent) marks.pop();
    else if (fn === OPS.transform) ctm = mul(ctm, args as M);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = args[0] as M | null;
      if (m && m.length === 6) ctm = mul(ctm, m);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.paintImageXObject) images++;
    else if (fn === OPS.constructPath) {
      const paint = paintOf(i);
      // a path that only clips is not drawn, and a layer that is off is not seen
      if (paint !== undefined && paint === OPS.endPath) continue;
      if (marks.some((m) => m && !m.visible)) continue;
      const on = marks.filter((m) => m).at(-1);
      if (on) named = true;
      const width = pen.w * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) * PT;
      const layer = on ? on.name : `PDF-${paint !== undefined && fills.has(paint) ? `${pen.fill}-fill` : `${pen.stroke}-${width.toFixed(2)}`}`;
      const from = lines.length, fromArc = arcs.length;
      const sub = args[0] as number[];
      const co = args[1] as number[];
      let k = 0;
      let cur: P | null = null, first: P | null = null;
      let curRaw = { x: 0, y: 0 };
      for (const op of sub) {
        if (op === OPS.moveTo) {
          curRaw = { x: co[k++], y: co[k++] };
          cur = first = apply(ctm, curRaw.x, curRaw.y);
        } else if (op === OPS.lineTo) {
          curRaw = { x: co[k++], y: co[k++] };
          const p = apply(ctm, curRaw.x, curRaw.y);
          if (cur) lines.push({ a: cur, b: p });
          cur = p;
        } else if (op === OPS.curveTo || op === OPS.curveTo2 || op === OPS.curveTo3) {
          // curveTo: c1 c2 p; curveTo2 (v): c2 p, c1 = current; curveTo3 (y): c1 p, c2 = p
          let c1: { x: number; y: number }, c2: { x: number; y: number }, p: { x: number; y: number };
          if (op === OPS.curveTo) {
            c1 = { x: co[k++], y: co[k++] }; c2 = { x: co[k++], y: co[k++] }; p = { x: co[k++], y: co[k++] };
          } else if (op === OPS.curveTo2) {
            c1 = curRaw; c2 = { x: co[k++], y: co[k++] }; p = { x: co[k++], y: co[k++] };
          } else {
            c1 = { x: co[k++], y: co[k++] }; p = { x: co[k++], y: co[k++] }; c2 = p;
          }
          const P0 = cur ?? apply(ctm, curRaw.x, curRaw.y);
          const P1 = apply(ctm, c1.x, c1.y), P2 = apply(ctm, c2.x, c2.y), P3 = apply(ctm, p.x, p.y);
          const arc = bezierArc(P0, P1, P2, P3);
          if (arc) arcs.push(arc);
          else {
            // not circular: a few straight pieces
            let prev = P0;
            for (let s = 1; s <= 6; s++) {
              const t = s / 6, u = 1 - t;
              const q = {
                x: u * u * u * P0.x + 3 * u * u * t * P1.x + 3 * u * t * t * P2.x + t * t * t * P3.x,
                y: u * u * u * P0.y + 3 * u * u * t * P1.y + 3 * u * t * t * P2.y + t * t * t * P3.y,
              };
              lines.push({ a: prev, b: q });
              prev = q;
            }
          }
          curRaw = p;
          cur = P3;
        } else if (op === OPS.closePath) {
          if (cur && first && (cur.x !== first.x || cur.y !== first.y)) lines.push({ a: cur, b: first });
          cur = first;
        } else if (op === OPS.rectangle) {
          const x = co[k++], y = co[k++], w = co[k++], h = co[k++];
          const c = [apply(ctm, x, y), apply(ctm, x + w, y), apply(ctm, x + w, y + h), apply(ctm, x, y + h)];
          for (let q = 0; q < 4; q++) lines.push({ a: c[q], b: c[(q + 1) % 4] });
          curRaw = { x, y };
          cur = first = c[0];
        }
      }
      for (let q = from; q < lines.length; q++) lines[q].layer = layer;
      for (let q = fromArc; q < arcs.length; q++) arcs[q].layer = layer;
    }
  }
  const tc = await page.getTextContent();
  const texts: PdfPage["texts"] = [];
  for (const it of tc.items as { str?: string; transform?: number[] }[]) {
    if (!it.str?.trim() || !it.transform) continue;
    const t = it.transform;
    texts.push({ at: { x: t[4] * PT, y: t[5] * PT }, h: Math.hypot(t[2], t[3]) * PT, text: it.str.trim() });
  }
  // one pen for the whole page, or no names at all: nothing is told apart
  if (!named && new Set([...lines, ...arcs].map((l) => l.layer)).size < 2) for (const l of [...lines, ...arcs]) delete l.layer;
  // drop zero-length pieces
  const kept = lines.filter((l) => Math.hypot(l.a.x - l.b.x, l.a.y - l.b.y) > 0.05);
  return { lines: kept, arcs: mergeArcs(arcs), texts: joinGlyphs(texts), width: vp.width * PT, height: vp.height * PT, images };
}

/** Arabic letters (not the Arabic digits, which read left to right). */
const ARABIC = /[\u0621-\u064A\uFB50-\uFDFF\uFE70-\uFEFF]/;
/** Arabic-Indic and Persian digits and the Arabic decimal sign → 0-9 and "." */
export const asciiDigits = (s: string) =>
  s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\u066B/g, ".")
    .replace(/\u066C/g, ",");

/**
 * Plotted text often comes one letter at a time (each Arabic letter in its
 * joined form, each digit apart). Letters on one baseline, of one height and
 * close together are one string; Arabic runs are put back in reading order
 * and their joined forms turned into plain letters (NFKC).
 */
export function joinGlyphs(texts: PdfPage["texts"]): PdfPage["texts"] {
  const sorted = [...texts].sort((a, b) => b.at.y - a.at.y || a.at.x - b.at.x);
  const used = new Array(sorted.length).fill(false);
  const out: PdfPage["texts"] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (used[i]) continue;
    const run = [sorted[i]];
    used[i] = true;
    const h = sorted[i].h || 1;
    let end = sorted[i].at.x + h * 0.62 * sorted[i].text.length;
    for (let grew = true; grew; ) {
      grew = false;
      let best = -1, bestX = Infinity;
      for (let j = 0; j < sorted.length; j++) {
        if (used[j]) continue;
        const t = sorted[j];
        if (Math.abs(t.at.y - sorted[i].at.y) > 0.3 * h || Math.abs(t.h - h) > 0.25 * h) continue;
        if (t.at.x < end - 0.4 * h || t.at.x > end + 0.6 * h) continue;
        if (t.at.x < bestX) { best = j; bestX = t.at.x; }
      }
      if (best >= 0) {
        used[best] = true;
        run.push(sorted[best]);
        end = sorted[best].at.x + h * 0.62 * sorted[best].text.length;
        grew = true;
      }
    }
    // a gap wider than a third of the height between letters is a space
    const parts: string[] = [];
    run.forEach((t, k) => {
      if (k > 0) {
        const prev = run[k - 1];
        const prevEnd = prev.at.x + h * 0.62 * prev.text.length;
        if (t.at.x - prevEnd > 0.33 * h) parts.push(" ");
      }
      parts.push(asciiDigits(t.text));
    });
    let s = parts.join("");
    // drawn left to right, read right to left; numbers inside keep their own order
    if (run.length > 1 && ARABIC.test(s)) s = [...s].reverse().join("").replace(/[0-9][0-9.,:/]*/g, (m) => [...m].reverse().join(""));
    s = s.normalize("NFKC").replace(/\s+/g, " ").trim();
    if (s) out.push({ at: run[0].at, h, text: s });
  }
  return out;
}

const STANDARD = [10, 20, 25, 50, 75, 100, 125, 150, 200, 250, 500];

/** "1:100", "1/50", "SCALE 1 : 200" written on the sheet (title block). */
export function scaleFromTitle(pages: PdfPage[]): number | null {
  const found = new Map<number, number>();
  for (const pg of pages)
    for (const t of pg.texts) {
      for (const m of t.text.matchAll(/(?:^|[^\d.])1\s*[:/]\s*(\d{2,3})(?!\d)/g)) {
        const s = Number(m[1]);
        if (STANDARD.includes(s)) found.set(s, (found.get(s) ?? 0) + 1);
      }
    }
  if (!found.size) return null;
  // a plan sheet may also carry a detail at another scale: the most frequent, then the larger (plan) one
  return [...found].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
}

/**
 * Scale from the dimensions: a number written along a dimension line is the
 * real length of that line. For each number, the straight line under it of
 * the same direction gives value / paper length; the value may be in metres
 * (4.50), centimetres (450) or millimetres (4500). The standard scale most
 * numbers agree on wins.
 */
export function scaleFromDimensions(pages: PdfPage[]): { scale: number; votes: number } | null {
  const votes = new Map<number, number>();
  for (const pg of pages) {
    const horiz = pg.lines.filter((l) => Math.abs(l.a.y - l.b.y) < 0.05 && Math.abs(l.a.x - l.b.x) > 4);
    const vert = pg.lines.filter((l) => Math.abs(l.a.x - l.b.x) < 0.05 && Math.abs(l.a.y - l.b.y) > 0.8);
    for (const t of pg.texts) {
      if (!/^\d{1,5}([.,]\d{1,3})?$/.test(t.text)) continue;
      const v = Number(t.text.replace(",", "."));
      if (!(v > 0)) continue;
      const w = t.h * 0.6 * t.text.length; // the number's width on paper
      const cx = t.at.x + w / 2;
      // the dimension line just under the number
      const line = horiz
        .filter((l) => {
          const y = l.a.y, x0 = Math.min(l.a.x, l.b.x), x1 = Math.max(l.a.x, l.b.x);
          return t.at.y - y > -0.2 * t.h && t.at.y - y < 1.5 * t.h && cx > x0 && cx < x1;
        })
        .sort((a, b) => Math.abs(t.at.y - a.a.y) - Math.abs(t.at.y - b.a.y))[0];
      if (!line) continue;
      const y = line.a.y, x0 = Math.min(line.a.x, line.b.x), x1 = Math.max(line.a.x, line.b.x);
      // a chain of dimensions is one long line cut by ticks / extension lines: the
      // number measures the piece between the ticks either side of it
      const ticks = vert
        .filter((l) => Math.min(l.a.y, l.b.y) <= y + 2 && Math.max(l.a.y, l.b.y) >= y - 2 && l.a.x >= x0 - 0.5 && l.a.x <= x1 + 0.5)
        .map((l) => l.a.x);
      ticks.push(x0, x1);
      const left = Math.max(...ticks.filter((x) => x < cx - 0.5));
      const right = Math.min(...ticks.filter((x) => x > cx + 0.5));
      if (!isFinite(left) || !isFinite(right)) continue;
      const len = right - left;
      if (len < 3 || Math.abs((left + right) / 2 - cx) > 0.3 * len) continue; // the number sits over the middle of its piece
      for (const unit of [1000, 10, 1]) {
        const s = (v * unit) / len;
        const std = STANDARD.find((k) => Math.abs(s - k) / k < 0.04);
        if (std) votes.set(std, (votes.get(std) ?? 0) + 1);
      }
    }
  }
  if (!votes.size) return null;
  const [scale, n] = [...votes].sort((a, b) => b[1] - a[1])[0];
  return n >= 3 ? { scale, votes: n } : null;
}

/**
 * Scale from the stairs: steps have a fixed size (a going of 25–32 cm, a
 * flight 0.8–1.8 m wide). At a wrong scale the step lines are 14 or 60 cm
 * apart and no stair is found; at the right one a stair appears. Null when
 * no scale, or more than one, shows a stair.
 */
export function scaleFromStairs(pages: PdfPage[]): number | null {
  const hits: number[] = [];
  for (const s of [20, 25, 50, 75, 100, 125, 150, 200, 250]) {
    const d = parseDxf(pdfToDxf(pages, s), { trustHeader: true });
    const good = findStairs(d).some((st) => st.flights.some((f) => f.going >= 250 && f.going <= 320 && f.treads >= 6));
    if (good) hits.push(s);
  }
  return hits.length === 1 ? hits[0] : null;
}

/**
 * Scale from the doors: a door leaf is 0.7–1.05 m wide almost everywhere, and
 * its swing is a quarter circle of that radius. The scale that puts most of the
 * quarter arcs in that range — clearly more than any other scale — is the one.
 */
export function scaleFromDoors(pages: PdfPage[]): { scale: number; votes: number } | null {
  const norm = (a: number) => ((a % 360) + 360) % 360;
  // a door swing: a quarter circle, and (on paper) bigger than the curves of drawn
  // lettering — 2.5 mm is a 0.5 m door at 1:200, far above a letter's curve
  const arcs = pages.flatMap((p) => mergeArcs(p.arcs)).filter((a) => {
    const sweep = norm(a.end - a.start);
    return sweep > 70 && sweep < 110 && a.r >= 2.5;
  });
  if (arcs.length < 3) return null;
  // doors are copies of one block: the same radius again and again. Radii seen at least
  // twice vote with their count (lettering and furniture curves seldom repeat exactly)
  const byR = new Map<number, number>();
  for (const a of arcs) byR.set(Math.round(a.r * 20) / 20, (byR.get(Math.round(a.r * 20) / 20) ?? 0) + 1);
  const repeated = [...byR].filter(([, n]) => n >= 2);
  const votes = SCALES.map((s) => ({ scale: s, n: repeated.filter(([r]) => r * s >= 750 && r * s <= 1050).reduce((t, [, n]) => t + n, 0) }))
    .sort((a, b) => b.n - a.n || Math.abs(a.scale - 100) - Math.abs(b.scale - 100));
  const [best, next] = votes;
  if (best.n < 3 || best.n < 1.5 * (next?.n ?? 0)) return null;
  return { scale: best.scale, votes: best.n };
}

export interface PdfScale {
  scale: number;
  /** where it came from: the dimensions, the lengths of the dimension lines, the title block, the stairs, the wall thickness; none: 1:100 assumed */
  source: "title" | "dims" | "spans" | "doors" | "stairs" | "walls" | "none";
  /** two independent clues agree, or the sheet says it: no need to ask */
  sure: boolean;
  /** the scale the doors say, where the sheet's title says another (RD-10) */
  against?: number;
}

/**
 * The plotted scale. The written dimensions measure the paper itself, so they
 * come first (a sheet printed "fit to page" keeps its title "1:50" but is no
 * longer at 1:50); then the scale written on the sheet; then the walls.
 * Sure when two clues agree, or the dimensions alone are many.
 */
export function detectPdfScale(pages: PdfPage[]): PdfScale & { title: number | null } {
  const title = scaleFromTitle(pages);
  const dims = scaleFromDimensions(pages);
  const walls = guessPdfScale(pages);
  if (dims) return { scale: dims.scale, source: "dims", sure: dims.votes >= 5 || dims.scale === title || dims.scale === walls, title };
  // the lengths of the dimension lines, where their digits cannot be read: before the title, which a sheet printed to fit keeps
  const byDoors = title ? null : scaleFromDoors(pages);
  const spans = scaleFromSpans(pages, title ?? byDoors?.scale ?? walls ?? 100);
  if (spans?.sure && !(title && Math.abs(spans.scale / title - 1) < 0.015)) return { scale: spans.scale, source: "spans", sure: true, title };
  // the title is the sheet's as it was made; printed on another paper its doors say so, and it is asked (RD-10)
  const swings = title ? scaleFromDoors(pages) : null;
  if (title && swings && Math.max(swings.scale / title, title / swings.scale) > 1.2)
    return walls === swings.scale ? { scale: swings.scale, source: "doors", sure: false, title, against: swings.scale } : { scale: title, source: "title", sure: false, title, against: swings.scale };
  if (title) return { scale: title, source: "title", sure: true, title };
  // the doors: their swings have a known size (sure when the wall thickness agrees, or many doors)
  const doors = byDoors;
  if (doors) return { scale: doors.scale, source: "doors", sure: (doors.votes >= 6 || doors.scale === walls) && standsAt(pages, doors.scale), title };
  // the stairs only when nothing written says it (they need the plan read at every scale)
  const stairs = scaleFromStairs(pages);
  if (stairs) return { scale: stairs, source: "stairs", sure: true, title };
  if (walls) return { scale: walls, source: "walls", sure: false, title };
  return { scale: 100, source: "none", sure: false, title };
}

/**
 * Plotters split a door swing into several Bézier pieces (two of 45°, or
 * four of 22.5°). Pieces on the same circle that touch end to start are one arc.
 */
export function mergeArcs(arcs: PdfPage["arcs"]): PdfPage["arcs"] {
  const norm = (a: number) => ((a % 360) + 360) % 360;
  const tol = (r: number) => Math.max(0.02, r * 0.01);
  const groups: PdfPage["arcs"][] = [];
  for (const a of arcs) {
    const g = groups.find((q) => Math.abs(q[0].r - a.r) < tol(a.r) && Math.hypot(q[0].c.x - a.c.x, q[0].c.y - a.c.y) < tol(a.r));
    if (g) g.push(a);
    else groups.push([a]);
  }
  const out: PdfPage["arcs"] = [];
  for (const g of groups) {
    const rest = [...g];
    while (rest.length) {
      let cur = { ...rest.shift()! };
      for (let grew = true; grew; ) {
        grew = false;
        for (let i = 0; i < rest.length; i++) {
          const o = rest[i];
          const span = (x: { start: number; end: number }) => norm(x.end - x.start);
          if (Math.abs(norm(o.start - cur.end)) < 1 || Math.abs(norm(o.start - cur.end) - 360) < 1) {
            if (span(cur) + span(o) > 359) continue; // a full circle: leave as pieces
            cur = { ...cur, end: o.end };
          } else if (Math.abs(norm(cur.start - o.end)) < 1 || Math.abs(norm(cur.start - o.end) - 360) < 1) {
            if (span(cur) + span(o) > 359) continue;
            cur = { ...cur, start: o.start };
          } else continue;
          rest.splice(i, 1);
          grew = true;
          break;
        }
      }
      out.push(cur);
    }
  }
  return out;
}

const SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250];

/**
 * The drawing's scale from its walls: the most common gap between close
 * parallel lines is a wall thickness, 100–300 mm on site. Returns the usual
 * scale that makes it so (1:100 and 1:50 preferred), or null.
 */
export function guessPdfScale(pages: PdfPage[]): number | null {
  for (const g of commonGaps(pages)) {
    const fits = SCALES.filter((s) => g * s >= 100 && g * s <= 300);
    if (fits.includes(100)) return 100;
    if (fits.includes(50)) return 50;
    if (fits.length) return fits[0];
  }
  return null;
}

/** what walls are built to, mm */
const THICK = [100, 120, 150, 200, 250];
/** the commonest walls come out as walls are built. Doors come in many widths: alone they do not tell 1:100 from 1:86. */
const standsAt = (pages: PdfPage[], scale: number) => { const g = commonGaps(pages).slice(0, 2); return !g.length || g.some((v) => THICK.some((t) => Math.abs(v * scale - t) <= 0.06 * t)); };

/**
 * The scale of a sheet whose dimensions cannot be read — their digits plotted as strokes — from what the dimension
 * lines measure. A building is laid out in steps of 5 cm: at the true scale most of its dimensions come out on one, at
 * any other they fall anywhere (one in five on a step by chance). Looked for round `near` only (a sheet printed "fit
 * to page" is off its scale by a third at most), and only where the commonest wall comes out as walls are built.
 * Four plans of one architect, each printed to fit: 1:86, 1:95, 1:86 and 1:93.5, all read as "1:100" by their doors.
 */
export function scaleFromSpans(pages: PdfPage[], near: number): { scale: number; sure: boolean } | null {
  if (!pages.some((p) => p.lines.length)) return null;
  const d = parseDxf(pdfToDxf(pages, near), { trustHeader: true });
  const spans = dimensionRuns(d.segments).map((q) => q.span / near).filter((v) => v * near > 700);
  const gaps = commonGaps(pages).slice(0, 2);
  if (spans.length < 10 || !gaps.length) return null;
  const at = (k: number) => {
    let on = 0;
    for (const v of spans) { const q = v * k, off = Math.abs(q - Math.round(q / 50) * 50); if (off < 5) on += 1 - off / 10; }
    return on / spans.length;
  };
  const fits: { k: number; share: number }[] = [];
  for (let k = near * 0.7; k <= near * 1.4; k *= 1.0004) if (gaps.some((g) => THICK.some((t) => Math.abs(g * k - t) <= 0.04 * t))) fits.push({ k, share: at(k) });
  if (!fits.length) return null;
  const best = fits.reduce((p, q) => (q.share > p.share ? q : p));
  const next = Math.max(0, ...fits.filter((q) => Math.abs(q.k / best.k - 1) > 0.01).map((q) => q.share));
  if (best.share < 0.4 || best.share < 1.15 * next) return null;
  // finely, and the check: dimensions are written to the centimetre, so at the true scale nearly all of them fall on
  // one — the odd ones too, which had no say in the choice. At any other scale about half do.
  const cm = (k: number) => spans.reduce((t, v) => { const q = v * k; return t + Math.max(0, 1 - Math.abs(q - Math.round(q / 10) * 10) / 5); }, 0);
  let fine = cm(best.k);
  for (let k = best.k * 0.998, to = best.k * 1.002; k <= to; k *= 1.00002) { const c = cm(k); if (c > fine) { fine = c; best.k = k; } }
  const whole = spans.filter((v) => { const q = v * best.k; return Math.abs(q - Math.round(q / 10) * 10) <= 2.5; }).length / spans.length;
  return { scale: Math.round(best.k * 100) / 100, sure: whole >= 0.8 && spans.length >= 12 };
}

/** the commonest gaps between close parallel lines on the paper, mm, the commonest first */
function commonGaps(pages: PdfPage[]): number[] {
  const gaps: number[] = [];
  for (const pg of pages) {
    for (const axis of ["h", "v"] as const) {
      const ls = pg.lines
        .filter((l) => (axis === "h" ? Math.abs(l.a.y - l.b.y) < 0.01 && Math.abs(l.a.x - l.b.x) > 3 : Math.abs(l.a.x - l.b.x) < 0.01 && Math.abs(l.a.y - l.b.y) > 3))
        .map((l) => (axis === "h" ? { c: l.a.y, lo: Math.min(l.a.x, l.b.x), hi: Math.max(l.a.x, l.b.x) } : { c: l.a.x, lo: Math.min(l.a.y, l.b.y), hi: Math.max(l.a.y, l.b.y) }))
        .sort((p, q) => p.c - q.c);
      for (let i = 0; i < ls.length && gaps.length < 6000; i++) {
        for (let j = i + 1; j < ls.length && j < i + 12; j++) {
          const g = ls[j].c - ls[i].c;
          if (g <= 0.3) continue; // double strokes
          if (g > 8) break;
          const ov = Math.min(ls[i].hi, ls[j].hi) - Math.max(ls[i].lo, ls[j].lo);
          if (ov > 3 * g) {
            gaps.push(g);
            break;
          }
        }
      }
    }
  }
  if (gaps.length < 8) return [];
  // the commonest gap (0.1 mm bins), not the median: hatching and furniture add noise
  const bins = new Map<number, number>();
  for (const g of gaps) bins.set(Math.round(g * 10), (bins.get(Math.round(g * 10)) ?? 0) + 1);
  return [...bins].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([b]) => b / 10);
}

/** Pages → a DXF in millimetres at `scale` (pages side by side, 20 % apart). */
export function pdfToDxf(pages: PdfPage[], scale: number): string {
  const out: string[] = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  const n = (v: number) => (Math.round(v * 1000) / 1000).toString();
  const ascii = (s: string) => s.replace(/[^\x20-\x7E]/g, (ch) => `\\U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`);
  const on = (layer?: string) => (layer ? ascii(layer.replace(/[\r\n]+/g, " ").trim()) || "PDF" : "PDF");
  let dx = 0;
  for (const pg of pages) {
    const X = (x: number) => (x + dx) * scale, Y = (y: number) => y * scale;
    for (const l of pg.lines) out.push("0", "LINE", "8", on(l.layer), "10", n(X(l.a.x)), "20", n(Y(l.a.y)), "11", n(X(l.b.x)), "21", n(Y(l.b.y)));
    for (const a of pg.arcs) out.push("0", "ARC", "8", on(a.layer), "10", n(X(a.c.x)), "20", n(Y(a.c.y)), "40", n(a.r * scale), "50", n(a.start), "51", n(a.end));
    for (const t of pg.texts) out.push("0", "TEXT", "8", "PDF-TEXT", "10", n(X(t.at.x)), "20", n(Y(t.at.y)), "40", n(t.h * scale), "1", ascii(t.text));
    dx += pg.width * 1.2;
  }
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n");
}
