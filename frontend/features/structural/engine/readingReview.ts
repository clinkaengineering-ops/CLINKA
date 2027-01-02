// What the platform read on a plan, put to the engineer BEFORE the design: every wall, sloped wall, column and void it
// took, and — asked — those it is not sure of. An answer is applied to the DRAWING itself, before it is read: a line
// that is not a wall is taken out of it, and then nothing downstream (the outline, the slabs, the loads, the beams, a
// different floor laid over the design floor) can still see it as one. The file is never changed; the answers are kept
// beside it and can be taken back.
import { SLOPED_WALL_GAP, slopedRuns } from "./slopedBeams";
import { MAX_WELL } from "./openings";
import { roleFromName } from "./layerRoles";
import { NOT_WALL, SAID_WALL, cubicleWalls, missedOuterWalls, wallRuns } from "./walls";
import type { ArchColumn } from "./archColumns";
import type { CoreShape } from "./coreShapes";
import type { OffAxisWall } from "./unread";
import type { ParsedDrawing, Pt, Segment, Wall } from "./types";

export type MarkKind = "wall" | "partition" | "sloped" | "circle" | "column" | "core" | "void";
export type Shape =
  | { t: "line"; a: Pt; b: Pt; w: number }
  | { t: "circle"; c: Pt; r0: number; r1: number }
  | { t: "box"; at: Pt; w: number; h: number; angle?: number };

/** one thing the platform read, where it is */
export interface Mark { id: string; kind: MarkKind; shape: Shape; /** a tread's stair: not a wall, and neither is any line beside it in there */ stair?: { min: Pt; max: Pt } }
/** why it is asked about */
export type AskReason = "treads" | "layer" | "loose" | "circle" | "hall" | "size" | "missed" | "outline" | "part";
export interface Ask { mark: Mark; reason: AskReason; layer?: string }
export interface ReadingReview { marks: Mark[]; asks: Ask[] }

/** `is`: it is what the platform took it for. false: it is not, and its lines are taken out of the reading. */
export interface Answer { mark: Mark; is: boolean; /** a wall that was not read: `is` true puts it in */ added?: boolean }
export type Answers = Record<string, Answer>;

const r = Math.round;
const LOOSE = 1000; // mm: an end this far from every wall and column touches nothing
const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
const toSeg = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const lineId = (kind: string, a: Pt, b: Pt) => { const [p, q] = a.x < b.x || (a.x === b.x && a.y <= b.y) ? [a, b] : [b, a]; return `${kind}:${r(p.x / 10)},${r(p.y / 10)}-${r(q.x / 10)},${r(q.y / 10)}`; };

/** a wall that was not read, as an answer that puts it in: the one the engineer pointed at, or drew between two points */
export function addedWall(w: { a: Pt; b: Pt; thickness: number }): Mark {
  return { id: `add-${lineId("wall", w.a, w.b)}`, kind: "wall", shape: { t: "line", a: w.a, b: w.b, w: w.thickness } };
}

/** the part of segment s lying along the line shape, as [from, to] fractions of s — null when it does not */
function alongShape(s: Segment, sh: { a: Pt; b: Pt; w: number }): [number, number] | null {
  const L = dist(sh.a, sh.b), l = dist(s.a, s.b);
  if (L < 1 || l < 1) return null;
  const ux = (sh.b.x - sh.a.x) / L, uy = (sh.b.y - sh.a.y) / L;
  if (Math.abs((s.b.x - s.a.x) * uy - (s.b.y - s.a.y) * ux) / l > 0.05) return null; // 3°
  const off = (p: Pt) => Math.abs((p.x - sh.a.x) * -uy + (p.y - sh.a.y) * ux), al = (p: Pt) => (p.x - sh.a.x) * ux + (p.y - sh.a.y) * uy;
  if (Math.max(off(s.a), off(s.b)) > sh.w / 2 + 30) return null;
  const p = al(s.a), q = al(s.b), lo = -50, hi = L + 50;
  const t = (v: number) => Math.max(0, Math.min(1, (v - p) / (q - p)));
  const [t0, t1] = [t(lo), t(hi)].sort((x, y) => x - y);
  return (t1 - t0) * l < 20 ? null : [t0, t1];
}

