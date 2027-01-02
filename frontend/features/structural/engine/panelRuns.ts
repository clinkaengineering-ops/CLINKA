// The bars of a panel that is not a rectangle, cut to its outline (DL-13: they were those of the whole rectangle round it).
import type { Pt } from "./types";

/** bars are cut in steps of this much, upwards, so that the schedule has a few lengths and not one a bar, mm */
const STEP = 200;
/** a corner shorter than this takes no bar of its own, mm */
const LEAST = 300;

/** the stretches of a line across a closed outline, mm: along X at this y, or along Y at this x */
export function stretches(poly: Pt[], along: "x" | "y", at: number): number[] {
  const over = along === "x" ? "y" : "x", cuts: number[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    if (p[over] > at === q[over] > at) return;
    cuts.push(p[along] + ((at - p[over]) / (q[over] - p[over])) * (q[along] - p[along]));
  });
  cuts.sort((a, b) => a - b);
  return cuts.flatMap((c, i) => (i % 2 === 0 && i + 1 < cuts.length ? [cuts[i + 1] - c] : []));
}

/** The bars that run along X or Y at this spacing in the outline: how many of each length, the longest first. */
export function panelRuns(poly: Pt[], along: "x" | "y", spacing: number): { count: number; run: number }[] {
  const over = along === "x" ? "y" : "x", v = poly.map((p) => p[over]), lo = Math.min(...v), hi = Math.max(...v);
  const n = Math.max(1, Math.ceil((hi - lo) / spacing)), by = new Map<number, number>();
  // (one bar in the middle of each of the strips it stands for)
  for (let i = 0; i < n; i++)
    for (const s of stretches(poly, along, lo + ((i + 0.5) * (hi - lo)) / n)) if (s >= LEAST) { const r = Math.ceil(s / STEP - 1e-6) * STEP; by.set(r, (by.get(r) ?? 0) + 1); }
  return [...by].map(([run, count]) => ({ count, run })).sort((a, b) => b.run - a.run);
}
