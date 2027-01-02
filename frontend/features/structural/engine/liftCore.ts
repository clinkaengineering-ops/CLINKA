// Are the walls round the lift concrete? A plan that shows a lift by its car, or by a crossed box, does not say, and the
// answer changes the whole building: with no concrete wall its columns and beams alone hold it against the earthquake.
// So the engineer is asked, and what he says is kept as an edit of the building (freeElements.ts: `cores`).
//
// "Yes" stands three walls round the lift, the fourth side left open for the door, as a U the architect would have drawn
// (coreShapes.ts): from there on it is designed, founded, scheduled and drawn as any concrete core. Nothing is assumed
// before he answers, and a "no" changes nothing.
import type { CoreLeg, CoreShape } from "./coreShapes";
import type { Layout, Pt, Wall } from "./types";

/** a side of the lift on the plan: north is up */
export type LiftSide = "N" | "S" | "E" | "W";
export const LIFT_SIDES: LiftSide[] = ["N", "S", "E", "W"];
/** the thicknesses offered, mm */
export const CORE_THICKNESS = [200, 250, 300, 350, 400];
export const CORE_DEFAULT = 250;

/** the engineer's answer for one lift, found again by its place */
export interface LiftCore {
  at: Pt;
  concrete: boolean;
  /** the door's side: no wall there */
  open?: LiftSide;
  /** mm */
  t?: number;
}

type Opening = NonNullable<Layout["openings"]>[number];
/** a lift read again a little off its place is still that lift, mm */
const SAME = 300;
const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) <= SAME;
const within = (p: Pt, c: { min: Pt; max: Pt }) => p.x > c.min.x && p.x < c.max.x && p.y > c.min.y && p.y < c.max.y;

export const answerFor = (o: { at: Pt }, answers: LiftCore[] | undefined): LiftCore | undefined => answers?.find((a) => near(a.at, o.at));

/** a lift of the drawing that the engineer can say this of: not one whose concrete walls are drawn, nor a hole he drew */
export const isLift = (o: Opening, layout: Pick<Layout, "cores">): boolean =>
  !o.uid && (!!o.lift || o.kind === "shaft") && !(layout.cores ?? []).some((c) => !c.asked && within(o.at, c));

/**
 * A lift the architect named, or drew as a box on his columns' layer, with no concrete wall round it: a word is no proof
 * of concrete, and four walls taken from it made every column of the building smaller. It is a hole in the floor like a
 * lift read from its car, until the engineer answers. One inside drawn concrete walls stays a shaft.
 */
export const askedLifts = <T extends Opening>(openings: T[], cores?: CoreShape[]): T[] =>
  openings.map((o) => (o.kind === "shaft" && !(cores ?? []).some((c) => within(o.at, c)) ? { ...o, kind: "well" as const, lift: true, marked: true } : o));

/**
 * The lifts nobody has answered for: one read from its car, in a building that has no concrete core and is tall enough to
 * want one (as lateral.ts: more than 4 floors); one the architect marked, in any building.
 */
export const liftsToAsk = (layout: Layout, answers: LiftCore[] | undefined, floors: number): Opening[] =>
  (layout.openings ?? []).filter((o) => o.lift && o.kind !== "shaft" && (o.marked || (floors > 4 && !layout.cores?.length)) && isLift(o, layout) && !answerFor(o, answers));

