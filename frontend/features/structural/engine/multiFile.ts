// Several files for one building (a client sends each floor as its own PDF or
// DWG): each file becomes one sheet of a single drawing, side by side, titled
// with the file's name, so the rest of the platform picks the typical floor
// and the ground floor by their titles as it does for a multi-sheet file.
import { moveSymbols } from "./symbols";
import type { ParsedDrawing } from "./types";
import { findSheets, type Sheet } from "./sheets";

/**
 * The sheets of one of the files. A file that holds several titled plans is not one plan (RD-08: two floors side by side
 * were designed as one building); any other stays whole, under the file's name, as its sender meant it.
 */
function sheetsOf(title: string, d: ParsedDrawing): Sheet[] {
  const found = findSheets(d), named = new Set(found.map((s) => s.title).filter(Boolean));
  if (found.length > 1 && named.size > 1) return found.map((s) => ({ ...s, title: s.title || title }));
  return [{ id: 0, min: d.bounds.min, max: d.bounds.max, title, segments: d.segments.length, plan: true }];
}

/** `said`: the engineer answered about the file's size */
export function combineDrawings(items: { title: string; drawing: ParsedDrawing; said?: boolean }[]): { drawing: ParsedDrawing; sheets: Sheet[] } {
  const out: ParsedDrawing = { segments: [], arcs: [], texts: [], fills: [], layers: [], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } } };
  const sheets: Sheet[] = [];
  const layers = new Set<string>();
  let x = 0;
  let minY = Infinity, maxY = -Infinity;
  items.forEach(({ title, drawing: d, said }) => {
    const w = d.bounds.max.x - d.bounds.min.x, h = d.bounds.max.y - d.bounds.min.y;
    const dx = x - d.bounds.min.x, dy = -d.bounds.min.y; // every file starts at y = 0
    const P = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
    for (const s of d.segments) out.segments.push({ ...s, a: P(s.a), b: P(s.b) });
    for (const a of d.arcs) out.arcs.push({ ...a, c: P(a.c) });
    for (const t of d.texts) out.texts.push({ ...t, at: P(t.at) });
    for (const f of d.fills ?? []) out.fills!.push({ ...f, pts: f.pts.map(P) });
    for (const m of d.dims ?? []) (out.dims ??= []).push({ ...m, a: P(m.a), b: P(m.b) });
    if (d.symbols) out.symbols = [...(out.symbols ?? []), ...moveSymbols(d.symbols, P)];
    d.layers.forEach((l) => layers.add(l));
    for (const s of sheetsOf(title, d)) sheets.push({ ...s, id: sheets.length, min: P(s.min), max: P(s.max) });
    // the first file whose size is in doubt: asked about by its name (RD-09)
    if (d.scaleDoubt && !said && !out.scaleDoubt) { out.scaleDoubt = { ...d.scaleDoubt, file: title }; out.doorLeaf = d.doorLeaf; }
    minY = Math.min(minY, 0);
    maxY = Math.max(maxY, h);
    x += w + Math.max(w, h) * 0.25; // a clear gap between the files
  });
  out.layers = [...layers];
  out.bounds = { min: { x: 0, y: minY }, max: { x: Math.max(0, x), y: maxY } };
  if (items.length) out.unitSource = items[0].drawing.unitSource;
  return { drawing: out, sheets };
}

/** A file's name without its extension and the usual prefixes/dashes, as a sheet title. */
export const fileTitle = (name: string) => name.replace(/\.[^.]+$/, "").replace(/^[-_\s]+|[-_\s]+$/g, "").replace(/[-_]+/g, " ");
