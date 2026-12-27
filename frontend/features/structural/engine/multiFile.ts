// Several files for one building (a client sends each floor as its own PDF or
// DWG): each file becomes one sheet of a single drawing, side by side, titled
// with the file's name, so the rest of the platform picks the typical floor
// and the ground floor by their titles as it does for a multi-sheet file.
import { moveSymbols } from "./symbols";
import type { ParsedDrawing } from "./types";
import type { Sheet } from "./sheets";

export function combineDrawings(items: { title: string; drawing: ParsedDrawing }[]): { drawing: ParsedDrawing; sheets: Sheet[] } {
  const out: ParsedDrawing = { segments: [], arcs: [], texts: [], fills: [], layers: [], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } } };
  const sheets: Sheet[] = [];
  const layers = new Set<string>();
  let x = 0;
  let minY = Infinity, maxY = -Infinity;
  items.forEach(({ title, drawing: d }, i) => {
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
    sheets.push({ id: i, min: { x, y: 0 }, max: { x: x + w, y: h }, title, segments: d.segments.length, plan: true });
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
