// The force diagrams along a member of the 3-D analysis, from its end forces and the load between them: what the
// analysis view draws. Nothing is solved here: frame3d.ts did that, and these are its own results read along the member.
import { momentZAt, type Ends3 } from "./frame3d";

export type ForceKind = "M" | "V" | "N" | "T";
export interface DiagramLine {
  /** the member's local axis the diagram is drawn along: 1 = y (a beam's: upwards), 2 = z */
  axis: 1 | 2;
  /** x (m from end i) and the force there. M: + is tension on the side away from the axis (a beam's bottom); N: + is compression */
  pts: { x: number; v: number }[];
}

/** the load along local y from end i to x, kN */
const loadTo = (e: Ends3, x: number) =>
  e.qy.reduce((s, t) => {
    const b = Math.min(t.b, x);
    if (b <= t.a) return s;
    const at = t.wa + ((t.wb - t.wa) * (b - t.a)) / Math.max(1e-12, t.b - t.a);
    return s + ((t.wa + at) / 2) * (b - t.a);
  }, 0);

/** a beam's diagrams are in its vertical plane; a column's are about both its axes */
export function memberDiagram(e: Ends3, kind: ForceKind, column: boolean, n = 24): DiagramLine[] {
  const xs = [...new Set([...Array.from({ length: n + 1 }, (_, k) => (k * e.L) / n), ...e.qy.flatMap((t) => [t.a, t.b]).filter((x) => x > 0 && x < e.L)])].sort((a, b) => a - b);
  const line = (axis: 1 | 2, f: (x: number) => number): DiagramLine => ({ axis, pts: xs.map((x) => ({ x, v: f(x) })) });
  if (kind === "N") return [line(1, (x) => e.i[0] + ((-e.j[0] - e.i[0]) * x) / e.L)];
  if (kind === "T") return [line(1, () => -e.i[3])];
  if (kind === "V") return [line(1, (x) => e.i[1] + loadTo(e, x)), ...(column ? [line(2, () => e.i[2])] : [])];
  return [line(1, (x) => momentZAt(e, x)), ...(column ? [line(2, (x) => e.i[4] + e.i[2] * x)] : [])];
}

/** the largest force of a member's diagrams, with its sign */
export const peak = (lines: DiagramLine[]) => lines.flatMap((l) => l.pts).reduce((m, p) => (Math.abs(p.v) > Math.abs(m) ? p.v : m), 0);
