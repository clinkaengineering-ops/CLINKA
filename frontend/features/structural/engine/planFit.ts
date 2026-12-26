// Does the structure fit the architect's plan? And, where straight axes do not, columns moved into the walls.
//
// The proposal lays straight axes through the whole building. Where the back of a block is half a metre narrower than
// its front, or its rooms divide elsewhere, the same axes stand a column in a corridor, run a beam across a light well
// and carry the slab past the façade (P-135). An engineer keeps the axes and moves those columns to the nearest walls,
// row by row. So does settledColumns(); its result is used only when it fits the plan better and leaves no floor
// uncovered and no beam too long.
import { wallNodes } from "./autoColumns";
import type { ArchColumn } from "./archColumns";
import { proposeLayout, type LayoutOptions } from "./layout";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import type { Beam, DesignInputs, Layout, ParsedDrawing, Pt, Wall } from "./types";
import { cubicleWalls, distToWall, type Door } from "./walls";

type Void = { at: Pt; w: number; h: number };
export const boxOpening = (s: { min: Pt; max: Pt }): Void => ({ at: { x: (s.min.x + s.max.x) / 2, y: (s.min.y + s.max.y) / 2 }, w: s.max.x - s.min.x, h: s.max.y - s.min.y });

/** mm: a column's centre farther than this from every wall stands in a room, or outside */
const IN_WALL = 300;
/** mm: a beam enters an opening when it runs farther than this inside its edge */
const INTO_VOID = 250;
/** mm: a slab's edge up to this far outside the façade's wall is that wall's own (beyond it, a balcony or another bay) */
const BEYOND = { min: 300, max: 1500 };
/** mm: how far a column is moved, and how near another it may come */
const MOVE = 1800, APART = 1500;

export interface PlanFit {
  /** columns in no wall */
  off: string[];
  /** beams across an opening */
  across: string[];
  /** outer beams standing outside the wall they should be over, with how far, mm */
  beyond: { id: string; by: number }[];
}

const lineOf = (b: Beam) => (b.axis === "X" ? b.a.y : b.a.x);
const spanOf = (b: Beam): [number, number] => (b.axis === "X" ? [Math.min(b.a.x, b.b.x), Math.max(b.a.x, b.b.x)] : [Math.min(b.a.y, b.b.y), Math.max(b.a.y, b.b.y)]);

/** the side of an outer beam its floor is on: +1, −1, or 0 when there is floor on both sides or on neither */
function floorSide(l: Layout, b: Beam): number {
  let before = false, after = false;
  for (let k = b.from; k < b.to; k++) {
    before ||= !!(b.axis === "X" ? l.inside[k]?.[b.line - 1] : l.inside[b.line - 1]?.[k]);
    after ||= !!(b.axis === "X" ? l.inside[k]?.[b.line] : l.inside[b.line]?.[k]);
  }
  return before === after ? 0 : after ? 1 : -1;
}

export function crossesVoid(b: Beam, v: Void): boolean {
  const [lo, hi] = spanOf(b), X = b.axis === "X", at = lineOf(b);
  const [c, half, d, len] = X ? [v.at.y, v.h / 2, v.at.x, v.w / 2] : [v.at.x, v.w / 2, v.at.y, v.h / 2];
  return Math.abs(at - c) < half - INTO_VOID && Math.min(hi, d + len) - Math.max(lo, d - len) > INTO_VOID;
}

