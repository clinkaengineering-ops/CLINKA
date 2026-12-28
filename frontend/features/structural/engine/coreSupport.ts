// What the bent concrete walls of the lifts and stairs (coreShapes.ts) carry, and what stands under them.
//
// The columns and the beams are designed as if the walls carried no floor: that is left as it is, on the safe side. But
// the walls are there, and the floor does lean on them:
//   · a beam passing over a wall hogs there: it is given top bars over the wall for that, beside its own steel;
//   · the wall brings its weight and the floor nearest to it down to the soil: it is given a foundation for that and for
//     the moment of the earthquake or the wind it takes (lateral.ts).
// Only walls drawn by the architect or the engineer are taken; a shaft known by its opening alone is not.
import { load, onGround } from "./footings";
import { flexureSteel, beamBars } from "./design";
import { shaftTied } from "./lateral";
import { buildingHeight } from "./storeys";
import { beamStirrups, shearDepth } from "./stirrups";
import { BEAM_COVER, CONCRETE_UNIT, DEAD_FACTOR, WORKING_DIVISOR, beamMinSteel, shearQmax } from "./codes/active";
import type { CoreLeg, CoreShape } from "./coreShapes";
import type { BarSet, Beam, BeamDesign, DesignInputs, DesignResult, Layout, Pt } from "./types";

const along = (l: CoreLeg) => (Math.abs(l.b.x - l.a.x) >= Math.abs(l.b.y - l.a.y) ? "X" as const : "Y" as const);
const lengthOf = (l: CoreLeg) => Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);

/** The drawn cores the floor holds, in the order lateral.ts numbers their walls. */
export const heldCores = (layout: Layout): CoreShape[] =>
  (layout.cores ?? []).filter((c) => shaftTied(layout, { at: { x: (c.min.x + c.max.x) / 2, y: (c.min.y + c.max.y) / 2 }, w: c.max.x - c.min.x, h: c.max.y - c.min.y }));

/** Weight of the held cores' concrete per metre of height, kN/m (service). */
export const coreWeight = (layout: Layout): number => heldCores(layout).reduce((s, c) => s + weightOf(c), 0);
const weightOf = (c: CoreShape) => c.legs.reduce((s, l) => s + (lengthOf(l) / 1000) * (l.t / 1000), 0) * CONCRETE_UNIT;

export interface CoreLoad {
  id: string; // K1, K2 …
  core: CoreShape;
  /** the centre of its concrete */
  at: Pt;
  /** the floor nearer to it than to any column, m² of one floor */
  area: number;
  /** ultimate: its own weight over the building's height, and with the floors on it, kN */
  self: number;
  pu: number;
  /** the moments its walls take from the earthquake or the wind, about the axes across X and across Y, kN·m */
  mx: number;
  my: number;
}

const STEP = 250; // mm, the squares the floor is shared out in

/**
 * What each core brings down. The floor is shared as an engineer takes it off by hand: every part of it goes to the
 * nearest support. A square metre weighs what the columns' loads make of it, all floors together.
 */
