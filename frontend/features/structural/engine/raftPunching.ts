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
 * The greatest punching stress round a column `w` × `h` (along X and Y, mm) of load `P` (kN) under a net pressure `qu`
 * (kN/m²), N/mm²: the section at d/2 closed round it, or run out to any edge near it — the least favourable of them.
 */
export function punchAtEdge(P: number, qu: number, w: number, h: number, d: number, reach: [number, number, number, number]): number {
  const half = [w / 2, w / 2, h / 2, h / 2];
  let worst = 0;
  for (let open = 0; open < 16; open++) {
    const out = half.map((q, i) => ((open >> i) & 1 ? reach[i] : q + d / 2));
    // a side is there only where the raft reaches past it; one run out to the edge starts from the section's own line
    if (half.some((q, i) => !((open >> i) & 1) && reach[i] < q + d / 2)) continue;
    if (reach.some((r, i) => (open >> i) & 1 && r >= FAR)) continue;
    const a = out[0] + out[1], b = out[2] + out[3], sides = [b, b, a, a].reduce((s, l, i) => s + ((open >> i) & 1 ? 0 : l), 0);
    if (sides <= 0) continue;
    worst = Math.max(worst, ((P - (qu * a * b) / 1e6) * 1000) / (sides * d));
  }
  return worst;
}