/** full circles read as a round wall: a dome drawn on the plan, or a real round wall */
function roundWalls(d: ParsedDrawing, off: OffAxisWall[]): { c: Pt; r0: number; r1: number }[] {
  const curved = off.filter((w) => w.curved);
  if (!curved.length) return [];
  const rings: { c: Pt; r: number; sweep: number }[] = [];
  for (const a of d.arcs) {
    if (a.r < 1000) continue;
    const sweep = (((a.end - a.start) % 360) + 360) % 360 || 360;
    const same = rings.find((q) => dist(q.c, a.c) < 100 && Math.abs(q.r - a.r) < 20);
    if (same) same.sweep += sweep; else rings.push({ c: a.c, r: a.r, sweep });
  }
  const out: { c: Pt; r0: number; r1: number }[] = [];
  for (const q of rings.filter((x) => x.sweep >= 300)) {
    const mids = curved.map((w) => dist({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }, q.c));
    if (mids.filter((m) => Math.abs(m - q.r) < 450).length < 8) continue;
    const same = out.find((o) => dist(o.c, q.c) < 300 && q.r > o.r0 - 500 && q.r < o.r1 + 500);
    if (same) { same.r0 = Math.min(same.r0, q.r); same.r1 = Math.max(same.r1, q.r); } else out.push({ c: q.c, r0: q.r, r1: q.r });
  }
  return out;
}

export interface ReadPlan { drawing: ParsedDrawing; walls: Wall[]; offAxis: OffAxisWall[]; archColumns: ArchColumn[]; openings: { at: Pt; w: number; h: number }[]; cores?: CoreShape[]; /** the stairs and steps found: their boxes */ stairs?: { min: Pt; max: Pt }[] }

