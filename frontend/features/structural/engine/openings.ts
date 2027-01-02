// Openings in the floor (light wells, elevator and service shafts) drawn the
// way every architect draws them: a rectangle crossed by its two diagonals
// (an "X", often dashed). In a PDF or an exploded DXF a dashed diagonal arrives
// as dozens of short pieces, so the pieces are joined into lines first.
import type { Layout, ParsedDrawing, Pt } from "./types";

export interface Opening {
  at: Pt;
  w: number;
  h: number;
  /** "shaft": an elevator (core walls around it); "well": a light well or service opening */
  kind?: "shaft" | "well";
  /** a "well" that is a lift's, read from its car: open like any other, its walls not known to be concrete (liftCar.ts) */
  lift?: boolean;
  /** a "well" that is a small duct for pipes */
  duct?: boolean;
}

/** a diagonal line by its two ends, a.x ≤ b.x */
interface Line {
  a: Pt;
  b: Pt;
}

const ANGLE_TOL = (3 * Math.PI) / 180; // the dashes of one line, drawn with rounded coordinates
const OFFSET_TOL = 40; // mm off the line
const GAP_TOL = 400; // mm between dashes

const angleOf = (l: Line) => Math.atan2(l.b.y - l.a.y, l.b.x - l.a.x);
const lengthOf = (l: Line) => Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);

/** distance of p from the infinite line through l, and its position along l (0 at a) */
function place(l: Line, p: Pt) {
  const len = lengthOf(l) || 1;
  const ux = (l.b.x - l.a.x) / len, uy = (l.b.y - l.a.y) / len;
  const dx = p.x - l.a.x, dy = p.y - l.a.y;
  return { off: Math.abs(-uy * dx + ux * dy), t: ux * dx + uy * dy, len };
}

