// The geometry of DXF entities that are not plain lines, as points and arcs: the frame a block or a mirrored plane
// puts them in, and the shapes themselves (a polyline's bulge, a multiline, an ellipse, a spline, a hatch's edge).
// Pure functions on the entity's own code/value pairs; dxfParser.ts decides what each becomes.
import type { Pt } from "./types";

export type Pair = { code: number; value: string };

/** x' = a·x + c·y + e, y' = b·x + d·y + f: a move, a turn, a scale and a mirror, exactly, however blocks are nested */
export interface Frame { a: number; b: number; c: number; d: number; e: number; f: number }

export const IDENTITY: Frame = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
export const move = (x: number, y: number): Frame => ({ a: 1, b: 0, c: 0, d: 1, e: x, f: y });
export const scale = (x: number, y: number): Frame => ({ a: x, b: 0, c: 0, d: y, e: 0, f: 0 });
export const turn = (r: number): Frame => ({ a: Math.cos(r), b: Math.sin(r), c: -Math.sin(r), d: Math.cos(r), e: 0, f: 0 });
/** a plane seen from behind (extrusion 0,0,−1): its X runs the other way */
export const BEHIND: Frame = scale(-1, 1);

export const apply = (t: Frame, p: Pt): Pt => ({ x: t.a * p.x + t.c * p.y + t.e, y: t.b * p.x + t.d * p.y + t.f });

/** the frames one after another: the last is applied first */
export function chain(...frames: Frame[]): Frame {
  return frames.reduce((o, i) => ({
    a: o.a * i.a + o.c * i.b, b: o.b * i.a + o.d * i.b,
    c: o.a * i.c + o.c * i.d, d: o.b * i.c + o.d * i.d,
    e: o.a * i.e + o.c * i.f + o.e, f: o.b * i.e + o.d * i.f + o.f,
  }));
}

export interface Bow { c: Pt; r: number; start: number; end: number }

const DEG = 180 / Math.PI;

/** an arc (degrees, anticlockwise from start to end) in a frame: turned with it, and run the other way round by a mirror */
export function bowIn(t: Frame, w: Bow): Bow {
  const phi = Math.atan2(t.b, t.a) * DEG, mirrored = t.a * t.d - t.b * t.c < 0;
  const full = w.start === 0 && w.end === 360;
  return {
    c: apply(t, w.c), r: w.r * Math.hypot(t.a, t.b),
    ...(full ? { start: 0, end: 360 } : mirrored ? { start: phi - w.end, end: phi - w.start } : { start: w.start + phi, end: w.end + phi }),
  };
}

export const sweepOf = (w: { start: number; end: number }) => { const s = (w.end - w.start) % 360; return s <= 0 ? s + 360 : s; };

/** points along an arc, its two ends included, no more than `step` degrees apart */
export function bowPoints(w: Bow, step: number): Pt[] {
  const s = sweepOf(w), n = Math.max(1, Math.ceil(s / step - 1e-9));
  return Array.from({ length: n + 1 }, (_, k) => { const g = (w.start + (s * k) / n) / DEG; return { x: w.c.x + w.r * Math.cos(g), y: w.c.y + w.r * Math.sin(g) }; });
}

/** the arc a polyline's bulge makes from p to q: bulge = tan(sweep / 4), positive anticlockwise */
export function bulgeBow(p: Pt, q: Pt, bulge: number): Bow | null {
  const dx = q.x - p.x, dy = q.y - p.y, L = Math.hypot(dx, dy);
  if (L < 1e-9 || !Number.isFinite(bulge) || Math.abs(bulge) < 1e-6) return null;
  const h = (1 - bulge * bulge) / (4 * bulge);
  const c = { x: (p.x + q.x) / 2 - dy * h, y: (p.y + q.y) / 2 + dx * h };
  const at = (z: Pt) => Math.atan2(z.y - c.y, z.x - c.x) * DEG;
  return { c, r: (L * (1 + bulge * bulge)) / (4 * Math.abs(bulge)), ...(bulge > 0 ? { start: at(p), end: at(q) } : { start: at(q), end: at(p) }) };
}

export interface Corner extends Pt { bulge: number }

/** an LWPOLYLINE's corners in order, each with the bulge of the side that leaves it */
export function corners(pairs: Pair[]): Corner[] {
  const out: Corner[] = [];
  for (const p of pairs) {
    const last = out[out.length - 1];
    if (p.code === 10) out.push({ x: parseFloat(p.value), y: 0, bulge: 0 });
    else if (last && p.code === 20) last.y = parseFloat(p.value);
    else if (last && p.code === 42) last.bulge = parseFloat(p.value) || 0;
  }
  return out;
}

