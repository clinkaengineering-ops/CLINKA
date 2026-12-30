// Punching of a raft round a column at its edge. A raft that stops at the plot's limit has columns standing on that very
// line: the concrete is on three sides of them, or on two at a corner, and not all round (P-258).
import type { Pt } from "./types";

export interface PunchRect { x0: number; y0: number; x1: number; y1: number }

const FAR = 4000;
/** how far the raft reaches from a point, each way: left, right, down, up, mm */
export function raftReach(at: Pt, inside: (x: number, y: number) => boolean): [number, number, number, number] {
  const go = (dx: number, dy: number) => { let v = 0; while (v < FAR && inside(at.x + dx * (v + 25), at.y + dy * (v + 25))) v += 25; return v; };
  return [go(-1, 0), go(1, 0), go(0, -1), go(0, 1)];
}

/**
 * What a moment `M` (kN·m) adds to the shear round the column, N/mm²: the section is `a` long along the moment and `b`
 * across it, and starts `back` before the column's centre; `across` and `beside` say which of its sides are there.
 * With all four it is Eq. 6-23 of ECP 203; with fewer, the same integral on the sides it has (Eq. 6-24).
 */
export function bendingShear(M: number, a: number, b: number, d: number, back: number, across: [boolean, boolean], beside: [boolean, boolean]): number {
  if (M <= 0) return 0;
  const ends = [-back, a - back].filter((_, i) => across[i]), n = beside.filter(Boolean).length, mid = a / 2 - back;
  const total = ends.length * b + n * a;
  if (total <= 0) return 0;
  const c = (ends.reduce((s, x) => s + b * x, 0) + n * a * mid) / total;
  const J = ends.reduce((s, x) => s + d * b * (x - c) ** 2, 0) + n * ((d * a ** 3) / 12 + (a * d ** 3) / 12 + d * a * (mid - c) ** 2);
  if (J <= 0) return 0;
  const far = Math.max(...ends.map((x) => Math.abs(x - c)), ...(n ? [c + back, a - back - c] : []));
  return ((1 - 1 / (1 + (2 / 3) * Math.sqrt(a / b))) * M * 1e6 * far) / J;
}

/**
 * The greatest punching stress round a column `w` × `h` (along X and Y, mm) of load `P` (kN) under a net pressure `qu`
 * (kN/m²), N/mm²: the section at d/2 closed round it, or run out to any edge near it — the least favourable of them.
 * `mx`, `my`: the column's moments along X and Y (kN·m), each taken alone with the load, on the sides the section has.
 */
export function punchAtEdge(P: number, qu: number, w: number, h: number, d: number, reach: [number, number, number, number], mx = 0, my = 0): number {
  const half = [w / 2, w / 2, h / 2, h / 2];
  let worst = 0;
  for (let open = 0; open < 16; open++) {
    const out = half.map((q, i) => ((open >> i) & 1 ? reach[i] : q + d / 2));
    // a side is there only where the raft reaches past it; one run out to the edge starts from the section's own line
    if (half.some((q, i) => !((open >> i) & 1) && reach[i] < q + d / 2)) continue;
    if (reach.some((r, i) => (open >> i) & 1 && r >= FAR)) continue;
    const a = out[0] + out[1], b = out[2] + out[3], sides = [b, b, a, a].reduce((s, l, i) => s + ((open >> i) & 1 ? 0 : l), 0);
    if (sides <= 0) continue;
    const has = (i: number) => !((open >> i) & 1);
    const bend = Math.max(bendingShear(mx, a, b, d, out[0], [has(0), has(1)], [has(2), has(3)]), bendingShear(my, b, a, d, out[2], [has(2), has(3)], [has(0), has(1)]));
    worst = Math.max(worst, ((P - (qu * a * b) / 1e6) * 1000) / (sides * d) + bend);
  }
  return worst;
}