/** The side the door is on: the one whose wall is drawn over the least of its length. Null when the walls do not tell. */
export function doorSide(o: { at: Pt; w: number; h: number }, walls: Pick<Wall, "a" | "b" | "thickness">[]): LiftSide | null {
  const x0 = o.at.x - o.w / 2, x1 = o.at.x + o.w / 2, y0 = o.at.y - o.h / 2, y1 = o.at.y + o.h / 2;
  const covered = (side: LiftSide): number => {
    const flat = side === "N" || side === "S", face = side === "N" ? y1 : side === "S" ? y0 : side === "E" ? x1 : x0, out = side === "N" || side === "E" ? 1 : -1, [lo, hi] = flat ? [x0, x1] : [y0, y1];
    const runs = walls.flatMap((w) => {
      const [u0, u1, v0, v1] = flat ? [w.a.x, w.b.x, w.a.y, w.b.y] : [w.a.y, w.b.y, w.a.x, w.b.x], off = ((v0 + v1) / 2 - face) * out;
      return Math.abs(v0 - v1) > 20 || off < -50 || off > w.thickness / 2 + 150 ? [] : [[Math.max(lo, Math.min(u0, u1)), Math.min(hi, Math.max(u0, u1))]];
    }).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
    let sum = 0, to = lo;
    for (const [a, b] of runs) { sum += Math.max(0, b - Math.max(a, to)); to = Math.max(to, b); }
    return sum / (hi - lo);
  };
  const all = LIFT_SIDES.map((side) => ({ side, c: covered(side) })).sort((p, q) => p.c - q.c);
  // a door leaves its side clearly barer than the next, and the other three are walls
  return all[1].c > 0.6 && all[0].c < all[1].c - 0.2 ? all[0].side : null;
}

/** Three walls round the opening, the side `open` left out: each leg from outer face to outer face, as coreOf() reads a drawn U. */
export function coreRound(o: { at: Pt; w: number; h: number }, open: LiftSide, t: number): CoreShape {
  const x0 = o.at.x - o.w / 2, x1 = o.at.x + o.w / 2, y0 = o.at.y - o.h / 2, y1 = o.at.y + o.h / 2;
  // the walls end at the opening's edge on the door's side
  const min = { x: open === "W" ? x0 : x0 - t, y: open === "S" ? y0 : y0 - t }, max = { x: open === "E" ? x1 : x1 + t, y: open === "N" ? y1 : y1 + t };
  const leg: Record<LiftSide, CoreLeg> = {
    S: { a: { x: min.x, y: y0 - t / 2 }, b: { x: max.x, y: y0 - t / 2 }, t },
    N: { a: { x: min.x, y: y1 + t / 2 }, b: { x: max.x, y: y1 + t / 2 }, t },
    W: { a: { x: x0 - t / 2, y: min.y }, b: { x: x0 - t / 2, y: max.y }, t },
    E: { a: { x: x1 + t / 2, y: min.y }, b: { x: x1 + t / 2, y: max.y }, t },
  };
  return { min, max, legs: (["S", "N", "W", "E"] as const).filter((s) => s !== open).map((s) => leg[s]), voids: [{ at: o.at, w: o.w, h: o.h }], asked: true };
}

/** On any floor, the lift inside walls the engineer said are concrete is a lift's shaft, not a hole. */
export const asShafts = <T extends { at: Pt; kind?: "shaft" | "well" }>(openings: T[], cores: CoreShape[] | undefined): T[] => {
  const asked = (cores ?? []).filter((c) => c.asked);
  return asked.length ? openings.map((o) => (o.kind === "well" && asked.some((c) => c.voids.some((v) => near(v.at, o.at))) ? { ...o, kind: "shaft" as const } : o)) : openings;
};

/** The plan's openings and concrete cores with the engineer's answers in them. With no "yes" they come back as they were. */
export function withLiftCores<T extends Opening>(openings: T[], read: CoreShape[] | undefined, answers: LiftCore[] | undefined): { openings: T[]; cores?: CoreShape[]; coresUnread?: true; lost: number } {
  const yes = (answers ?? []).filter((a) => a.concrete), same = { openings, ...(read ? { cores: read } : {}), lost: 0 };
  if (!yes.length) return same;
  const made: CoreShape[] = [];
  let lost = 0;
  for (const a of yes) {
    const o = openings.find((q) => near(q.at, a.at) && isLift(q, { cores: read }));
    if (o) made.push(coreRound(o, a.open ?? "S", a.t ?? CORE_DEFAULT)); else lost++;
  }
  if (!made.length) return { ...same, lost };
  // (a project edited on the reading before bent walls keeps it on its other floors too: floorDesign.ts)
  return { openings: asShafts(openings, made), cores: [...(read ?? []), ...made], ...(read ? {} : { coresUnread: true as const }), lost };
}