export function planFit(l: Layout, walls: Wall[], voids: Void[] = l.openings ?? []): PlanFit {
  const thin = cubicleWalls(walls), real = walls.filter((w) => !thin.has(w));
  const off = l.columns.filter((c) => !c.arch && !real.some((w) => distToWall(c.at, w) <= Math.max(IN_WALL, w.thickness))).map((c) => c.id);
  const across = l.beams.filter((b) => voids.some((v) => crossesVoid(b, v))).map((b) => b.id);
  const beyond: PlanFit["beyond"] = [];
  for (const b of l.beams) {
    const side = floorSide(l, b);
    if (!side) continue;
    const [lo, hi] = spanOf(b), at = lineOf(b), X = b.axis === "X";
    const along = real.filter((w) => w.orientation === (X ? "H" : "V")).map((w) => {
      const [p, q, r] = X ? [w.a.x, w.b.x, w.a.y] : [w.a.y, w.b.y, w.a.x];
      return { in: (r - at) * side, len: Math.max(0, Math.min(Math.max(p, q), hi) - Math.max(Math.min(p, q), lo)) };
    });
    const cover = (from: number, to: number) => along.filter((w) => w.in >= from && w.in <= to).reduce((s, w) => s + w.len, 0) / (hi - lo);
    if (cover(-BEYOND.max, BEYOND.min) >= 0.15 || cover(BEYOND.min, BEYOND.max) < 0.5) continue;
    const near = along.filter((w) => w.in > BEYOND.min && w.in <= BEYOND.max && w.len > 0).sort((p, q) => q.len - p.len)[0];
    beyond.push({ id: b.id, by: Math.round(near.in) });
  }
  return { off, across, beyond };
}

