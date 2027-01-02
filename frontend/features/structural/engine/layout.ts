// Proposes a structural grid, columns, beams and slab panels from the walls.
import { CANTILEVER } from "./codes/active";
import { linesBeyond } from "./gridReach";
import { gridNames } from "./axisNames";
import { wallPart } from "./beamWall";
import { holdBeamEnds, type Corner } from "./beamEnds";
import { applySlabEdges } from "./slabEdges";
import { hostLines, type HostLines } from "./guestAxes";
import { outsideMap } from "./outside";
import { coversCell, drawnReach, onAxes, validFreeSlab, type DrawnReach } from "./freeSlabs";
import { beamRuns, slopedRuns, touchesFloor } from "./slopedBeams";
import { cellsOutline, regionArea } from "./polygon";
import type { Beam, Column, DesignInputs, GridLine, Layout, Pt, Segment, SlabPanel, Wall } from "./types";
import { cubicleWalls, distToWall, type Door } from "./walls";
import { standAlong } from "./orientation";
import type { ArchColumn } from "./archColumns";

const CLUSTER_TOL = 350; // mm: wall faces closer than this share a grid line

/** Grid lines sit on a 5 mm module. */
const MODULE = 5;
/** Slack for the last binary digits of a coordinate, mm: a wall exactly one span from the next is one span from it wherever the plan sits. */
const FINE = 1e-6;
/**
 * p on the module counted from rom — a drawn line of the building itself — and not from the drawing's zero:
 * where the building sits on the sheet is the draughtsman's choice, and the count of columns must not hang on it (P-328).
 */
const onModule = (p: number, from: number) => from + Math.round((p - from) / MODULE + 1e-7) * MODULE;

interface Cand {
  pos: number;
  weight: number;
}

function cluster(values: Cand[]): Cand[] {
  const sorted = [...values].sort((a, b) => a.pos - b.pos);
  const out: Cand[] = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last && v.pos - last.pos <= CLUSTER_TOL + FINE) {
      const w = last.weight + v.weight;
      last.pos = (last.pos * last.weight + v.pos * v.weight) / w;
      last.weight = w;
    } else {
      out.push({ ...v });
    }
  }
  return out;
}

/** Keeps strong wall lines at least minSpan apart, fills gaps wider than maxSpan. */
export function chooseLines(cands: Cand[], minSpan: number, maxSpan: number): number[] {
  if (cands.length === 0) return [];
  const c = cluster(cands);
  const first = c[0];
  const last = c[c.length - 1];
  const kept: Cand[] = [first];
  for (const v of c.slice(1, -1)) {
    const prev = kept[kept.length - 1];
    if (v.pos - prev.pos >= minSpan - FINE) {
      kept.push(v);
    } else if (kept.length > 1 && v.weight > prev.weight + FINE && v.pos - kept[kept.length - 2].pos >= minSpan - FINE) {
      kept[kept.length - 1] = v; // a stronger wall line nearby wins
    }
  }
  if (last !== first) {
    while (kept.length > 1 && last.pos - kept[kept.length - 1].pos < minSpan * 0.6 - FINE) kept.pop();
    kept.push(last);
  }
  // Fill gaps that are too wide, preferring real wall lines near the ideal spot.
  const lines: number[] = [kept[0].pos];
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1].pos;
    const b = kept[i].pos;
    const gap = b - a;
    if (gap > maxSpan + FINE) {
      const n = Math.ceil(gap / maxSpan - FINE);
      for (let k = 1; k < n; k++) {
        const ideal = a + (gap * k) / n;
        // a wall line exactly 600 from the ideal spot is not near it, wherever the plan sits (P-329)
        const near = c.find((q) => Math.abs(q.pos - ideal) < 600 - FINE && q.pos > a + 1000 + FINE && q.pos < b - 1000 - FINE);
        lines.push(near ? near.pos : ideal);
      }
    }
    lines.push(b);
  }
  const from = Math.min(...cands.map((q) => q.pos));
  return lines.map((p) => onModule(p, from));
}


/** Does a ray from p (direction dx,dy — axis aligned) cross segment s? */
export function rayHits(p: Pt, dx: number, dy: number, s: Pick<Segment, "a" | "b">): boolean {
  if (dx !== 0) {
    if ((s.a.y - p.y) * (s.b.y - p.y) > 0 || s.a.y === s.b.y) return false;
    const x = s.a.x + ((p.y - s.a.y) * (s.b.x - s.a.x)) / (s.b.y - s.a.y);
    return dx > 0 ? x > p.x : x < p.x;
  }
  if ((s.a.x - p.x) * (s.b.x - p.x) > 0 || s.a.x === s.b.x) return false;
  const y = s.a.y + ((p.x - s.a.x) * (s.b.y - s.a.y)) / (s.b.x - s.a.x);
  return dy > 0 ? y > p.y : y < p.y;
}

/**
 * Enclosed by drawn wall lines (slanted or curved edges included). Façades are
 * cut by windows that some architects draw as little ticks only, so each
 * direction looks along a few parallel rays: a wall on any of them closes it.
 */
/** the most cells a building's grid is laid on (200 × 200 axes): the largest plan designed here has under 160 columns */
export const GRID_CELLS_MAX = 40_000;

export function enclosedByEdges(p: Pt, edges: Segment[]): boolean {
  const offsets = [0, 600, -600, 1200, -1200, 1800, -1800];
  // every cell of a row looks along the same lines: where the drawn lines cross one is found once, not once a cell.
  // (A villa drawn with 30 000 lines on a fine grid asked 28 rays × every line × every cell, and never came back: P-321.)
  let reach = REACH.get(edges);
  if (!reach) REACH.set(edges, (reach = { across: new Map(), along: new Map() }));
  const span = (at: number, across: boolean): [number, number] => {
    const kept = across ? reach!.across : reach!.along;
    let r = kept.get(at);
    if (!r) {
      let lo = Infinity, hi = -Infinity;
      for (const s of edges) {
        // the same crossing rayHits finds: the line's own two ends on either side of the ray, the line not lying along it
        const a0 = across ? s.a.y : s.a.x, b0 = across ? s.b.y : s.b.x;
        if ((a0 - at) * (b0 - at) > 0 || a0 === b0) continue;
        const v = across ? s.a.x + ((at - s.a.y) * (s.b.x - s.a.x)) / (s.b.y - s.a.y) : s.a.y + ((at - s.a.x) * (s.b.y - s.a.y)) / (s.b.x - s.a.x);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      kept.set(at, (r = [lo, hi]));
    }
    return r;
  };
  const look = (dx: number, dy: number) =>
    offsets.some((o) => {
      const [lo, hi] = dx !== 0 ? span(p.y + o, true) : span(p.x + o, false);
      const from = dx !== 0 ? p.x : p.y;
      return dx > 0 || dy > 0 ? hi > from : lo < from;
    });
  return look(1, 0) && look(-1, 0) && look(0, 1) && look(0, -1);
}
const REACH = new WeakMap<Segment[], { across: Map<number, [number, number]>; along: Map<number, [number, number]> }>();

/** the four sides a closed cell needs, by lines DRAWN along them near it (a balcony's rail): not a plot's boundary metres away */
function outlined(x0: number, y0: number, x1: number, y1: number, edges: Segment[]): boolean {
  const c = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const near = (dx: number, dy: number) =>
    edges.some((s) => {
      if (Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) < RAIL_MIN || !rayHits(c, dx, dy, s)) return false;
      const t = dx ? s.a.x + ((c.y - s.a.y) * (s.b.x - s.a.x)) / (s.b.y - s.a.y) - (dx > 0 ? x1 : x0) : s.a.y + ((c.x - s.a.x) * (s.b.y - s.a.y)) / (s.b.x - s.a.x) - (dy > 0 ? y1 : y0);
      return Math.abs(t) <= RAIL_REACH;
    });
  return near(1, 0) && near(-1, 0) && near(0, 1) && near(0, -1);
}

/**
 * The drawn lines a floor may end at: without the short marks standing free in front of a façade (the cross of a
 * window's label, its level's tick), which closed the strip before it as a wall would (P-172). A tick in a wall's own
 * line is kept — some architects draw their windows so — and any mark that meets another line.
 */
function withoutMarks(edges: Segment[], walls: { a: Pt; b: Pt; thickness: number }[]): Segment[] {
  const length = (s: Segment) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  const inWallLine = (p: Pt) =>
    walls.some((w) => {
      const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      if (l < 1) return false;
      const ux = (w.b.x - w.a.x) / l, uy = (w.b.y - w.a.y) / l, s = (p.x - w.a.x) * ux + (p.y - w.a.y) * uy;
      return Math.abs((p.y - w.a.y) * ux - (p.x - w.a.x) * uy) <= w.thickness / 2 + 150 && s >= -MARK_WALL && s <= l + MARK_WALL;
    });
  const cells = new Map<string, Segment[]>(), key = (x: number, y: number) => `${Math.floor(x / 1000)},${Math.floor(y / 1000)}`;
  for (const s of edges) {
    const n = Math.max(1, Math.ceil(length(s) / 500)), seen = new Set<string>();
    for (let k = 0; k <= n; k++) seen.add(key(s.a.x + ((s.b.x - s.a.x) * k) / n, s.a.y + ((s.b.y - s.a.y) * k) / n));
    for (const c of seen) cells.set(c, [...(cells.get(c) ?? []), s]);
  }
  const meets = (s: Segment) =>
    [s.a, s.b].some((p) => [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => (cells.get(key(p.x + i * 1000, p.y + j * 1000)) ?? []).some((o) => o !== s && distToSeg(p, o.a, o.b) <= 20))));
  return edges.filter((s) => length(s) > MARK_MAX || inWallLine({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }) || meets(s));
}

/**
 * Groups nearby positions (mm) into single grid lines. Each is near the next, so a row that follows a sloped façade
 * is one long chain: `reach` parts it at its widest gaps until no position is farther than that from its line —
 * a column farther from it than that was left out of the design, unsaid (P-162).
 */
/** how far the end of a sloped wall may be from the wall it runs to, mm: its faces stop at the other's corner, or a door's width before it */
const JOINS = 1200;
/** The sloped and curved walls that are of the building: from a straight wall, one to the next, end to end. */
export function joinedTo<T extends { a: Pt; b: Pt }>(walls: { a: Pt; b: Pt }[], sloped: T[]): T[] {
  const away = (p: Pt, w: { a: Pt; b: Pt }) => {
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, t = Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - w.a.x - t * dx, p.y - w.a.y - t * dy);
  };
  const meets = (p: { a: Pt; b: Pt }, q: { a: Pt; b: Pt }) => Math.min(away(p.a, q), away(p.b, q), away(q.a, p), away(q.b, p)) <= JOINS + FINE;
  const on = new Set(sloped.filter((s) => walls.some((w) => meets(s, w)))), next = [...on];
  while (next.length) { const w = next.pop()!; for (const s of sloped) if (!on.has(s) && meets(s, w)) { on.add(s); next.push(s); } }
  return sloped.filter((s) => on.has(s));
}