/**
 * The lines of a multiline: one per element and stretch. Each vertex gives the direction of its stretch and of its
 * mitre, and per element the distance along the mitre, then where its line starts and stops along the stretch —
 * more than one start and stop where the multiline was cut (at a door).
 */
export function multiline(pairs: Pair[]): [Pt, Pt][] {
  interface Vertex { p: Pt; dir: Pt; mitre: Pt; el: number[][] }
  const vs: Vertex[] = [];
  let closed = false, el: number[] | null = null;
  for (const { code, value } of pairs) {
    const v = parseFloat(value), last = vs[vs.length - 1];
    if (code === 71) closed = (v & 2) === 2;
    else if (code === 11) { vs.push({ p: { x: v, y: 0 }, dir: { x: 0, y: 0 }, mitre: { x: 0, y: 0 }, el: [] }); el = null; }
    else if (!last) continue;
    else if (code === 21) last.p.y = v;
    else if (code === 12) last.dir.x = v;
    else if (code === 22) last.dir.y = v;
    else if (code === 13) last.mitre.x = v;
    else if (code === 23) last.mitre.y = v;
    else if (code === 74) last.el.push((el = []));
    else if (code === 41) el?.push(v);
  }
  const out: [Pt, Pt][] = [];
  for (let i = 0; i < (closed ? vs.length : vs.length - 1); i++) {
    const A = vs[i], B = vs[(i + 1) % vs.length];
    A.el.forEach((par, k) => {
      const oB = B.el[k]?.[0];
      if (!par.length || oB === undefined) return;
      const a = { x: A.p.x + A.mitre.x * par[0], y: A.p.y + A.mitre.y * par[0] }, b = { x: B.p.x + B.mitre.x * oB, y: B.p.y + B.mitre.y * oB };
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-9) return;
      const at = (s: number): Pt => ({ x: a.x + ((b.x - a.x) * s) / L, y: a.y + ((b.y - a.y) * s) / L });
      const cuts = par.length > 1 ? par.slice(1) : [0];
      for (let j = 0; j < cuts.length; j += 2) {
        const s = Math.max(0, cuts[j]), e = Math.min(L, cuts[j + 1] ?? L);
        if (e - s > 1e-9) out.push([s === 0 ? a : at(s), e === L ? b : at(e)]);
      }
    });
  }
  return out;
}

const first = (pairs: Pair[], code: number, def = 0) => { const p = pairs.find((q) => q.code === code); return p ? parseFloat(p.value) : def; };

/** an ellipse, whole or a part, as points (15° of its own parameter apart). `behind`: drawn on a plane seen from behind */
export function ellipsePoints(pairs: Pair[], behind: boolean): Pt[] {
  const c = { x: first(pairs, 10), y: first(pairs, 20) }, M = { x: first(pairs, 11), y: first(pairs, 21) }, k = first(pairs, 40, 1) * (behind ? -1 : 1);
  const t0 = first(pairs, 41, 0);
  let sweep = first(pairs, 42, 2 * Math.PI) - t0;
  while (sweep <= 1e-9) sweep += 2 * Math.PI;
  if (Math.hypot(M.x, M.y) < 1e-9) return [];
  const n = Math.max(2, Math.ceil((sweep * DEG) / 15 - 1e-6));
  return Array.from({ length: n + 1 }, (_, i) => { const t = t0 + (sweep * i) / n, u = Math.cos(t), v = Math.sin(t) * k; return { x: c.x + M.x * u - M.y * v, y: c.y + M.y * u + M.x * v }; });
}

/** a spline as points: on the curve its knots and control points make, or its fit points when it has no control points */
export function splinePoints(pairs: Pair[]): Pt[] {
  const ctrl: Pt[] = [], fit: Pt[] = [], knots: number[] = [], w: number[] = [];
  for (const { code, value } of pairs) {
    const v = parseFloat(value);
    if (code === 10) ctrl.push({ x: v, y: 0 });
    else if (code === 20 && ctrl.length) ctrl[ctrl.length - 1].y = v;
    else if (code === 11) fit.push({ x: v, y: 0 });
    else if (code === 21 && fit.length) fit[fit.length - 1].y = v;
    else if (code === 40) knots.push(v);
    else if (code === 41) w.push(v);
  }
  const deg = first(pairs, 71, 3), n = ctrl.length;
  if (n < 2) return fit;
  if (n <= deg || knots.length !== n + deg + 1) return fit.length > 1 ? fit : ctrl;
  // straight: its two ends say it all
  const A = ctrl[0], B = ctrl[n - 1], L = Math.hypot(B.x - A.x, B.y - A.y);
  if (L > 1e-9 && ctrl.every((p) => Math.abs((p.x - A.x) * (B.y - A.y) - (p.y - A.y) * (B.x - A.x)) / L < 1e-3 * L)) return [A, B];
  const lo = knots[deg], hi = knots[n], steps = Math.min(64, Math.max(4, 4 * (n - deg)));
  const at = (t: number): Pt => {
    let s = deg;
    while (s < n - 1 && t >= knots[s + 1]) s++;
    const d = Array.from({ length: deg + 1 }, (_, j) => { const i = s - deg + j, q = w[i] ?? 1; return { x: ctrl[i].x * q, y: ctrl[i].y * q, q }; });
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const i = s - deg + j, span = knots[i + deg - r + 1] - knots[i], u = span > 0 ? (t - knots[i]) / span : 0;
      d[j] = { x: d[j - 1].x * (1 - u) + d[j].x * u, y: d[j - 1].y * (1 - u) + d[j].y * u, q: d[j - 1].q * (1 - u) + d[j].q * u };
    }
    return { x: d[deg].x / d[deg].q, y: d[deg].y / d[deg].q };
  };
  return Array.from({ length: steps + 1 }, (_, k) => at(lo + ((hi - lo) * k) / steps));
}

