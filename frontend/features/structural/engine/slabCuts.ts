// A piece the engineer cuts out of a slab.
//
// He draws a polygon over the part that is not slab (a triangle off a corner, a
// notch, any shape). What is left becomes the slab's real outline: its area,
// its loads, its plate analysis, the 3-D view and the sheets all follow that
// outline (the same path as a slab cut by a sloped wall: slabEdges.ts).
//
// The side the cut makes is a FREE EDGE unless something holds it: a beam the
// engineer drew along it, or a sloped wall. A free edge carries no load to a
// beam and lets the slab deflect more; the plate analysis is told so (the
// outline's other sides are held as before).
//
// What is not done, and said in the warnings rather than approximated:
//  · a cut that leaves the slab in two pieces;
//  · a cut wholly inside the slab that is not a rectangle along the axes
//    (that one becomes an ordinary opening).
import type { Layout, Pt, SlabPanel } from "./types";
import { subtractPolygon } from "./polygonCut";
import { markOutlines } from "./slabEdges";
import { freeSlabVoids, VOID } from "./freeSlabs";
import { cleaned, polygonArea, polygonIssues, shapeName } from "./polygon";

export interface SlabCut {
  /** its own key, given when it is drawn */
  uid: string;
  /** the piece to take away, in plan coordinates (mm) */
  poly: Pt[];
}

const distToSeg = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
/** how near the outline a cut's corner is taken to be ON it (mm): half a wide beam */
const ONTO = 150;
function ontoOutline(q: Pt, outline: Pt[]): Pt {
  const corner = outline.find((a) => Math.hypot(q.x - a.x, q.y - a.y) <= ONTO);
  if (corner) return { x: corner.x, y: corner.y };
  let best: Pt | null = null, bd = ONTO;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    if (!l2) return;
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2));
    const p = { x: a.x + t * dx, y: a.y + t * dy }, d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d <= bd) { bd = d; best = p; }
  });
  return best ?? q;
}
const rectOf =(p: SlabPanel): Pt[] => [{ x: p.min.x, y: p.min.y }, { x: p.max.x, y: p.min.y }, { x: p.max.x, y: p.max.y }, { x: p.min.x, y: p.max.y }];
/** an axis-aligned rectangle? (its centre and sides, else null) */
function asRect(poly: Pt[]): { at: Pt; w: number; h: number } | null {
  const c = cleaned(poly);
  if (c.length !== 4) return null;
  const xs = [...new Set(c.map((q) => Math.round(q.x)))], ys = [...new Set(c.map((q) => Math.round(q.y)))];
  if (xs.length !== 2 || ys.length !== 2) return null;
  return { at: { x: (xs[0] + xs[1]) / 2, y: (ys[0] + ys[1]) / 2 }, w: Math.abs(xs[1] - xs[0]), h: Math.abs(ys[1] - ys[0]) };
}

