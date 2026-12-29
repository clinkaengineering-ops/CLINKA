// A terrace that runs on round the building: along a straight façade, round the corner, and along a sloped one.
//
// findCantilevers (cantilevers.ts) reads a balcony by its U: a parapet with a return at each of its two ends, along one
// beam of the grid. A terrace that goes on along the next façade has no return at the corner, and a sloped façade has no
// beam of the grid: the third and fourth floors of a villa had 20 m of terrace on the plan and none in the building (P-251).
//
// Read from the railing: two lines or more along the façade (its two faces: ONE line outside the wall is a ledge or the
// edge of something below), 0.7–2.5 m out from the beam, over most of the façade. A band is taken only when each of its
// ends is closed: by a return, by a balcony already read, or by the band of the next façade.
import type { Layout, ParsedDrawing, Pt } from "./types";
import { onBalcony, type Cantilever } from "./cantilevers";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import { pointInPolygon } from "./polygon";
import { CANTILEVER } from "./codes/active";
import { beamRuns } from "./slopedBeams";

const NOT_EDGE = /text|txt|dim|axis|axes|grid|cen|hatch|title|frame|border|furn|اثاث|أثاث|نص|ابعاد|أبعاد|محور/i;
/** the faces of one railing are no farther apart than this, mm */
const FACES = 220;
/** the posts and the corners of a railing part its lines by no more than this, mm */
const POST = 1200;
/** a railing runs along this much of its façade */
const ALONG = 0.6;
/** two façades meet at one corner within this, mm */
const CORNER = 900;

interface Edge { a: Pt; b: Pt; ux: number; uy: number; /** outwards */ nx: number; ny: number; length: number; beamId: string; side: Cantilever["side"] | null }
interface Band { e: Edge; off: number; lo: number; hi: number }

const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);

/** the outer beams with floor on one side, and the sloped edges of the slab, each with the way out of the building */
function outerEdges(layout: Layout): Edge[] {
  const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j], out: Edge[] = [];
  for (const bm of layout.beams) {
    if (bm.skew) continue;
    const X = bm.axis === "X";
    let before = false, after = false;
    for (let k = bm.from; k < bm.to; k++) { before ||= X ? cellIn(k, bm.line - 1) : cellIn(bm.line - 1, k); after ||= X ? cellIn(k, bm.line) : cellIn(bm.line, k); }
    if (before === after) continue;
    const s = after ? -1 : 1, [a, b] = (X ? bm.a.x <= bm.b.x : bm.a.y <= bm.b.y) ? [bm.a, bm.b] : [bm.b, bm.a];
    out.push({ a, b, ux: X ? 1 : 0, uy: X ? 0 : 1, nx: X ? 0 : s, ny: X ? s : 0, length: dist(a, b), beamId: bm.id, side: X ? (s > 0 ? "+Y" : "-Y") : s > 0 ? "+X" : "-X" });
  }
  const c = layout.slabs.reduce((q, s) => ({ x: q.x + (s.min.x + s.max.x) / 2 / layout.slabs.length, y: q.y + (s.min.y + s.max.y) / 2 / layout.slabs.length }), { x: 0, y: 0 });
  for (const r of beamRuns(layout, layout.slopedWalls ?? [])) {
    if (r.length < 1500) continue;
    const ux = (r.b.x - r.a.x) / r.length, uy = (r.b.y - r.a.y) / r.length, off = (p: Pt) => Math.abs((p.x - r.a.x) * -uy + (p.y - r.a.y) * ux);
    // the slab was cut along it
    if (!layout.slabs.some((s) => s.poly?.some((p, k) => { const q = s.poly![(k + 1) % s.poly!.length]; return dist(p, q) > 1000 && off(p) < 60 && off(q) < 60; }))) continue;
    const s = (c.x - r.a.x) * -uy + (c.y - r.a.y) * ux > 0 ? -1 : 1;
    out.push({ a: r.a, b: r.b, ux, uy, nx: -uy * s, ny: ux * s, length: r.length, beamId: "", side: null });
  }
  return out;
}

