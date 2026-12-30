// Punching round a column that stands inside a hollow-block panel (P-307): no beam reaches it from one side or more, so
// the floor there works as a flat slab on a column. ECP 203-2025 6-2-2-3-a and 6-2-2-4 send such ribbed slabs to the flat
// slabs' rules for shear, and 4-2-2-3 is the punching itself.
//
// 1. The floor is solid round the column (a "head"): blocks are not allowed at a support, and the section at d/2 must be
//    concrete all round.
// 2. At d/2 from the column's faces, the larger of
//    a. the load the slab brings, on the part of the section that no beam crosses. The floor's analysis gives it: the
//       column's reaction less what its beams bring. A short beam between two columns can pull UP on one of them, and the
//       slab then brings more than the whole reaction;
//    b. where every beam at the column is hidden in the floor's depth, the whole reaction on the whole section, with
//       the moment the column takes from the floor (Eq. 6-23).
// 3. Where the head ends, the ribs that cross its edge carry what is left: the head grows until they do.
// 4. Where concrete is not enough, the flat slabs' stirrups (punchingStirrups.ts), inside the head.
// Vertical loads only, as for the flat slabs. The openings near the column cut the section as they do there.
import { punchingQcup, ribShearQcu } from "./codes/active";
import { OPENING_REACH } from "./codes/assumptions";
import { blocksFrom, RIB_SPACING, RIB_W, type RibHead } from "./hourdi";
import { pointInPolygon } from "./polygon";
import { facing, holesOf, MOMENT, type PunchingCheck } from "./punching";
import { punchingStirrups } from "./punchingStirrups";
import { bendingShear } from "./raftPunching";
import type { BeamDesign, DesignInputs, Layout, Pt, SlabDesign, SlabPanel } from "./types";

/** what a floor puts on a column, kN and kN·m: all of it, the slab's own part, and the moments along X and Y */
export interface PostLoad { at: Pt; r: number; slab: number; mx: number; my: number }
export interface InsideColumn {
  id: string;
  at: Pt;
  /** its size along X and along Y, mm */
  w: number;
  h: number;
  load: PostLoad;
}
export interface InsideFloor {
  layout: Layout;
  panels: { panel: SlabPanel; slab: SlabDesign }[];
  beams: BeamDesign[];
}

/** what the slab's depth loses to cover and bars, mm (as the flat slabs') */
const COVER = 30;
/** the farthest a head goes past the column's face, mm: a practical limit, not the code's */
const HEAD_MOST = 1500;
const STEP = 50, PIECE = 5;
const ALPHA = { interior: 4, edge: 3, corner: 2 } as const;

const inPanel = (p: SlabPanel, q: Pt) => q.x > p.min.x && q.x < p.max.x && q.y > p.min.y && q.y < p.max.y && (!p.poly || pointInPolygon(q, p.poly));
const covers = (big: RibHead, h: RibHead) => big.x0 <= h.x0 + 1 && big.y0 <= h.y0 + 1 && big.x1 >= h.x1 - 1 && big.y1 >= h.y1 - 1;