export function clusterPositions(values: number[], tol: number, reach = Infinity): number[] {
  const s = [...values].sort((a, b) => a - b);
  if (reach < Infinity) {
    const chains: number[][] = [];
    s.forEach((v, k) => { if (k && v - s[k - 1] <= tol + FINE) chains[chains.length - 1].push(v); else chains.push([v]); });
    const part = (c: number[]): number[] => {
      const at = onModule(c.reduce((n, v) => n + v, 0) / c.length, s[0]);
      if (at - c[0] <= reach + FINE && c[c.length - 1] - at <= reach + FINE) return [at];
      // the widest gap; of equal ones the one nearest the chain's middle
      const mid = (c[0] + c[c.length - 1]) / 2, off = (k: number) => Math.abs((c[k] + c[k - 1]) / 2 - mid);
      let g = 1;
      for (let k = 2; k < c.length; k++) { const d = c[k] - c[k - 1] - (c[g] - c[g - 1]); if (d > 1 + FINE || (d >= -1 - FINE && off(k) < off(g) - FINE)) g = k; }
      return [...part(c.slice(0, g)), ...part(c.slice(g))];
    };
    return chains.flatMap(part);
  }
  const out: { sum: number; n: number; last: number }[] = [];
  for (const v of s) {
    const g = out[out.length - 1];
    if (g && v - g.last <= tol + FINE) {
      g.sum += v;
      g.n++;
      g.last = v;
    } else out.push({ sum: v, n: 1, last: v });
  }
  return out.map((g) => onModule(g.sum / g.n, s[0]));
}

/** Is the point enclosed by walls in all four directions? */
function enclosed(p: Pt, walls: Wall[]): boolean {
  const tol = 100;
  let r = false, l = false, u = false, dn = false;
  for (const w of walls) {
    if (w.orientation === "V") {
      const lo = Math.min(w.a.y, w.b.y) - tol;
      const hi = Math.max(w.a.y, w.b.y) + tol;
      if (p.y >= lo && p.y <= hi) {
        if (w.a.x > p.x) r = true;
        else l = true;
      }
    } else {
      const lo = Math.min(w.a.x, w.b.x) - tol;
      const hi = Math.max(w.a.x, w.b.x) + tol;
      if (p.x >= lo && p.x <= hi) {
        if (w.a.y > p.y) u = true;
        else dn = true;
      }
    }
    if (r && l && u && dn) return true;
  }
  return false;
}

export interface LayoutOptions {
  /** engineer-edited grid positions (mm); replaces the automatic grid */
  gridX?: number[];
  gridY?: number[];
  /** the architect's columns on the axes they were given before P-162: the project's edits were made on those */
  oldAxes?: boolean;
  /** the floor as it was read before P-172: the project's edits were made on that */
  oldFloor?: boolean;
  /** the floor as it was read before P-332, when a sloped or curved wall closed no room: the project's edits were made on that */
  oldSloped?: boolean;
  /** engineer toggled columns: key "xi,yi" → present? */
  columnOverrides?: Record<string, boolean>;
  /**
   * engineer toggled beams, one grid edge each: "X:j,i" is the edge on Y line j
   * between X lines i and i+1; "Y:i,j" the edge on X line i between Y lines j and j+1
   */
  beamOverrides?: Record<string, boolean>;
  /** columns already drawn by the architect: the grid and columns follow them */
  archColumns?: ArchColumn[];
  /** all wall lines, incl. slanted/curved ones, to tell inside from outside */
  edges?: Segment[];
  /** columns moved off the straight axes into the walls, and the beams that follow them (planFit.ts) */
  settled?: import("./planFit").Settled;
  /** columns that would be moved into the walls but for the engineer's edits, made before that was done (P-140) */
  keptPlaces?: number;
  /** the architect's axes (mm): grid lines start from them when there are no columns */
  archAxes?: { x: number[]; y: number[]; names?: { x: string[]; y: string[] } };
  /** what the architect calls his axes: the grid's lines on them take his names (axisNames.ts) */
  axisNames?: import("./axisNames").AxisNames;
  /** the architect's axes were read by their bubbles, and left out: the project was edited before they were (P-154) */
  keptAxes?: boolean;
  /** sloped and curved walls (centre lines, mm): they get no axis, their weight goes on the slab under them */
  offAxisWalls?: { a: Pt; b: Pt; thickness: number }[];
  /** crossings ("X:i,j": the beam along X at axes i, j) where a beam was already decided to rest on the one crossing it: kept from an earlier round of the layout */
  restsDecided?: string[];
  /** rooms standing past the last of the architect's columns get a line of their own (gridReach.ts); left out for a project edited before they did */
  reachWalls?: boolean;
  /** steps up to an entrance (stairs.ts): the landing in front of a door is no floor of the building */
  steps?: { min: Pt; max: Pt }[];
  /** the axes among gridX / gridY that are there only for a column the engineer drew (guestAxes.ts) */
  guests?: import("./guestAxes").Guests;
  /** pocket balconies in a corner of the upper floors (pocketCorner.ts): kept on the layout */
  pockets?: import("./pocketCorner").PocketCorner[];
  /** grid cells that are no floor, whatever the walls say (a pocket's corner on the upper floors) */
  notInside?: boolean[][];
  /** the size of a column the engineer drew himself, by its crossing "xi,yi" (freeElements.ts) */
  columnSizes?: Record<string, { w: number; h: number; round?: boolean; angle?: number; uid: string }>;
  /** beams the engineer drew anywhere on the plan (freeElements.ts) */
  freeBeams?: import("./freeElements").FreeBeam[];
  /** beams under sloped walls the engineer took out, by slopedKey (freeElements.ts) */
  skipSloped?: string[];
  /** grid cells that are floor whatever this plan's walls say: the rooms of the floor below need their ceiling (floorDesign.ts) */
  alsoInside?: boolean[][];
  /** the floor's cells, said and not read: [i][j] of the grid (another floor whose own cells were read already) */
  cells?: boolean[][];
  /** slabs the engineer drew (freeSlabs.ts): a grid cell one of them covers is floor, whatever the walls say */
  freeSlabs?: import("./freeSlabs").FreeSlab[];
}

/** the length of segment a–b inside a rectangle (Liang–Barsky) */
export function clippedLength(a: Pt, b: Pt, x0: number, y0: number, x1: number, y1: number): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
    if (p === 0) { if (q < 0) return 0; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return 0; if (r > t0) t0 = r; }
    else { if (r < t0) return 0; if (r < t1) t1 = r; }
  }
  return (t1 - t0) * Math.hypot(dx, dy);
}

const WALL_LINES = new WeakMap<Wall[], Segment[]>();
/** layers that close a wall's openings: windows, doors, glazing, columns — and the layers named by a letter or a number, which often hold them */
const CLOSES_WALL = /^[0-9a-z]{1,2}$|door|window|wind|glaz|glass|opening|باب|ابواب|أبواب|شباك|شبابيك|col|عمود|اعمدة|أعمدة/i;
/**
 * The lines to pour the outside round: the walls' centre lines, the sloped and curved ones too, and what
 * closes their openings — a window, a shopfront's glazing, a column — up to 6 m long (a plot's boundary
 * or a paving line is longer, and is no part of the building's outline).
 */
function wallLines(walls: Wall[], off: LayoutOptions["offAxisWalls"], edges: Segment[] = []): Segment[] {
  let lines = WALL_LINES.get(walls);
  if (!lines) {
    lines = [
      ...walls.map((w) => ({ a: w.a, b: w.b, layer: "" })),
      ...(off ?? []).map((w) => ({ a: w.a, b: w.b, layer: "" })),
      ...edges.filter((s) => CLOSES_WALL.test(s.layer) && Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) <= 6000),
    ];
    WALL_LINES.set(walls, lines);
  }
  return lines;
}
/** a grid cell with less than this share of its area inside the outline is outside the building */
const OUTSIDE_SHARE = 0.5;
/**
 * The architect's columns that have no column of the design on them or within the snap distance, as places in metres
 * from the first two axes: "(13.52، 7.24) (3.52، 14.46)"; empty when every one of them has one. A plan whose columns were
 * moved into its walls left one a metre from the column designed for it and another with none, and said nothing (P-281).
 */
export function archColumnsApart(arch: { at: Pt }[], columns: { at: Pt }[], origin: Pt): string {
  return arch.filter((a) => !columns.some((c) => Math.hypot(c.at.x - a.at.x, c.at.y - a.at.y) <= ARCH_SNAP)).map((a) => `(${((a.at.x - origin.x) / 1000).toFixed(2)}، ${((a.at.y - origin.y) / 1000).toFixed(2)})`).join(" ");
}
const ARCH_SNAP = 450; // mm: an architect's column this close to an intersection sits on it
const MARK_MAX = 700; // mm: a free mark in front of a façade is shorter
const MARK_WALL = 3000; // mm: a window's tick lies in the wall's line, this near the wall
const NOOK = 2500; // mm: what the outside map closes (outside.ts)
const RAIL_MIN = 1000; // mm: a balcony's rail is longer
const RAIL_REACH = 700; // mm: and runs this near the cell's side
const TWIN = 300; // mm: nearer than this two drawn columns are one drawn twice
// A column moved along its axis onto a sloped edge wall (mm):
const SLIDE_MIN_RUN = 2500; // a shorter sloped piece is a splay or the side of a stair, not an edge to follow
const SLIDE_MIN = 150; // nearer than this it already stands on the wall
const SLIDE_MAX = 3000; // farther, the wall is another bay's
const SLIDE_GAP = 800; // it stays this far from the next axis and from any other column
const SLIDE_EXT = 600; // the wall's line is followed this far past its drawn end (a pier, a jamb)
const SLIDE_PROBE = 700; // looked at this far each side of the wall: inside on one, outside on the other
const SLIDE_CROSS = 0.34; // the wall must cross the axis at 20° or more, else the crossing is anywhere

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * mm: up to this length a beam over an open room is made deeper instead of standing a column in the room. The architect
 * drew his columns and left that place free: on a mosque the platform had stood five more in the prayer hall, one of them
 * under the middle of the dome. Beyond it the beams and the columns under them come out too heavy (measured on an office building: 11.8 m, two columns failing), and the column is proposed (and marked) as before.
 */
const OPEN_ROOM_BEAM = 10_000;
/** mm: a strip of floor narrower than this at the building's edge is the wall's thickness and the axis beside it, not a bay */
const EDGE_STRIP = 700;

/**
 * The structural layout. When the architect drew the columns they are kept as
 * they are — but where they leave a beam much longer than the allowed span
 * (seen on the dataset: 12–44 m façade beams), an engineer adds a column. The
 * platform does the same, on the wall nearest the middle of that beam, and marks
 * it "added" so the architect and the engineer agree on it.
 */
export function proposeLayout(walls: Wall[], doors: Door[], inputs: DesignInputs, opts: LayoutOptions = {}): Layout {
  const first = proposeOn(walls, doors, inputs, opts);
  if (!first.warnings.includes("floor-to-walls")) return standAlong(first, walls);
  // The columns out there (a fence's, a shade's) hold none of this floor: designed with the building they took its
  // earthquake with nothing tying them to it. The building is laid out without them, and that is said (P-173).
  const xs = first.grid.x.map((g) => g.pos), ys = first.grid.y.map((g) => g.pos), arch = opts.archColumns ?? [];
  const on = arch.filter((c) =>
    first.inside.some((col, i) => c.at.x >= xs[i] - ARCH_SNAP && c.at.x <= xs[i + 1] + ARCH_SNAP && col.some((v, j) => v && c.at.y >= ys[j] - ARCH_SNAP && c.at.y <= ys[j + 1] + ARCH_SNAP)));
  if (on.length < 4 || on.length === arch.length) return standAlong(first, walls);
  const l = proposeOn(walls, doors, inputs, { ...opts, archColumns: on }, true);
  l.warnings = [...l.warnings.filter((w) => w !== "floor-to-walls"), "floor-to-walls", `columns-outside:${arch.length - on.length}`];
  return standAlong(l, walls);
}

