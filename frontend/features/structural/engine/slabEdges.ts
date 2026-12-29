// A slab whose edge is a sloped (or curved) wall.
//
// Slab panels are rectangles between grid lines, and a grid cell is wholly in
// the building or wholly out of it, by its centre. Where the building's edge
// runs at an angle through a cell, that is wrong on both sides of the grid:
//
//  · a cell counted OUT still holds a piece of real slab (the triangle between
//    the sloped wall and the grid's beams) — till now no slab, no load;
//  · a cell counted IN is drawn and loaded as a full rectangle though part of
//    it is beyond the wall, outside the building.
//
// This finds both, by geometry: the wall's line cuts the cell's rectangle in
// two, and the part that is enclosed by the building's outline is the real slab.
//
//  · a piece outside the grid: its weight goes on the panel beside it (so the
//    beams, columns and footings carry it), taken 20 cm thick with the floor
//    cover and the live load; its steel is the neighbour's bars carried on;
//  · a cut panel stays designed as the full rectangle (on the safe side); the
//    area beyond the wall is reported;
//  · both are kept on the layout so the beam under the sloped wall takes its
//    share of the slab (slopedBeams.ts) and the plan shows the real edge.
import { onHostGrid } from "./guestAxes";
import { MAX_WELL } from "./openings";
import type { Beam, DesignInputs, Layout, Pt, Segment, Wall } from "./types";
import type { OffAxisWall } from "./unread";
import { clippedLength, rayHits } from "./layout";
import { clipHalfPlane, pointInPolygon, polygonArea as outlineArea, shapeName } from "./polygon";
import { SLOPED_WALL_GAP, beamRuns, slopedRuns, touchesFloor } from "./slopedBeams";

export interface EdgeCell {
  xi: number;
  yi: number;
  /** the cell is one of the layout's slab cells (then part of it is cut away), else a piece outside the grid */
  inside: boolean;
  /** the real slab in the cell: its outline (mm) and area (m²) */
  poly: Pt[];
  area: number;
  /** the part of the cell beyond the wall: outline and area (m²) */
  cutPoly: Pt[];
  cut: number;
  /** the wall's line through the cell: a point on it and the normal pointing to the real slab */
  line: { a: Pt; nx: number; ny: number };
  /** the whole cell this one is a part of, when a guest axis cuts it (guestAxes.ts): its corners and its real slab, m² */
  host?: { min: Pt; max: Pt; area: number };
  /** a piece outside the grid: the panel that carries it */
  panel?: string;
}

const PIECE_THICKNESS = 0.2; // m: the piece's own weight, on the safe side for a solid slab
const CONCRETE = 25; // kN/m³
const LIVE_AS_DEAD = 1.35; // the live load carried in a dead-load field: its factor over the dead load's
const MIN_AREA = 0.5; // m²: smaller is drawing noise
/** a grid beam is beyond a sloped edge when no more than this share of it is on the slab's side */
const BEYOND_STUB = 0.35;

const polyArea = (p: Pt[]) => Math.abs(p.reduce((s, q, i) => s + q.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * q.y, 0)) / 2;
const centroid = (p: Pt[]): Pt => ({ x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length });

