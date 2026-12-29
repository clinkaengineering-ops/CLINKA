// The beams round a stair that comes up in the middle of a slab. The floor's own beams run on its walls and columns; a
// stair inside a flat stands clear of them, and the slab was designed whole, with a hole of 3 × 3 m in it and nothing
// round the hole (P-259). Each side of the well with no beam near it gets one here, run on to the beams it meets.
//
// They go to the design as beams drawn on the plan do (freeElements.ts): sized, drawn, listed, their reactions put on the
// beams that hold them. The panel is still designed whole as before, so nothing is taken off its other beams.
import type { FreeBeam } from "./freeElements";
import type { Layout, Pt } from "./types";

/** a well smaller than this, either way, is trimmed by bars (slabDetailing.ts), mm */
const LEAST_WELL = 1500;
/** a beam this near a side of the well carries that side, mm */
const NEAR = 700;
/** the longest beam given without asking, mm: past it a column is wanted, and that is the engineer's */
const LONGEST = 8000;
export const TRIMMER_KEY = "stair:";

interface Line { axis: "X" | "Y"; at: number; lo: number; hi: number }

export function stairTrimmers(layout: Layout): FreeBeam[] {
  const out: FreeBeam[] = [], xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const lineOf = (a: Pt, b: Pt): Line | null => {
    if (Math.abs(a.y - b.y) < 50) return { axis: "X", at: (a.y + b.y) / 2, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) };
    if (Math.abs(a.x - b.x) < 50) return { axis: "Y", at: (a.x + b.x) / 2, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) };
    return null;
  };
  const lines = [...layout.beams, ...(layout.freeBeams ?? [])].flatMap((b) => lineOf(b.a, b.b) ?? []);
  const floor = (x: number, y: number) => layout.slabs.some((p) => x > p.min.x && x < p.max.x && y > p.min.y && y < p.max.y) && xs.length > 1 && ys.length > 1;
  for (const s of layout.stairs ?? []) {
    if (s.angle || s.flights.some((f) => f.angle) || Math.min(s.max.x - s.min.x, s.max.y - s.min.y) < LEAST_WELL) continue;
    const { min, max } = s, k = 300;
    const sides = [
      { axis: "X" as const, at: min.y, lo: min.x, hi: max.x, name: "bottom", out: { x: (min.x + max.x) / 2, y: min.y - k } },
      { axis: "X" as const, at: max.y, lo: min.x, hi: max.x, name: "top", out: { x: (min.x + max.x) / 2, y: max.y + k } },
      { axis: "Y" as const, at: min.x, lo: min.y, hi: max.y, name: "left", out: { x: min.x - k, y: (min.y + max.y) / 2 } },
      { axis: "Y" as const, at: max.x, lo: min.y, hi: max.y, name: "right", out: { x: max.x + k, y: (min.y + max.y) / 2 } },
    ];
    const held = (q: (typeof sides)[number]) => lines.reduce((t, l) => t + (l.axis === q.axis && Math.abs(l.at - q.at) <= NEAR ? Math.max(0, Math.min(l.hi, q.hi) - Math.max(l.lo, q.lo)) : 0), 0) >= 0.6 * (q.hi - q.lo);
    // from the well's side on, both ways, to the first beam that crosses its line
    const run = (q: (typeof sides)[number]): { lo: number; hi: number } | null => {
      const across = lines.filter((l) => l.axis !== q.axis && l.lo <= q.at + 100 && l.hi >= q.at - 100).map((l) => l.at);
      const lo = Math.max(...across.filter((v) => v <= q.lo + 300)), hi = Math.min(...across.filter((v) => v >= q.hi - 300));
      return Number.isFinite(lo) && Number.isFinite(hi) && hi - lo <= LONGEST ? { lo, hi } : null;
    };
    const wanted = sides.filter((q) => floor(q.out.x, q.out.y) && !held(q));
    // the one with the shorter way to go first: the others may then stop at it
    while (wanted.length) {
      const next = wanted.map((q) => ({ q, r: run(q) })).filter((w) => w.r).sort((a, b) => a.r!.hi - a.r!.lo - (b.r!.hi - b.r!.lo))[0];
      if (!next) break;
      wanted.splice(wanted.indexOf(next.q), 1);
      const { q, r } = next, X = q.axis === "X";
      out.push({ uid: `${TRIMMER_KEY}${s.id}:${q.name}`, a: X ? { x: r!.lo, y: q.at } : { x: q.at, y: r!.lo }, b: X ? { x: r!.hi, y: q.at } : { x: q.at, y: r!.hi } });
      lines.push({ axis: q.axis, at: q.at, lo: r!.lo, hi: r!.hi });
    }
  }
  return out;
}

/** The floor with those beams on it, and said; a flat slab trims its wells with bars and has none. */
export function withStairTrimmers(layout: Layout, system?: string): Layout {
  if (system === "flat" || !layout.stairs?.length || !layout.beams.length) return layout;
  const more = stairTrimmers(layout);
  return more.length ? { ...layout, freeBeams: [...(layout.freeBeams ?? []), ...more], warnings: [...layout.warnings, `stair-trimmers:${more.length}`] } : layout;
}