/** Diagonal segments joined into lines across dash gaps. */
export function diagonalLines(d: ParsedDrawing): Line[] {
  const pieces: Line[] = [];
  for (const s of d.segments) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 20) continue;
    // only true diagonals: 15°–75° from the axes
    if (Math.abs(dx) / len < 0.26 || Math.abs(dy) / len < 0.26) continue;
    pieces.push(dx >= 0 ? { a: { ...s.a }, b: { ...s.b } } : { a: { ...s.b }, b: { ...s.a } });
  }
  // along each line in order, so a line grows dash by dash
  pieces.sort((p, q) => angleOf(p) - angleOf(q) || p.a.x - q.a.x);
  const lines: Line[] = [];
  const used = new Array(pieces.length).fill(false);
  for (let i = 0; i < pieces.length; i++) {
    if (used[i]) continue;
    const line = { a: { ...pieces[i].a }, b: { ...pieces[i].b } };
    used[i] = true;
    let grew = true;
    while (grew) {
      grew = false;
      for (let k = 0; k < pieces.length; k++) {
        if (used[k]) continue;
        const p = pieces[k];
        if (Math.abs(angleOf(p) - angleOf(line)) > ANGLE_TOL) continue;
        const pa = place(line, p.a), pb = place(line, p.b);
        if (pa.off > OFFSET_TOL || pb.off > OFFSET_TOL) continue;
        const t0 = Math.min(pa.t, pb.t), t1 = Math.max(pa.t, pb.t);
        if (t0 > pa.len + GAP_TOL || t1 < -GAP_TOL) continue;
        // extend to the outermost ends
        if (p.a.x < line.a.x) line.a = { ...p.a };
        if (p.b.x > line.b.x) line.b = { ...p.b };
        used[k] = true;
        grew = true;
      }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Rectangles crossed by both diagonals: the light wells and shafts of the plan,
 * 0.6 m to 8 m a side (a stair's single break line is not an X) — and the voids of a hall open to the floor below, up to 30 m.
 */
/** a well or a shaft is no larger than this a side, mm; a hall's void no larger than MAX_VOID */
export const MAX_WELL = 8000, MAX_VOID = 30000;
/** layers of things that stand on a floor or pattern it: a cross on them is a cupboard, a tree, a revolving door or an ornament (RD-07) */
const NOT_A_HOLE = /furn|(^|[-_ .$])(fern|tree|trees|plant|plants|planting|garden|landscape|door|doors|pattern|tiles?|paving|flooring)([-_ .\d]|$)|أثاث|اثاث|عفش|فرش|شجر|نبات|حديقة|(^|[-_ ])(باب|أبواب|ابواب)|بلاط( |$)/i;
/** more lines than an opening's two cross at its middle: the boughs of a tree, the wings of a door, a star in the floor */
function starred(o: Opening, lines: Line[]): boolean {
  const slope = Math.atan2(o.h, o.w), reach = 0.25 * Math.hypot(o.w, o.h);
  return lines.some((l) => {
    const p = place(l, o.at), turn = Math.abs(Math.abs(angleOf(l)) - slope);
    return p.off <= OFFSET_TOL && p.t >= reach && p.len - p.t >= reach && turn > 2 * ANGLE_TOL;
  });
}
/** `asBefore`: as they were read while any cross was a hole, for a project edited then */
export function findOpenings(whole: ParsedDrawing, asBefore = false): Opening[] {
  if (asBefore) return crossings(whole);
  const odd = new Set(whole.segments.map((s) => s.layer).filter((l) => NOT_A_HOLE.test(l)));
  const d = odd.size ? { ...whole, segments: whole.segments.filter((s) => !odd.has(s.layer)) } : whole, found = crossings(d);
  if (!found.length) return found;
  const lines = diagonalLines(d).filter((l) => lengthOf(l) > 300);
  return found.filter((o) => !starred(o, lines));
}
function crossings(d: ParsedDrawing): Opening[] {
  // the joined dashed lines, and the solid diagonals as drawn (a well's X can lie on
  // the same line as a stair's diagonals, and joining would run it past its box)
  const solid: Line[] = d.segments
    .filter((s) => Math.abs(s.b.x - s.a.x) > 20 && Math.abs(s.b.y - s.a.y) > 20)
    .map((s) => (s.b.x >= s.a.x ? { a: { ...s.a }, b: { ...s.b } } : { a: { ...s.b }, b: { ...s.a } }));
  const lines = [...diagonalLines(d), ...solid].filter((l) => lengthOf(l) > 700);
  const rising = lines.filter((l) => l.b.y > l.a.y), falling = lines.filter((l) => l.b.y < l.a.y);
  // first the drawn rectangles around a crossing (exact sides), then X's with no box drawn
  const out: Opening[] = crossedBoxes(d, lines);
  const tol = 150;
  for (const r of rising) {
    // r: lower-left → upper-right; f: upper-left → lower-right
    for (const f of falling) {
      if (Math.abs(r.a.x - f.a.x) > tol || Math.abs(r.b.x - f.b.x) > tol || Math.abs(r.a.y - f.b.y) > tol || Math.abs(r.b.y - f.a.y) > tol) continue;
      const x0 = (r.a.x + f.a.x) / 2, x1 = (r.b.x + f.b.x) / 2, y0 = (r.a.y + f.b.y) / 2, y1 = (r.b.y + f.a.y) / 2;
      const w = x1 - x0, h = y1 - y0;
      // A hall open to the floor below is crossed the same way, and is far larger than a well (a mosque's prayer hall
      // under its gallery: 18.5 m a side). Beyond a well's size the X must be near square-on — a void's sides are of
      // the same order — so that two long lines that happen to cross are not read as one.
      if (w < 600 || h < 600 || w > MAX_VOID || h > MAX_VOID) continue;
      // (both sides beyond a well's size: on 781 sheets of the offices' projects an X of 8.2 × 3.7 m stood in every shop
      // bay of a ground plan — a bay's mark, not a void — while the two true hall voids were 18.5 and 20 m square)
      if ((w > MAX_WELL || h > MAX_WELL) && (Math.min(w, h) <= MAX_WELL || Math.max(w, h) > 3 * Math.min(w, h))) continue;
      const at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
      if (out.some((o) => Math.hypot(o.at.x - at.x, o.at.y - at.y) < 300)) continue;
      out.push({ at, w, h });
    }
  }
  return out;
}

/** Rectangles drawn around the crossing of a rising and a falling diagonal, corners on both. */
function crossedBoxes(d: ParsedDrawing, lines: Line[]): Opening[] {
  const tol = 60;
  const vert = d.segments.filter((s) => Math.abs(s.a.x - s.b.x) < 5 && Math.abs(s.a.y - s.b.y) > 300);
  const horiz = d.segments.filter((s) => Math.abs(s.a.y - s.b.y) < 5 && Math.abs(s.a.x - s.b.x) > 300);
  const spansY = (s: { a: Pt; b: Pt }, y0: number, y1: number) => Math.min(s.a.y, s.b.y) <= y0 + tol && Math.max(s.a.y, s.b.y) >= y1 - tol;
  const spansX = (s: { a: Pt; b: Pt }, x0: number, x1: number) => Math.min(s.a.x, s.b.x) <= x0 + tol && Math.max(s.a.x, s.b.x) >= x1 - tol;
  const out: Opening[] = [];
  const rising = lines.filter((l) => l.b.y > l.a.y), falling = lines.filter((l) => l.b.y < l.a.y);
  for (const r of rising) {
    const sr = (r.b.y - r.a.y) / (r.b.x - r.a.x);
    for (const f of falling) {
      const sf = (f.b.y - f.a.y) / (f.b.x - f.a.x);
      // the two slopes of one rectangle are equal and opposite
      if (Math.abs(sr + sf) > 0.08 * Math.max(sr, -sf)) continue;
      // crossing point, inside both lines
      const x = (f.a.y - r.a.y + sr * r.a.x - sf * f.a.x) / (sr - sf);
      const y = r.a.y + sr * (x - r.a.x);
      if (x < Math.max(r.a.x, f.a.x) - tol || x > Math.min(r.b.x, f.b.x) + tol) continue;
      // the nearest drawn vertical sides left and right at the same distance
      for (const left of vert) {
        const hw = x - left.a.x;
        if (hw < 300 || hw > 4000) continue;
        const hh = sr * hw;
        if (hh < 300 || hh > 4000) continue;
        const x0 = x - hw, x1 = x + hw, y0 = y - hh, y1 = y + hh;
        if (!spansY(left, y0, y1)) continue;
        if (!vert.some((s) => Math.abs(s.a.x - x1) < tol && spansY(s, y0, y1))) continue;
        if (!horiz.some((s) => Math.abs(s.a.y - y0) < tol && spansX(s, x0, x1))) continue;
        if (!horiz.some((s) => Math.abs(s.a.y - y1) < tol && spansX(s, x0, x1))) continue;
        // the diagonals reach the corners (not a line that merely passes by)
        if (r.a.x > x0 + tol || r.b.x < x1 - tol || f.a.x > x0 + tol || f.b.x < x1 - tol) continue;
        const at = { x, y };
        if (!out.some((o) => Math.hypot(o.at.x - at.x, o.at.y - at.y) < 300)) out.push({ at, w: 2 * hw, h: 2 * hh });
        break;
      }
    }
  }
  return out;
}

/**
 * Slab panels the openings take up (70 % or more of the panel): no slab there —
 * no load, no reinforcement; the beams around stay. Smaller openings stay
 * inside their panel and get trimmer bars on the sheet.
 */
export function removeVoidPanels(l: Layout): Layout {
  const openings = l.openings ?? [];
  if (!openings.length) return l;
  const covered = (p: Layout["slabs"][number]) => {
    const area = (p.max.x - p.min.x) * (p.max.y - p.min.y);
    let inside = 0;
    for (const o of openings) {
      const w = Math.min(p.max.x, o.at.x + o.w / 2) - Math.max(p.min.x, o.at.x - o.w / 2);
      const h = Math.min(p.max.y, o.at.y + o.h / 2) - Math.max(p.min.y, o.at.y - o.h / 2);
      if (w > 0 && h > 0) inside += w * h;
    }
    return area > 0 ? inside / area : 0;
  };
  // a minaret is a tower of its own, parted from the building: where it fills a panel but for a ledge round it, no slab hangs there
  const LEDGE = 2000;
  const tower = (p: Layout["slabs"][number]) => (l.minarets ?? []).some((m) => {
    if (m.c.x < p.min.x || m.c.x > p.max.x || m.c.y < p.min.y || m.c.y > p.max.y) return false;
    const box = openings.find((o) => (o.kind !== "well" || o.marked) && Math.abs(m.c.x - o.at.x) < o.w / 2 && Math.abs(m.c.y - o.at.y) < o.h / 2 && o.w < 6000 && o.h < 6000);
    if (!box) return false;
    return Math.max(box.at.x - box.w / 2 - p.min.x, p.max.x - box.at.x - box.w / 2, box.at.y - box.h / 2 - p.min.y, p.max.y - box.at.y - box.h / 2) < LEDGE;
  });
  const slabs = l.slabs.filter((p) => covered(p) < 0.7 && !tower(p));
  if (slabs.length === l.slabs.length || !slabs.length) return l;
  // A beam with the void on BOTH its sides, along all of it, crosses open air: a hall open to the floor below has no
  // beam of this floor across it. (A beam with the void on one side is the void's edge beam and stays; so does a beam
  // on the building's outer wall, void on one side and nothing on the other — it carries the wall.)
  const gone = l.slabs.filter((p) => !slabs.includes(p));
  const cellOf = (list: Layout["slabs"]) => { const s = new Set<string>(); for (const p of list) for (let i = p.xi; i < p.xi2; i++) for (let j = p.yi; j < p.yi2; j++) if (l.inside?.[i]?.[j]) s.add(`${i},${j}`); return s; };
  const voidCell = cellOf(gone), slabCell = cellOf(slabs);
  // between two different voids (a hall, and the well of a tower beside it) it is the edge of both, and stays
  const inOne = (p: Pt) => openings.some((o) => Math.abs(p.x - o.at.x) < o.w / 2 - 150 && Math.abs(p.y - o.at.y) < o.h / 2 - 150);
  const across = (l.beams ?? []).filter((b) => {
    if (b.skew || b.to <= b.from) return false;
    for (let k = b.from; k < b.to; k++) {
      const sides = b.axis === "X" ? [`${k},${b.line - 1}`, `${k},${b.line}`] : [`${b.line - 1},${k}`, `${b.line},${k}`];
      if (!sides.every((c) => voidCell.has(c) && !slabCell.has(c))) return false;
    }
    return inOne({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 });
  });
  const warnings = [...l.warnings, `void-panels:${gone.length}`, ...(across.length ? [`void-beams-out:${across.map((b) => b.id).join("، ")}`] : [])];
  return { ...l, slabs, beams: across.length ? l.beams.filter((b) => !across.includes(b)) : l.beams, warnings };
}

/** a duct for pipes: a side of it, mm. Under this it is a pipe's sleeve; both sides past MIN_WELL it is a well */
const MIN_DUCT = 250, MIN_WELL = 600;
/**
 * The pipes' ducts: a small rectangle of the walls' own lines, crossed by its two diagonals. The least of a well's sides
 * was 60 cm, so a duct of 36 × 48 cm going through every floor was slab, with a hidden beam in its way (P-256). Its box
 * must be drawn on the walls' layer: a crossed column, a drain or a piece of furniture is the same size.
 */
export function findDucts(d: ParsedDrawing, wallLayer: RegExp): Opening[] {
  const EPS = 15, walls = d.segments.filter((s) => wallLayer.test(s.layer)), out: Opening[] = [];
  const vert = walls.filter((s) => Math.abs(s.a.x - s.b.x) < 5), horiz = walls.filter((s) => Math.abs(s.a.y - s.b.y) < 5);
  const diagonals = d.segments.flatMap((s) => {
    const x0 = Math.min(s.a.x, s.b.x), x1 = Math.max(s.a.x, s.b.x), y0 = Math.min(s.a.y, s.b.y), y1 = Math.max(s.a.y, s.b.y), w = x1 - x0, h = y1 - y0;
    if (Math.min(w, h) < MIN_DUCT || Math.min(w, h) >= MIN_WELL || Math.max(w, h) > 3 * Math.min(w, h)) return [];
    return [{ x0, x1, y0, y1, rising: (s.b.x - s.a.x) * (s.b.y - s.a.y) > 0 }];
  });
  const side = (list: typeof walls, along: "x" | "y", at: number, lo: number, hi: number) => list.some((s) => Math.abs(s.a[along === "x" ? "y" : "x"] - at) < EPS && Math.min(s.a[along], s.b[along]) <= lo + EPS && Math.max(s.a[along], s.b[along]) >= hi - EPS);
  for (const r of diagonals) {
    if (!r.rising || !diagonals.some((f) => !f.rising && Math.abs(f.x0 - r.x0) < EPS && Math.abs(f.x1 - r.x1) < EPS && Math.abs(f.y0 - r.y0) < EPS && Math.abs(f.y1 - r.y1) < EPS)) continue;
    // three sides on the walls' layer: the fourth may be a finish or an access panel
    const sides = [side(vert, "y", r.x0, r.y0, r.y1), side(vert, "y", r.x1, r.y0, r.y1), side(horiz, "x", r.y0, r.x0, r.x1), side(horiz, "x", r.y1, r.x0, r.x1)].filter(Boolean).length;
    if (sides < 3) continue;
    const at = { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
    if (!out.some((o) => Math.hypot(o.at.x - at.x, o.at.y - at.y) < 300)) out.push({ at, w: Math.round(r.x1 - r.x0), h: Math.round(r.y1 - r.y0), kind: "well", duct: true });
  }
  return out;
}
