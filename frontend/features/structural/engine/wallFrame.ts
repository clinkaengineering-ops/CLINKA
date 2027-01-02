// The lifts' and stairs' concrete walls in the 3-D frame (P-106), beside the frames' columns and beams.
//
// Each wall leg is one vertical member at the middle of its length in every storey (a "wide column"): its section is the
// leg's own, its second moment cracked as the lateral analysis takes it, its shear area 5/6 of its section. Where two legs
// of a core meet, a stiff arm runs at every floor from each leg's middle to the corner they share, so that the corner goes
// up and down as one: a U or a box bends as a whole, not as loose plates.
//
// The walls are tied to the floors sideways only. They take no gravity load here: the columns still carry every floor
// whole, as they are designed to.
import type { Pt } from "./types";
import type { WallDesign } from "./lateral";

/** arms stiffer than the wall's own storey-high strip by this much */
export const ARM_STIFF = 10;

export interface WallFramePlan {
  /**
   * each leg from its free face, or from the corner where it meets another (so that no corner is counted twice): its two
   * ends, its middle and its length, mm
   */
  legs: { id: string; a: Pt; b: Pt; at: Pt; dir: "X" | "Y"; length: number; t: number }[];
  /** the corners, mm, and the legs an arm runs to each from (a corner at a leg's own middle is that leg's node: `own`) */
  corners: { at: Pt; from: number[]; own?: number }[];
}

/** where the legs stand and which of them meet: an end of one within a wall's thickness of another's line (of `joined` ones) */
export function wallFramePlan(walls: Pick<WallDesign, "id" | "a" | "b" | "dir" | "length" | "thickness">[], joined?: Set<string>): WallFramePlan {
  const corners: WallFramePlan["corners"] = [];
  walls.forEach((w, i) => {
    for (const p of [w.a, w.b]) walls.forEach((o, k) => {
      if (k === i || o.dir === w.dir || (joined && !(joined.has(w.id) && joined.has(o.id)))) return;
      const near = Math.max(w.thickness, o.thickness), along = o.dir === "X" ? "x" : "y", across = o.dir === "X" ? "y" : "x";
      if (Math.abs(p[across] - o.a[across]) > near || p[along] < Math.min(o.a[along], o.b[along]) - near || p[along] > Math.max(o.a[along], o.b[along]) + near) return;
      // the two centre lines' crossing
      const at = w.dir === "X" ? { x: o.a.x, y: w.a.y } : { x: w.a.x, y: o.a.y };
      const c = corners.find((q) => Math.hypot(q.at.x - at.x, q.at.y - at.y) <= near);
      if (c) { for (const j of [i, k]) if (!c.from.includes(j)) c.from.push(j); } else corners.push({ at, from: [i, k] });
    });
  });
  const legs = walls.map((w, i) => {
    const k = w.dir === "X" ? "x" : "y", mine = corners.filter((c) => c.from.includes(i)).map((c) => c.at), h = w.thickness / 2;
    const [lo, hi] = w.a[k] <= w.b[k] ? [w.a, w.b] : [w.b, w.a];
    // (a corner is the nearer end's alone: a return beside a door, shorter than the wall is thick, had the same corner at
    // both its ends and no length, and the whole core then counted as carrying nothing)
    const end = (p: Pt, other: Pt, out: -1 | 1): Pt => mine.find((c) => Math.abs(c[k] - p[k]) <= w.thickness && Math.abs(c[k] - p[k]) <= Math.abs(c[k] - other[k])) ?? { ...p, [k]: p[k] + out * h };
    const a = end(lo, hi, -1), b = end(hi, lo, 1);
    return { id: w.id, a, b, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dir: w.dir, length: Math.abs(b[k] - a[k]), t: w.thickness };
  });
  for (const c of corners) {
    const own = c.from.find((j) => Math.hypot(legs[j].at.x - c.at.x, legs[j].at.y - c.at.y) < 100);
    if (own !== undefined) { c.own = own; c.from = c.from.filter((j) => j !== own); }
  }
  return { legs, corners };
}
