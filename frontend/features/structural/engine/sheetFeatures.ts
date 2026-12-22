// A sheet of a drawing as numbers: what the platform's own model looks at to say
// whether the sheet is a floor plan, an elevation, a section or something else
// (a structural sheet, details, a site plan).
//
// Like the layer's numbers these are free of position; the sheet's size in
// metres is kept (a detail is small, a site plan large). The list and its order
// are the model's input (SHEET_FEATURES): changing them means training again.
import type { ParsedDrawing } from "./types";
import { pairedLength, patternShare } from "./walls";
import { drawingScale, layerStats } from "./layerFeatures";
import { roleFromName } from "./layerRoles";
import type { SheetCounts } from "./sheetReading";

/** the kinds of layer whose share of the sheet's drawn length the model is told */
const KINDS = ["wall", "column", "axis", "opening", "stairs", "furniture", "annotation", "hatch"] as const;

export const SHEET_FEATURES = [
  "logWalls", "logDoors", "logLevels", "logRebar", "logTexts", "logLines", "logExtentM", "aspect",
  "arcShare", "swingShare", "axisAligned", "pairedShare", "patternShare", "shortShare", "longShare",
  "textsPerLine", "fillShare", "doorsPerWall", "wallsPer100m2", "density", "logLayers",
  "lowerThird", "widthsSpread",
  ...KINDS.map((k) => `len_${k}`),
] as const;

/** The sheet's numbers, in the order of SHEET_FEATURES. */
export function sheetFeatures(d: ParsedDrawing, c: SheetCounts, layerRole?: (name: string) => string | undefined): number[] {
  const scale = drawingScale(d);
  const n = d.segments.length, arcs = d.arcs.length, texts = d.texts.length, fills = d.fills?.length ?? 0;
  let aligned = 0, short = 0, long = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of d.segments) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, len = Math.hypot(dx, dy);
    let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (ang < 0) ang += 180;
    if (Math.min(ang % 90, 90 - (ang % 90)) < 3) aligned += len;
    if (len < 300) short++;
    if (len >= 0.45 * scale.extent) long++;
    for (const p of [s.a, s.b]) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  const w = n ? Math.max(1, x1 - x0) : 1, h = n ? Math.max(1, y1 - y0) : 1;
  // an elevation stands on a ground line: more of its lines lie low on the sheet
  let low = 0;
  for (const s of d.segments) if ((s.a.y + s.b.y) / 2 < y0 + h / 3) low += Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  // drawn length by what the layers hold: by name, else by the layer model's reading
  const byKind = new Map<string, number>();
  const stats = layerStats(d);
  for (const st of stats) {
    const kind = roleFromName(st.name) ?? layerRole?.(st.name) ?? "other";
    byKind.set(kind, (byKind.get(kind) ?? 0) + st.length);
  }
  // how alike the sheet's columns of drawing are across its width (a plan fills its box; details sit in separate blocks)
  const bins = new Array<number>(8).fill(0);
  for (const s of d.segments) bins[Math.min(7, Math.max(0, Math.floor((8 * ((s.a.x + s.b.x) / 2 - x0)) / w)))] += Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  const mean = scale.length / 8;
  const spread = Math.sqrt(bins.reduce((s, v) => s + (v - mean) ** 2, 0) / 8) / Math.max(1, mean);
  const sample = n > 4000 ? d.segments.filter((_, i) => i % Math.ceil(n / 4000) === 0) : d.segments;
  const area = (w / 1000) * (h / 1000);
  return [
    Math.log10(1 + c.walls),
    Math.log10(1 + c.doors),
    Math.log10(1 + c.levels),
    Math.log10(1 + c.rebar),
    Math.log10(1 + texts),
    Math.log10(1 + n),
    Math.log10(1 + scale.extent / 1000),
    Math.min(w, h) / Math.max(w, h),
    arcs / (n + arcs || 1),
    arcs ? d.arcs.filter((a) => a.r >= 550 && a.r <= 1300).length / arcs : 0,
    aligned / scale.length,
    Math.min(1, (2 * pairedLength(sample)) / Math.max(1, sample.reduce((s, g) => s + Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y), 0))),
    n >= 12 ? patternShare(d.segments) : 0,
    n ? short / n : 0,
    n ? long / n : 0,
    Math.min(5, texts / (n || 1)),
    fills / (n + fills || 1),
    Math.min(5, c.doors / (c.walls || 1)),
    Math.min(50, (100 * c.walls) / Math.max(1, area)),
    Math.min(20, scale.length / 1000 / Math.max(1, Math.sqrt(area))),
    Math.log10(1 + stats.length),
    low / scale.length,
    Math.min(5, spread),
    ...KINDS.map((k) => (byKind.get(k) ?? 0) / scale.length),
  ];
}
