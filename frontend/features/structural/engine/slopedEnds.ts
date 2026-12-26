// Every end of a beam under a sloped wall on something.
//
// Such a beam ended where its wall ends (slopedBeams.ts): in the middle of a slab, held by a support that is not there.
// Seen on 121 of the 392 floor plans of Drawing 2 that were designed. The same order an engineer follows for the beams
// of the grid (beamEnds.ts):
//   1. a short piece past the last support is dropped: the wall over it stands on the slab, which already carries it;
//   2. the beam is run on along its own line, over floor all the way, to the next column or beam;
//   3. failing that, the piece past the last support is dropped, where it is inside the floor;
//   4. a short wall in the middle of a slab, that would need more new beam than it is long, gets none;
//   5. anything else is left as it is, and said: the engineer decides. No column is made up here.
// Two sloped walls meeting end to end are left alone: that corner needs a column, or his word.
import type { Layout, Pt } from "./types";
import { pointInPolygon } from "./polygon";

interface Run { a: Pt; b: Pt; length: number }
export interface EndsOf {
  /** may a grid beam hold this one? (not the one that itself rests on a sloped beam there) */
  holds: (beam: Layout["beams"][number]) => boolean;
  /** the longest span given to such a beam, mm */
  maxSpan: number;
  columnReach: number;
  beamReach: number;
  minRun: number;
}

const SHORT_TAIL = 1000; // mm, as for the grid's beams
const ON_LINE = 400; // mm: a column this near the line stands on it
const MEET = 600; // mm: two sloped walls whose ends are this near meet there
const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
function toSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