function proposeOn(walls: Wall[], doors: Door[], inputs: DesignInputs, opts: LayoutOptions, toWalls = false): Layout {
  const added = new Set<string>();
  const restOn = new Set<string>(opts.restsDecided ?? []); // "X:i,j" — beams along X split at (i, j), resting on the Y beam through it
  const girders = new Set<string>(); // "X:j,i" — grid edges given a beam so that it carries the ones crossing it
  const needs = new Set<string>(); // corners of the floor whose beams nothing else can hold: a column is proposed there
  const lay = (): Layout => {
    const once = () => {
      let l = layoutOnce(walls, doors, inputs, opts, added, restOn, girders, needs, decide, toWalls);
      for (let guard = 0; guard < 8 && needs.size; guard++) {
        needs.forEach((k) => { added.add(k); corners.add(k); });
        l = layoutOnce(walls, doors, inputs, opts, added, restOn, girders, needs, decide, toWalls);
      }
      return l;
    };
    let l = once();
    // The floor cut at the sloped walls as it will be: which ends still hang there?
    if (opts.archColumns && opts.archColumns.length >= 4 && opts.offAxisWalls?.length)
      for (let guard = 0; guard < 4; guard++) {
        const hang = hangingEnds(applySlabEdges(l, opts.offAxisWalls, opts.edges ?? [], inputs, walls), opts.offAxisWalls).filter((k) => !decide.has(k));
        if (!hang.length) break;
        hang.forEach((k) => decide.add(k));
        l = once();
      }
    // said apart from the columns added for a long beam: the reason is another
    l.warnings = l.warnings.map((w) => {
      const at = /^column-added:(.+)$/.exec(w)?.[1];
      const c = at && l.columns.find((q) => l.grid.x[q.xi].id + l.grid.y[q.yi].id === at);
      return c && corners.has(`${c.xi},${c.yi}`) ? `column-corner:${at}` : w;
    });
    // that many corners without a column are not the architect's doing: the floor's outline was read wrong, or it is no floor plan
    const n = l.warnings.filter((w) => w.startsWith("column-corner:")).length;
    if (n >= 5 && n >= 0.2 * (opts.archColumns?.length ?? 0)) l.warnings.push(`corners-many:${n}`);
    return l;
  };
  const corners = new Set<string>(), decide = new Set<string>();
  let L = lay();
  const arch = opts.archColumns && opts.archColumns.length >= 4;
  if (!arch) return L;
  const maxBeam = inputs.maxSpan * 1.35;
  const xs = L.grid.x.map((g) => g.pos), ys = L.grid.y.map((g) => g.pos);
  const thin = cubicleWalls(walls);
  const onWall = (p: Pt) => walls.some((w) => !thin.has(w) && distToWall(p, w) <= Math.max(300, w.thickness));
  const beamAt = (b: Beam) => `${b.axis}:${b.line}:${b.from}:${b.to}`;
  /** the grid edges of a beam from column to column across a beam along `axis`, on the crossing line k — if short enough, and over floor */
  const between = (axis: "X" | "Y", k: number, line: number): string[] | undefined => {
    const own = L.columns.filter((c) => (axis === "X" ? c.xi : c.yi) === k).map((c) => (axis === "X" ? c.yi : c.xi));
    const lo = Math.max(...own.filter((v) => v < line)), hi = Math.min(...own.filter((v) => v > line)), pos = axis === "X" ? ys : xs;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || pos[hi] - pos[lo] > OPEN_ROOM_BEAM) return undefined;
    const out: string[] = [];
    for (let m = lo; m < hi; m++) {
      const floor = axis === "X" ? L.inside[k - 1]?.[m] || L.inside[k]?.[m] : L.inside[m]?.[k - 1] || L.inside[m]?.[k];
      if (!floor) return undefined;
      out.push(`${axis === "X" ? "Y" : "X"}:${k},${m}`);
    }
    return out;
  };
  const deep = new Set<string>(); // the long beams left over an open room
  for (let guard = 0; guard < 60; guard++) {
    deep.clear();
    const long = L.beams
      .filter((b) => b.length > maxBeam && b.to - b.from > 1)
      .sort((a, b) => b.length - a.length);
    let pick: { kind: "column" | "beam"; key: string; edges?: string[] } | null = null;
    for (const b of long) {
      const pos = b.axis === "X" ? xs : ys;
      const mid = (pos[b.from] + pos[b.to]) / 2;
      let bestCol: { key: string; score: number; free: boolean } | null = null;
      let bestBeam: { key: string; score: number; edges?: string[] } | null = null;
      const host = hostLines(pos, b.axis === "X" ? opts.guests?.x : opts.guests?.y);
      for (let k = b.from + 1; k < b.to; k++) {
        const [i, j] = b.axis === "X" ? [k, b.line] : [b.line, k];
        const key = `${i},${j}`;
        if (added.has(key) || opts.columnOverrides?.[key]) continue;
        const walled = onWall({ x: xs[i], y: ys[j] });
        const score = Math.abs(pos[k] - mid) + (walled ? 0 : inputs.maxSpan / 4);
        // Beam on beam, as engineers do: a beam crossing here, itself framed by
        // columns within the span, carries the long one — no extra column.
        const girder = L.beams.find(
          (g) => g.axis !== b.axis && g.line === k && Math.min(g.from, g.to) < b.line && Math.max(g.from, g.to) > b.line && g.length <= (walled ? maxBeam : OPEN_ROOM_BEAM),
        );
        const restKey = `${b.axis}:${key}`;
        // the beam crossing here already rests on this one: the two cannot rest on each other
        const mutual = restOn.has(`${b.axis === "X" ? "Y" : "X"}:${key}`);
        // no beam there, but the architect stood a column either side: one is run between the two
        const edges = girder || walled || host.guest(k) ? undefined : between(b.axis, k, b.line);
        if (!mutual && (girder || edges) && !restOn.has(restKey) && (!bestBeam || score < bestBeam.score)) bestBeam = { key: restKey, score, edges };
        if (opts.columnOverrides?.[key] === undefined && !host.guest(k) && (!bestCol || score < bestCol.score)) bestCol = { key, score, free: !walled };
      }
      // the beam is preferred when it is about as well placed as the column — and always to a column out in a room
      if (bestBeam && (!bestCol || bestCol.free || bestBeam.score <= bestCol.score + inputs.maxSpan / 4)) { pick = { kind: "beam", key: bestBeam.key, edges: bestBeam.edges }; break; }
      if (bestCol?.free && b.length <= OPEN_ROOM_BEAM) { deep.add(beamAt(b)); continue; }
      if (bestCol) { pick = { kind: "column", key: bestCol.key }; break; }
    }
    if (!pick) break;
    if (pick.kind === "beam") { restOn.add(pick.key); pick.edges?.forEach((e) => girders.add(e)); }
    else added.add(pick.key);
    L = lay();
  }
  const kept = L.beams.filter((b) => deep.has(beamAt(b)));
  if (kept.length) L.warnings.push(`hall-long-beams:${kept.map((b) => b.id).join("، ")}`);
  return L;
}

/** the grid's crossings where a beam ends on no column, no beam running across and no sloped wall's beam */
function hangingEnds(l: Layout, off: { a: Pt; b: Pt; thickness: number }[]): string[] {
  const runs = beamRuns(l, off).filter((r) => r.length >= 1500 && touchesFloor(l, r)); // the walls that get a beam of their own
  const out = new Set<string>();
  for (const b of l.beams)
    for (const [e, k] of [["a", b.from], ["b", b.to]] as const) {
      const p = b[e], [i, j] = b.axis === "X" ? [k, b.line] : [b.line, k];
      if (b.onSloped?.[e] || b.corner?.[e] || l.columns.some((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) <= 150)) continue;
      if (l.beams.some((o) => o.axis !== b.axis && o.line === k && o.from < b.line && o.to > b.line)) continue;
      if (runs.some((w) => distToSeg(p, w.a, w.b) <= 400 && [w.a, w.b].every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 500))) continue; // its beam runs on under the end
      out.add(`${i},${j}`);
    }
  return [...out];
}

