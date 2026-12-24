// The grips of an element the engineer drew: the points he can take with the
// pointer to change it — an end of a beam, a corner of a cut or of an opening,
// the middle of a side (pulled out, it becomes a new corner), and the point
// that moves the whole element.
//
// Only elements the engineer drew have grips. What the platform read from the
// drawing or proposed itself is changed by its own tools (the axes, the column
// toggles), never dragged: a dragged proposal would be a silent change of the
// reading.
//
// Pure geometry: given the element and where a grip was dropped, the element
// as it would then be — or null when that would not be a valid element (a
// beam of no length, a cut that crosses itself). The caller draws the preview
// from `outline` and commits `next`.
import type { FreeBeam, FreeColumn, FreeOpening } from "./freeElements";
import type { SlabCut } from "./slabCuts";
import { MIN_FREE_SLAB, type FreeSlab } from "./freeSlabs";
import type { Pt } from "./types";
import { centroid, polygonIssues } from "./polygon";

export type GripKind = "end" | "corner" | "mid" | "move";
export interface Grip { id: string; at: Pt; kind: GripKind }

export type GripTarget =
  | { t: "beam"; f: FreeBeam }
  | { t: "column"; f: FreeColumn }
  | { t: "opening"; f: FreeOpening }
  | { t: "cut"; f: SlabCut }
  | { t: "slab"; f: FreeSlab };

/** shortest beam, and smallest side of an opening, that can be made by dragging (mm): as the drawing tools */
export const MIN_BEAM = 300, MIN_OPENING = 200;
/** smallest cut (mm²): 0.1 m² */
const MIN_CUT = 1e5;

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const r = (q: Pt): Pt => ({ x: Math.round(q.x), y: Math.round(q.y) });
const boxOf = (o: FreeOpening): Pt[] => [
  { x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 }, { x: o.at.x + o.w / 2, y: o.at.y - o.h / 2 },
  { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 }, { x: o.at.x - o.w / 2, y: o.at.y + o.h / 2 },
];

export function gripsOf(g: GripTarget): Grip[] {
  if (g.t === "beam") return [{ id: "a", at: g.f.a, kind: "end" }, { id: "b", at: g.f.b, kind: "end" }, { id: "m", at: mid(g.f.a, g.f.b), kind: "move" }];
  if (g.t === "column") return [{ id: "m", at: g.f.at, kind: "move" }];
  if (g.t === "opening") return [...boxOf(g.f).map((at, i): Grip => ({ id: `c${i}`, at, kind: "corner" })), { id: "m", at: g.f.at, kind: "move" }];
  const p = g.f.poly;
  return [
    ...p.map((at, i): Grip => ({ id: `v${i}`, at, kind: "corner" })),
    ...p.map((a, i): Grip => ({ id: `e${i}`, at: mid(a, p[(i + 1) % p.length]), kind: "mid" })),
    { id: "m", at: centroid(p), kind: "move" },
  ];
}

export interface GripMove {
  /** the element as it would be */
  next: GripTarget;
  /** its shape, for the preview */
  outline: Pt[];
  closed: boolean;
}

/** The element with one of its grips dropped at `to` — null when that is not a valid element. */
export function dragGrip(g: GripTarget, id: string, to: Pt): GripMove | null {
  if (g.t === "beam") {
    let a = g.f.a, b = g.f.b;
    if (id === "a") a = r(to);
    else if (id === "b") b = r(to);
    else if (id === "m") { const m = mid(a, b), dx = to.x - m.x, dy = to.y - m.y; a = r({ x: a.x + dx, y: a.y + dy }); b = r({ x: b.x + dx, y: b.y + dy }); }
    else return null;
    if (Math.hypot(b.x - a.x, b.y - a.y) < MIN_BEAM) return null;
    return { next: { t: "beam", f: { ...g.f, a, b } }, outline: [a, b], closed: false };
  }
  if (g.t === "column") {
    if (id !== "m") return null;
    const at = r(to), w = g.f.w / 2, h = g.f.h / 2;
    const rad = ((g.f.angle ?? 0) * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
    const outline = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => ({ x: at.x + x * c - y * s, y: at.y + x * s + y * c }));
    return { next: { t: "column", f: { ...g.f, at } }, outline, closed: true };
  }
  if (g.t === "opening") {
    const box = boxOf(g.f);
    let lo = box[0], hi = box[2];
    if (id === "m") { const dx = to.x - g.f.at.x, dy = to.y - g.f.at.y; lo = { x: lo.x + dx, y: lo.y + dy }; hi = { x: hi.x + dx, y: hi.y + dy }; }
    else {
      const k = ["c0", "c1", "c2", "c3"].indexOf(id);
      if (k < 0) return null;
      // the corner across stays where it is
      const fixed = box[(k + 2) % 4];
      lo = { x: Math.min(fixed.x, to.x), y: Math.min(fixed.y, to.y) };
      hi = { x: Math.max(fixed.x, to.x), y: Math.max(fixed.y, to.y) };
    }
    const w = Math.round(hi.x - lo.x), h = Math.round(hi.y - lo.y);
    if (w < MIN_OPENING || h < MIN_OPENING) return null;
    const f: FreeOpening = { ...g.f, at: r(mid(lo, hi)), w, h };
    return { next: { t: "opening", f }, outline: boxOf(f), closed: true };
  }
  const p = g.f.poly;
  let poly: Pt[];
  if (id === "m") { const m = centroid(p), dx = to.x - m.x, dy = to.y - m.y; poly = p.map((q) => r({ x: q.x + dx, y: q.y + dy })); }
  else {
    const k = Number(id.slice(1));
    if (!Number.isInteger(k) || k < 0 || k >= p.length) return null;
    if (id[0] === "v") poly = p.map((q, i) => (i === k ? r(to) : q));
    // the middle of a side pulled out: a new corner between its two ends
    else if (id[0] === "e") poly = [...p.slice(0, k + 1), r(to), ...p.slice(k + 1)];
    else return null;
  }
  if (polygonIssues(poly, g.t === "slab" ? MIN_FREE_SLAB : MIN_CUT).length) return null;
  return { next: g.t === "slab" ? { t: "slab", f: { ...g.f, poly } } : { t: "cut", f: { ...g.f, poly } }, outline: poly, closed: true };
}

/** A cut with one of its corners taken out — null when it has only three, or when what is left is not a valid cut. */
export function removeCorner<T extends { poly: Pt[] }>(cut: T, id: string): T | null {
  const k = Number(id.slice(1));
  if (id[0] !== "v" || !Number.isInteger(k) || k < 0 || k >= cut.poly.length || cut.poly.length <= 3) return null;
  const poly = cut.poly.filter((_, i) => i !== k);
  return polygonIssues(poly, MIN_CUT).length ? null : { ...cut, poly };
}