/** the part of a convex polygon on one side of the line through a with normal n (side > 0 or < 0) */
function halfPlane(poly: Pt[], a: Pt, nx: number, ny: number, side: 1 | -1): Pt[] {
  const out: Pt[] = [];
  const d = (p: Pt) => side * ((p.x - a.x) * nx + (p.y - a.y) * ny);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const dp = d(p), dq = d(q);
    if (dp >= 0) out.push(p);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
      const t = dp / (dp - dq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

/** no two sides of the polygon cross */
function simplePolygon(p: Pt[]): boolean {
  const side = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < p.length; i++)
    for (let j = i + 2; j < p.length; j++) {
      if (i === 0 && j === p.length - 1) continue;
      const a = p[i], b = p[(i + 1) % p.length], c = p[j], d = p[(j + 1) % p.length];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return false;
    }
  return true;
}

/** enclosed by the outline: a line of it lies in each of the four directions (a narrow fan of rays, for a window drawn as ticks) */
function enclosedStrict(p: Pt, edges: Segment[]): boolean {
  const look = (dx: number, dy: number) =>
    [0, 150, -150].some((o) => {
      const q = dx !== 0 ? { x: p.x, y: p.y + o } : { x: p.x + o, y: p.y };
      return edges.some((s) => rayHits(q, dx, dy, s));
    });
  return look(1, 0) && look(-1, 0) && look(0, 1) && look(0, -1);
}

/** enclosed by the WALLS alone (their centre lines): a single line drawn beyond the building — a site boundary — is not one */
function enclosedByWalls(p: Pt, walls: { a: Pt; b: Pt }[]): boolean {
  const look = (dx: number, dy: number) => walls.some((s) => rayHits(p, dx, dy, s as Segment));
  return look(1, 0) && look(-1, 0) && look(0, 1) && look(0, -1);
}

export function findEdgeCells(layout: Layout, offAxis: OffAxisWall[], edges: Segment[], walls?: Wall[]): EdgeCell[] {
  const h = onHostGrid(layout);
  return h ? splitCells(layout, h, hostEdgeCells(h.layout, offAxis, edges, walls)) : hostEdgeCells(layout, offAxis, edges, walls);
}
/** the edge as found on the building's own axes, given to each of the cells a guest axis cuts the host cell into */
function splitCells(layout: Layout, h: NonNullable<ReturnType<typeof onHostGrid>>, cells: EdgeCell[]): EdgeCell[] {
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos), out: EdgeCell[] = [];
  const m2 = (p: Pt[]) => (p.length < 3 ? 0 : Math.round(polyArea(p) / 100) / 1e4);
  for (const c of cells)
    h.x.of.forEach((hi, i) => h.y.of.forEach((hj, j) => {
      if (hi !== c.xi || hj !== c.yi) return;
      const rect: Pt[] = [{ x: xs[i], y: ys[j] }, { x: xs[i + 1], y: ys[j] }, { x: xs[i + 1], y: ys[j + 1] }, { x: xs[i], y: ys[j + 1] }];
      const poly = halfPlane(rect, c.line.a, c.line.nx, c.line.ny, 1), cutPoly = halfPlane(rect, c.line.a, c.line.nx, c.line.ny, -1);
      const area = m2(poly), cut = m2(cutPoly);
      if (c.inside ? cut < 0.001 : area < 0.001) return;
      out.push({ ...c, xi: i, yi: j, host: { min: { x: h.x.pos[hi], y: h.y.pos[hj] }, max: { x: h.x.pos[hi + 1], y: h.y.pos[hj + 1] }, area: c.area }, poly: area ? poly : [], area, cutPoly: cut ? cutPoly : [], cut });
    }));
  return out;
}
function hostEdgeCells(layout: Layout, offAxis: OffAxisWall[], edges: Segment[], walls?: Wall[]): EdgeCell[] {
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const out: EdgeCell[] = [], unsure: { i: number; j: number; wall: { a: Pt; b: Pt }; ux: number; uy: number; A: Pt[]; B: Pt[] }[] = [];
  if (!offAxis.length || !edges.length || xs.length < 2 || ys.length < 2) return out;
  const inside = (i: number, j: number) => !!layout.inside[i]?.[j];
  // the walls as the cells see them: every piece, and every line of pieces joined over its windows
  const lines: { a: Pt; b: Pt }[] = [...offAxis, ...slopedRuns(offAxis, SLOPED_WALL_GAP)];
  const wallLines: { a: Pt; b: Pt }[] | null = walls?.length ? [...walls, ...lines] : null;
  const blocked = (c: Pt) =>
    (layout.cantilevers ?? []).some((k) => c.x > k.min.x && c.x < k.max.x && c.y > k.min.y && c.y < k.max.y) ||
    (layout.openings ?? []).some((o) => Math.abs(c.x - o.at.x) < o.w / 2 && Math.abs(c.y - o.at.y) < o.h / 2);
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < ys.length; j++) {
      const x0 = xs[i], x1 = xs[i + 1], y0 = ys[j], y1 = ys[j + 1];
      const isIn = inside(i, j);
      // an outside cell matters only beside the building
      const nb = [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]].filter(([a, b]) => inside(a, b));
      if (!isIn && !nb.length) continue;
      // the wall that crosses most of the cell
      let best: { a: Pt; b: Pt } | null = null, bestLen = 500;
      for (const w of lines) {
        const len = clippedLength(w.a, w.b, x0, y0, x1, y1);
        if (len > bestLen) { bestLen = len; best = w; }
      }
      if (!best) continue;
      const wl = Math.hypot(best.b.x - best.a.x, best.b.y - best.a.y);
      const ux = (best.b.x - best.a.x) / wl, uy = (best.b.y - best.a.y) / wl;
      // its line must run most of the way across the cell, else the edge here is not one line
      const far = 1e7;
      const chord = clippedLength({ x: best.a.x - ux * far, y: best.a.y - uy * far }, { x: best.a.x + ux * far, y: best.a.y + uy * far }, x0, y0, x1, y1);
      if (bestLen < 0.6 * chord) continue;
      const rect: Pt[] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
      const A = halfPlane(rect, best.a, -uy, ux, 1), B = halfPlane(rect, best.a, -uy, ux, -1);
      if (A.length < 3 || B.length < 3) continue;
      let encA = enclosedStrict(centroid(A), edges), encB = enclosedStrict(centroid(B), edges);
      // both sides look enclosed: lines beyond the building (a site boundary) close the far side too — the walls decide
      if (encA && encB && wallLines) { encA = enclosedByWalls(centroid(A), wallLines); encB = enclosedByWalls(centroid(B), wallLines); }
      // neither side reads as closed (rooms open to each other): a façade from one of the architect's columns to another,
      // before a corner of the building with no floor beyond it, no column at it and no walls round it, has the building
      // on its other side (P-225)
      if (encA === encB && isIn && wallLines) {
        const drawn = layout.columns.filter((k) => k.arch), on = (p: Pt) => drawn.some((k) => Math.hypot(k.at.x - p.x, k.at.y - p.y) <= 700);
        const bare = wl >= 3000 && on(best.a) && on(best.b)
          ? ([[x0, y0, -1, -1], [x1, y0, 1, -1], [x1, y1, 1, 1], [x0, y1, -1, 1]] as const).filter(([x, y, dx, dy]) => !inside(i + dx, j) && !inside(i, j + dy) && !on({ x, y }))
          : [];
        const holds = (P: Pt[], [x, y]: readonly [number, number, number, number]) => P.some((p) => Math.hypot(p.x - x, p.y - y) < 1);
        const a = bare.some((k) => holds(A, k)), b = bare.some((k) => holds(B, k));
        if (a !== b && !enclosedByWalls(centroid(a ? A : B), wallLines)) { encA = !a; encB = !b; }
      }
      if (encA === encB) { if (isIn) unsure.push({ i, j, wall: best, ux, uy, A, B }); continue; } // an inner partition, or an outline the rays cannot read
      const real = encA ? A : B, cut = encA ? B : A;
      const line = { a: best.a, nx: encA ? -uy : uy, ny: encA ? ux : -ux };
      const area = polyArea(real) / 1e6, cutArea = polyArea(cut) / 1e6;
      if (blocked(centroid(real))) continue;
      if (isIn) {
        if (cutArea < MIN_AREA) continue;
        out.push({ xi: i, yi: j, inside: true, poly: real, area: Math.round(area * 100) / 100, cutPoly: cut, cut: Math.round(cutArea * 100) / 100, line });
      } else {
        if (area < MIN_AREA) continue;
        // the panel beside it, across a grid line the real piece touches
        const c = centroid(real);
        const side = nb
          .map(([a, b]) => ({ a, b, d: Math.hypot((xs[a] + xs[a + 1]) / 2 - c.x, (ys[b] + ys[b + 1]) / 2 - c.y) }))
          .sort((p, q) => p.d - q.d)[0];
        const panel = layout.slabs.find((p) => side.a >= p.xi && side.a < p.xi2 && side.b >= p.yi && side.b < p.yi2);
        if (!panel) continue;
        out.push({ xi: i, yi: j, inside: false, poly: real, area: Math.round(area * 100) / 100, cutPoly: cut, cut: Math.round(cutArea * 100) / 100, panel: panel.id, line });
      }
    }
  }
  return reachingOutside(layout, outermost(alongTheWall(out, unsure)));
}