/** What was read on the plan, and what is asked about it. */
export function reviewReading(p: ReadPlan): ReadingReview {
  const marks: Mark[] = [], asks: Ask[] = [];
  const add = (kind: MarkKind, id: string, shape: Shape): Mark => { const m = { id, kind, shape }; marks.push(m); return m; };
  const line = (kind: "wall" | "partition" | "sloped", w: { a: Pt; b: Pt; thickness: number }) => add(kind, lineId(kind, w.a, w.b), { t: "line", a: w.a, b: w.b, w: w.thickness });

  const cubicle = cubicleWalls(p.walls);
  const straight = wallRuns(p.walls.filter((w) => !cubicle.has(w))).map((w) => line("wall", w));
  for (const w of cubicle) line("partition", w);
  // three walls or more side by side inside a stair, evenly close: treads read in pairs as walls
  for (const s of p.stairs ?? []) {
    const inside = straight.filter((m) => { const q = m.shape as Extract<Shape, { t: "line" }>; return [q.a, q.b].every((e) => e.x > s.min.x - 150 && e.x < s.max.x + 150 && e.y > s.min.y - 150 && e.y < s.max.y + 150); });
    for (const o of ["x", "y"] as const) {
      const row = inside.filter((m) => { const q = m.shape as Extract<Shape, { t: "line" }>; return Math.abs(q.a[o] - q.b[o]) < 5; }).map((m) => ({ m, at: (m.shape as Extract<Shape, { t: "line" }>).a[o] })).sort((a, b) => a.at - b.at);
      const close = row.filter((q, i) => (i > 0 && q.at - row[i - 1].at < 900) || (i + 1 < row.length && row[i + 1].at - q.at < 900));
      if (close.length >= 3) for (const q of close) if (!asks.some((a) => a.mark.id === q.m.id)) { q.m.stair = { min: s.min, max: s.max }; asks.push({ mark: q.m, reason: "treads" }); }
    }
  }

  // a side of the building that may have been missed: no mark of its own, for it was not read
  for (const w of missedOuterWalls(p.drawing, p.walls)) asks.push({ mark: addedWall(w), reason: "missed" });

  // the layers this plan's straight walls are drawn on: a sloped line on another layer may be something else
  const share = new Map<string, number>();
  let total = 0;
  const onWalls = p.walls.map((w) => ({ a: w.a, b: w.b, w: w.thickness }));
  for (const s of p.drawing.segments) {
    const l = dist(s.a, s.b);
    if (l < 600 || (Math.abs(s.a.x - s.b.x) > 5 && Math.abs(s.a.y - s.b.y) > 5)) continue;
    if (!onWalls.some((q) => alongShape(s, q))) continue;
    share.set(s.layer, (share.get(s.layer) ?? 0) + l); total += l;
  }
  const wallLayer = (n: string) => roleFromName(n) === "wall" || (share.get(n) ?? 0) >= 0.15 * total;
  const runs = slopedRuns(p.offAxis, SLOPED_WALL_GAP);
  runs.forEach((q, i) => {
    const m = line("sloped", q);
    if (q.length < 1500) return;
    const by = new Map<string, number>();
    for (const s of p.drawing.segments) { const t = alongShape(s, { a: q.a, b: q.b, w: q.thickness }); if (t) by.set(s.layer, (by.get(s.layer) ?? 0) + (t[1] - t[0]) * dist(s.a, s.b)); }
    const layer = [...by].sort((x, y) => y[1] - x[1])[0]?.[0];
    if (layer !== undefined && total > 0 && !wallLayer(layer)) { asks.push({ mark: m, reason: "layer", layer }); return; }
    const loose = (e: Pt) => !p.walls.some((w) => toSeg(e, w.a, w.b) < LOOSE) && !p.archColumns.some((c) => dist(c.at, e) < LOOSE) && !runs.some((o, k) => k !== i && toSeg(e, o.a, o.b) < LOOSE);
    if (loose(q.a) && loose(q.b)) asks.push({ mark: m, reason: "loose", layer });
  });

  for (const q of roundWalls(p.drawing, p.offAxis)) asks.push({ mark: add("circle", `circle:${r(q.c.x / 10)},${r(q.c.y / 10)},${r(q.r1 / 10)}`, { t: "circle", ...q }), reason: "circle" });

  for (const o of p.openings) {
    const m = add("void", `void:${r(o.at.x / 10)},${r(o.at.y / 10)}`, { t: "box", at: o.at, w: o.w, h: o.h });
    if (o.w > MAX_WELL && o.h > MAX_WELL) asks.push({ mark: m, reason: "hall" });
  }
  for (const l of (p.cores ?? []).flatMap((c) => c.legs)) {
    const at = { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }, X = Math.abs(l.b.x - l.a.x) >= Math.abs(l.b.y - l.a.y), len = dist(l.a, l.b);
    add("core", `core:${r(at.x / 10)},${r(at.y / 10)}`, { t: "box", at, w: X ? len : l.t, h: X ? l.t : len });
  }
  for (const c of p.archColumns) {
    const m = add("column", `column:${r(c.at.x / 10)},${r(c.at.y / 10)}`, { t: "box", at: c.at, w: c.w, h: c.h, ...(c.angle ? { angle: c.angle } : {}) });
    // a side missing, or an L taken as the whole of its box (RD-06): before the size, which says less
    if (c.odd) asks.push({ mark: m, reason: c.odd === "open" ? "outline" : "part" });
    else if ((c.round && c.w > 1000) || Math.min(c.w, c.h) < 200 || Math.max(c.w, c.h) > 1500) asks.push({ mark: m, reason: "size" });
  }
  return { marks, asks };
}

/** the two faces of a wall put in */
function faces(m: Mark): Segment[] {
  const s = m.shape;
  if (s.t !== "line") return [];
  const l = dist(s.a, s.b);
  if (l < 1) return [];
  const nx = (-(s.b.y - s.a.y) / l) * (s.w / 2), ny = ((s.b.x - s.a.x) / l) * (s.w / 2);
  return [1, -1].map((k) => ({ a: { x: s.a.x + k * nx, y: s.a.y + k * ny }, b: { x: s.b.x + k * nx, y: s.b.y + k * ny }, layer: SAID_WALL }));
}

/**
 * The drawing as the answers leave it. What is not a column, a void or a round wall has its lines taken out; what is
 * not a wall is marked so (walls.ts: NOT_WALL) — it may be a stair's tread, and the stair is still to be found.
 * Nothing said: the same drawing.
 */