/** the railing along a façade: how far out its outer face is, and from where to where it runs, mm along the façade */
function railing(d: ParsedDrawing, e: Edge): Band | null {
  const lines: { off: number; spans: [number, number][] }[] = [];
  for (const s of d.segments) {
    if (NOT_EDGE.test(s.layer)) continue;
    const l = dist(s.a, s.b);
    if (l < 200 || Math.abs((s.b.x - s.a.x) * e.nx + (s.b.y - s.a.y) * e.ny) > Math.max(15, 0.02 * l)) continue;
    const off = (s.a.x - e.a.x) * e.nx + (s.a.y - e.a.y) * e.ny;
    if (off < CANTILEVER.minProjection || off > CANTILEVER.maxProjection) continue;
    const at = (p: Pt) => (p.x - e.a.x) * e.ux + (p.y - e.a.y) * e.uy, span: [number, number] = [Math.min(at(s.a), at(s.b)), Math.max(at(s.a), at(s.b))];
    if (span[1] < -CANTILEVER.maxProjection || span[0] > e.length + CANTILEVER.maxProjection) continue;
    const on = lines.find((q) => Math.abs(q.off - off) < 25);
    if (on) on.spans.push(span); else lines.push({ off, spans: [span] });
  }
  // each line's longest run, its posts bridged
  const runs = lines.flatMap(({ off, spans }) => {
    let best: [number, number] | null = null, now: [number, number] | null = null;
    for (const s of [...spans].sort((p, q) => p[0] - q[0])) {
      now = now && s[0] - now[1] <= POST ? [now[0], Math.max(now[1], s[1])] : [s[0], s[1]];
      if (!best || now[1] - now[0] > best[1] - best[0]) best = now;
    }
    const cover = best ? Math.min(best[1], e.length) - Math.max(best[0], 0) : 0;
    return best && cover >= ALONG * e.length ? [{ off, lo: best[0], hi: best[1] }] : [];
  }).sort((p, q) => p.off - q.off);
  // the nearest railing: the plot's own wall farther out has two faces too
  for (let i = 0; i + 1 < runs.length; i++) {
    let j = i;
    while (j + 1 < runs.length && runs[j + 1].off - runs[j].off <= FACES) j++;
    if (j > i && runs[j].off - runs[i].off >= 60) return { e, off: runs[j].off, lo: runs[j].lo, hi: runs[j].hi };
  }
  return null;
}

/** where the outer faces of two bands meet */
function meet(p: Band, q: Band): Pt | null {
  const A = { x: p.e.a.x + p.e.nx * p.off, y: p.e.a.y + p.e.ny * p.off }, B = { x: q.e.a.x + q.e.nx * q.off, y: q.e.a.y + q.e.ny * q.off }, det = p.e.ux * q.e.uy - p.e.uy * q.e.ux;
  if (Math.abs(det) < 0.05) return null;
  const t = ((B.x - A.x) * q.e.uy - (B.y - A.y) * q.e.ux) / det;
  return { x: A.x + p.e.ux * t, y: A.y + p.e.uy * t };
}