export function coreLoads(layout: Layout, design: DesignResult, inputs: DesignInputs): CoreLoad[] {
  const cores = heldCores(layout);
  if (!cores.length) return [];
  const down = onGround(layout, design), sum = down.design.columns.reduce((s, c) => s + load(c), 0);
  const cols = down.layout.columns.map((c) => c.at), got = cores.map(() => 0);
  const holes = [...(layout.openings ?? []).map((o) => ({ x0: o.at.x - o.w / 2, x1: o.at.x + o.w / 2, y0: o.at.y - o.h / 2, y1: o.at.y + o.h / 2 }))];
  const toLeg = (p: Pt, l: CoreLeg) => Math.hypot(Math.max(Math.min(l.a.x, l.b.x) - p.x, 0, p.x - Math.max(l.a.x, l.b.x)), Math.max(Math.min(l.a.y, l.b.y) - p.y, 0, p.y - Math.max(l.a.y, l.b.y)));
  let all = 0;
  for (const s of layout.slabs) {
    const nx = Math.max(1, Math.round((s.max.x - s.min.x) / STEP)), ny = Math.max(1, Math.round((s.max.y - s.min.y) / STEP)), dx = (s.max.x - s.min.x) / nx, dy = (s.max.y - s.min.y) / ny, a = (dx * dy) / 1e6;
    all += a * nx * ny;
    // only a panel near a core can give it anything
    const R = 12_000, near = cores.map((c, k) => ({ c, k })).filter(({ c }) => s.min.x < c.max.x + R && s.max.x > c.min.x - R && s.min.y < c.max.y + R && s.max.y > c.min.y - R);
    if (!near.length) continue;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const p = { x: s.min.x + (i + 0.5) * dx, y: s.min.y + (j + 0.5) * dy };
      if (holes.some((h) => p.x > h.x0 && p.x < h.x1 && p.y > h.y0 && p.y < h.y1)) continue;
      let best = Infinity, of = -1;
      for (const { c, k } of near) for (const l of c.legs) { const d = toLeg(p, l); if (d < best) { best = d; of = k; } }
      if (!cols.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < best)) got[of] += a;
    }
  }
  const H = buildingHeight(inputs) / 1000 + (inputs.basement ? inputs.basement.height / 1000 : 0), walls = design.lateral?.walls ?? [];
  let w = 0;
  return cores.map((core, k) => {
    const mine = walls.slice(w, (w += core.legs.length));
    const m = (dir: "X" | "Y") => mine.filter((q) => q.dir === dir).reduce((s, q) => s + q.mu, 0);
    // its walls designed as one section: the moments of the whole of it, the push and pull of its sides included
    const whole = design.lateral?.cores?.find((q) => mine.length > 0 && mine.every((w2) => q.legs.includes(w2.id)));
    const area = core.legs.reduce((s, l) => s + lengthOf(l) * l.t, 0), mid = (k2: "x" | "y") => core.legs.reduce((s, l) => s + lengthOf(l) * l.t * ((l.a[k2] + l.b[k2]) / 2), 0) / area;
    const self = DEAD_FACTOR * weightOf(core) * H;
    return { id: `K${k + 1}`, core, at: { x: mid("x"), y: mid("y") }, area: got[k], self, pu: self + (all > 0 ? (sum * got[k]) / all : 0), mx: whole?.mx ?? m("X"), my: whole?.my ?? m("Y") };
  });
}

/** a beam passing over a concrete wall */
export interface BeamOnWall {
  beam: string;
  type: string;
  core: string;
  /** where along the beam from its start, mm, and the point */
  s: number;
  at: Pt;
  /** the hogging over the wall, kN·m, and what the beam leaves on it, kN (one floor, ultimate) */
  m: number;
  r: number;
  /** the top bars over the wall, and how far they run each way from its middle, mm */
  top: BarSet;
  back: number;
  fore: number;
  /** the stirrups beside the wall (as the beam's own, or closer) */
  stirrups: string;
  ok: boolean;
}

/** nearer to the beam's own support than this, the wall is that support, mm */
const AT_END = 600;

