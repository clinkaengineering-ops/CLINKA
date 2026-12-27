// A plan drawn wholly at an angle (a building set to its street, a mosque to
// the qibla) is turned onto the axes before anything reads it.
//
// The layout stands on axes along X and Y. When most of a plan's walls share
// one other angle, the building is not irregular — only its drawing is turned.
// Turning it back by that angle makes its walls horizontal and vertical, and
// the whole design then works as for any other plan. The sheets come out in
// the turned position, and say by how much.
import { moveSymbols } from "./symbols";
import type { ParsedDrawing, Pt } from "./types";
import { unreadGeometry } from "./unread";
import { detectWalls } from "./walls";

/**
 * The angle (degrees, 8…82) the plan's walls make with the axes when the plan
 * is turned as a whole, else null. Found to the degree by unreadGeometry, then
 * refined to a tenth from the long lines near that angle.
 */
export function levelAngle(d: ParsedDrawing): number | null {
  if (d.leveledBy !== undefined) return null;
  const u = unreadGeometry(d);
  const k = u.rotatedBy;
  if (k === null) return null;
  // with hatches and other patterns left out, sloped walls must still weigh against
  // the straight ones: a sheet on its axes under a crossed hatch has none left
  if (u.sloped.length < 0.5 * u.straightLength) return null;
  let sum = 0, weight = 0;
  for (const s of d.segments) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, len = Math.hypot(dx, dy);
    if (len < 1500) continue;
    let a = (Math.atan2(dy, dx) * 180) / Math.PI;
    a = ((a % 90) + 90) % 90;
    if (Math.abs(a - k) > 2) continue;
    sum += a * len;
    weight += len;
  }
  const angle = weight > 0 ? Math.round((sum / weight) * 10) / 10 : k;
  // the proof: turned by this angle, far more walls are read than as drawn. A
  // plan on its axes under a heavy sloped hatch fails this and is left alone.
  const before = detectWalls(d).length, after = detectWalls(rotateDrawing(d, angle)).length;
  return after >= 8 && after >= 1.5 * before ? angle : null;
}

/** The drawing turned by −deg about the middle of its bounds. */
export function rotateDrawing(d: ParsedDrawing, deg: number): ParsedDrawing {
  const c = Math.cos((-deg * Math.PI) / 180), s = Math.sin((-deg * Math.PI) / 180);
  const ox = (d.bounds.min.x + d.bounds.max.x) / 2, oy = (d.bounds.min.y + d.bounds.max.y) / 2;
  const R = (p: Pt): Pt => ({ x: ox + (p.x - ox) * c - (p.y - oy) * s, y: oy + (p.x - ox) * s + (p.y - oy) * c });
  const segments = d.segments.map((g) => ({ ...g, a: R(g.a), b: R(g.b) }));
  const turn = (a: number) => (((a - deg) % 360) + 360) % 360;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const g of segments) for (const p of [g.a, g.b]) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const bounds = segments.length ? { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } } : d.bounds;
  return {
    ...d,
    segments,
    arcs: d.arcs.map((a) => ({ ...a, c: R(a.c), start: turn(a.start), end: turn(a.end) })),
    texts: d.texts.map((t) => ({ ...t, at: R(t.at) })),
    fills: d.fills?.map((f) => ({ ...f, pts: f.pts.map(R) })),
    ...(d.dims ? { dims: d.dims.map((m) => { const o = R({ x: 0, y: 0 }), v = R(m.dir); return { ...m, a: R(m.a), b: R(m.b), dir: { x: v.x - o.x, y: v.y - o.y } }; }) } : {}),
    ...(d.symbols ? { symbols: moveSymbols(d.symbols, R) } : {}),
    bounds,
    leveledBy: deg,
  };
}

/** The plan on the axes: turned when it is drawn at an angle as a whole, else as it is. */
export function levelDrawing(d: ParsedDrawing): ParsedDrawing {
  const a = levelAngle(d);
  return a === null ? d : rotateDrawing(d, a);
}