export function punchInRibs(f: InsideFloor, c: InsideColumn, inputs: DesignInputs): { row: PunchingCheck; head: RibHead; panels: string[] } | null {
  const home = f.panels.find((q) => q.slab.rib && inPanel(q.panel, c.at)) ?? f.panels.find((q) => q.slab.rib && c.at.x >= q.panel.min.x && c.at.x <= q.panel.max.x && c.at.y >= q.panel.min.y && c.at.y <= q.panel.max.y);
  if (!home) return null;
  const t = home.slab.thickness, d = t - COVER, half = { x: c.w / 2, y: c.h / 2 }, wu = home.slab.wu;
  const size = new Map(f.beams.map((b) => [b.id, b]));
  // the beams that meet the column
  const beams = f.layout.beams.flatMap((b) => {
    const s = size.get(b.id), L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
    if (!s || !(L > 0)) return [];
    const ux = (b.b.x - b.a.x) / L, uy = (b.b.y - b.a.y) / L;
    const on = (p: Pt, wide: number) => { const x = p.x - b.a.x, y = p.y - b.a.y, along = x * ux + y * uy; return along >= -1 && along <= L + 1 && Math.abs(y * ux - x * uy) <= wide; };
    return on(c.at, Math.min(half.x, half.y) + 50) ? [{ on: (p: Pt) => on(p, s.b / 2), hidden: s.h <= t + 1 }] : [];
  });
  const holes = holesOf(f.layout).filter((h) => Math.hypot(Math.max(h.x0 - c.at.x, 0, c.at.x - h.x1), Math.max(h.y0 - c.at.y, 0, c.at.y - h.y1)) - Math.max(half.x, half.y) <= OPENING_REACH * t);
  const abs = (p: Pt) => ({ x: c.at.x + p.x, y: c.at.y + p.y });
  /** the slab at a point (from the column's middle), and nothing where an opening takes it or the slab is a thinner, lowered one */
  const slabAt = (p: Pt) => { const q = abs(p), s = f.panels.find((z) => inPanel(z.panel, q)); return s && s.slab.thickness >= t && !holes.some((h) => facing(c.at, p, h)) ? s : null; };
  const beamAt = (p: Pt) => beams.some((b) => b.on(abs(p)));
  /** the pieces of a rectangle round the column, `x` and `y` its half sides */
  const around = (x: number, y: number) => {
    const out: { p: Pt; len: number; side: "left" | "right" | "down" | "up" }[] = [];
    for (const [side, l] of [["left", y], ["right", y], ["down", x], ["up", x]] as const) {
      const n = Math.ceil((2 * l) / PIECE), len = (2 * l) / n;
      for (let k = 0; k < n; k++) { const u = -l + (k + 0.5) * len; out.push({ side, len, p: side === "left" ? { x: -x, y: u } : side === "right" ? { x, y: u } : side === "down" ? { x: u, y: -y } : { x: u, y } }); }
    }
    return out;
  };
  const sum = (v: { len: number }[]) => v.reduce((s, q) => s + q.len, 0);

  // 2. the section at d/2
  const X = half.x + d / 2, Y = half.y + d / 2, all = around(X, Y), there = all.filter((q) => slabAt(q.p) || beamAt(q.p)), free = there.filter((q) => !beamAt(q.p));
  const b0 = sum(there), bs = sum(free), part = b0 / sum(all), kind = part > 0.9 ? "interior" as const : part > 0.6 ? "edge" as const : "corner" as const;
  const beta = MOMENT[kind], alpha = ALPHA[kind], within = (wu * 4 * X * Y) / 1e6, small = Math.min(c.w, c.h), large = Math.max(c.w, c.h);
  const strength = (b: number) => punchingQcup(inputs.fcu, small, large, alpha, d, b);
  const slabLoad = Math.max(0, c.load.slab - (b0 > 0 ? (within * bs) / b0 : 0)), qa = bs > 0 ? (beta * slabLoad * 1000) / (bs * d) : slabLoad > 0 ? Infinity : 0;
  let qb = 0;
  if (beams.every((b) => b.hidden)) {
    const has = (side: string) => sum(there.filter((q) => q.side === side)) > 0.5 * sum(all.filter((q) => q.side === side));
    const x: [boolean, boolean] = [has("left"), has("right")], y: [boolean, boolean] = [has("down"), has("up")];
    const bend = Math.max(bendingShear(Math.abs(c.load.mx), 2 * X, 2 * Y, d, X, x, y), bendingShear(Math.abs(c.load.my), 2 * Y, 2 * X, d, Y, y, x));
    const plain = b0 > 0 ? (Math.max(0, c.load.r - within) * 1000) / (b0 * d) : Infinity;
    qb = Math.max(plain * beta, plain + bend);
  }
  const ra = qa / strength(bs), rb = qb / strength(b0);
  let ratio = Math.max(ra, rb);

  // 3. the ribs at the edge of the head
  const q1 = ribShearQcu(inputs.fcu, d);
  /** N/mm of the edge at a point: a rib's web every spacing where ribs cross it, the whole depth where the floor is solid (beside a beam, the least zone only: a wider one may go once the head is there) */
  const carries = (p: Pt, side: string) => {
    const s = slabAt(p);
    if (!s) return 0;
    const rib = s.slab.rib, P = s.panel, q = abs(p);
    if (!rib) return q1 * d;
    const from = (k: "left" | "right" | "bottom" | "top") => blocksFrom(0, P.cont[k] ? 200 : 125);
    if (q.x < P.min.x + from("left") || q.x > P.max.x - from("right") || q.y < P.min.y + from("bottom") || q.y > P.max.y - from("top")) return q1 * d;
    const across = side === "left" || side === "right" ? "X" : "Y";
    return rib.dir === "both" || rib.dir === across ? (q1 * d * RIB_W) / RIB_SPACING : 0;
  };
  const edge = (e: number) => {
    const x = half.x + e, y = half.y + e, round = around(x, y), on = round.filter((q) => slabAt(q.p) || beamAt(q.p)), slab = on.filter((q) => !beamAt(q.p));
    const take = slab.reduce((s, q) => s + q.len * carries(q.p, q.side), 0) / 1000, whole = sum(on);
    const v = Math.max(0, c.load.slab - (whole > 0 ? ((wu * 4 * x * y) / 1e6) * (sum(on) / sum(round)) * (sum(slab) / whole) : 0)) * beta;
    return v <= 0 ? 0 : take > 0 ? v / take : Infinity;
  };
  let e = Math.max(t, Math.ceil((d / 2 + 100) / STEP) * STEP), ribs = edge(e);
  while (ribs > 1 && e < HEAD_MOST) { e += STEP; ribs = edge(e); }

  // 4. stirrups
  const sides = (["left", "right", "down", "up"] as const).map((s) => [s, free.some((q) => q.side === s)] as const);
  let stirrups: PunchingCheck["stirrups"];
  if (ratio > 1 && b0 > 0 && bs > 0) {
    const bay = (axis: "x" | "y", way: 1 | -1) => {
      const g = f.layout.columns.filter((o) => (axis === "x" ? Math.abs(o.at.y - c.at.y) : Math.abs(o.at.x - c.at.x)) < 300 && o.id !== c.id).map((o) => (o.at[axis] - c.at[axis]) * way).filter((v) => v > 0);
      // (no column that way: the panel's own side is where the span ends)
      return g.length ? Math.min(...g) : way > 0 ? home.panel.max[axis] - c.at[axis] : c.at[axis] - home.panel.min[axis];
    };
    // the worse of the two sections, both carried by the cages in the slab
    const a = ra >= rb, set = punchingStirrups({
      half, at: c.at, t, d, q: a ? qa : qb, vu: ((a ? qa : qb) * (a ? bs : b0) * d) / 1000, b0: a ? bs : b0, alpha, fcu: inputs.fcu,
      counted: (p) => !!slabAt(p) && !beamAt(p),
      free: (b) => !holes.some((h) => h.x0 < c.at.x + b.x1 && h.x1 > c.at.x + b.x0 && h.y0 < c.at.y + b.y1 && h.y1 > c.at.y + b.y0),
      sides: Object.fromEntries(sides) as Record<"left" | "right" | "up" | "down", boolean>,
      bays: { left: bay("x", -1), right: bay("x", 1), up: bay("y", 1), down: bay("y", -1) },
    });
    if (set) {
      stirrups = set;
      ratio = Math.max(set.q / set.qu, set.q / set.qMax, set.outside);
      // the cages, and the section outside them, are in solid concrete
      const out = Math.max(...set.arms.map((m) => m.reach - m.face)) + d / 2 + 50;
      if (out > e) { e = Math.ceil(out / STEP) * STEP; ribs = edge(e); }
    }
  }
  const head: RibHead = { id: c.id, x0: Math.round(c.at.x - half.x - e), x1: Math.round(c.at.x + half.x + e), y0: Math.round(c.at.y - half.y - e), y1: Math.round(c.at.y + half.y + e) };
  const r2 = (v: number) => Math.round(Math.min(9.99, v) * 100) / 100, worst = Math.max(ratio, ribs), panels = f.panels.filter((q) => q.slab.rib && q.panel.min.x < head.x1 && q.panel.max.x > head.x0 && q.panel.min.y < head.y1 && q.panel.max.y > head.y0).map((q) => q.panel.id);
  return {
    head, panels,
    row: {
      id: c.id, kind, v: Math.round(Math.max(c.load.slab, c.load.r)), share: 1, ratio: r2(worst), drop: false, ...(stirrups ? { stirrups } : {}), ok: worst <= 1,
      ribs: { panel: home.panel.id, head, past: e, column: r2(ratio), edge: r2(ribs), slab: Math.round(c.load.slab), reaction: Math.round(c.load.r), size: [Math.round(c.w), Math.round(c.h)] },
    },
  };
}

/** the head as the design has it, where every hollow-block panel it reaches has it (the smallest of them, the panels' own can differ) */
export function headIsIn(head: RibHead, panels: string[], slabs: SlabDesign[]): RibHead | null {
  const made = panels.map((id) => slabs.find((s) => s.id === id)?.rib?.heads?.find((h) => h.id === head.id && covers(h, head)));
  if (!made.length || made.some((h) => !h)) return null;
  return made.reduce((a, h) => (covers(a!, h!) ? h : a))!;
}