/** The layout with the engineer's cuts taken out of its slabs. With no cut the layout is returned as it is. */
export function applySlabCuts(layout: Layout, given: SlabCut[] | undefined): Layout {
  // the slabs the engineer drew made whole grid cells floor: what of those cells their outlines do not cover is
  // taken out first, by the same path as a cut (freeSlabs.ts)
  const fs = freeSlabVoids(layout);
  const cuts = given ?? [];
  if (!cuts.length && !fs.voids.length && !fs.warnings.length) return layout;
  const warnings = [...layout.warnings, ...fs.warnings];
  const isVoid = (uid: string) => uid.startsWith(VOID);
  const bad = cuts.filter((c) => polygonIssues(c.poly, 1000).length > 0);
  const good = [...fs.voids, ...cuts.filter((c) => !bad.includes(c))];
  const applied = new Set<string>(), unsupported = new Set<string>(), gone: string[] = [];
  const openings = [...(layout.openings ?? [])];
  // what can hold the side a cut makes: a beam drawn along it, or a sloped wall
  const holders: { a: Pt; b: Pt }[] = [...(layout.freeBeams ?? []), ...(layout.slopedWalls ?? [])];
  const held = (a: Pt, b: Pt) => {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    // three points of the side, each within 15 cm of the same holder
    const pts = [0.15, 0.5, 0.85].map((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }));
    return L > 0 && holders.some((h) => pts.every((q) => distToSeg(q, h.a, h.b) <= 150));
  };

  const slabs: SlabPanel[] = [];
  for (const p of layout.slabs) {
    // a panel of several cells with no outline of its own (an L the grid could not describe) is left alone
    if (p.irregular && !p.poly) { slabs.push(p); continue; }
    let outline = p.poly ?? rectOf(p);
    const before = polygonArea(outline);
    let touched = false, removed = false, voidOnly = false;
    const mine: SlabCut[] = [];
    for (const c0 of good) {
      // a corner clicked on the face of a beam is meant on the slab's edge (the beam's axis): within 15 cm of the
      // outline it is taken onto it, so that no strip of slab thinner than a beam is left beside the cut
      // — but only a cut that reaches the edge at two corners or more: one corner alone near the edge is a cut
      // inside the slab, and taking it onto the edge would pinch the outline at a point
      const onto = isVoid(c0.uid) ? c0.poly : c0.poly.map((q) => ontoOutline(q, outline));
      const moved = onto.filter((q, i) => q !== c0.poly[i]).length;
      const c: SlabCut = moved >= 2 ? { uid: c0.uid, poly: onto } : c0;
      const r = subtractPolygon(outline, c.poly);
      if (r.kind === "same") continue;
      if (r.kind === "empty") { removed = true; voidOnly = isVoid(c.uid); applied.add(c.uid); break; }
      if (r.kind === "inside") {
        // a hole: an ordinary opening when it is a rectangle along the axes, else not done
        const box = isVoid(c.uid) ? null : asRect(c.poly);
        if (box) { if (!openings.some((o) => o.uid === c.uid)) openings.push({ ...box, kind: "well", uid: c.uid }); applied.add(c.uid); }
        else unsupported.add(c.uid);
        continue;
      }
      if (r.polys.length !== 1) { unsupported.add(c.uid); continue; }
      // what is left must be a plain outline: one that touches itself at a point (a cut reaching the edge at one
      // point only) or crosses itself is not a slab the analysis can take
      const left = r.polys[0];
      const pinched = left.some((a, i) => left.some((b, j) => j > i && Math.hypot(a.x - b.x, a.y - b.y) < 1));
      if (pinched || polygonIssues(left, 1000).length) { unsupported.add(c.uid); continue; }
      outline = r.polys[0];
      touched = true;
      mine.push(c);
      applied.add(c.uid);
    }
    if (removed) { if (!voidOnly) gone.push(p.id); continue; }
    if (!touched) { slabs.push(p); continue; }
    const area = polygonArea(outline) / 1e6;
    // the panel's whole cells, as before the cut: its area then, undone of any earlier cut's share
    const whole = (p.area ?? before / 1e6) / (p.cutFactor ?? 1);
    // a side made by a cut (it lies on a cut's outline, not on the panel's old one) is free unless something holds it
    const old = p.poly ?? rectOf(p);
    const onOld = (q: Pt) => old.some((a, i) => distToSeg(q, a, old[(i + 1) % old.length]) <= 3);
    const edgeFree = outline.map((a, i) => {
      const b = outline[(i + 1) % outline.length], mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const byCut = !onOld(mid) && mine.some((c) => c.poly.some((s, k) => distToSeg(mid, s, c.poly[(k + 1) % c.poly.length]) <= 3));
      return byCut && !held(a, b);
    });
    slabs.push({
      ...p, poly: outline, shape: shapeName(outline),
      area: Math.round(area * 100) / 100, cutFactor: Math.round((area / whole) * 1000) / 1000,
      ...(edgeFree.some(Boolean) ? { edgeFree } : {}),
    });
  }

  for (const c of good) if (!applied.has(c.uid) && !unsupported.has(c.uid)) unsupported.add(`${c.uid}?`); // it touched no slab
  // a part of a drawn slab's cell that could not be taken out: the slab there is the whole cell, more than was drawn
  const voidFail = [...unsupported].filter(isVoid).length;
  if (voidFail) warnings.push(`free-slab-rough:${voidFail}`);
  const missed = [...unsupported].filter((u) => !isVoid(u) && u.endsWith("?")).map((u) => u.slice(0, -1));
  const cannot = [...unsupported].filter((u) => !isVoid(u) && !u.endsWith("?"));
  const mineDone = [...applied].filter((u) => !isVoid(u)).length;
  if (mineDone) warnings.push(`slab-cut:${mineDone}`);
  if (gone.length) warnings.push(`slab-cut-gone:${gone.join("، ")}`);
  if (cannot.length) warnings.push(`slab-cut-unsupported:${cannot.length}`);
  if (missed.length) warnings.push(`slab-cut-missed:${missed.length}`);
  if (bad.length) warnings.push(`slab-cut-invalid:${bad.length}`);
  const free = slabs.filter((s) => s.edgeFree?.some(Boolean)).map((s) => s.id);
  if (free.length) warnings.push(`slab-free-edge:${free.join("، ")}`);
  // the outlines changed: which sides run on into a neighbour, and the wells inside each, are found again
  // every cut stays on the layout, so that one that was not made can still be seen, changed and deleted
  const off = cuts.filter((c) => !applied.has(c.uid)).map((c) => c.uid);
  const taken = fs.voids.filter((v) => applied.has(v.uid)).map((v) => v.poly);
  return markOutlines({ ...layout, slabs, openings, warnings, ...(cuts.length ? { slabCuts: cuts } : {}), ...(off.length ? { slabCutsOff: off } : {}), ...(taken.length ? { freeSlabVoids: taken } : {}) });
}