/** two edges on one line, the building on the same side of both */
const sameLine = (p: EdgeCell["line"], q: EdgeCell["line"]) => p.nx * q.nx + p.ny * q.ny > 0.999 && Math.abs((q.a.x - p.a.x) * p.nx + (q.a.y - p.a.y) * p.ny) <= 50;
/**
 * A wall that is the building's edge in one bay is its edge in the next bay it runs through too, where the lines of the
 * plan did not tell which side is the building's: a front was cut in one bay and left square in the one beside it (P-244).
 */
function alongTheWall(cells: EdgeCell[], unsure: { i: number; j: number; wall: { a: Pt; b: Pt }; ux: number; uy: number; A: Pt[]; B: Pt[] }[]): EdgeCell[] {
  const out = [...cells];
  let left = unsure;
  for (let more = true; more; ) {
    more = false;
    left = left.filter((u) => {
      for (const side of [1, -1]) {
        const line = { a: u.wall.a, nx: -u.uy * side, ny: u.ux * side };
        if (!out.some((c) => c.inside && Math.abs(c.xi - u.i) + Math.abs(c.yi - u.j) === 1 && sameLine(c.line, line))) continue;
        const poly = side === 1 ? u.A : u.B, cutPoly = side === 1 ? u.B : u.A, area = polyArea(poly) / 1e6, cut = polyArea(cutPoly) / 1e6;
        if (cut >= MIN_AREA) { out.push({ xi: u.i, yi: u.j, inside: true, poly, area: Math.round(area * 100) / 100, cutPoly, cut: Math.round(cut * 100) / 100, line }); more = true; }
        return false;
      }
      return true;
    });
  }
  return out;
}
/**
 * Of two sloped walls side by side the outer one is the building's edge: what stands between them is a room or a passage
 * behind the front, not the outside. The inner one took a third of a slab away and left a beam past the front (P-244).
 */