export function applyAnswers(d: ParsedDrawing, answers: Answers | undefined): ParsedDrawing {
  const no = Object.values(answers ?? {}).filter((a) => !a.is && !a.added).map((a) => a.mark);
  const add = Object.values(answers ?? {}).filter((a) => a.is && a.added).flatMap((a) => faces(a.mark));
  if (add.length) d = { ...d, segments: [...d.segments, ...add] };
  if (!no.length) return d;
  const lines: { a: Pt; b: Pt; w: number; gone?: boolean }[] = [], rings: { c: Pt; r0: number; r1: number }[] = [], boxes: { at: Pt; hx: number; hy: number }[] = [], stairs: { min: Pt; max: Pt; x: boolean }[] = [];
  for (const m of no) {
    const s = m.shape;
    if (s.t === "line") { lines.push(s); if (m.stair) stairs.push({ ...m.stair, x: Math.abs(s.a.y - s.b.y) < 5 }); }
    else if (s.t === "circle") rings.push(s);
    else if (m.kind === "void") {
      // a void is its two diagonals
      const x0 = s.at.x - s.w / 2, x1 = s.at.x + s.w / 2, y0 = s.at.y - s.h / 2, y1 = s.at.y + s.h / 2;
      lines.push({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, w: 60, gone: true }, { a: { x: x0, y: y1 }, b: { x: x1, y: y0 }, w: 60, gone: true });
    } else {
      const g = ((s.angle ?? 0) * Math.PI) / 180, c = Math.abs(Math.cos(g)), n = Math.abs(Math.sin(g));
      boxes.push({ at: s.at, hx: (s.w * c + s.h * n) / 2 + 30, hy: (s.w * n + s.h * c) / 2 + 30 });
    }
  }
  // the other treads of the same stair, parallel to one said to be a tread: left alone they pair up into new "walls"
  const tread = (s: Segment) => stairs.some((q) => Math.abs(q.x ? s.a.y - s.b.y : s.a.x - s.b.x) < 5 && [s.a, s.b].every((e) => e.x > q.min.x - 60 && e.x < q.max.x + 60 && e.y > q.min.y - 60 && e.y < q.max.y + 60));
  const inBox = (p: Pt) => boxes.some((b) => Math.abs(p.x - b.at.x) <= b.hx && Math.abs(p.y - b.at.y) <= b.hy);
  const onRing = (p: Pt) => rings.some((q) => { const v = dist(p, q.c); return v > q.r0 - 30 && v < q.r1 + 30; });
  const segments: Segment[] = [];
  for (const s of d.segments) {
    if (s.layer === SAID_WALL) { segments.push(s); continue; }
    if ((inBox(s.a) && inBox(s.b)) || (onRing(s.a) && onRing(s.b))) continue;
    if (stairs.length && !s.layer.startsWith(NOT_WALL) && tread(s)) { segments.push({ ...s, layer: NOT_WALL + s.layer }); continue; }
    // a longer line that runs on past what is taken out keeps its rest
    let parts: [number, number][] = [[0, 1]];
    const marked: [number, number][] = [];
    for (const q of lines) {
      const t = alongShape(s, q);
      if (!t) continue;
      if (!q.gone) for (const [u, v] of parts) { const lo = Math.max(u, t[0]), hi = Math.min(v, t[1]); if (hi - lo > 1e-6) marked.push([lo, hi]); }
      parts = parts.flatMap(([u, v]): [number, number][] => [[u, Math.min(v, t[0])], [Math.max(u, t[1]), v]]).filter(([u, v]) => v - u > 1e-6);
    }
    if (parts.length === 1 && parts[0][0] === 0 && parts[0][1] === 1) { segments.push(s); continue; }
    const at = (t: number): Pt => ({ x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t }), l = dist(s.a, s.b);
    for (const [u, v] of parts) if ((v - u) * l > 50) segments.push({ ...s, a: at(u), b: at(v) });
    for (const [u, v] of marked) segments.push({ ...s, a: at(u), b: at(v), layer: NOT_WALL + s.layer });
  }
  // a circle that is no wall leaves the walls' drawing, but is kept: it is a dome, or a line of the ceiling
  const isRing = (a: ParsedDrawing["arcs"][number]) => rings.some((q) => dist(a.c, q.c) < 300 && a.r > q.r0 - 30 && a.r < q.r1 + 30);
  const arcs = d.arcs.filter((a) => !isRing(a)), ceilingRings = d.arcs.filter(isRing);
  const fills = d.fills?.filter((f) => !f.pts.every(inBox));
  return { ...d, segments, arcs, ...(fills ? { fills } : {}), ...(ceilingRings.length ? { ceilingRings } : {}) };
}
