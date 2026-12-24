// Cutting one polygon out of another: what is left of a slab's outline when the
// engineer draws a piece to remove.
//
// The cut is followed round as it is drawn by hand: along the slab's outline
// where it is outside the cut, then back along the cut's outline where that is
// inside the slab (Weiler–Atherton). Both outlines are simple polygons; neither
// has to be convex.
//
// A cut drawn with the pointer catching corners and edges puts its points
// EXACTLY on the slab's outline — the case such algorithms fail on. The cut is
// therefore grown by a hair about its own middle (two millionths of its size:
// two hundredths of a millimetre on ten metres) before the two are crossed, so
// that every crossing is a clean one, and the result is rounded back to the
// millimetre.
import type { Pt } from "./types";
import { cleaned, centroid, pointInPolygon, polygonArea, signedArea } from "./polygon";

export type CutResult =
  /** the cut does not touch the polygon: nothing changes */
  | { kind: "same" }
  /** the cut covers the polygon: nothing is left */
  | { kind: "empty" }
  /** the cut lies wholly inside: a hole (the outline does not change) */
  | { kind: "inside" }
  /** what is left: one outline, or several when the cut goes right across */
  | { kind: "pieces"; polys: Pt[][] };

const GROW = 2e-6;
/** smaller than this is a sliver of rounding, not a piece of slab (mm²: 10 cm²) */
const SLIVER = 1000;

interface Node { pt: Pt; pi: number; t: number; ci: number; u: number; entering: boolean; used: boolean }

export function subtractPolygon(subject: Pt[], cut: Pt[]): CutResult {
  let P = cleaned(subject), C0 = cleaned(cut);
  if (P.length < 3 || C0.length < 3 || polygonArea(C0) < SLIVER) return { kind: "same" };
  // both counter-clockwise: the inside is on the left of every side
  if (signedArea(P) < 0) P = [...P].reverse();
  if (signedArea(C0) < 0) C0 = [...C0].reverse();
  const m = centroid(C0);
  const C = C0.map((q) => ({ x: m.x + (q.x - m.x) * (1 + GROW), y: m.y + (q.y - m.y) * (1 + GROW) }));

  const np = P.length, nc = C.length;
  const nodes: Node[] = [];
  for (let i = 0; i < np; i++) {
    const a = P[i], b = P[(i + 1) % np], rx = b.x - a.x, ry = b.y - a.y;
    for (let j = 0; j < nc; j++) {
      const c = C[j], d = C[(j + 1) % nc], sx = d.x - c.x, sy = d.y - c.y;
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-12) continue; // parallel: the grown cut does not lie along a side
      const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den, u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
      // the slab's side goes INTO the cut when it turns to the left of the cut's side
      nodes.push({ pt: { x: a.x + t * rx, y: a.y + t * ry }, pi: i, t, ci: j, u, entering: sx * ry - sy * rx > 0, used: false });
    }
  }

  if (!nodes.length) {
    if (P.every((q) => pointInPolygon(q, C))) return { kind: "empty" };
    if (C.every((q) => pointInPolygon(q, P))) return { kind: "inside" };
    return { kind: "same" };
  }

  const onP: Node[][] = P.map(() => []), onC: Node[][] = C.map(() => []);
  for (const n of nodes) { onP[n.pi].push(n); onC[n.ci].push(n); }
  for (const l of onP) l.sort((a, b) => a.t - b.t);
  for (const l of onC) l.sort((a, b) => a.u - b.u);

  /** along the polygon from a node to the next crossing, adding the corners passed */
  const alongP = (from: Node, out: Pt[]): Node | null => {
    const rest = onP[from.pi].filter((n) => n.t > from.t);
    if (rest.length) return rest[0];
    for (let k = 1; k <= np; k++) {
      const e = (from.pi + k) % np;
      out.push(P[e]);
      if (onP[e].length) return onP[e][0];
    }
    return null;
  };
  /** BACK along the cut (the side of it that is inside the polygon) from a node to the next crossing */
  const backC = (from: Node, out: Pt[]): Node | null => {
    const rest = onC[from.ci].filter((n) => n.u < from.u);
    if (rest.length) return rest[rest.length - 1];
    for (let k = 0; k < nc; k++) {
      const e = (from.ci - k + nc) % nc;
      out.push(C[e]); // the start corner of side e
      const prev = (e - 1 + nc) % nc;
      if (onC[prev].length) return onC[prev][onC[prev].length - 1];
    }
    return null;
  };

  const polys: Pt[][] = [];
  for (const start of nodes) {
    if (start.entering || start.used) continue;
    // from where the polygon comes OUT of the cut: along the polygon, then back along the cut, until here again
    const out: Pt[] = [];
    let at: Node | null = start;
    for (let guard = 0; at && guard < 4 * (np + nc + nodes.length); guard++) {
      at.used = true;
      out.push(at.pt);
      const into: Node | null = alongP(at, out);
      if (!into) break;
      out.push(into.pt);
      at = backC(into, out);
      if (at === start) break;
    }
    const poly = cleaned(out.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) })), 0.5);
    if (poly.length >= 3 && polygonArea(poly) >= SLIVER) polys.push(dropStraight(poly));
  }
  // the grown hair can make a piece no wider than itself where the cut ended exactly on the outline: not a piece
  if (!polys.length) return polygonArea(P) - overlapOf(P, C) < SLIVER ? { kind: "empty" } : { kind: "same" };
  // a cut that only touches the outline from outside takes the hair it was grown by, and nothing else: no cut
  if (polys.length === 1 && polygonArea(P) - polygonArea(polys[0]) < SLIVER) return { kind: "same" };
  return { kind: "pieces", polys };
}

/** a corner on a straight run between its neighbours is not a corner (the cut and the outline shared a line) */
function dropStraight(p: Pt[]): Pt[] {
  const out = p.filter((q, i) => {
    const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length];
    const cr = (q.x - a.x) * (b.y - q.y) - (q.y - a.y) * (b.x - q.x);
    return Math.abs(cr) > 1e-3 * Math.max(1, Math.hypot(q.x - a.x, q.y - a.y) * Math.hypot(b.x - q.x, b.y - q.y)) ** 0.5 * 1e-3 + 0.5;
  });
  return out.length >= 3 ? out : p;
}

/** rough shared area, by sampling: only to tell "all of it" from "none of it" when no clean piece came out */
function overlapOf(P: Pt[], C: Pt[]): number {
  const xs = P.map((q) => q.x), ys = P.map((q) => q.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const n = 40, dx = (x1 - x0) / n, dy = (y1 - y0) / n;
  let inP = 0, both = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const q = { x: x0 + (i + 0.5) * dx, y: y0 + (j + 0.5) * dy };
    if (!pointInPolygon(q, P)) continue;
    inP++;
    if (pointInPolygon(q, C)) both++;
  }
  return inP ? (polygonArea(P) * both) / inP : 0;
}