function outermost(cells: EdgeCell[]): EdgeCell[] {
  const cuts = cells.filter((c) => c.inside);
  return cells.filter((c) => !c.inside || !cuts.some((o) => {
    if (o === c || o.line.nx * c.line.nx + o.line.ny * c.line.ny < 0.98) return false;
    // how far this wall stands behind the other, in the same bay or the one beside it
    const back = (c.line.a.x - o.line.a.x) * o.line.nx + (c.line.a.y - o.line.a.y) * o.line.ny;
    return back > 500 && Math.abs(c.xi - o.xi) <= 1 && Math.abs(c.yi - o.yi) <= 1;
  }));
}

/**
 * What an edge cuts away lies outside the building, so it touches the outside: a cell with no floor, or what is cut away
 * from the next one. A sloped partition whose far side read as open took a piece out of the middle of a slab, with floor
 * on every side of it (P-247).
 */
function reachingOutside(layout: Layout, cells: EdgeCell[]): EdgeCell[] {
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos), STEP = 50;
  const at = (v: number[], p: number) => v.findIndex((q, k) => k + 1 < v.length && p >= q && p < v[k + 1]);
  const open = (p: Pt) => (layout.openings ?? []).some((o) => Math.abs(p.x - o.at.x) <= o.w / 2 && Math.abs(p.y - o.at.y) <= o.h / 2);
  let left = cells;
  for (let more = true; more; ) {
    const of = new Map(left.filter((c) => c.inside).map((c) => [`${c.xi},${c.yi}`, c]));
    const outside = (p: Pt) => { const i = at(xs, p.x), j = at(ys, p.y); if (i < 0 || j < 0 || !layout.inside[i]?.[j] || open(p)) return true; const c = of.get(`${i},${j}`); return !!c && pointInPolygon(p, c.cutPoly); };
    const next = left.filter((c) => {
      if (!c.inside) return true;
      const x0 = xs[c.xi], x1 = xs[c.xi + 1], y0 = ys[c.yi], y1 = ys[c.yi + 1];
      return c.cutPoly.some((a, k) => {
        const b = c.cutPoly[(k + 1) % c.cutPoly.length], on = (u: number, v: number, w: number) => Math.abs(u - w) < 1 && Math.abs(v - w) < 1;
        const d = on(a.x, b.x, x0) ? { x: -STEP, y: 0 } : on(a.x, b.x, x1) ? { x: STEP, y: 0 } : on(a.y, b.y, y0) ? { x: 0, y: -STEP } : on(a.y, b.y, y1) ? { x: 0, y: STEP } : null;
        return !!d && [0.1, 0.3, 0.5, 0.7, 0.9].some((t) => outside({ x: a.x + (b.x - a.x) * t + d.x, y: a.y + (b.y - a.y) * t + d.y }));
      }) || open(centroid(c.cutPoly));
    });
    more = next.length < left.length;
    left = next;
  }
  return left;
}

/**
 * The grid beams that stand wholly beyond a sloped edge: along every grid edge they run on, neither side has slab —
 * no floor there at all, or a cell the edge cuts with the beam on the side cut away. The beam under the sloped wall
 * is the edge beam (slopedBeams.ts: it takes its share of the slab in every cell the edge runs through), and the
 * columns' loads go by the slab's area, so nothing these beams carried is lost. A beam the engineer switched on
 * himself (`keep`: his beam overrides) stays.
 */