const faults = (f: PlanFit) => f.off.length + f.across.length + f.beyond.length;
const areaOf = (l: Layout) => l.slabs.reduce((s, p) => s + (p.area ?? ((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6), 0);

/** the ends of beams that no column, no beam across and no beam in line holds */
function loose(l: Layout): number {
  let n = 0;
  for (const b of l.beams) for (const [e, k] of [["a", b.from], ["b", b.to]] as const) {
    const p = b[e];
    if (l.columns.some((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) <= 150)) continue;
    if (l.beams.some((o) => o.axis !== b.axis && o.line === k && o.from <= b.line && o.to >= b.line)) continue;
    n++;
  }
  return n;
}

/** the columns no beam comes to */
export function bareColumns(l: Pick<Layout, "columns" | "beams">): Pt[] {
  return l.columns.filter((c) => !l.beams.some((b) => {
    const [lo, hi] = spanOf(b), [u, v] = b.axis === "X" ? [c.at.x, c.at.y] : [c.at.y, c.at.x];
    return Math.abs(v - lineOf(b)) <= 200 && u >= lo - 200 && u <= hi + 200;
  })).map((c) => c.at);
}

/** Columns moved into the walls: how many, and the beams that must follow them onto their new lines, mm. */
export interface Settled {
  moved: number;
  /** 3: found only by keeping back the columns of a beam too long; a project edited before that was done stays as it was (edits.ts) */
  since?: 3;
  links: { axis: "X" | "Y"; at: number; from: number; to: number }[];
}

/**
 * The columns of the straight-axes proposal, those out of the walls moved into them; null when the proposal fits the
 * plan as it is, or moving them does not make it fit better. Only for a plan with no columns of its own.
 */
export function settledColumns(walls: Wall[], doors: Door[], inputs: DesignInputs, opts: LayoutOptions, voids: Void[]): { archColumns: ArchColumn[]; settled: Settled } | null {
  // a column whose move would leave it with no beam, or a beam too long, stays where the axes put it, and the others are
  // moved round it (P-149: one long beam in a garage undid every move, those at the façade with it)
  const stay = new Set<string>();
  let long = false;
  for (let k = 0; k < 6; k++) {
    const r = settle(walls, doors, inputs, opts, voids, stay);
    if (!r) return null;
    if (!("bare" in r)) return long || k > 3 ? { ...r, settled: { ...r.settled, since: 3 } } : r;
    if (r.long) long = true;
    r.bare.forEach((id) => stay.add(id));
  }
  return null;
}

function settle(walls: Wall[], doors: Door[], inputs: DesignInputs, opts: LayoutOptions, voids: Void[], stay: Set<string>): { archColumns: ArchColumn[]; settled: Settled } | { bare: string[]; long?: boolean } | null {
  if (opts.archColumns?.length || opts.gridX || opts.gridY || inputs.buildingType === "assembly") return null;
  const l = proposeLayout(walls, doors, inputs, opts);
  if (l.columns.length < 4) return null;
  const was = planFit(l, walls, voids);
  if (!faults(was)) return null;
  const ends = (b: Beam) => [b.a, b.b].map((p) => l.columns.find((c) => Math.hypot(p.x - c.at.x, p.y - c.at.y) <= 150));
  // which way each column may move: across the beam that is wrong, or any way when it stands in a room
  const ways = new Map<string, Set<"x" | "y">>();
  const say = (id: string, w: "x" | "y") => ways.set(id, (ways.get(id) ?? new Set()).add(w));
  const isOff = new Set(was.off);
  for (const id of was.off) { say(id, "x"); say(id, "y"); }
  const wrong = new Set([...was.across, ...was.beyond.map((b) => b.id)]);
  for (const b of l.beams) if (wrong.has(b.id))
    for (const c of ends(b)) {
      // a column standing in its wall, at the end of a beam that is right on the same line, stays for that one
      if (c && (isOff.has(c.id) || !l.beams.some((o) => o.axis === b.axis && !wrong.has(o.id) && ends(o).includes(c)))) say(c.id, b.axis === "X" ? "y" : "x");
    }
  const thin = cubicleWalls(walls), real = walls.filter((w) => !thin.has(w) && w.thickness >= 80);
  const nodes = wallNodes(walls).filter((n) => n.arms.filter(Boolean).length >= 2).map((n) => n.at);
  const stands = (p: Pt) => real.some((w) => distToWall(p, w) <= 150);
  const inVoid = (p: Pt) => voids.some((v) => Math.abs(p.x - v.at.x) < v.w / 2 && Math.abs(p.y - v.at.y) < v.h / 2);
  const placed = new Map(l.columns.map((c) => [c.id, c.at]));
  const lines = { x: new Set<number>(), y: new Set<number>() }; // the places columns were moved to: the next in the row follows
  for (const c of l.columns.filter((q) => ways.has(q.id) && !stay.has(q.id)).sort((p, q) => Number(isOff.has(q.id)) - Number(isOff.has(p.id)))) {
    const way = ways.get(c.id)!, spots: Pt[] = [];
    if (way.has("x")) spots.push(...real.filter((w) => w.orientation === "V").map((w) => ({ x: w.a.x, y: c.at.y })), ...nodes.filter((n) => Math.abs(n.y - c.at.y) <= IN_WALL).map((n) => ({ x: n.x, y: c.at.y })));
    if (way.has("y")) spots.push(...real.filter((w) => w.orientation === "H").map((w) => ({ x: c.at.x, y: w.a.y })), ...nodes.filter((n) => Math.abs(n.x - c.at.x) <= IN_WALL).map((n) => ({ x: c.at.x, y: n.y })));
    /** the longer of the two spans beside the column in its row, once it stands at p */
    const span = (p: Pt) => {
      const X = p.x !== c.at.x, [k, m] = X ? (["x", "y"] as const) : (["y", "x"] as const);
      const row = [...placed].filter(([id, q]) => id !== c.id && Math.abs(q[m] - p[m]) <= IN_WALL).map(([, q]) => q[k] - p[k]);
      return Math.max(0, Math.min(...row.filter((v) => v > 0), 1e6) % 1e6, Math.min(...row.filter((v) => v < 0).map((v) => -v), 1e6) % 1e6);
    };
    const cost = (p: Pt) => {
      const known = (p.x !== c.at.x && [...lines.x].some((v) => Math.abs(v - p.x) < 100)) || (p.y !== c.at.y && [...lines.y].some((v) => Math.abs(v - p.y) < 100));
      return Math.hypot(p.x - c.at.x, p.y - c.at.y) + span(p) / 2 - (known ? 700 : 0) - (nodes.some((n) => Math.hypot(n.x - p.x, n.y - p.y) <= IN_WALL) ? 400 : 0);
    };
    const best = spots.filter((p) => {
      const d = Math.hypot(p.x - c.at.x, p.y - c.at.y);
      return d >= 200 && d <= MOVE && stands(p) && !inVoid(p) && [...placed].every(([id, q]) => id === c.id || Math.hypot(q.x - p.x, q.y - p.y) >= APART);
    }).sort((p, q) => cost(p) - cost(q))[0];
    if (!best) continue;
    placed.set(c.id, best);
    if (best.x !== c.at.x) lines.x.add(best.x);
    if (best.y !== c.at.y) lines.y.add(best.y);
  }
  if (!lines.x.size && !lines.y.size) return null;
  // the beam between two columns no longer in line runs on the moved one's line, to the beam across at the other's row
  const links: Settled["links"] = [];
  for (const b of l.beams) {
    const m = b.axis === "X" ? "y" : "x", at = lineOf(b), now = ends(b).map((c) => (c ? placed.get(c.id)![m] : at));
    if (now[0] === now[1]) continue;
    const [from, to] = spanOf(b);
    for (const v of now) if (v !== at) links.push({ axis: b.axis, at: v, from, to });
  }
  const archColumns: ArchColumn[] = l.columns.map((c) => {
    const p = placed.get(c.id)!, on = real.filter((w) => distToWall(p, w) <= 150), alongX = on.some((w) => w.orientation === "H") && !on.some((w) => w.orientation === "V");
    return { at: p, w: alongX ? 500 : 250, h: alongX ? 250 : 500 };
  });
  const settled = { moved: l.columns.filter((c) => placed.get(c.id) !== c.at).length, links };
  const next = proposeLayout(walls, doors, inputs, { ...opts, archColumns, settled });
  const before = bareColumns(l), bare = bareColumns(next).filter((p) => !before.some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= 300));
  if (bare.length) {
    const at = bare.flatMap((p) => [...placed].filter(([id, q]) => !stay.has(id) && Math.hypot(q.x - p.x, q.y - p.y) <= 300 && q !== l.columns.find((c) => c.id === id)!.at).map(([id]) => id));
    return at.length ? { bare: at } : null;
  }
  // where the floor ends is still read from the walls
  if (l.floorLines && !next.floorLines) return null;
  const now = planFit({ ...next, columns: next.columns.map((c) => ({ ...c, arch: undefined })) }, walls, voids);
  const longest = (q: Layout) => Math.max(0, ...q.beams.map((b) => b.length)), most = Math.max(longest(l), inputs.maxSpan * 1.1) + 1;
  // the floor may only lose what stood outside the façade
  const outside = was.beyond.reduce((s, b) => s + (b.by * l.beams.find((q) => q.id === b.id)!.length) / 1e6, 0);
  const better = faults(now) < faults(was) && now.off.length <= was.off.length && now.across.length <= was.across.length && now.beyond.length <= was.beyond.length
    && areaOf(next) >= 0.98 * (areaOf(l) - outside) && loose(next) <= loose(l) && next.columns.length <= l.columns.length + 2;
  if (!better) return null;
  if (longest(next) <= most) return { archColumns, settled };
  // the moved columns that stood under the beams now too long
  const back = l.columns.filter((c) => placed.get(c.id) !== c.at && next.beams.some((b) => {
    const [lo, hi] = spanOf(b), [u, v] = b.axis === "X" ? [c.at.x, c.at.y] : [c.at.y, c.at.x];
    return b.length > most && Math.abs(v - lineOf(b)) <= IN_WALL && u > lo + 200 && u < hi - 200;
  })).map((c) => c.id);
  return back.length ? { bare: back, long: true } : null;
}

/** mm: an open corner's sides */
const COURT = { min: 500, max: 2500 };
/**
 * A corner of the building left open to the sky: a yard set into the façade (P-136). At an outer corner of the floor,
 * two walls close a small rectangle off from the rooms and nothing is drawn on the two façades beside it — where an
 * open balcony has its parapet or railing. The slab stops at those walls; the façades' beams run on as a frame.
 * Where the architect named the place a yard, a line drawn there is the plot's, not a railing (P-151; `named`: yardNames).
 */
export function openCorners(l: Layout, walls: Wall[], lines: { a: Pt; b: Pt }[], known: Void[] = [], named: Pt[] = []): (Void & { kind: "well" })[] {
  return cornerYards(l, walls, lines, known, named).map((y) => ({ ...y.hole, kind: "well" }));
}

const YARD_NAME = /فناء|مكشوف|سماوي|\b(court)?yard\b|open to (the )?sky/i;
/** mm: a yard's name written outside the building, with a leader to it, is at most this far from it */
const NAME_REACH = 2500;
/** where the plan names a yard open to the sky */
export function yardNames(d: Pick<ParsedDrawing, "texts">): Pt[] {
  const kc = fileUsesKeyCodedArabic(d.texts);
  return d.texts.filter((x) => YARD_NAME.test(decodeArabic(x.text, kc))).map((x) => x.at);
}

/** a yard in the building's corner: the corner's crossing, the way the building lies from it, and the two walls that close it */
export interface CornerYard { i: number; j: number; sx: 1 | -1; sy: 1 | -1; v: Wall; h: Wall; hole: Void }

export function cornerYards(l: Layout, walls: Wall[], lines: { a: Pt; b: Pt }[], known: Void[] = [], named: Pt[] = []): CornerYard[] {
  const xs = l.grid.x.map((g) => g.pos), ys = l.grid.y.map((g) => g.pos), out: CornerYard[] = [];
  const cell = (i: number, j: number) => !!l.inside[i]?.[j];
  const range = (w: Wall): [number, number] => (w.orientation === "H" ? [Math.min(w.a.x, w.b.x), Math.max(w.a.x, w.b.x)] : [Math.min(w.a.y, w.b.y), Math.max(w.a.y, w.b.y)]);
  /** the share of p…q on a façade's line with a line of some length drawn along it */
  const drawn = (horizontal: boolean, at: number, p: number, q: number) => {
    const n = 20; let hit = 0;
    for (let k = 0; k < n; k++) {
      const v = p + ((q - p) * (k + 0.5)) / n;
      if (lines.some((s) => {
        const [u0, u1, c0, c1] = horizontal ? [s.a.x, s.b.x, s.a.y, s.b.y] : [s.a.y, s.b.y, s.a.x, s.b.x];
        return Math.abs(u1 - u0) >= 400 && Math.abs(c1 - c0) < 20 && Math.abs(c0 - at) <= 200 && v >= Math.min(u0, u1) && v <= Math.max(u0, u1);
      })) hit++;
    }
    return hit / n;
  };
  for (let i = 0; i < xs.length; i++) for (let j = 0; j < ys.length; j++) {
    const round = [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]].filter(([a, b]) => cell(a, b));
    if (round.length !== 1) continue;
    const sx = round[0][0] === i ? 1 : -1, sy = round[0][1] === j ? 1 : -1, x = xs[i], y = ys[j];
    let best: Void | null = null, by: { v: Wall; h: Wall } | null = null;
    for (const v of walls) {
      const a = v.orientation === "V" ? (v.a.x - x) * sx : 0;
      if (a < COURT.min || a > COURT.max) continue;
      for (const h of walls) {
        const b = h.orientation === "H" ? (h.a.y - y) * sy : 0;
        if (b < COURT.min || b > COURT.max) continue;
        const [v0, v1] = range(v), [h0, h1] = range(h), T = 250;
        if (Math.min(y, y + sy * b) < v0 - T || Math.max(y, y + sy * b) > v1 + T || Math.min(x, x + sx * a) < h0 - T || Math.max(x, x + sx * a) > h1 + T) continue;
        const railed = drawn(true, y, Math.min(x, x + sx * a), Math.max(x, x + sx * a)) > 0.35 || drawn(false, x, Math.min(y, y + sy * b), Math.max(y, y + sy * b)) > 0.35;
        // (its name is in it, or outside the building beside it: in a room it is another place's)
        if (railed && !named.some((p) => {
          const u = (p.x - x) * sx, w = (p.y - y) * sy;
          return ((u < a && w < b) || u < 0 || w < 0) && Math.hypot(Math.max(0, -u, u - a), Math.max(0, -w, w - b)) <= NAME_REACH;
        })) continue;
        // from the façade beams' faces to the walls' faces
        const x0 = x + sx * 125, x1 = x + sx * (a - v.thickness / 2), y0 = y + sy * 125, y1 = y + sy * (b - h.thickness / 2);
        const q = { at: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
        if (!best || q.w * q.h < best.w * best.h) { best = q; by = { v, h }; }
      }
    }
    // (a well or a stair standing there is read already)
    const b = best;
    if (b && by && !known.some((o) => Math.abs(o.at.x - b.at.x) < (o.w + b.w) / 2 && Math.abs(o.at.y - b.at.y) < (o.h + b.h) / 2)) out.push({ i, j, sx, sy, ...by, hole: b });
  }
  return out;
}
