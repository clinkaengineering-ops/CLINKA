// A drawing as a picture, for the AI reading: black lines on white, or one layer
// in red over the rest in light grey. Rendered in the browser; nothing is stored.
import type { ParsedDrawing } from "../engine/types";

/** the long edge of the picture, px: enough to tell walls from furniture, and a third of the price of the largest size */
const LONG_EDGE = 1400;

/** PNG as base64 (no "data:" prefix), or null where a canvas is not available. */
export function drawingPng(d: ParsedDrawing, opts: { highlight?: string; longEdge?: number } = {}): string | null {
  if (typeof document === "undefined" || !d.segments.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of d.segments) for (const p of [s.a, s.b]) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const edge = opts.longEdge ?? LONG_EDGE, pad = 12;
  const k = (edge - 2 * pad) / Math.max(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * k) + 2 * pad;
  canvas.height = Math.round(h * k) + 2 * pad;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  const X = (x: number) => pad + (x - x0) * k, Y = (y: number) => canvas.height - pad - (y - y0) * k;
  const pass = (pick: (layer: string) => boolean, colour: string, width: number) => {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    for (const s of d.segments) {
      if (!pick(s.layer)) continue;
      g.moveTo(X(s.a.x), Y(s.a.y));
      g.lineTo(X(s.b.x), Y(s.b.y));
    }
    g.stroke();
    g.beginPath();
    for (const a of d.arcs) {
      if (!pick(a.layer)) continue;
      const cx = X(a.c.x), cy = Y(a.c.y), r = a.r * k;
      // DXF angles run counter-clockwise with y up; the canvas has y down
      const from = (-a.start * Math.PI) / 180, to = (-a.end * Math.PI) / 180;
      g.moveTo(cx + r * Math.cos(from), cy + r * Math.sin(from));
      g.arc(cx, cy, r, from, to, true);
    }
    g.stroke();
  };
  if (opts.highlight === undefined) pass(() => true, "#000", 1);
  else {
    pass((l) => l !== opts.highlight, "#c4c4c4", 1);
    pass((l) => l === opts.highlight, "#e00000", 2);
  }
  const url = canvas.toDataURL("image/png");
  const i = url.indexOf(",");
  return i < 0 ? null : url.slice(i + 1);
}