const holds = (ring: Pt[], p: Pt) => {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
  }
  return odd;
};

/** the outlines a hatch fills, each as its own corners (a curved side as points along it); its holes are not filled */
export function hatchOutlines(pairs: Pair[]): Pt[][] {
  const rings = hatchRings(pairs);
  if (rings.length < 2 || rings.length > 400) return rings;
  // a ring inside another is a hole in it, one inside a hole is filled again; rings that only share a side stay
  const mid = (r: Pt[]) => ({ x: r.reduce((s, q) => s + q.x, 0) / r.length, y: r.reduce((s, q) => s + q.y, 0) / r.length });
  const size = (r: Pt[]) => Math.abs(r.reduce((s, q, i) => { const n = r[(i + 1) % r.length]; return s + q.x * n.y - n.x * q.y; }, 0));
  const all = rings.map((r) => ({ r, c: mid(r), s: size(r) }));
  return all.filter((a) => all.filter((b) => b.s > a.s * 1.001 && holds(b.r, a.c)).length % 2 === 0).map((a) => a.r);
}

function hatchRings(pairs: Pair[]): Pt[][] {
  const out: Pt[][] = [];
  let k = pairs.findIndex((p) => p.code === 91);
  if (k < 0) return out;
  while (k < pairs.length) {
    while (k < pairs.length && pairs[k].code !== 92) { if (pairs[k].code === 75) return out; k++; }
    if (k >= pairs.length) break;
    const flag = parseInt(pairs[k++].value, 10), from = k;
    while (k < pairs.length && pairs[k].code !== 92 && pairs[k].code !== 97 && pairs[k].code !== 75) k++;
    const body = pairs.slice(from, k), ring: Pt[] = [];
    if (flag & 2) {
      const cs = corners(body);
      cs.forEach((p, i) => {
        ring.push({ x: p.x, y: p.y });
        const w = p.bulge ? bulgeBow(p, cs[(i + 1) % cs.length], p.bulge) : null;
        if (w) { const q = bowPoints(w, 30).slice(1, -1); ring.push(...(p.bulge > 0 ? q : q.reverse())); }
      });
    } else {
      const starts = body.flatMap((p, i) => (p.code === 72 ? [i] : []));
      starts.forEach((s, i) => {
        const e = body.slice(s + 1, starts[i + 1]), kind = parseInt(body[s].value, 10);
        if (kind === 1) ring.push({ x: first(e, 10), y: first(e, 20) }, { x: first(e, 11), y: first(e, 21) });
        else if (kind === 2) {
          const cw = first(e, 73, 1) === 0, a0 = first(e, 50), a1 = first(e, 51);
          const q = bowPoints({ c: { x: first(e, 10), y: first(e, 20) }, r: first(e, 40), ...(cw ? { start: -a1, end: -a0 } : { start: a0, end: a1 }) }, 30);
          ring.push(...(cw ? q.reverse() : q));
        } else ring.push(...corners(e).map(({ x, y }) => ({ x, y }))); // an ellipse's centre, a spline's control points: near enough for its extent
      });
    }
    const clean = ring.filter((p, i) => { const o = ring[(i + ring.length - 1) % ring.length]; return i === 0 || Math.hypot(p.x - o.x, p.y - o.y) > 1e-9; });
    if (clean.length > 1 && Math.hypot(clean[0].x - clean[clean.length - 1].x, clean[0].y - clean[clean.length - 1].y) <= 1e-9) clean.pop();
    if (clean.length >= 3 && clean.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) out.push(clean);
  }
  return out;
}