/** `known`: the balconies already read. Straight bands come out as balconies of their beams; a sloped one with its own outline, the corners at its ends in it. */
export function findTerraceBands(d: ParsedDrawing, layout: Layout, known: Cantilever[]): Cantilever[] {
  if (!layout.slabs.length) return [];
  let bands = outerEdges(layout).filter((e) => !e.beamId || !known.some((c) => c.beamId === e.beamId && c.side === e.side)).flatMap((e) => railing(d, e) ?? []);
  const corner = (b: Band, end: 0 | 1) => (end ? b.e.b : b.e.a);
  const touching = (b: Band, end: 0 | 1, from: Band[]) => from.filter((q) => q !== b && (dist(corner(q, 0), corner(b, end)) < CORNER || dist(corner(q, 1), corner(b, end)) < CORNER));
  /** the band of the next façade, round the corner */
  const next = (b: Band, end: 0 | 1, from: Band[]) => touching(b, end, from).find((q) => meet(b, q)) ?? null;
  /** …or the same façade going on along its next beam */
  const on = (b: Band, end: 0 | 1, from: Band[]) => touching(b, end, from).find((q) => !meet(b, q) && b.e.nx * q.e.nx + b.e.ny * q.e.ny > 0.9 && Math.abs(q.off - b.off) < 400) ?? null;
  /** a balcony already read that the band runs into: from the façade out to the railing or farther */
  const beside = (b: Band, end: 0 | 1) => known.find((c) => {
    const p = corner(b, end), q = { x: p.x + b.e.nx * b.off * 0.5, y: p.y + b.e.ny * b.off * 0.5 };
    return c.projection >= b.off - 400 && q.x > c.min.x - 500 && q.x < c.max.x + 500 && q.y > c.min.y - 500 && q.y < c.max.y + 500;
  }) ?? null;
  const closed = (b: Band, end: 0 | 1) => {
    if (beside(b, end)) return true;
    const at = end ? b.hi : b.lo;
    return d.segments.some((s) => {
      if (NOT_EDGE.test(s.layer)) return false;
      const o = [s.a, s.b].map((p) => ({ t: (p.x - b.e.a.x) * b.e.ux + (p.y - b.e.a.y) * b.e.uy, n: (p.x - b.e.a.x) * b.e.nx + (p.y - b.e.a.y) * b.e.ny }));
      return o.every((q) => Math.abs(q.t - at) < 300) && Math.min(o[0].n, o[1].n) < 400 && Math.max(o[0].n, o[1].n) > b.off - 450;
    });
  };
  // a band with an open end is none, and then neither is the one that counted on it
  for (let n = -1; n !== bands.length; ) { n = bands.length; bands = bands.filter((b) => ([0, 1] as const).every((end) => closed(b, end) || next(b, end, bands) || on(b, end, bands))); }
  const out: Cantilever[] = [];
  for (const b of bands) {
    const { e, off } = b;
    if (e.side) {
      const X = e.side.endsWith("Y"), along = (p: Pt) => (X ? p.x : p.y), at0 = along(e.a);
      const goes = (end: 0 | 1) => next(b, end, bands) || on(b, end, bands);
      let lo = goes(0) ? at0 : Math.max(at0, at0 + b.lo), hi = goes(1) ? along(e.b) : Math.min(along(e.b), at0 + b.hi), far = off;
      const l = beside(b, 0), h = beside(b, 1);
      if (l) lo = Math.max(at0, along(l.max)); if (h) hi = Math.min(along(e.b), along(h.min));
      // two straight façades: the square at the corner goes with the one along X, designed for the corner's own reach
      if (X) for (const end of [0, 1] as const) {
        const q = next(b, end, bands), reach = q?.e.side ? Math.hypot(off, q.off) : 0;
        // (at a corner that points inwards there is no such square)
        if (!q || !reach || reach > CANTILEVER.maxProjection || (q.e.nx > 0) !== (end === 1)) continue;
        if (end) hi += q.off; else lo -= q.off;
        far = Math.max(far, reach);
      }
      if (hi - lo < 300) continue;
      const line = X ? e.a.y : e.a.x, tip = line + (X ? e.ny : e.nx) * off, n0 = Math.min(line, tip), n1 = Math.max(line, tip);
      out.push({ id: "", beamId: e.beamId, side: e.side, min: X ? { x: lo, y: n0 } : { x: n0, y: lo }, max: X ? { x: hi, y: n1 } : { x: n1, y: hi }, projection: Math.round(far), length: Math.round(hi - lo), band: true });
      continue;
    }
    // along the slab's own cut edge, from its first point to its last
    const cut = layout.slabs.flatMap((s) => (s.poly ?? []).filter((p) => Math.abs((p.x - e.a.x) * e.nx + (p.y - e.a.y) * e.ny) < 60)), t = (p: Pt) => (p.x - e.a.x) * e.ux + (p.y - e.a.y) * e.uy;
    cut.sort((p, q) => t(p) - t(q));
    const tip = (end: 0 | 1): Pt[] => {
      const c = corner(b, end), q = next(b, end, bands);
      if (!q) { const p = end ? cut[cut.length - 1] : cut[0]; return [{ x: p.x + e.nx * off, y: p.y + e.ny * off }]; }
      // round the corner: from the column there, square off the next façade to its railing, and to where the two railings meet
      const v = dist(corner(q, 0), c) < CORNER ? corner(q, 0) : corner(q, 1);
      return [meet(b, q)!, { x: v.x + q.e.nx * q.off, y: v.y + q.e.ny * q.off }, { x: v.x, y: v.y }];
    };
    const poly = [...cut.filter((p, k) => k === 0 || k === cut.length - 1), ...tip(1).reverse(), ...tip(0)];
    const area = Math.abs(poly.reduce((s, p, k) => s + p.x * poly[(k + 1) % poly.length].y - poly[(k + 1) % poly.length].x * p.y, 0)) / 2;
    // the bars at a corner reach out to where the railings meet: the slab is designed for the farthest of them
    const far = Math.max(off, ...([0, 1] as const).flatMap((end) => { const q = next(b, end, bands), m = q && meet(b, q); return q && m ? [dist(m, dist(corner(q, 0), corner(b, end)) < CORNER ? corner(q, 0) : corner(q, 1))] : []; }));
    if (far > CANTILEVER.maxProjection) continue;
    out.push({
      id: "", beamId: "", side: Math.abs(e.nx) > Math.abs(e.ny) ? (e.nx > 0 ? "+X" : "-X") : e.ny > 0 ? "+Y" : "-Y",
      min: { x: Math.min(...poly.map((p) => p.x)), y: Math.min(...poly.map((p) => p.y)) }, max: { x: Math.max(...poly.map((p) => p.x)), y: Math.max(...poly.map((p) => p.y)) },
      projection: Math.round(far), length: Math.round(area / off), band: true, poly, line: { a: cut[0], b: cut[cut.length - 1] },
    });
  }
  return out;
}

