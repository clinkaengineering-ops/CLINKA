// A layer of a drawing as numbers: what the platform's own model looks at to say
// whether the layer holds walls, columns, axes, furniture, dimensions…
//
// Every number is free of the drawing's scale and position (shares, ratios,
// logarithms), so a villa and a tower, in millimetres or metres, look alike.
// The list and its order are the model's input: a number added or moved here
// means the model has to be trained again (LAYER_FEATURES names them).
import type { Arc, ParsedDrawing, Segment } from "./types";
import { pairedLength, patternShare } from "./walls";
import { countNear } from "./near";

/** Two line ends this close, mm, are one corner of a drawn outline. */
const END_MEETS = 10;
/** Slack for the last binary digits of a coordinate (mm, or degrees). */
const FINE = 1e-6;

export const LAYER_FEATURES = [
  "logLines", "logLength", "shareOfDrawing", "medianLen", "p90Len", "meanLenM",
  "shortShare", "longShare", "axisAligned", "diagonal", "angleSpread",
  "pairedShare", "patternShare", "arcShare", "swingShare", "bigArcShare",
  "textShare", "fillShare", "boxShare", "boxAspect", "density", "joined", "lonely",
] as const;

export interface LayerStats { name: string; segs: Segment[]; arcs: Arc[]; texts: number; fills: number; length: number }

/** the layers of a drawing with what is drawn on each */
export function layerStats(d: ParsedDrawing): LayerStats[] {
  const by = new Map<string, LayerStats>();
  const at = (name: string) => {
    let s = by.get(name);
    if (!s) by.set(name, (s = { name, segs: [], arcs: [], texts: 0, fills: 0, length: 0 }));
    return s;
  };
  for (const s of d.segments) {
    const st = at(s.layer);
    st.segs.push(s);
    st.length += Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  }
  for (const a of d.arcs) at(a.layer).arcs.push(a);
  for (const t of d.texts) at(t.layer).texts++;
  for (const f of d.fills ?? []) at(f.layer).fills++;
  return [...by.values()];
}

/** what the whole drawing gives every layer's numbers their measure */
export interface DrawingScale { extent: number; length: number; box: number }

export function drawingScale(d: ParsedDrawing): DrawingScale {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, length = 0;
  for (const s of d.segments) {
    length += Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    for (const p of [s.a, s.b]) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  return { extent: Math.max(w, h), length: Math.max(1, length), box: w * h };
}

/** The layer's numbers, in the order of LAYER_FEATURES. */
export function layerFeatures(st: LayerStats, scale: DrawingScale): number[] {
  const n = st.segs.length, arcs = st.arcs.length;
  const lens = st.segs.map((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)).sort((a, b) => a - b);
  const q = (f: number) => (n ? lens[Math.min(n - 1, Math.floor(f * n))] : 0);
  let aligned = 0, diagonal = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const hist = new Array<number>(12).fill(0);
  // how the lines hang together: ends that meet another line's end (a drawn outline), lines touching nothing
  // (by distance, not by a fixed cell: a cell border moves when the drawing moves — P-327)
  const met = countNear(st.segs.flatMap((s) => [s.a, s.b]), END_MEETS);
  for (const s of st.segs) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, len = Math.hypot(dx, dy);
    let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (ang < 0) ang += 180;
    // a flat line is 0° whichever way its last digits lean: 179.9999999° is the same line (P-327)
    // and an upright or 45° line sits exactly on a border of the 15° steps below: keep it on its own side
    const step = Math.round(ang / 15) * 15;
    if (Math.abs(ang - step) < FINE) ang = step;
    if (ang >= 180) ang = 0;
    const off = Math.min(ang % 90, 90 - (ang % 90));
    if (off < 3) aligned += len;
    else if (Math.abs((ang % 90) - 45) < 5) diagonal += len;
    hist[Math.min(11, Math.floor(ang / 15))] += len;
    for (const p of [s.a, s.b]) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  let joined = 0, lonely = 0;
  for (let i = 0; i < n; i++) {
    const a = met[2 * i] > 1, b = met[2 * i + 1] > 1;
    if (a && b) joined++;
    else if (!a && !b) lonely++;
  }
  const length = Math.max(1, st.length);
  // how many directions the lines run in: 0 for one direction, 1 for all alike
  let spread = 0;
  for (const h of hist) if (h > 0) spread -= (h / length) * Math.log(h / length);
  spread /= Math.log(12);
  const w = n ? Math.max(1, x1 - x0) : 1, h = n ? Math.max(1, y1 - y0) : 1;
  const things = n + arcs + st.texts + st.fills || 1;
  return [
    Math.log10(1 + n),
    Math.log10(1 + st.length / 1000),
    st.length / scale.length,
    q(0.5) / scale.extent,
    q(0.9) / scale.extent,
    Math.min(50, n ? st.length / n / 1000 : 0),
    n ? lens.filter((l) => l < 300 - FINE).length / n : 0,
    n ? lens.filter((l) => l >= 0.45 * scale.extent - FINE).length / n : 0,
    aligned / length,
    diagonal / length,
    spread,
    n >= 2 ? Math.min(1, (2 * pairedLength(st.segs)) / length) : 0,
    n >= 12 ? patternShare(st.segs) : 0,
    arcs / (n + arcs || 1),
    arcs ? st.arcs.filter((a) => a.r >= 550 && a.r <= 1300).length / arcs : 0,
    arcs ? st.arcs.filter((a) => a.r > 1500).length / arcs : 0,
    st.texts / things,
    st.fills / things,
    Math.min(1, (w * h) / scale.box),
    Math.min(w, h) / Math.max(w, h),
    Math.min(10, st.length / 1000 / Math.max(1, Math.sqrt(w * h) / 1000)),
    n ? joined / n : 0,
    n ? lonely / n : 0,
  ];
}