export function beamsBeyondEdges(layout: Layout, cells: EdgeCell[], keep?: Record<string, boolean>, hostCells?: () => EdgeCell[]): Beam[] {
  const h = hostCells && onHostGrid(layout);
  if (h) {
    const kept = (bm: Beam) => { for (let k = bm.from; k < bm.to; k++) if (keep?.[`${bm.axis}:${bm.line},${k}`] === true) return true; return false; };
    const out = new Set(beamsBeyondEdges(h.layout, hostCells()).map((b) => b.id));
    return layout.beams.filter((b) => out.has(b.id) && !kept(b));
  }
  if (!cells.some((c) => c.inside)) return [];
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const cellAt = new Map(cells.map((c) => [`${c.xi},${c.yi}`, c]));
  const panelCell = new Set<string>();
  for (const p of layout.slabs) for (let i = p.xi; i < p.xi2; i++) for (let j = p.yi; j < p.yi2; j++) if (layout.inside[i]?.[j]) panelCell.add(`${i},${j}`);
  /** slab in cell (i, j) along the stretch a → b of its boundary */
  const slabAt = (i: number, j: number, a: Pt, b: Pt): boolean => {
    const c = cellAt.get(`${i},${j}`);
    if (!c) return panelCell.has(`${i},${j}`);
    const d = (t: number) => (a.x + (b.x - a.x) * t - c.line.a.x) * c.line.nx + (a.y + (b.y - a.y) * t - c.line.a.y) * c.line.ny;
    // beyond the wall at its middle and along nearly all of it. A wall's centre line meets the grid a little off the
    // column that stands on it, so the beam's first stretch (on the mosque 15 to 30 % of it) is on the slab's side:
    // a stub the slab does not need — its edge there is on the beam under the wall.
    let on = 0;
    for (let s = 0; s < 11; s++) if (d(0.05 + s * 0.09) > 50) on++;
    return !(d(0.5) < -150 && on <= BEYOND_STUB * 11);
  };
  return layout.beams.filter((bm) => {
    if (bm.skew || bm.grid || bm.to <= bm.from) return false;
    // it is the sloped edge that leaves it out: a cell the edge cuts lies beside it somewhere along it. (A beam with
    // no slab beside it for another reason — on the outer wall of a hall open to the floor below — carries its wall
    // and stays: on a mosque's gallery floor sixteen such wall beams went with this rule, and the hall's wall
    // columns were left with nothing holding them at that level.)
    let byEdge = false;
    for (let k = bm.from; k < bm.to; k++) {
      if (keep?.[`${bm.axis}:${bm.line},${k}`] === true) return false;
      const a = bm.axis === "X" ? { x: xs[k], y: ys[bm.line] } : { x: xs[bm.line], y: ys[k] };
      const b = bm.axis === "X" ? { x: xs[k + 1], y: ys[bm.line] } : { x: xs[bm.line], y: ys[k + 1] };
      const sides = bm.axis === "X" ? [[k, bm.line - 1], [k, bm.line]] : [[bm.line - 1, k], [bm.line, k]];
      if (sides.some(([i, j]) => slabAt(i, j, a, b))) return false;
      if (sides.some(([i, j]) => cellAt.get(`${i},${j}`)?.inside)) byEdge = true;
    }
    // …beside no slab and not by the edge: out too, unless a wall stands on it, or it ties two columns round a hall
    return byEdge || !(bm.carriesWall || tiesHall(layout, bm));
  });
}

/**
 * The beam runs from column to column along the side of a hall open to the floor below. It stays though no wall stands
 * on it there (the bay of the main entrance): the ring round the hall holds its two-storey columns at that level, and
 * without that bay the ring is open and the columns beside it are held on one side only.
 */
function tiesHall(layout: Layout, bm: Beam): boolean {
  const onColumn = (p: Pt) => layout.columns.some((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) < 150);
  if (!onColumn(bm.a) || !onColumn(bm.b)) return false;
  const m = { x: (bm.a.x + bm.b.x) / 2, y: (bm.a.y + bm.b.y) / 2 };
  return (layout.openings ?? []).some((o) => {
    if (!(o.w > MAX_WELL && o.h > MAX_WELL)) return false;
    const dx = Math.abs(m.x - o.at.x) - o.w / 2, dy = Math.abs(m.y - o.at.y) - o.h / 2;
    return bm.axis === "X" ? Math.abs(dy) <= 300 && dx < 0 : Math.abs(dx) <= 300 && dy < 0;
  });
}

/** a beam that stops this short of the beam under a sloped wall is run on to it, mm */
const REACH_EDGE = 1200;
/** past the sloped beam's centre line by this much, so that the two really cross (inside its width), mm */
const PAST = 5;
/** a grid beam that starts at the sloped one and ends no farther from it than this, with no slab beside it, is the same beam twice, mm */
const APART = 900;
/** the end of a sloped beam and the grid beam meeting it are one point within this, mm */
const END_NEAR = 400;

/**
 * The grid beams whose end hangs in the air at a sloped edge. The grid ends a beam at an axis; the building ends at
 * the wall. So a beam ran on beyond the wall, or stopped at the last axis before it (on a mosque, four on each
 * floor). Such an end is taken, along the beam's own line, to the beam under the sloped wall. A beam lying all
 * along the sloped one within half a metre is the same beam twice, and one with a free end and no slab on either
 * side carries nothing to anything: both go. A beam the engineer switched on himself is left as he put it.
 */