/** the balconies and terraces named on a storey's plan with no slab under the name: said, for the engineer to look at (P-251) */
export function bareTerraces(d: ParsedDrawing, layout: Layout): Pt[] {
  const kc = fileUsesKeyCodedArabic(d.texts), on = (p: Pt) => (layout.cantilevers ?? []).some((c) => onBalcony(c, p)) || layout.slabs.some((s) => (s.poly ? pointInPolygon(p, s.poly) : p.x >= s.min.x && p.x <= s.max.x && p.y >= s.min.y && p.y <= s.max.y));
  const X = layout.grid.x.map((g) => g.pos), Y = layout.grid.y.map((g) => g.pos), far = CANTILEVER.maxProjection, out: Pt[] = [];
  for (const t of d.texts) {
    if (![t.text, decodeArabic(t.text, kc)].some((s) => /\b(terrace|balcony)\b|تراس|بلكون|شرف[ةه]/i.test(s))) continue;
    // (a title under the plan is far from it)
    if (t.at.x < X[0] - far || t.at.x > X[X.length - 1] + far || t.at.y < Y[0] - far || t.at.y > Y[Y.length - 1] + far) continue;
    // a name stands anywhere in its room: bare only when no slab is near it either
    if ([[0, 0], [500, 0], [-500, 0], [0, 500], [0, -500]].some(([x, y]) => on({ x: t.at.x + x, y: t.at.y + y })) || out.some((p) => dist(p, t.at) < 1500)) continue;
    out.push(t.at);
  }
  return out;
}

/** The posts drawn at the tip of a terrace — small closed boxes — which stand on it and weigh on it, mm. */
export function tipPosts(d: ParsedDrawing, c: Cantilever): { at: Pt; w: number; h: number }[] {
  const near = d.segments.filter((s) => { const l = dist(s.a, s.b); return !NOT_EDGE.test(s.layer) && l >= 200 && l <= 650 && [s.a, s.b].every((p) => p.x > c.min.x - 60 && p.x < c.max.x + 60 && p.y > c.min.y - 60 && p.y < c.max.y + 60); });
  const out: { at: Pt; w: number; h: number }[] = [], joined = (p: Pt, q: Pt) => near.some((s) => (dist(s.a, p) < 25 && dist(s.b, q) < 25) || (dist(s.b, p) < 25 && dist(s.a, q) < 25));
  for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
    const s = near[i], q = near[j], [q0, q1] = dist(s.a, q.a) + dist(s.b, q.b) <= dist(s.a, q.b) + dist(s.b, q.a) ? [q.a, q.b] : [q.b, q.a], w = dist(s.a, s.b), h = dist(s.a, q0);
    if (Math.abs(dist(q0, q1) - w) > 25 || h < 200 || h > 650 || !joined(s.a, q0) || !joined(s.b, q1)) continue;
    const at = { x: (s.a.x + q1.x) / 2, y: (s.a.y + q1.y) / 2 };
    if (!out.some((o) => dist(o.at, at) < 150)) out.push({ at, w: Math.round(w), h: Math.round(h) });
  }
  return out;
}