/** The runs with their ends on supports. `wall` is the run as the wall has it, where the beam is no longer that; `onSlab`: walls left without a beam. */
export function holdSlopedEnds<R extends Run>(layout: Layout, given: R[], o: EndsOf): { runs: (R & { wall?: { a: Pt; b: Pt } })[]; onSlab: R[] } {
  type Held = R & { wall?: { a: Pt; b: Pt } };
  let runs: Held[] = given.map((r) => ({ ...r }));
  const onSlab: R[] = [], source = new Map<Held, R>(runs.map((r, i) => [r, given[i]]));
  const inSlab = (p: Pt) => layout.slabs.some((s) => p.x >= s.min.x && p.x <= s.max.x && p.y >= s.min.y && p.y <= s.max.y && (!s.poly || pointInPolygon(p, s.poly)));
  const inWell = (p: Pt) => (layout.openings ?? []).some((w) => Math.abs(p.x - w.at.x) < w.w / 2 && Math.abs(p.y - w.at.y) < w.h / 2);

  const change = (r: Held): "same" | "changed" | "gone" => {
    const L = r.length, ux = (r.b.x - r.a.x) / L, uy = (r.b.y - r.a.y) / L;
    const at = (s: number): Pt => ({ x: r.a.x + ux * s, y: r.a.y + uy * s });
    const others = runs.filter((q) => q !== r);
    /** where the line of the beam meets a support, along it */
    const stops: number[] = [];
    for (const c of layout.columns) if (Math.abs((c.at.x - r.a.x) * -uy + (c.at.y - r.a.y) * ux) <= ON_LINE) stops.push((c.at.x - r.a.x) * ux + (c.at.y - r.a.y) * uy);
    const cross = (c: Pt, d: Pt, through = 0) => {
      const sx = d.x - c.x, sy = d.y - c.y, den = ux * sy - uy * sx;
      if (Math.abs(den) < 1e-6 * Math.hypot(sx, sy)) return;
      const v = ((c.x - r.a.x) * uy - (c.y - r.a.y) * ux) / den;
      const near = through / Math.hypot(sx, sy); // (a sloped beam that ENDS on this one rests on it, and does not hold it)
      if (v >= near - 1e-9 && v <= 1 - near + 1e-9) stops.push(((c.x - r.a.x) * sy - (c.y - r.a.y) * sx) / den);
    };
    const grid = layout.beams.filter(o.holds);
    for (const b of grid) cross(b.a, b.b);
    for (const q of others) cross(q.a, q.b, MEET);
    const held = (p: Pt) => layout.columns.some((c) => dist(c.at, p) <= o.columnReach) || grid.some((b) => toSeg(p, b.a, b.b) <= o.beamReach) || others.some((q) => toSeg(p, q.a, q.b) <= ON_LINE && dist(p, q.a) > MEET && dist(p, q.b) > MEET);
    const meets = (p: Pt) => others.some((q) => dist(p, q.a) <= MEET || dist(p, q.b) <= MEET);
    const along = (from: number, to: number, ok: (p: Pt) => boolean) => { const n = Math.max(2, Math.ceil(Math.abs(to - from) / 200)); for (let k = 0; k < n; k++) if (!ok(at(from + ((to - from) * (k + 0.5)) / n))) return false; return true; };
    const side = (p: Pt, d: number): Pt => ({ x: p.x - uy * d, y: p.y + ux * d });
    /** floor under the line: on either side of it, so that the slab's own edge counts */
    const overFloor = (from: number, to: number) => along(from, to, (p) => !inWell(p) && (inSlab(side(p, 200)) || inSlab(side(p, -200))));
    /** inside the floor, slab on both sides, and no grid beam nor other sloped beam resting on it: the wall there can stand on the slab */
    const canDrop = (from: number, to: number) =>
      along(from, to, (p) => inSlab(side(p, 400)) && inSlab(side(p, -400))) &&
      !others.some((q) => [q.a, q.b].some((p) => toSeg(p, at(from), at(to)) <= ON_LINE)) &&
      !layout.beams.some((b) => (["a", "b"] as const).some((e) => { if (b.onSloped?.[e] !== "rests" || toSeg(b[e], r.a, r.b) > 150) return false; const s = (b[e].x - r.a.x) * ux + (b[e].y - r.a.y) * uy; return s >= Math.min(from, to) - 150 && s <= Math.max(from, to) + 150; }));
    const next = (out: 1 | -1) => { const ahead = stops.map((s) => (out > 0 ? s - L : -s)).filter((d) => d > 1).sort((p, q) => p - q)[0]; return ahead === undefined || !overFloor(out > 0 ? L : 0, out > 0 ? L + ahead : -ahead) ? null : ahead; };
    const limit = o.maxSpan * 1.05;
    const set = (lo: number, hi: number): "changed" | "gone" => {
      if (hi - lo < o.minRun) return "gone";
      const wall = r.wall ?? { a: r.a, b: r.b }, a = at(lo), b = at(hi);
      Object.assign(r, { a, b, length: hi - lo, wall });
      return "changed";
    };

    const loose = { lo: !held(r.a) && !meets(r.a), hi: !held(r.b) && !meets(r.b) };
    if (!loose.lo && !loose.hi) return "same";
    const inside = stops.filter((s) => s > 1 && s < L - 1).sort((p, q) => p - q);
    if (loose.lo && loose.hi && !inside.length) {
      // nothing under it anywhere: from beam to beam, or on the slab
      const lo = next(-1), hi = next(1);
      if (lo === null || hi === null || L + lo + hi > limit) return "same";
      if (lo + hi > L && canDrop(0, L)) return "gone";
      return set(-lo, L + hi);
    }
    for (const out of [1, -1] as const) {
      if (!(out > 0 ? loose.hi : loose.lo)) continue;
      const end = out > 0 ? L : 0, last = inside.length ? (out > 0 ? inside[inside.length - 1] : inside[0]) : out > 0 ? 0 : L; // (no support between: the other end, which is held)
      const tail = Math.abs(end - last), back = () => (out > 0 ? set(0, last) : set(last, L));
      if (tail <= SHORT_TAIL && canDrop(last, end)) return back();
      const on = next(out);
      if (on !== null && tail + on <= limit) return out > 0 ? set(0, L + on) : set(-on, L);
      // (with no support between, only when the other end is really held: where it only meets another wall, the corner is the question)
      if ((inside.length || held(out > 0 ? r.a : r.b)) && canDrop(last, end)) return back();
    }
    return "same";
  };

  // one change at a time: a beam run on may be what holds the end of another
  for (let guard = 0; guard < 4 * given.length + 4; guard++) {
    let moved = false;
    for (const r of runs) {
      const c = change(r);
      if (c === "same") continue;
      if (c === "gone") { onSlab.push(source.get(r)!); runs = runs.filter((q) => q !== r); }
      moved = true;
      break;
    }
    if (!moved) break;
  }
  return { runs, onSlab };
}