export function fitBeamsToEdges(layout: Layout, runs: { a: Pt; b: Pt }[], keep?: Record<string, boolean>): { beams: Beam[]; fitted: string[]; out: string[] } {
  const toSeg = (p: Pt, a: Pt, b: Pt) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  };
  const outlines = layout.slabs.map((p) => p.poly ?? [{ x: p.min.x, y: p.min.y }, { x: p.max.x, y: p.min.y }, { x: p.max.x, y: p.max.y }, { x: p.min.x, y: p.max.y }]);
  const slabBeside = (a: Pt, b: Pt) => {
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (-(b.y - a.y) / L) * 200, ny = ((b.x - a.x) / L) * 200;
    return [0.25, 0.5, 0.75].some((t) => [1, -1].some((s) => { const p = { x: a.x + (b.x - a.x) * t + s * nx, y: a.y + (b.y - a.y) * t + s * ny }; return outlines.some((o) => pointInPolygon(p, o)); }));
  };
  const held = (p: Pt, bm: Beam, all: Beam[]) => layout.columns.some((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) < 150) || all.some((o) => o !== bm && toSeg(p, o.a, o.b) < 150) || runs.some((r) => toSeg(p, r.a, r.b) < 150);
  const kept = (bm: Beam) => { for (let k = bm.from; k < bm.to; k++) if (keep?.[`${bm.axis}:${bm.line},${k}`] === true) return true; return false; };
  /** how far along from → to the beam's line meets a sloped run (null: it does not) */
  const meets = (from: Pt, to: Pt, r: { a: Pt; b: Pt }): number | null => {
    const L = Math.hypot(to.x - from.x, to.y - from.y), ux = (to.x - from.x) / L, uy = (to.y - from.y) / L, sx = r.b.x - r.a.x, sy = r.b.y - r.a.y, den = ux * sy - uy * sx;
    if (Math.abs(den) < 1e-9) return null;
    const v = ((r.a.x - from.x) * uy - (r.a.y - from.y) * ux) / den, len = Math.hypot(sx, sy);
    // (the wall may be read to a little before the beam's line: its end is then the beam's)
    return v * len < -END_NEAR || (v - 1) * len > END_NEAR ? null : ((r.a.x - from.x) * sy - (r.a.y - from.y) * sx) / den;
  };
  /** the sloped beam ends at this point, and no column stands there */
  const endsAt = (p: Pt, r: { a: Pt; b: Pt }) => [r.a, r.b].some((e) => Math.hypot(e.x - p.x, e.y - p.y) <= END_NEAR && !layout.columns.some((c) => Math.hypot(c.at.x - e.x, c.at.y - e.y) <= 800));
  /** slab on every side of it: a partition's end in the middle of a floor, not the building's edge. A grid beam ending
   *  free there was run on to it and the two held each other — a bracket 3 m into a room's slab (P-225) */
  const amid = (p: Pt) => ([[400, 400], [400, -400], [-400, 400], [-400, -400]] as const).every(([dx, dy]) => outlines.some((o) => pointInPolygon({ x: p.x + dx, y: p.y + dy }, o)));
  let beams = [...layout.beams];
  const fitted: string[] = [], out: string[] = [];
  // A short beam lying all along the sloped one is the same beam twice also when its ends look held: two of them meeting
  // at a corner with no column under it hold each other, and nothing holds them. All go together, unless a beam that
  // stays rests on one of them.
  // …and one that starts at it and runs a little apart, outside: the sliver between the two holds no slab (P-163)
  const apart = (bm: Beam) => runs.some((r) => { const [p, q] = [toSeg(bm.a, r.a, r.b), toSeg(bm.b, r.a, r.b)]; return Math.min(p, q) < 500 && Math.max(p, q) < APART; }) && !slabBeside(bm.a, bm.b);
  let twins = beams.filter((bm) => !bm.skew && !bm.grid && !kept(bm) && (runs.some((r) => toSeg(bm.a, r.a, r.b) < 500 && toSeg(bm.b, r.a, r.b) < 500) || apart(bm)));
  const onCol = (p: Pt) => layout.columns.some((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) < 150);
  for (let n = -1; n !== twins.length; ) {
    n = twins.length;
    twins = twins.filter((bm) => !beams.some((o) => !twins.includes(o) && [o.a, o.b].some((p) => toSeg(p, bm.a, bm.b) < 150 && !onCol(p) && !runs.some((r) => toSeg(p, r.a, r.b) < (apart(bm) ? APART : 500)))));
  }
  beams = beams.filter((b) => !twins.includes(b));
  out.push(...twins.map((b) => b.id));
  for (const bm of [...beams]) {
    if (bm.skew || bm.grid || kept(bm)) continue;
    const freeA = !held(bm.a, bm, beams), freeB = !held(bm.b, bm, beams);
    if (!freeA && !freeB) continue;
    const others = beams.filter((o) => o !== bm);
    // another beam ends on this one: it is needed where it is
    const carries = others.some((o) => [o.a, o.b].some((p) => toSeg(p, bm.a, bm.b) < 150 && !layout.columns.some((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) < 150)));
    let a = bm.a, b = bm.b;
    const onSloped: NonNullable<Beam["onSloped"]> = {};
    for (const end of ["a", "b"] as const) {
      if (end === "a" ? !freeA : !freeB) continue;
      const from = end === "a" ? a : b, to = end === "a" ? b : a, L = Math.hypot(to.x - from.x, to.y - from.y);
      const hit = runs.flatMap((r) => { const s = meets(from, to, r); return s !== null && s > -REACH_EDGE && s < L - 300 ? [{ r, s }] : []; })
        // inward: only when what is cut off has no slab beside it
        .filter(({ s }) => { if (s <= 0) return true; return !slabBeside(from, { x: from.x + ((to.x - from.x) * s) / L, y: from.y + ((to.y - from.y) * s) / L }); })
        .filter(({ r, s }) => { const p = { x: from.x + ((to.x - from.x) * s) / L, y: from.y + ((to.y - from.y) * s) / L }; return !(endsAt(p, r) && amid(p)); })
        .sort((p, q) => Math.abs(p.s) - Math.abs(q.s))[0];
      if (!hit) continue;
      const s = hit.s - PAST, p = { x: from.x + ((to.x - from.x) * s) / L, y: from.y + ((to.y - from.y) * s) / L };
      if (end === "a") a = p; else b = p;
      onSloped[end] = endsAt(p, hit.r) ? "holds" : "rests";
    }
    if (a !== bm.a || b !== bm.b) {
      const nb: Beam = { ...bm, a, b, onSloped, length: Math.round(Math.hypot(b.x - a.x, b.y - a.y)) };
      beams = beams.map((o) => (o === bm ? nb : o));
      fitted.push(bm.id);
      continue;
    }
    const twice = runs.some((r) => toSeg(bm.a, r.a, r.b) < 500 && toSeg(bm.b, r.a, r.b) < 500);
    if (!carries && (twice || !slabBeside(bm.a, bm.b))) { beams = others; out.push(bm.id); }
  }
  return { beams, fitted, out };
}

