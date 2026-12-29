// What holds a stair, as far as the floor's plan shows it. The flight's foot rests on a beam of the floor and its far
// end on the landing beam; the floor beam used to be designed for an ordinary slab in the stair's bay, and the
// landing beam's two ends were left for the engineer to look for without a word on what stands near them.
//
// Nothing is invented here: the beam and the columns are the layout's own. Where the foot of the flight stands clear
// of its beam, or an end of the landing beam meets no column, that is said, with the distance.
import type { DesignInputs, Layout } from "./types";
import type { Stair, StairDesign } from "./stairs";
import { floorEnd } from "./stairEnds";

/** a floor beam further than this from the foot of the flight does not carry it, mm */
const FOOT_REACH = 1500;
/** a foot nearer than this to the beam's centre line stands on it, mm */
export const FOOT_ON = 300;
/** a column this near an end of the landing beam can hold it, mm (to the column's face) */
const END_REACH = 300;

export interface StairSupports {
  /** the floor beam nearest the flights' foot, how far the foot is from its centre line, and the reaction put on it, kN (ultimate) */
  floor: { beam: string; gap: number; reaction: number } | null;
  /** the two ends of the landing beam: the column nearest each, and how far its face is */
  ends: { column: string | null; gap: number; held: boolean }[];
}

/** The supports of a stair on one floor; null for a stair at an angle, or one flight only (its two ends are not known). */
export function stairSupports(s: Stair, d: Pick<StairDesign, "wu" | "span">, layout: Layout): StairSupports | null {
  if (s.angle || s.flights.some((f) => f.angle)) return null;
  const long = s.flights.reduce((a, b) => (b.treads * b.going > a.treads * a.going ? b : a));
  const run = s.flights.filter((f) => f.dir === long.dir);
  if (run.length < 2) return null;
  const u = long.dir === "X" ? "x" : "y", v = long.dir === "X" ? "y" : "x"; // along the flights, across them
  const lo = Math.min(...run.map((f) => f.min[u])), hi = Math.max(...run.map((f) => f.max[u]));
  const vLo = Math.min(...run.map((f) => f.min[v])), vHi = Math.max(...run.map((f) => f.max[v]));
  // the floor beams across the flights, beyond either end, reaching over at least half their width
  const near = layout.beams.flatMap((b) => {
    if (b.axis === long.dir || Math.abs(b.a[u] - b.b[u]) > 1) return [];
    const over = Math.min(vHi, Math.max(b.a[v], b.b[v])) - Math.max(vLo, Math.min(b.a[v], b.b[v]));
    if (over < 0.5 * (vHi - vLo)) return [];
    const atHi = Math.abs(b.a[u] - hi) <= Math.abs(b.a[u] - lo);
    return [{ b, atHi, gap: Math.abs(b.a[u] - (atHi ? hi : lo)) }];
  }).filter((q) => q.gap <= FOOT_REACH).sort((p, q) => p.gap - q.gap);
  // the end that opens on the floor is the foot's; the beam of the outer wall behind the landing was taken for it when it
  // stood nearer, and the landing beam was then looked for on the floor's side (P-254)
  const end = floorEnd(s, layout);
  const foot = (end ? near.filter((q) => q.atHi === (end === "hi")) : near)[0] ?? null;
  // each flight brings half its load: one starts at this floor, the other arrives at it
  const reaction = Math.round((d.wu * (d.span / 1000) * run.reduce((w, f) => w + f.width / 1000, 0)) / 2);
  const floor = foot ? { beam: foot.b.id, gap: Math.round(foot.gap), reaction } : null;
  // the landing is at the other end; with no floor beam its side is not known
  const ends: StairSupports["ends"] = [];
  if (foot) {
    const at = foot.atHi ? lo - long.width : hi + long.width;
    for (const e of [vLo, vHi]) {
      const p = long.dir === "X" ? { x: at, y: e } : { x: e, y: at };
      let best: { id: string; gap: number } | null = null;
      for (const c of layout.columns) {
        const half = Math.max(c.arch?.w ?? 250, c.arch?.h ?? 250) / 2;
        const gap = Math.max(0, Math.hypot(c.at.x - p.x, c.at.y - p.y) - half);
        if (!best || gap < best.gap) best = { id: c.id, gap };
      }
      ends.push({ column: best?.id ?? null, gap: Math.round(best?.gap ?? 0), held: !!best && best.gap <= END_REACH });
    }
  }
  return { floor, ends };
}

/** The flights' reactions on this floor's beams, each flight's at its middle (m along the beam), ultimate. */
export function stairLoadsOnGrid(layout: Layout, inputs: DesignInputs, design: (s: Stair, inputs: DesignInputs) => StairDesign): Map<string, { at: number; P: number; from: string }[]> {
  const out = new Map<string, { at: number; P: number; from: string }[]>();
  for (const s of layout.stairs ?? []) {
    const d = design(s, inputs), sup = stairSupports(s, d, layout);
    if (!sup?.floor) continue;
    const dir = s.flights.reduce((a, b) => (b.treads * b.going > a.treads * a.going ? b : a)).dir, v = dir === "X" ? "y" : "x";
    for (const f of s.flights.filter((k) => k.dir === dir))
      out.set(sup.floor.beam, [...(out.get(sup.floor.beam) ?? []), { at: (f.min[v] + f.max[v]) / 2000, P: (d.wu * (d.span / 1000) * (f.width / 1000)) / 2, from: s.id }]);
  }
  return out;
}