/** an architect's column this far from the crossing it is stood on is said, mm */
const MOVED = 100;
function layoutOnce(walls: Wall[], doors: Door[], inputs: DesignInputs, opts: LayoutOptions, added: Set<string>, restOn: Set<string> = new Set(), girders: Set<string> = new Set(), needs: Set<string> = new Set(), decide: Set<string> = new Set(), toWalls = false): Layout {
  const warnings: string[] = [];
  // toilet cubicles' partitions load the slab (below) and nothing else: no axis, no beam, no column by them
  const cubicle = cubicleWalls(walls);
  const vWalls = walls.filter((w) => w.orientation === "V" && !cubicle.has(w));
  const hWalls = walls.filter((w) => w.orientation === "H" && !cubicle.has(w));
  const len = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

  const arch = opts.archColumns && opts.archColumns.length >= 4 ? opts.archColumns : null;
  // The architect's axes are the strongest candidates (an engineer starts from
  // them); walls still fill in where the axes leave a gap wider than the span.
  const AXIS_WEIGHT = 1e9;
  const axes = !arch && opts.archAxes ? opts.archAxes : null;
  const columnReach = opts.settled || opts.oldAxes ? Infinity : ARCH_SNAP;
  const xs =
    opts.gridX && opts.gridX.length >= 2
      ? [...opts.gridX].sort((a, b) => a - b)
      : arch
        ? clusterPositions(arch.map((c) => c.at.x), 450, columnReach)
        : chooseLines(
            [...vWalls.map((w) => ({ pos: w.a.x, weight: len(w) })), ...(axes?.x ?? []).map((pos) => ({ pos, weight: AXIS_WEIGHT }))],
            inputs.minSpan,
            inputs.maxSpan,
          );
  const ys =
    opts.gridY && opts.gridY.length >= 2
      ? [...opts.gridY].sort((a, b) => a - b)
      : arch
        ? clusterPositions(arch.map((c) => c.at.y), 450, columnReach)
        : chooseLines(
            [...hWalls.map((w) => ({ pos: w.a.y, weight: len(w) })), ...(axes?.y ?? []).map((pos) => ({ pos, weight: AXIS_WEIGHT }))],
            inputs.minSpan,
            inputs.maxSpan,
          );
  // The grid must reach as far as the building does. Its lines come from the
  // walls running along them; where the last wall that way is missing (bays
  // with angled corners, a glazed front) the walls running across still show
  // where the building ends — project 11 lost half its depth that way.
  if (!arch && !(opts.gridX && opts.gridX.length >= 2) && !(opts.gridY && opts.gridY.length >= 2)) {
    const reach = (lines: number[], across: Wall[], end: (w: Wall) => [number, number]) => {
      const long = across.filter((w) => len(w) >= 600);
      if (!long.length || !lines.length) return;
      const lo = Math.min(...long.map((w) => Math.min(...end(w)))), hi = Math.max(...long.map((w) => Math.max(...end(w))));
      const gap = Math.max(600, inputs.minSpan * 0.25);
      const from = lines[0];
      if (lines[0] - lo > gap) lines.unshift(onModule(lo, from));
      if (hi - lines[lines.length - 1] > gap) lines.push(onModule(hi, from));
    };
    reach(ys, vWalls, (w) => [w.a.y, w.b.y]);
    reach(xs, hWalls, (w) => [w.a.x, w.b.x]);
  }

  // rooms past the last of the architect's columns, farther than a slab is carried out (RD-13)
  if (arch && opts.reachWalls && !opts.settled) {
    const beyond = linesBeyond(walls, clusterPositions(arch.map((c) => c.at.x), 450, columnReach), clusterPositions(arch.map((c) => c.at.y), 450, columnReach), CANTILEVER.maxProjection, inputs.maxSpan * 1.35);
    const put = (lines: number[], more: number[], given?: number[]) => { if (!(given && given.length >= 2)) { lines.push(...more); lines.sort((a, b) => a - b); } return more.filter((v) => lines.some((p) => Math.abs(p - v) < 1)).length; };
    const n = put(xs, beyond.x, opts.gridX) + put(ys, beyond.y, opts.gridY);
    if (n) warnings.push(`grid-reached-walls:${n}`);
  }

  // the building's own axes, and those that are there only for a column the engineer drew
  const gx = hostLines(xs, opts.guests?.x), gy = hostLines(ys, opts.guests?.y);
  // Each architect's column sits on exactly one (its nearest) intersection.
  const archByNode = new Map<string, ArchColumn>(), names = gridNames(xs, ys, opts.axisNames);
  const nearest = (h: HostLines, arr: number[], v: number) => {
    const own = arr.findIndex((p, k) => h.guest(k) && Math.abs(p - v) < 1);
    return own >= 0 ? own : h.at.reduce((b, k) => (Math.abs(arr[k] - v) < Math.abs(arr[b] - v) ? k : b), h.at[0] ?? 0);
  };
  let left = 0;
  const joined = new Set<string>();
  for (const c of arch ?? []) {
    const i = nearest(gx, xs, c.at.x), j = nearest(gy, ys, c.at.y);
    if (Math.abs(xs[i] - c.at.x) > ARCH_SNAP || Math.abs(ys[j] - c.at.y) > ARCH_SNAP) { left++; continue; }
    // two drawn so near each other that one crossing takes both (each side of a joint): designed as one, and said
    const other = archByNode.get(`${i},${j}`);
    if (other && Math.hypot(other.at.x - c.at.x, other.at.y - c.at.y) >= TWIN) joined.add(`${names.x[i]}${names.y[j]}`);
    archByNode.set(`${i},${j}`, c);
  }
  if (!opts.settled && left) warnings.push(`arch-columns-left:${left}`);
  // each stands on the crossing of its rows' mean lines: the ones that are not where the architect drew them are said (MS-15)
  const moved = opts.settled ? [] : [...archByNode].map(([k, c]) => { const [i, j] = k.split(",").map(Number); return Math.hypot(xs[i] - c.at.x, ys[j] - c.at.y); }).filter((d) => d > MOVED);
  if (moved.length) warnings.push(`arch-columns-moved:${moved.length} (${Math.round(Math.max(...moved) / 10)})`);
  if (!opts.settled && joined.size) warnings.push(`arch-columns-joined:${[...joined].join("، ")}`);
  const archAt = (x: number, y: number) => archByNode.get(`${xs.indexOf(x)},${ys.indexOf(y)}`);

  const grid = {
    x: xs.map((pos, i): GridLine => ({ id: names.x[i], axis: "X", pos })),
    y: ys.map((pos, i): GridLine => ({ id: names.y[i], axis: "Y", pos })),
  };
  const nx = xs.length;
  const ny = ys.length;
  if (nx < 2 || ny < 2) {
    return { grid, inside: [], columns: [], beams: [], slabs: [], warnings: ["no-grid"] };
  }
  // No building has this many axes: a site plan, a sheet of many drawings, or a drawing read at the wrong size — one villa came
  // out 28 km wide on 3602 × 3555 axes, and the page worked on its twelve million cells without ever answering (P-321).
  // Said at once, with what was read, before anything is asked of every cell.
  if ((nx - 1) * (ny - 1) > GRID_CELLS_MAX) {
    const m = (v: number) => Math.round(v / 1000);
    return { grid: { x: [], y: [] }, inside: [], columns: [], beams: [], slabs: [], warnings: ["no-grid", `grid-too-large:${nx}:${ny}:${m(xs[nx - 1] - xs[0])}:${m(ys[ny - 1] - ys[0])}`] };
  }

  // Which grid cells are inside the building? Read on the building's own axes; a cell a guest axis cuts is what the
  // whole of it was read to be.
  const strips: { min: Pt; max: Pt }[] = [];
  const floorLines = opts.edges?.length ? wallLines(walls, opts.offAxisWalls, opts.edges) : null;
  const om = floorLines ? outsideMap(floorLines) : null;
  const ends = opts.edges?.length ? (opts.oldFloor ? opts.edges : withoutMarks(opts.edges, [...walls, ...(opts.offAxisWalls ?? [])])) : [];
  // A sloped or a curved wall closes a room as a straight one does. Left out of the lines a cell looks for on its four sides,
  // every room behind a curved façade was outside: a fan-shaped hall of 289 m² and two rooms behind an arc got no slab,
  // while the outline poured round the same walls (wallLines) said floor (P-332).
  // (only one that joins the building's own walls: a kerb across the street closed the yard, and it got a slab)
  const closing = opts.oldSloped || !opts.offAxisWalls?.length ? ends : [...ends, ...joinedTo(walls, opts.offAxisWalls).map((w): Segment => ({ a: w.a, b: w.b, layer: "" }))];
  let heard = false; // the outside was told from the inside
  const onHosts = new Map([...archByNode].flatMap(([key, c]): [string, ArchColumn][] => {
    const [i, j] = key.split(",").map(Number);
    return gx.guest(i) || gy.guest(j) ? [] : [[`${gx.at.indexOf(i)},${gy.at.indexOf(j)}`, c]];
  }));
  const hosts = readFloor(gx.pos, gy.pos, onHosts, (i, j) => `${grid.x[gx.at[i]].id}${grid.y[gy.at[j]].id}`);
  const inside = gx.of.map((i) => gy.of.map((j) => hosts[i][j]));
  function readFloor(xs: number[], ys: number[], archByNode: Map<string, ArchColumn>, name: (i: number, j: number) => string): boolean[][] {
  const nx = xs.length, ny = ys.length;
  const inside: boolean[][] = [];
  let wet: ((i: number, j: number) => boolean) | null = null; // the outside reached a drawn column, and was not heard: what it covers
  for (let i = 0; i < nx - 1; i++) {
    inside[i] = [];
    for (let j = 0; j < ny - 1; j++) {
      const c = { x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 };
      inside[i][j] = opts.edges?.length ? enclosedByEdges(c, closing) : enclosed(c, walls);
    }
  }
  // A terrace with the architect's columns along its front is closed by nothing but such marks, and is floor: what the
  // marks closed is given back, all of it in one piece, where a drawn column would be left without any.
  if (arch && opts.edges?.length && ends.length < opts.edges.length) {
    const all = opts.edges, was = (i: number, j: number) => i >= 0 && j >= 0 && i < nx - 1 && j < ny - 1 && !inside[i][j] && enclosedByEdges({ x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 }, all);
    for (const key of archByNode.keys()) {
      const [i, j] = key.split(",").map(Number), round = [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]];
      if (round.some(([a, b]) => inside[a]?.[b])) continue;
      const back = round.filter(([a, b]) => was(a, b));
      while (back.length) {
        const [a, b] = back.pop()!;
        if (!was(a, b)) continue;
        inside[a][b] = true;
        back.push([a - 1, b], [a + 1, b], [a, b - 1], [a, b + 1]);
      }
    }
  }
  // …and not merely walled on four sides: a cell the outside reaches round the WALLS (outside.ts) is out —
  // the strip before a façade with the entrance steps in front of it, the corner a sloped wall cuts off.
  // Round the walls read as walls, straight and sloped, and what closes their openings — not round every
  // drawn line: the plot's boundary and the paving are lines too, and would hold the outside off the whole site.
  // Walls left open somewhere let the outside in everywhere: then it finds under half of the inside
  // cells' area, and is not heard.
  if (om) {
    const share: number[][] = [];
    let area = 0, dry = 0;
    for (let i = 0; i < nx - 1; i++) {
      share[i] = [];
      for (let j = 0; j < ny - 1; j++) {
        share[i][j] = inside[i][j] ? om.insideShare({ x: xs[i], y: ys[j] }, { x: xs[i + 1], y: ys[j + 1] }) : 0;
        if (!inside[i][j]) continue;
        const a = (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
        area += a;
        dry += a * share[i][j];
      }
    }
    if (dry >= 0.5 * area) {
      const dryCell = (i: number, j: number) => i >= 0 && j >= 0 && i < nx - 1 && j < ny - 1 && inside[i][j] && share[i][j] >= OUTSIDE_SHARE;
      const wasIn = (i: number, j: number) => i >= 0 && j >= 0 && i < nx - 1 && j < ny - 1 && inside[i][j];
      // The architect's columns stand in the building. If the outside reached one of them — every cell round
      // it wet, where one was inside before — it came in through an opening too wide to close (a shopfront,
      // a garage door): seen on an office's building, where it took 28 of the architect's 106 columns. Not heard then.
      let leaked = false;
      for (const key of archByNode.keys()) {
        const [i, j] = key.split(",").map(Number);
        const round = [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]];
        if (round.some(([a, b]) => wasIn(a, b)) && !round.some(([a, b]) => dryCell(a, b))) { leaked = true; break; }
      }
      // …or it did not come in at all: the column it reached stands on the plot's boundary, or holds a shade. Floor laid
      // out to there ends in corners with no column of the architect's; taken away, the corners go with it (P-173).
      if (leaked && !opts.settled && !opts.oldFloor) {
        const bareCorners = (f: (i: number, j: number) => boolean) => {
          let n = 0;
          for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
            const round = [f(i - 1, j - 1), f(i, j - 1), f(i - 1, j), f(i, j)].filter(Boolean).length;
            if ((round === 1 || round === 3) && !archByNode.has(`${i},${j}`)) n++;
          }
          return n;
        };
        const kept = (i: number, j: number) => dryCell(i, j) || (wasIn(i, j) && outlined(xs[i], ys[j], xs[i + 1], ys[j + 1], ends));
        const before = bareCorners(wasIn), after = bareCorners(kept);
        if (toWalls || (before >= 5 && before >= 0.2 * archByNode.size && after <= before / 3)) {
          for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) if (inside[i][j] && !kept(i, j)) inside[i][j] = false;
          warnings.push("floor-to-walls");
        }
      }
      heard = !leaked;
      if (leaked) wet = (i, j) => share[i][j] < OUTSIDE_SHARE;
      // (a cell a sloped façade cuts, from one of the architect's columns to another, keeps what lies behind the façade, be
      // it less than half: the slab is cut along it afterwards, and left out the room's corner had no floor — P-225)
      const onColumn = (p: Pt) => (opts.archColumns ?? []).some((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) <= 700);
      const facades = arch && !opts.oldFloor ? (opts.offAxisWalls ?? []).filter((w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) >= 3000 && onColumn(w.a) && onColumn(w.b)) : [];
      const behind = (i: number, j: number) => share[i][j] >= 0.15 && facades.some((w) => clippedLength(w.a, w.b, xs[i], ys[j], xs[i + 1], ys[j + 1]) >= 1000);
      if (!leaked) for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) if (inside[i][j] && share[i][j] < OUTSIDE_SHARE && !behind(i, j)) inside[i][j] = false;
    }
  }
  // The landing of an entrance's steps, and the strip left between the last wall and an axis just beyond it: drawn lines
  // close them, so they look like rooms, but two sides stand on nothing — no wall, and no column where they meet. A slab
  // and beams were being made there, ending in the air (on a mosque: the west entrance, and 50 cm by the women's door).
  if (arch && (heard || wet)) {
    const covered = (axis: "X" | "Y", pos: number, lo: number, hi: number) =>
      (axis === "X" ? hWalls : vWalls).reduce((s, w) => {
        const [p, a, b] = axis === "X" ? [w.a.y, w.a.x, w.b.x] : [w.a.x, w.a.y, w.b.y];
        return Math.abs(p - pos) > 200 ? s : s + Math.max(0, Math.min(Math.max(a, b), hi) - Math.max(Math.min(a, b), lo));
      }, 0) >= 0.3 * (hi - lo);
    const isIn = (i: number, j: number) => i >= 0 && j >= 0 && i < nx - 1 && j < ny - 1 && inside[i][j];
    // The outside map closes gaps up to 2.5 m, and with them the nook between a façade and the side of its balcony. A
    // corner of the floor there is none when NOTHING is drawn before either of its open sides that near — no wall, rail,
    // curve or line: over most rooms' corners read without their wall, something is (P-172).
    const drawnBefore = (x0: number, y0: number, x1: number, y1: number, dx: number, dy: number) => {
      const lo = dx ? y0 : x0, hi = dx ? y1 : x1, bits = 20, hit = new Set<number>();
      const [bx0, bx1] = dx ? (dx > 0 ? [x1 - 300, x1 + NOOK] : [x0 - NOOK, x0 + 300]) : [x0, x1], [by0, by1] = dy ? (dy > 0 ? [y1 - 300, y1 + NOOK] : [y0 - NOOK, y0 + 300]) : [y0, y1];
      for (let k = 0; k < bits; k++) {
        const c = lo + ((hi - lo) * (k + 0.5)) / bits, p = dx ? { x: dx > 0 ? bx0 : bx1, y: c } : { x: c, y: dy > 0 ? by0 : by1 }, q = dx ? { x: dx > 0 ? bx1 : bx0, y: c } : { x: c, y: dy > 0 ? by1 : by0 };
        if ([...ends, ...(opts.offAxisWalls ?? [])].some((s) => (dx ? (s.a.y - c) * (s.b.y - c) <= 0 && Math.max(s.a.x, s.b.x) >= bx0 && Math.min(s.a.x, s.b.x) <= bx1 : (s.a.x - c) * (s.b.x - c) <= 0 && Math.max(s.a.y, s.b.y) >= by0 && Math.min(s.a.y, s.b.y) <= by1) && rayHits(p, dx, dy, s) && rayHits(q, -dx, -dy, s))) hit.add(k);
      }
      return hit.size >= bits / 2;
    };
    const nook = (i: number, j: number) => {
      if (opts.oldFloor || opts.settled) return false;
      const x0 = xs[i], y0 = ys[j], x1 = xs[i + 1], y1 = ys[j + 1];
      if (!wet?.(i, j) && Math.max(x1 - x0, y1 - y0) > NOOK) return false; // (what the outside covers is none at any size)
      // a wall runs through it, or a sloped line does: the edge of a floor drawn at an angle
      const sloped = ends.filter((s) => Math.min(Math.abs(s.a.x - s.b.x), Math.abs(s.a.y - s.b.y)) > 100 && Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y) >= RAIL_MIN);
      if ([...walls, ...(opts.offAxisWalls ?? []), ...sloped].some((w) => clippedLength(w.a, w.b, x0 + 300, y0 + 300, x1 - 300, y1 - 300) > 0)) return false;
      const open = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).filter(([a, b]) => !isIn(i + a, j + b));
      return open.length >= 2 && open.every(([a, b]) => !drawnBefore(x0, y0, x1, y1, a, b));
    };
    const out: string[] = [];
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) {
        if (!inside[i][j]) continue;
        const x0 = xs[i], x1 = xs[i + 1], y0 = ys[j], y1 = ys[j + 1];
        const landing = (opts.steps ?? []).some((s) => (Math.min(s.max.x, x1) - Math.max(s.min.x, x0)) > 0 && (Math.min(s.max.y, y1) - Math.max(s.min.y, y0)) > 0 && (Math.min(s.max.x, x1) - Math.max(s.min.x, x0)) * (Math.min(s.max.y, y1) - Math.max(s.min.y, y0)) >= 0.1 * (x1 - x0) * (y1 - y0));
        const strip = heard && (landing || Math.min(x1 - x0, y1 - y0) < EDGE_STRIP);
        if (!strip && !nook(i, j)) continue;
        // (and no drawn column is left without a floor by it)
        if (!strip && [0, 1].some((di) => [0, 1].some((dj) => archByNode.has(`${i + di},${j + dj}`) &&
          [[i + di - 1, j + dj - 1], [i + di, j + dj - 1], [i + di - 1, j + dj], [i + di, j + dj]].filter(([a, b]) => isIn(a, b)).length === 1))) continue;
        if ((opts.offAxisWalls ?? []).some((w) => clippedLength(w.a, w.b, x0, y0, x1, y1) >= 300)) continue;
        const bare = [0, 1].some((di) => [0, 1].some((dj) =>
          !isIn(di ? i + 1 : i - 1, j) && !isIn(i, dj ? j + 1 : j - 1) && !archByNode.has(`${i + di},${j + dj}`) &&
          !covered("Y", xs[i + di], y0, y1) && !covered("X", ys[j + dj], x0, x1)));
        if (!bare) continue;
        inside[i][j] = false;
        strips.push({ min: { x: x0, y: y0 }, max: { x: x1, y: y1 } });
        changed = true;
        out.push(name(i, j));
      }
    }
    if (out.length) warnings.push(`outside-strips:${out.join("، ")}`);
  }
  return inside;
  }
  if (opts.cells) for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) inside[i][j] = !!opts.cells[i]?.[j];
  if (opts.alsoInside) for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) if (opts.alsoInside[i]?.[j]) inside[i][j] = true;
  if (opts.notInside) for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) if (opts.notInside[i]?.[j]) inside[i][j] = false;
  // A slab the engineer drew is floor: every cell it covers, that the walls did not make one, becomes one
  // (freeSlabs.ts takes out again what of the cell the outline does not cover).
  const forcedCells: [number, number][] = [];
  for (const fsl of (opts.freeSlabs ?? []).filter(validFreeSlab).map((s) => ({ ...s, poly: onAxes(s.poly, xs, ys) })).filter(validFreeSlab))
    for (let i = 0; i < nx - 1; i++)
      for (let j = 0; j < ny - 1; j++)
        if (!inside[i][j] && coversCell(fsl.poly, { x: xs[i], y: ys[j] }, { x: xs[i + 1], y: ys[j + 1] })) { inside[i][j] = true; forcedCells.push([i, j]); }
  const cellIn = (i: number, j: number) => i >= 0 && j >= 0 && i < nx - 1 && j < ny - 1 && inside[i][j];
  // Such a cell is floor only where the outline was drawn. A corner of it the outline does not reach gets no
  // column, and an edge of it the outline does not run along gets no beam: nothing would stand on them. (The
  // engineer's own toggles, applied after, can still put one there.)
  const reach = drawnReach(opts.freeSlabs ?? [], forcedCells, xs, ys);
  const forcedAt = (i: number, j: number) => reach.has(`${i},${j}`);
  /** every floor cell among these was made floor by a drawn slab, and none of them satisfies `ok` */
  const bare = (cells: [number, number][], ok: (r: DrawnReach) => boolean) => {
    const floor = cells.filter(([i, j]) => cellIn(i, j));
    return floor.length > 0 && floor.every(([i, j]) => forcedAt(i, j) && !ok(reach.get(`${i},${j}`)!));
  };

  // Candidate columns at intersections touching the building.
  const present: boolean[][] = [];
  const inRoom: boolean[][] = [];
  for (let i = 0; i < nx; i++) {
    present[i] = [];
    inRoom[i] = [];
    for (let j = 0; j < ny; j++) {
      const around = [cellIn(i - 1, j - 1), cellIn(i, j - 1), cellIn(i - 1, j), cellIn(i, j)];
      const touches = around.some(Boolean);
      const perimeter = touches && !around.every(Boolean);
      const p = { x: xs[i], y: ys[j] };
      const nearWall = walls.some((w) => !cubicle.has(w) && distToWall(p, w) <= Math.max(300, w.thickness));
      present[i][j] = touches && !gx.guest(i) && !gy.guest(j) && !bare([[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]], (r) => r.node(p));
      inRoom[i][j] = present[i][j] && !perimeter && !nearWall;
    }
  }

  // Drop columns standing in the middle of a room when spans allow it.
  const maxBeam = inputs.maxSpan * 1.35;
  const spanOk = (i: number, j: number) => {
    let l = i - 1, r = i + 1, d = j - 1, u = j + 1;
    while (l >= 0 && !present[l][j]) l--;
    while (r < nx && !present[r][j]) r++;
    while (d >= 0 && !present[i][d]) d--;
    while (u < ny && !present[i][u]) u++;
    const sx = l >= 0 && r < nx ? xs[r] - xs[l] : 0;
    const sy = d >= 0 && u < ny ? ys[u] - ys[d] : 0;
    return sx <= maxBeam && sy <= maxBeam;
  };
  if (arch) {
    // The architect decided where the columns go; keep exactly those — plus any
    // the platform added where the architect's columns leave too long a beam.
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        present[i][j] = !!archAt(xs[i], ys[j]) || added.has(`${i},${j}`);
        inRoom[i][j] = false;
      }
    }
  } else {
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        if (present[i][j] && inRoom[i][j]) {
          present[i][j] = false;
          if (!spanOk(i, j)) present[i][j] = true; // must stay — flag for review
        }
      }
    }
    thinColumns();
  }

  /**
   * An engineer does not put a column at every grid intersection: corners of the
   * outline stay, and any other column goes if the spans to the next columns on
   * both lines stay within the preferred span (beams then rest on beams).
   * Seen on the dataset: without the architect's columns the platform proposed
   * 2–3× the engineer's columns (88 vs 42, 103 vs 30).
   */
  function thinColumns() {
    const corner = (i: number, j: number) => {
      const around = [cellIn(i - 1, j - 1), cellIn(i, j - 1), cellIn(i - 1, j), cellIn(i, j)].filter(Boolean).length;
      return around === 1 || around === 3; // convex or re-entrant corner of the outline
    };
    const spanWithout = (i: number, j: number) => {
      present[i][j] = false;
      let l = i - 1, r = i + 1, d = j - 1, u = j + 1;
      while (l >= 0 && !present[l][j]) l--;
      while (r < nx && !present[r][j]) r++;
      while (d >= 0 && !present[i][d]) d--;
      while (u < ny && !present[i][u]) u++;
      present[i][j] = true;
      // an open end (no column beyond) would leave a cantilever: not allowed
      if (l < 0 || r >= nx || d < 0 || u >= ny) return Infinity;
      return Math.max(xs[r] - xs[l], ys[u] - ys[d]);
    };
    for (;;) {
      let best: { i: number; j: number; s: number } | null = null;
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < ny; j++) {
          if (!present[i][j] || corner(i, j)) continue;
          const s = spanWithout(i, j);
          if (s <= inputs.maxSpan && (!best || s < best.s)) best = { i, j, s };
        }
      if (!best) break;
      present[best.i][best.j] = false;
    }
  }

  // Engineer overrides.
  for (const [key, on] of Object.entries(opts.columnOverrides ?? {})) {
    const [i, j] = key.split(",").map(Number);
    if (i >= 0 && j >= 0 && i < nx && j < ny) present[i][j] = on;
  }


  const columns: Column[] = [];
  const colAt: (Column | undefined)[][] = [];
  let cn = 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      colAt[i] ??= [];
      if (!present[i][j]) continue;
      const at = { x: xs[i], y: ys[j] };
      const col: Column = {
        id: `C${cn++}`,
        xi: i,
        yi: j,
        at,
        inRoom: inRoom[i][j],
        manual: opts.columnOverrides?.[`${i},${j}`] !== undefined,
      };
      const drawn = opts.columnSizes?.[`${i},${j}`];
      const a = drawn ? null : archAt(at.x, at.y);
      if (drawn) {
        // the engineer's own column: the size and angle he gave it
        col.arch = { w: drawn.w, h: drawn.h, ...(drawn.round ? { round: true } : {}), ...(drawn.angle ? { angle: drawn.angle } : {}) };
        col.freeUid = drawn.uid;
      } else if (a) col.arch = { w: a.w, h: a.h, round: a.round, ...(a.angle !== undefined ? { angle: a.angle } : {}) };
      else if (added.has(`${i},${j}`)) {
        col.added = true;
        warnings.push(`column-added:${grid.x[i].id}${grid.y[j].id}`);
      }
      if (col.inRoom) warnings.push(`column-in-room:${grid.x[i].id}${grid.y[j].id}`);
      if (doors.some((d) => Math.hypot(d.c.x - at.x, d.c.y - at.y) < d.r * 0.85 && Math.hypot(d.c.x - at.x, d.c.y - at.y) > 250)) {
        warnings.push(`column-near-door:${grid.x[i].id}${grid.y[j].id}`);
      }
      columns.push(col);
      colAt[i][j] = col;
    }
  }

  // A column at a sloped edge stands ON the wall, not at the grid's corner beyond it (or short of it).
  // The grid's lines run along X and Y; where the building's edge runs at an angle the corner of the
  // grid falls outside the wall. An engineer keeps the column on its axis and moves it along that axis
  // to the wall — measured against an office's design of a mosque: its columns sat where the axes cross
  // the sloped walls, the platform's at the corners outside them. The beams then run from column to
  // column, so the edge beam follows the wall. The architect's own columns are never moved.
  const shift = new Map<string, Pt>();
  const edgeRuns = !arch && om && heard && opts.offAxisWalls?.length ? slopedRuns(opts.offAxisWalls).filter((r) => r.length >= SLIDE_MIN_RUN) : [];
  if (edgeRuns.length && om) {
    interface Move { c: Column; to: Pt; d: number }
    const moves: Move[] = [];
    for (const c of columns) {
      if (c.manual) continue;
      const i = c.xi, j = c.yi;
      if (cellIn(i - 1, j - 1) && cellIn(i, j - 1) && cellIn(i - 1, j) && cellIn(i, j)) continue; // not at the edge
      // a column on a straight wall is where that wall wants it (the corner the sloped wall starts from)
      if (walls.some((w) => !cubicle.has(w) && distToWall(c.at, w) <= Math.max(300, w.thickness))) continue;
      let best: Move | null = null;
      for (const r of edgeRuns) {
        const ux = (r.b.x - r.a.x) / r.length, uy = (r.b.y - r.a.y) / r.length;
        // the building's edge: inside on one side of the wall, outside on the other
        const isEdge = (p: Pt) =>
          om.inside({ x: p.x - uy * SLIDE_PROBE, y: p.y + ux * SLIDE_PROBE }) !== om.inside({ x: p.x + uy * SLIDE_PROBE, y: p.y - ux * SLIDE_PROBE });
        const tryMove = (to: Pt, d: number, lo: number, hi: number, v: number) => {
          if (d < SLIDE_MIN || d > SLIDE_MAX || v <= lo || v >= hi || (best && d >= best.d) || !isEdge(to)) return;
          best = { c, to, d };
        };
        if (Math.abs(uy) >= SLIDE_CROSS) { // along its X axis line
          const s = (ys[j] - r.a.y) / uy;
          if (s >= -SLIDE_EXT && s <= r.length + SLIDE_EXT) {
            const x = Math.round(r.a.x + ux * s);
            tryMove({ x, y: ys[j] }, Math.abs(x - xs[i]), i > 0 ? xs[i - 1] + SLIDE_GAP : -Infinity, i < nx - 1 ? xs[i + 1] - SLIDE_GAP : Infinity, x);
          }
        }
        if (Math.abs(ux) >= SLIDE_CROSS) { // along its Y axis line
          const s = (xs[i] - r.a.x) / ux;
          if (s >= -SLIDE_EXT && s <= r.length + SLIDE_EXT) {
            const y = Math.round(r.a.y + uy * s);
            tryMove({ x: xs[i], y }, Math.abs(y - ys[j]), j > 0 ? ys[j - 1] + SLIDE_GAP : -Infinity, j < ny - 1 ? ys[j + 1] - SLIDE_GAP : Infinity, y);
          }
        }
      }
      if (best) moves.push(best);
    }
    // the shortest moves first; two columns never end at one point
    moves.sort((p, q) => p.d - q.d);
    for (const m of moves) {
      if (columns.some((c) => c !== m.c && Math.hypot(c.at.x - m.to.x, c.at.y - m.to.y) < SLIDE_GAP)) continue;
      m.c.at = m.to;
      m.c.onSloped = true;
      shift.set(`${m.c.xi},${m.c.yi}`, m.to);
      warnings.push(`column-on-sloped:${grid.x[m.c.xi].id}${grid.y[m.c.yi].id}`);
    }
  }
  /** where the grid's node stands: on the grid, or with its column on a sloped wall */
  const nodeAt = (i: number, j: number): Pt => shift.get(`${i},${j}`) ?? { x: xs[i], y: ys[j] };
  /** a beam between two moved columns, or a moved and a fixed one, lying along a sloped wall: it carries that wall */
  const slopedUnder = (a: Pt, b: Pt): number => {
    for (const r of edgeRuns) {
      const ux = (r.b.x - r.a.x) / r.length, uy = (r.b.y - r.a.y) / r.length;
      const off = (p: Pt) => Math.abs((p.x - r.a.x) * -uy + (p.y - r.a.y) * ux);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, s = (mid.x - r.a.x) * ux + (mid.y - r.a.y) * uy;
      if (off(a) <= 300 && off(b) <= 300 && s >= 0 && s <= r.length) return r.thickness;
    }
    return 0;
  };

  // Beams: along every grid edge that borders an inside cell, split at columns.
  const beams: Beam[] = [];
  let bn = 1;
  const wallOn = (axis: "X" | "Y", pos: number, lo: number, hi: number) => {
    let covered = 0;
    let t = 0;
    for (const w of axis === "X" ? hWalls : vWalls) {
      const c = axis === "X" ? w.a.y : w.a.x;
      if (Math.abs(c - pos) > 200) continue;
      const a = axis === "X" ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y);
      const b = axis === "X" ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y);
      const ov = Math.min(b, hi) - Math.max(a, lo);
      if (ov > 0) {
        covered += ov;
        t = Math.max(t, w.thickness);
      }
    }
    return { carries: covered >= 0.5 * (hi - lo), thickness: t, covered };
  };

  // Which grid edges carry a beam. Every edge on the building outline does.
  // With the architect's (dense, irregular) grid, an inside edge gets a beam
  // only where a wall sits on it or it frames two columns; otherwise the slab
  // simply continues across it.
  const maxFrame = inputs.maxSpan * 1.6;
  const frames = (line: (k: number) => boolean, pos: number[], k0: number, k1: number) => {
    let a = k0;
    while (a >= 0 && !line(a)) a--;
    let b = k1;
    while (b < pos.length && !line(b)) b++;
    return a >= 0 && b < pos.length && pos[b] - pos[a] <= maxFrame;
  };
  const beamX: boolean[][] = []; // [j][i]: edge on Y line j between X lines i and i+1
  for (let j = 0; j < ny; j++) {
    beamX[j] = [];
    for (let i = 0; i < nx - 1; i++) {
      const lo = cellIn(i, j - 1), hi = cellIn(i, j);
      beamX[j][i] =
        (lo || hi) &&
        ((gy.guest(j) ? wallOn("X", ys[j], xs[i], xs[i + 1]).carries : !arch || lo !== hi || wallOn("X", ys[j], gx.pos[gx.of[i]], gx.pos[gx.of[i] + 1]).carries) || frames((k) => !!colAt[k]?.[j], xs, i, i + 1));
    }
  }
  const beamY: boolean[][] = []; // [i][j]: edge on X line i between Y lines j and j+1
  for (let i = 0; i < nx; i++) {
    beamY[i] = [];
    for (let j = 0; j < ny - 1; j++) {
      const lo = cellIn(i - 1, j), hi = cellIn(i, j);
      beamY[i][j] =
        (lo || hi) &&
        ((gx.guest(i) ? wallOn("Y", xs[i], ys[j], ys[j + 1]).carries : !arch || lo !== hi || wallOn("Y", xs[i], gy.pos[gy.of[j]], gy.pos[gy.of[j] + 1]).carries) || frames((k) => !!colAt[i]?.[k], ys, j, j + 1));
    }
  }
  // On a guest axis a beam is there for its column only: a run of it with no column on it goes, and one that ends on
  // nothing is drawn back to the last beam it crosses or the last column.
  const trim = (edges: boolean[], n: number, column: (k: number) => boolean, crossed: (k: number) => boolean) => {
    for (let a = 0; a < n - 1; a++) {
      if (!edges[a]) continue;
      let b = a;
      while (b < n - 1 && edges[b]) b++;
      let lo = a, hi = b;
      while (lo < hi && !column(lo) && !crossed(lo)) edges[lo++] = false;
      while (hi > lo && !column(hi) && !crossed(hi)) edges[--hi] = false;
      if (!Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).some(column)) for (let k = lo; k < hi; k++) edges[k] = false;
      a = b;
    }
  };
  for (let j = 0; j < ny; j++) if (gy.guest(j)) trim(beamX[j], nx, (k) => !!colAt[k]?.[j], (k) => !gx.guest(k) && !!beamY[k]?.[j - 1] && !!beamY[k]?.[j]);
  for (let i = 0; i < nx; i++) if (gx.guest(i)) trim(beamY[i], ny, (k) => !!colAt[i]?.[k], (k) => !gy.guest(k) && !!beamX[k]?.[i - 1] && !!beamX[k]?.[i]);

  // With the architect's columns a beam stands under a wall and stops where the wall does — often on nothing. Every end
  // is given something to stand on (beamEnds.ts); what only a column can hold is handed back to be proposed.
  needs.clear();
  let cornerTips: Corner[] = [];
  // Where a sloped wall runs through a cell the grid's corner may lie beyond it, and the beams are cut at the wall
  // afterwards (slabEdges.ts): an end there is left, and decided only once it is seen to hang after the cut.
  const cutOff = (i: number, j: number) =>
    !decide.has(`${i},${j}`) &&
    ([[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]] as const).some(([a, b]) => cellIn(a, b) && (opts.offAxisWalls ?? []).some((w) => clippedLength(w.a, w.b, xs[a], ys[b], xs[a + 1], ys[b + 1]) >= 300));
  const holdEnds = () => {
    if (!arch) return;
    const r = holdBeamEnds({
      xs, ys, beamX, beamY, cellIn, maxBeam, cutOff,
      column: (i, j) => !!colAt[i]?.[j],
      guestX: (i) => gx.guest(i), guestY: (j) => gy.guest(j),
      rests: (axis, i, j) => restOn.has(`${axis}:${i},${j}`),
    });
    needs.clear();
    r.columns.filter((k) => opts.columnOverrides?.[k] === undefined).forEach((k) => needs.add(k));
    cornerTips = r.corners;
  };
  holdEnds();

  // Slab panels = inside cells joined wherever no beam separates them.
  type Comp = { x0: number; x1: number; y0: number; y1: number; cells: number; list: [number, number][] };
  const panels = (): Comp[] => {
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      const p = parent.get(k)!;
      if (p === k) return k;
      const r = find(p);
      parent.set(k, r);
      return r;
    };
    for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) if (inside[i][j]) parent.set(`${i},${j}`, `${i},${j}`);
    const join = (a: string, b: string) => parent.set(find(a), find(b));
    for (let i = 0; i < nx - 1; i++) {
      for (let j = 0; j < ny - 1; j++) {
        if (!inside[i][j]) continue;
        if (cellIn(i + 1, j) && !beamY[i + 1][j]) join(`${i},${j}`, `${i + 1},${j}`);
        if (cellIn(i, j + 1) && !beamX[j + 1][i]) join(`${i},${j}`, `${i},${j + 1}`);
      }
    }
    const comps = new Map<string, Comp>();
    for (const k of parent.keys()) {
      const [i, j] = k.split(",").map(Number);
      const r = find(k);
      const c = comps.get(r);
      if (c) {
        c.x0 = Math.min(c.x0, i); c.x1 = Math.max(c.x1, i + 1);
        c.y0 = Math.min(c.y0, j); c.y1 = Math.max(c.y1, j + 1);
        c.cells++;
        c.list.push([i, j]);
      } else comps.set(r, { x0: i, x1: i + 1, y0: j, y1: j + 1, cells: 1, list: [[i, j]] });
    }
    return [...comps.values()];
  };

  // A panel spanning more than the allowed span in both directions gets an
  // extra beam across its short direction, on the grid line nearest its middle.
  const between = (h: HostLines, lo: number, hi: number) => h.at.filter((k) => k > lo && k < hi);
  for (let guard = 0; guard < 40; guard++) {
    const big = panels()
      .map((c) => ({ c, w: xs[c.x1] - xs[c.x0], h: ys[c.y1] - ys[c.y0] }))
      .filter((p) => Math.min(p.w, p.h) > inputs.maxSpan && (between(gx, p.c.x0, p.c.x1).length || between(gy, p.c.y0, p.c.y1).length))
      .sort((a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h))[0];
    if (!big) break;
    const { c } = big;
    const splitX = big.w >= big.h ? between(gx, c.x0, c.x1).length > 0 : !between(gy, c.y0, c.y1).length;
    if (splitX) {
      const mid = (xs[c.x0] + xs[c.x1]) / 2;
      const at = between(gx, c.x0, c.x1);
      let i = at[0];
      for (const k of at) if (Math.abs(xs[k] - mid) < Math.abs(xs[i] - mid)) i = k;
      for (let j = c.y0; j < c.y1; j++) if (cellIn(i - 1, j) || cellIn(i, j)) beamY[i][j] = true;
    } else {
      const mid = (ys[c.y0] + ys[c.y1]) / 2;
      const at = between(gy, c.y0, c.y1);
      let j = at[0];
      for (const k of at) if (Math.abs(ys[k] - mid) < Math.abs(ys[j] - mid)) j = k;
      for (let i = c.x0; i < c.x1; i++) if (cellIn(i, j - 1) || cellIn(i, j)) beamX[j][i] = true;
    }
  }

  // round a drawn slab: no beam on a cell edge the drawn outline does not run along
  if (forcedCells.length) {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx - 1; i++)
      if (beamX[j][i] && bare([[i, j - 1], [i, j]], (r) => r.edge({ x: xs[i], y: ys[j] }, { x: xs[i + 1], y: ys[j] }))) beamX[j][i] = false;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny - 1; j++)
      if (beamY[i][j] && bare([[i - 1, j], [i, j]], (r) => r.edge({ x: xs[i], y: ys[j] }, { x: xs[i], y: ys[j + 1] }))) beamY[i][j] = false;
  }

  // beams run between two columns to carry the long ones that cross them
  for (const key of girders) {
    const [a, b] = key.slice(2).split(",").map(Number);
    if (key[0] === "X") beamX[a][b] = cellIn(b, a - 1) || cellIn(b, a);
    else beamY[a][b] = cellIn(a - 1, b) || cellIn(a, b);
  }

  // a column was moved out of its row's line into a wall: the beam that ran to it runs on its new line (planFit.ts)
  for (const k of opts.settled?.links ?? []) {
    const near = (arr: number[], v: number) => arr.reduce((b, p, q) => (Math.abs(p - v) < Math.abs(arr[b] - v) ? q : b), 0);
    const [across, along] = k.axis === "X" ? [ys, xs] : [xs, ys], a = near(across, k.at), lo = near(along, k.from), hi = near(along, k.to);
    if (Math.abs(across[a] - k.at) > ARCH_SNAP) continue;
    for (let b = lo; b < hi; b++) {
      if (k.axis === "X") beamX[a][b] = cellIn(b, a - 1) || cellIn(b, a);
      else beamY[a][b] = cellIn(a - 1, b) || cellIn(a, b);
    }
  }

  // A column the architect drew alone on its axes, under a slab, with no beam to it: one is run through it, the shorter
  // way, from the beam (or the column) before it to the next — both ends rest on something, each span is an allowed one.
  if (arch && !opts.settled && !opts.oldAxes) {
    const through = (along: "X" | "Y", i: number, j: number): { lo: number; hi: number; length: number } | null => {
      const pos = along === "X" ? xs : ys, at = along === "X" ? i : j, line = along === "X" ? j : i;
      const floor = (k: number) => (along === "X" ? cellIn(k, line - 1) && cellIn(k, line) : cellIn(line - 1, k) && cellIn(line, k));
      const holds = (k: number) => (along === "X" ? !!colAt[k]?.[line] || (!!beamY[k]?.[line - 1] && !!beamY[k]?.[line]) : !!colAt[line]?.[k] || (!!beamX[k]?.[line - 1] && !!beamX[k]?.[line]));
      const reach = (step: 1 | -1): number | null => {
        for (let k = at; ; k += step) {
          if (k !== at && holds(k)) return k;
          const cell = step > 0 ? k : k - 1;
          if (cell < 0 || cell >= pos.length - 1 || !floor(cell) || Math.abs(pos[k + step] - pos[at]) > inputs.maxSpan) return null;
        }
      };
      const lo = reach(-1), hi = reach(1);
      return lo === null || hi === null ? null : { lo, hi, length: pos[hi] - pos[lo] };
    };
    for (const key of archByNode.keys()) {
      const [i, j] = key.split(",").map(Number);
      if (!colAt[i]?.[j] || beamX[j]?.[i - 1] || beamX[j]?.[i] || beamY[i]?.[j - 1] || beamY[i]?.[j]) continue;
      const x = through("X", i, j), y = through("Y", i, j);
      if (x && (!y || x.length <= y.length)) for (let k = x.lo; k < x.hi; k++) beamX[j][k] = true;
      else if (y) for (let k = y.lo; k < y.hi; k++) beamY[i][k] = true;
    }
  }

  holdEnds(); // …and the ends of the beams dividing large panels

  // The engineer's word is final: beams added or taken away edge by edge
  // (only where the edge borders the building).
  for (const [key, on] of Object.entries(opts.beamOverrides ?? {})) {
    const m = /^([XY]):(\d+),(\d+)$/.exec(key);
    if (!m) continue;
    const a = Number(m[2]), b = Number(m[3]);
    if (m[1] === "X") {
      if (a >= ny || b >= nx - 1) continue;
      beamX[a][b] = on && (cellIn(b, a - 1) || cellIn(b, a));
    } else {
      if (a >= nx || b >= ny - 1) continue;
      beamY[a][b] = on && (cellIn(a - 1, b) || cellIn(a, b));
    }
  }

  // A beam rests on another only where that other runs THROUGH the crossing. Where it does not — it ends there too, or was
  // never laid — the line is one beam from support to support: cut there it was two short spans standing on nothing
  // (4.9 m and 3.1 m designed where the beam spans 8 m: seen on a quarter of the plans with a bare beam end, P-324).
  const carried = (axis: "X" | "Y", i: number, j: number) =>
    restOn.has(`${axis}:${i},${j}`) && (axis === "X" ? j > 0 && j < ny - 1 && !!beamY[i]?.[j - 1] && !!beamY[i]?.[j] : i > 0 && i < nx - 1 && !!beamX[j]?.[i - 1] && !!beamX[j]?.[i]);
  // Horizontal beams (along X) on each Y line, split at columns.
  for (let j = 0; j < ny; j++) {
    let run: number[] = []; // x indices of edges in the current run
    const flush = () => {
      if (run.length === 0) return;
      const pts = [run[0], ...run.map((i) => i + 1)];
      const supports = pts.filter((i, k) => k === 0 || k === pts.length - 1 || colAt[i][j] || carried("X", i, j));
      for (let k = 0; k + 1 < supports.length; k++) {
        const i0 = supports[k];
        const i1 = supports[k + 1];
        const a = nodeAt(i0, j), b = nodeAt(i1, j), skew = a.y !== b.y, under = skew ? slopedUnder(a, b) : 0;
        const w = under ? { carries: true, thickness: under } : wallOn("X", ys[j], a.x, b.x);
        beams.push({
          id: `B${bn++}`,
          a,
          b,
          axis: "X",
          line: j,
          from: i0,
          to: i1,
          length: Math.round(Math.hypot(b.x - a.x, b.y - a.y)),
          ...(skew ? { skew: true } : {}),
          carriesWall: w.carries,
          wallThickness: w.thickness,
          contStart: k > 0,
          contEnd: k + 2 < supports.length,
        });
      }
      run = [];
    };
    for (let i = 0; i < nx - 1; i++) {
      if (beamX[j][i]) run.push(i);
      else flush();
    }
    flush();
  }
  // Vertical beams (along Y) on each X line.
  for (let i = 0; i < nx; i++) {
    let run: number[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const pts = [run[0], ...run.map((j) => j + 1)];
      const supports = pts.filter((j, k) => k === 0 || k === pts.length - 1 || colAt[i][j] || carried("Y", i, j));
      for (let k = 0; k + 1 < supports.length; k++) {
        const j0 = supports[k];
        const j1 = supports[k + 1];
        const a = nodeAt(i, j0), b = nodeAt(i, j1), skew = a.x !== b.x, under = skew ? slopedUnder(a, b) : 0;
        const w = under ? { carries: true, thickness: under } : wallOn("Y", xs[i], a.y, b.y);
        beams.push({
          id: `B${bn++}`,
          a,
          b,
          axis: "Y",
          line: i,
          from: j0,
          to: j1,
          length: Math.round(Math.hypot(b.x - a.x, b.y - a.y)),
          ...(skew ? { skew: true } : {}),
          carriesWall: w.carries,
          wallThickness: w.thickness,
          contStart: k > 0,
          contEnd: k + 2 < supports.length,
        });
      }
      run = [];
    };
    for (let j = 0; j < ny - 1; j++) {
      if (beamY[i][j]) run.push(j);
      else flush();
    }
    flush();
  }

  // the two beams of a corner held by a short overhang: which carries, which rests
  for (const c of cornerTips) {
    if (colAt[c.i]?.[c.j]) continue;
    const ending = (axis: "X" | "Y") => beams.filter((b) => b.axis === axis && b.line === (axis === "X" ? c.j : c.i) && [b.from, b.to].includes(axis === "X" ? c.i : c.j));
    const holds = ending(c.holds), rests = ending(c.holds === "X" ? "Y" : "X");
    if (holds.length !== 1 || rests.length !== 1) continue; // the engineer changed the beams there
    const k = c.holds === "X" ? c.i : c.j, base = holds[0].from === k ? holds[0].to : holds[0].from;
    if (!(c.holds === "X" ? colAt[base]?.[c.j] : colAt[c.i]?.[base])) continue; // its column was taken away
    const mark = (b: Beam, at: number, as: "holds" | "rests") => { b.corner = { ...b.corner, [b.from === at ? "a" : "b"]: as }; };
    mark(holds[0], k, "holds");
    mark(rests[0], c.holds === "X" ? c.j : c.i, "rests");
    warnings.push(`corner-overhang:${grid.x[c.i].id}${grid.y[c.j].id}`);
  }

  // A beam end with no column, and no other beam running through that point,
  // has nothing under it: a cantilever this preliminary design does not handle.
  const through = (axis: "X" | "Y", line: number, k: number) =>
    beams.some((b) => b.axis === axis && b.line === line && b.from < k && b.to > k);
  const flagged = new Set<string>();
  for (const b of beams) {
    for (const k of [b.from, b.to]) {
      const [i, j] = b.axis === "X" ? [k, b.line] : [b.line, k];
      if (present[i][j] || b.corner?.[k === b.from ? "a" : "b"]) continue;
      const crossed = b.axis === "X" ? through("Y", i, j) : through("X", j, i);
      const id = `${grid.x[i].id}${grid.y[j].id}`;
      if (!crossed && !flagged.has(id)) {
        flagged.add(id);
        warnings.push(`edge-without-column:${id}`);
      }
    }
  }

  // beams resting on beams (instead of a column the platform would have added)
  for (const key of restOn) {
    const [i, j] = key.split(":")[1].split(",").map(Number);
    if (i < nx && j < ny && !colAt[i]?.[j] && carried(key[0] as "X" | "Y", i, j)) warnings.push(`beam-on-beam:${grid.x[i].id}${grid.y[j].id}`);
  }

  const comps = panels();
  const slabs: SlabPanel[] = [];
  let sn = 1;
  const ordered = [...comps].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const anyIn = (i0: number, i1: number, j0: number, j1: number) => {
    for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) if (cellIn(i, j)) return true;
    return false;
  };
  for (const c of ordered) {
    slabs.push({
      id: `S${sn++}`,
      xi: c.x0,
      yi: c.y0,
      xi2: c.x1,
      yi2: c.y1,
      min: { x: xs[c.x0], y: ys[c.y0] },
      max: { x: xs[c.x1], y: ys[c.y1] },
      cont: {
        left: anyIn(c.x0 - 1, c.x0, c.y0, c.y1),
        right: anyIn(c.x1, c.x1 + 1, c.y0, c.y1),
        bottom: anyIn(c.x0, c.x1, c.y0 - 1, c.y0),
        top: anyIn(c.x0, c.x1, c.y1, c.y1 + 1),
      },
      irregular: c.cells !== (c.x1 - c.x0) * (c.y1 - c.y0),
    });
    // a panel that is not its bounding rectangle (an L, a panel round a core): its real area and outline
    if (c.cells !== (c.x1 - c.x0) * (c.y1 - c.y0)) {
      const p = slabs[slabs.length - 1];
      const own = new Set(c.list.map(([i, j]) => `${i},${j}`));
      const outline = cellsOutline(xs, ys, (i, j) => own.has(`${i},${j}`), c.x0, c.x1, c.y0, c.y1);
      const a = c.list.reduce((s, [i, j]) => s + (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]), 0);
      p.area = Math.round(a / 1e4) / 100;
      if (outline && !outline.holes?.length && Math.abs(regionArea(outline) - a) <= 1e-6 * a) p.poly = outline.outer;
    }
  }
  if (slabs.length === 0) warnings.push("no-slabs");
  if (opts.settled) warnings.push(`columns-settled:${opts.settled.moved}`);
  if (opts.keptPlaces) warnings.push(`columns-kept:${opts.keptPlaces}`);
  // axes known by their bubbles alone decide where the columns stand: the engineer is told which were read
  const read = !arch || opts.settled ? opts.archAxes : undefined;
  if (read?.names) warnings.push(`axes-by-bubbles:${read.x.length} × ${read.y.length}${read.names.x.length && read.names.y.length ? ` (${read.names.x.join(" ")} / ${read.names.y.join(" ")})` : ""}`);
  if (opts.keptAxes) warnings.push("axes-kept");
  // a beam with a wall on less than half of it: a façade with wide windows still stands on it (P-255)
  for (const bm of beams) {
    if (bm.carriesWall || bm.skew) continue;
    const X = bm.axis === "X", lo = Math.min(X ? bm.a.x : bm.a.y, X ? bm.b.x : bm.b.y), hi = Math.max(X ? bm.a.x : bm.a.y, X ? bm.b.x : bm.b.y), w = wallOn(bm.axis, X ? bm.a.y : bm.a.x, lo, hi);
    let outer = false;
    for (let k = bm.from; k < bm.to; k++) if (X ? cellIn(k, bm.line - 1) !== cellIn(k, bm.line) : cellIn(bm.line - 1, k) !== cellIn(bm.line, k)) outer = true;
    const part = wallPart(w.covered, hi - lo, w.thickness, outer);
    if (part) bm.wallPart = part;
  }
  // Brick walls standing inside a panel, away from its beams, load the slab itself:
  // their length clipped to the panel less 20 cm from its edges, at a storey's height
  const inset = 200;
  const wallH = Math.max(0, inputs.floorHeight - 150) / 1000;
  let offAxisOnSlab = 0;
  for (const p of slabs) {
    const x0 = p.min.x + inset, x1 = p.max.x - inset, y0 = p.min.y + inset, y1 = p.max.y - inset;
    if (x1 <= x0 || y1 <= y0) continue;
    let kN = 0;
    for (const w of walls) {
      const horizontal = w.orientation === "H";
      const at = horizontal ? w.a.y : w.a.x;
      if (horizontal ? at <= y0 || at >= y1 : at <= x0 || at >= x1) continue;
      const lo = Math.max(horizontal ? x0 : y0, Math.min(horizontal ? w.a.x : w.a.y, horizontal ? w.b.x : w.b.y));
      const hi = Math.min(horizontal ? x1 : y1, Math.max(horizontal ? w.a.x : w.a.y, horizontal ? w.b.x : w.b.y));
      // the length of it on a beam of its line is carried by the beam; past the beam's end it stands on the slab
      const on = beams
        .filter((bm) => bm.axis === (horizontal ? "X" : "Y") && Math.abs((horizontal ? bm.a.y : bm.a.x) - at) < 200)
        .reduce((s, bm) => s + Math.max(0, Math.min(hi, horizontal ? Math.max(bm.a.x, bm.b.x) : Math.max(bm.a.y, bm.b.y)) - Math.max(lo, horizontal ? Math.min(bm.a.x, bm.b.x) : Math.min(bm.a.y, bm.b.y))), 0);
      const free = hi - lo - on;
      if (free < 300) continue;
      kN += (free / 1000) * (w.thickness / 1000) * wallH * inputs.wallUnitWeight;
    }
    // sloped and curved walls have no axis, so no beam: the length of each inside
    // the panel (its whole rectangle: there is no beam under it at the edge) loads the slab
    for (const w of opts.offAxisWalls ?? []) {
      const len = clippedLength(w.a, w.b, p.min.x, p.min.y, p.max.x, p.max.y);
      if (len < 300) continue;
      // …unless a beam of the grid now runs under it (between columns moved onto the wall)
      const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
      if (beams.some((bm) => bm.skew && bm.carriesWall && distToSeg(mid, bm.a, bm.b) <= 300)) continue;
      kN += (len / 1000) * (w.thickness / 1000) * wallH * inputs.wallUnitWeight;
      offAxisOnSlab += len;
    }
    if (kN > 0) p.wallLoad = Math.round(kN * 10) / 10;
  }
  if (opts.offAxisWalls?.length) {
    const all = opts.offAxisWalls.reduce((s, w) => s + Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), 0);
    // metres whose weight is on the slabs, and metres standing outside every panel (not carried by this design)
    if (offAxisOnSlab >= 1000) warnings.push(`offaxis-loaded:${Math.round(offAxisOnSlab / 1000)}`);
    if (all - offAxisOnSlab >= 1000) warnings.push(`offaxis-outside:${Math.round((all - offAxisOnSlab) / 1000)}`);
  }

  // the floor area inside the walls within the grid's extent, by the raster: what the panels' areas are checked against
  const insideArea = om && heard ? Math.round(om.insideShare({ x: xs[0], y: ys[0] }, { x: xs[nx - 1], y: ys[ny - 1] }) * (xs[nx - 1] - xs[0]) * (ys[ny - 1] - ys[0]) / 1e4) / 100 : undefined;
  return { grid, inside, columns, beams, slabs, warnings, ...(names.named ? { axisNames: opts.axisNames } : {}), ...(opts.settled ? { settled: opts.settled } : {}), ...(opts.guests?.x.length || opts.guests?.y.length ? { guests: opts.guests } : {}), ...(opts.pockets?.length ? { pockets: opts.pockets } : {}), ...(opts.freeBeams?.length ? { freeBeams: opts.freeBeams } : {}), ...(opts.skipSloped?.length ? { skipSloped: opts.skipSloped } : {}), ...(opts.freeSlabs?.length ? { freeSlabs: opts.freeSlabs, forcedCells } : {}), ...(strips.length ? { outsideStrips: strips } : {}), ...(insideArea !== undefined ? { insideArea } : {}), ...(floorLines && heard ? { floorLines } : {}), ...(opts.offAxisWalls?.length ? { slopedWalls: opts.offAxisWalls } : {}) };
}