/**
 * Marks the cells a sloped edge cuts, and puts the weight of every piece of
 * slab outside the grid on the panel beside it.
 */
export function applySlabEdges(layout: Layout, offAxis: OffAxisWall[], edges: Segment[], inputs: DesignInputs, walls?: Wall[], keepBeams?: Record<string, boolean>): Layout {
  const cells = findEdgeCells(layout, offAxis, edges, walls);
  if (!cells.length) return markOutlines(layout);
  const perM2 = PIECE_THICKNESS * CONCRETE + inputs.floorCover + LIVE_AS_DEAD * inputs.liveLoad; // kN/m², as a dead load
  const extra = new Map<string, number>();
  for (const c of cells) if (!c.inside && c.panel) extra.set(c.panel, (extra.get(c.panel) ?? 0) + c.area * perM2);
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const slabs = layout.slabs.map((p0) => {
    const p = extra.has(p0.id) ? { ...p0, wallLoad: Math.round(((p0.wallLoad ?? 0) + extra.get(p0.id)!) * 10) / 10 } : p0;
    // the panel's real slab: its cells less what the edge cuts away
    const mine = cells.filter((c) => c.inside && c.xi >= p.xi && c.xi < p.xi2 && c.yi >= p.yi && c.yi < p.yi2);
    if (!mine.length) return p;
    let whole = 0;
    for (let i = p.xi; i < p.xi2; i++) for (let j = p.yi; j < p.yi2; j++) if (layout.inside[i]?.[j]) whole += ((xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j])) / 1e6;
    const cutAway = mine.reduce((s, c) => s + c.cut, 0);
    let area = Math.round((whole - cutAway) * 100) / 100;
    if (!(whole > 0) || area <= 0) return p;
    // its outline, when one polygon holds it: the panel's own outline cut by each wall line in turn —
    // kept only if its area is the area found cell by cell (two walls meeting inside a panel can leave a shape the cuts do not give)
    // (an L-shaped panel with no outline of its own gets none here: its rectangle is not its shape — the geometry
    // check found one lying 1.6 m² on its neighbour when the rectangle was used)
    let poly: Pt[] = p.poly ?? (p.irregular ? [] : [{ x: p.min.x, y: p.min.y }, { x: p.max.x, y: p.min.y }, { x: p.max.x, y: p.max.y }, { x: p.min.x, y: p.max.y }]);
    const done: string[] = [];
    for (const c of mine) {
      const key = `${Math.round(c.line.nx * 100)},${Math.round(c.line.ny * 100)},${Math.round((c.line.a.x * c.line.nx + c.line.a.y * c.line.ny) / 50)}`;
      if (done.includes(key)) continue;
      done.push(key);
      poly = clipHalfPlane(poly, c.line.a, { x: c.line.nx, y: c.line.ny });
    }
    const own = poly.length >= 3 ? outlineArea(poly) / 1e6 : 0;
    let sound = poly.length >= 3 && Math.abs(own - area) <= Math.max(0.05, 0.005 * area);
    // The wall's line also shaves slivers off cells too small to be counted (MIN_AREA): the outline is then a little
    // less than the sum over the cells, and it is the outline that is right. (A mosque's corner slab lost its shape
    // to 0.1 m² and was drawn and designed as the box round it.) One wall only: two can leave a shape neither gives.
    if (!sound && done.length === 1 && poly.length >= 3 && own < area && area - own <= MIN_AREA && simplePolygon(poly)) { sound = true; area = Math.round(own * 100) / 100; }
    const q = { ...p, area, cutFactor: Math.round((area / whole) * 1000) / 1000 };
    if (sound) { q.poly = poly; q.shape = shapeName(poly); } else delete q.poly;
    return q;
  });
  const pieces = cells.filter((c) => !c.inside), cuts = cells.filter((c) => c.inside);
  const sum = (list: EdgeCell[], f: (c: EdgeCell) => number) => Math.round(list.reduce((s, c) => s + f(c), 0) * 10) / 10;
  const warnings = [...layout.warnings];
  if (pieces.length) warnings.push(`edge-pieces:${sum(pieces, (c) => c.area)}`);
  if (cuts.length) warnings.push(`edge-cut:${sum(cuts, (c) => c.cut)}`);
  // the grid's beams left standing beyond the edge: out, and said
  const beyond = beamsBeyondEdges(layout, cells, keepBeams, () => hostEdgeCells(onHostGrid(layout)!.layout, offAxis, edges, walls));
  if (beyond.length) warnings.push(`edge-beams-out:${beyond.map((b) => b.id).join("، ")}`);
  const left = beyond.length ? layout.beams.filter((b) => !beyond.includes(b)) : layout.beams;
  // …and those that hang in the air at it: ended on the beam under the sloped wall
  const shaped: Layout = { ...layout, beams: left, slabs, edgeCells: cells };
  const fit = fitBeamsToEdges(shaped, beamRuns(shaped, offAxis).filter((r) => r.length >= 1500 && touchesFloor(shaped, r)), keepBeams);
  if (fit.out.length) warnings.push(`edge-beams-out:${fit.out.join("، ")}`);
  if (fit.fitted.length) warnings.push(`edge-beams-fitted:${fit.fitted.join("، ")}`);
  const brackets = fit.beams.filter((b) => b.onSloped?.a === "holds" || b.onSloped?.b === "holds").map((b) => b.id);
  if (brackets.length) warnings.push(`edge-bracket:${brackets.join("، ")}`);
  const beams = fit.fitted.length || fit.out.length ? fit.beams : left;
  // an end said to have no column under it, where no beam ends any more: nothing is left there to warn of
  const node = new Map<string, Pt>(layout.grid.x.flatMap((x) => layout.grid.y.map((y) => [`edge-without-column:${x.id}${y.id}`, { x: x.pos, y: y.pos }] as const)));
  const said = warnings.filter((w) => { const p = node.get(w); return !p || beams.some((b) => [b.a, b.b].some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 150)); });
  return markOutlines({ ...shaped, beams, warnings: said });
}