/** The beams of one floor that pass over the held walls. Between its supports the beam is taken free to turn at its ends: the most it can hog over the wall. */
export function beamsOnWalls(layout: Layout, beams: BeamDesign[], inputs: DesignInputs): BeamOnWall[] {
  const cores = heldCores(layout), out: BeamOnWall[] = [];
  if (!cores.length) return out;
  const sized = new Map(beams.map((b) => [b.id, b]));
  for (const b of layout.beams) {
    const d = sized.get(b.id), L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
    if (!d || L < 2 * AT_END) continue;
    const on = wallsUnder(b, L, d.b, cores).filter((q) => q.s > AT_END && q.s < L - AT_END);
    // two faces of one wall, or two walls side by side: one support
    const stops = on.sort((p, q) => p.s - q.s).filter((q, i) => i === 0 || q.s - on[i - 1].s > AT_END);
    stops.forEach((q, i) => {
      const l1 = (q.s - (i ? stops[i - 1].s : 0)) / 1000, l2 = ((i + 1 < stops.length ? stops[i + 1].s : L) - q.s) / 1000, wu = d.wu;
      const m = (wu * (l1 ** 3 + l2 ** 3)) / (8 * (l1 + l2)), v = Math.max((wu * l1) / 2 + m / l1, (wu * l2) / 2 + m / l2), r = (wu * (l1 + l2)) / 2 + m / l1 + m / l2;
      const dep = d.h - BEAM_COVER - 18, as = flexureSteel(m, d.b, dep, inputs.fcu, inputs.fy);
      const dv = shearDepth(d.h), qu = (v * 1000) / (d.b * dv), st = v <= d.vu ? d.stirrups : qu > shearQmax(inputs.fcu) ? null : beamStirrups(qu, d.b, dv, inputs.fcu);
      out.push({
        beam: b.id, type: d.type, core: q.core, s: Math.round(q.s), at: { x: b.a.x + ((b.b.x - b.a.x) * q.s) / L, y: b.a.y + ((b.b.y - b.a.y) * q.s) / L },
        m: Math.round(m), r: Math.round(r), top: beamBars(Math.max(as ?? 0, Math.min(beamMinSteel(inputs.fcu, inputs.fy, d.b, dep), 1.3 * (as ?? 0))), d.b),
        back: Math.round(Math.max(300 * l1, 500) / 50) * 50, fore: Math.round(Math.max(300 * l2, 500) / 50) * 50, stirrups: st ?? "—", ok: d.ok && as !== null && st !== null,
      });
    });
  }
  return out;
}

/** where the beam meets the walls, mm from its start: the middle of a wall it crosses, both ends of one it runs along */
function wallsUnder(b: Beam, L: number, width: number, cores: CoreShape[]): { s: number; core: string }[] {
  const X = b.axis === "X", from = X ? b.a.x : b.a.y, sign = (X ? b.b.x : b.b.y) >= from ? 1 : -1, line = X ? (b.a.y + b.b.y) / 2 : (b.a.x + b.b.x) / 2, out: { s: number; core: string }[] = [];
  if (b.skew) return out;
  cores.forEach((c, k) => {
    for (const l of c.legs) {
      const u0 = X ? Math.min(l.a.x, l.b.x) : Math.min(l.a.y, l.b.y), u1 = X ? Math.max(l.a.x, l.b.x) : Math.max(l.a.y, l.b.y), v0 = X ? Math.min(l.a.y, l.b.y) : Math.min(l.a.x, l.b.x), v1 = X ? Math.max(l.a.y, l.b.y) : Math.max(l.a.x, l.b.x);
      const put = (u: number) => { const s = (u - from) * sign; if (s > 0 && s < L) out.push({ s, core: `K${k + 1}` }); };
      if (along(l) === b.axis) { if (Math.abs(line - v0) <= (l.t + width) / 2) { put(u0 + l.t / 2); put(u1 - l.t / 2); } }
      else if (line >= v0 - width / 2 && line <= v1 + width / 2) put(u0);
    }
  });
  return out;
}

/** The beams that run through the clear inside of a shaft: no beam can stand there. */
export function beamsThroughShafts(layout: Layout): string[] {
  const stairs = layout.stairs ?? [], IN = 350;
  const lifts = heldCores(layout).flatMap((c) => c.voids).filter((v) => !stairs.some((s) => Math.abs((s.min.x + s.max.x) / 2 - v.at.x) < v.w / 2 && Math.abs((s.min.y + s.max.y) / 2 - v.at.y) < v.h / 2));
  return layout.beams.filter((b) => !b.skew && lifts.some((v) => {
    const [line, mid, half, at, reach] = b.axis === "X" ? [b.a.y, v.at.y, v.h / 2, v.at.x, v.w / 2] : [b.a.x, v.at.x, v.w / 2, v.at.y, v.h / 2];
    const lo = b.axis === "X" ? Math.min(b.a.x, b.b.x) : Math.min(b.a.y, b.b.y), hi = b.axis === "X" ? Math.max(b.a.x, b.b.x) : Math.max(b.a.y, b.b.y);
    return Math.abs(line - mid) < half - IN && Math.min(hi, at + reach) - Math.max(lo, at - reach) > 600;
  })).map((b) => b.id);
}

export const workingOf = (pu: number) => pu / WORKING_DIVISOR;