/**
 * For every panel that carries its outline: which of its sides the slab runs on past (a neighbouring panel lies
 * 30 cm beyond the side's middle), and the wells inside it. The plate analysis of the panel is held by these.
 */
export function markOutlines(layout: Layout): Layout {
  if (!layout.slabs.some((p) => p.poly)) return layout;
  const shapeOf = (p: Layout["slabs"][number]): Pt[] => p.poly ?? [{ x: p.min.x, y: p.min.y }, { x: p.max.x, y: p.min.y }, { x: p.max.x, y: p.max.y }, { x: p.min.x, y: p.max.y }];
  const slabs = layout.slabs.map((p) => {
    if (!p.poly) return p;
    const poly = p.poly;
    const edgeCont = poly.map((a, k) => {
      const b = poly[(k + 1) % poly.length], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, nx = (-(b.y - a.y) / L) * 300, ny = ((b.x - a.x) / L) * 300;
      // the point beyond the side: the one of the two that is not in this panel
      const out = pointInPolygon({ x: m.x + nx, y: m.y + ny }, poly) ? { x: m.x - nx, y: m.y - ny } : { x: m.x + nx, y: m.y + ny };
      return layout.slabs.some((o) => o.id !== p.id && out.x > o.min.x && out.x < o.max.x && out.y > o.min.y && out.y < o.max.y && pointInPolygon(out, shapeOf(o)));
    });
    const wells = (layout.openings ?? []).filter((o) => pointInPolygon(o.at, poly));
    return { ...p, edgeCont, ...(wells.length ? { wells: wells.map((o) => ({ at: o.at, w: o.w, h: o.h })) } : {}) };
  });
  return { ...layout, slabs };
}
