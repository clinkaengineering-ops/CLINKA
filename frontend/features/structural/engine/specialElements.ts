// Special elements of a plan that the grid of walls and columns does not hold:
// a round (spiral or winding) stair, and a mosque's minaret.
//
// A round stair is a helical slab or a stair round a central post: not designed
// here. A minaret is a slender tower of its own, on its own foundation, parted
// from the mosque by a joint and ruled by wind and earthquake: designed apart, as
// a special element (special/minaret.ts). What this file does is FIND them and
// say where they are — so that the floor is designed with a hole where the stair
// goes up, the minaret's size is read off the plan, and the engineer is told
// plainly what is left, instead of a slab drawn across in silence.
import type { Arc, ParsedDrawing, Pt, Segment } from "./types";

const NOT_HERE = /dim|text|txt|anno|hatch|pattern|title|frame|border|axis|axes|grid|defpoints|محور|ابعاد|أبعاد|نص/i;

export interface RoundStair {
  /** the centre the treads fan out of */
  c: Pt;
  /** where the treads start and end, from the centre, mm */
  inner: number;
  outer: number;
  /** tread lines found */
  treads: number;
  /** the angle the treads cover, degrees (360: a full turn) */
  sweep: number;
  /** the square that holds it */
  min: Pt;
  max: Pt;
}

const sweepOf = (a: Arc) => { let sw = (a.end - a.start) % 360; if (sw < 1e-6) sw += 360; return sw; }; // (a circle turned with its plan ends a rounding off where it starts)
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

/**
 * Round stairs: eight or more tread lines of one length (0.5–2 m) that all
 * point at one centre and start the same distance from it, fanning out. A
 * dome's ribs or a paving pattern run from the centre itself or are far longer;
 * chairs round a table are not lines through the centre.
 */
export function findRoundStairs(d: ParsedDrawing): RoundStair[] {
  const treads: { s: Segment; len: number }[] = [];
  for (const s of d.segments) {
    if (NOT_HERE.test(s.layer)) continue;
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (len >= 500 && len <= 2000) treads.push({ s, len });
  }
  if (treads.length < 8 || treads.length > 20000) return [];
  // the centres to try: of the arcs and circles a stair is drawn with (its strings, its post)
  const centres: Pt[] = [];
  for (const a of d.arcs) {
    if (a.r < 80 || a.r > 3500 || NOT_HERE.test(a.layer)) continue;
    if (!centres.some((c) => Math.hypot(c.x - a.c.x, c.y - a.c.y) < 150)) centres.push(a.c);
    if (centres.length >= 400) break;
  }
  const found: RoundStair[] = [];
  for (const c of centres) {
    const hits: { near: number; far: number; ang: number }[] = [];
    for (const t of treads) {
      const da = Math.hypot(t.s.a.x - c.x, t.s.a.y - c.y), db = Math.hypot(t.s.b.x - c.x, t.s.b.y - c.y);
      const far = Math.max(da, db), near = Math.min(da, db);
      if (far > 3500 || near < 80) continue;
      // the tread's line passes through the centre, which lies beyond its nearer end
      if (far - near < 0.97 * t.len) continue;
      const p = da > db ? t.s.a : t.s.b;
      hits.push({ near, far, ang: (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI });
    }
    if (hits.length < 8) continue;
    const inner = median(hits.map((h) => h.near)), outer = median(hits.map((h) => h.far));
    const same = hits.filter((h) => Math.abs(h.far - outer) <= 0.12 * outer && Math.abs(h.near - inner) <= Math.max(120, 0.3 * inner));
    if (outer < 700 || outer - inner < 500) continue;
    const bins = new Set(same.map((h) => Math.round(h.ang / 5)));
    if (bins.size < 8) continue;
    // the angle covered: all round, less the widest empty gap
    const angs = [...new Set(same.map((h) => Math.round(h.ang)))].sort((a, b) => a - b);
    let gap = angs[0] + 360 - angs[angs.length - 1];
    for (let k = 1; k < angs.length; k++) gap = Math.max(gap, angs[k] - angs[k - 1]);
    const sweep = 360 - gap;
    // Half a turn or more, ten treads or more: the winders of an ordinary stair's quarter turn, a fan of
    // paving or the seats of a hall are left out (on the real drawings they were four finds in five).
    if (sweep < 170 || angs.length < 10) continue;
    // treads follow one another at one step's angle (8–35°), most of the way round
    const steps: number[] = [];
    for (let k = 1; k < angs.length; k++) if (angs[k] - angs[k - 1] < gap) steps.push(angs[k] - angs[k - 1]);
    const step = median(steps);
    if (step < 8 || step > 35 || steps.filter((v) => Math.abs(v - step) <= 0.4 * step).length < 0.7 * steps.length) continue;
    // the going at the walking line (two thirds out) is a step's: 15–45 cm
    const going = ((inner + (2 * (outer - inner)) / 3) * step * Math.PI) / 180;
    if (going < 150 || going > 450) continue;
    const dup = found.find((f) => Math.hypot(f.c.x - c.x, f.c.y - c.y) < Math.max(f.outer, outer));
    const stair: RoundStair = { c, inner, outer, treads: bins.size, sweep: sweep >= 330 ? 360 : sweep, min: { x: c.x - outer, y: c.y - outer }, max: { x: c.x + outer, y: c.y + outer } };
    if (!dup) found.push(stair);
    else if (stair.treads > dup.treads) Object.assign(dup, stair);
  }
  return found;
}

export interface Minaret {
  /** its centre on the plan, and the radius of the circle that holds it, mm */
  c: Pt;
  r: number;
  /** how it was found: its written name, or its shape */
  by: "label" | "shape";
  /** a round stair goes up inside it */
  stair: boolean;
}

/** a minaret's name as architects write it on a plan */
export const MINARET_NAME = /مئذن|مأذن|ماذن|منار[ةه]|minaret/i;

/**
 * Minarets.
 *
 * By the name written on one: the shell round the label — the largest circle of
 * 0.8–3.5 m round it, else the round stair beside it, else a usual 1.5 m — is
 * its footprint. Architects seldom write it on the plan, though (three files in
 * 1,380 real ones, none of them on the plan itself). So in a MOSQUE — and only
 * when the engineer has said the building is one — a tight stair winding at
 * least three quarters of a turn round a post (outer radius up to 2.2 m) is
 * taken for the minaret's stair: nothing else in a mosque is climbed that way.
 */
export function findMinarets(d: ParsedDrawing, stairs: RoundStair[] = findRoundStairs(d), mosque = false): Minaret[] {
  const out: Minaret[] = [];
  if (mosque)
    for (const s of stairs) {
      if (s.outer > 2200 || s.sweep < 270) continue;
      // the shell: the largest full circle round the stair, within a wall and a landing of it
      let r = s.outer + 300;
      for (const a of d.arcs) if (sweepOf(a) >= 300 && a.r > r && a.r <= s.outer + 1500 && Math.hypot(a.c.x - s.c.x, a.c.y - s.c.y) < 300) r = a.r;
      out.push({ c: s.c, r, by: "shape", stair: true });
    }
  for (const t of d.texts) {
    if (!MINARET_NAME.test(t.text)) continue;
    // a sheet's title ("تفاصيل المئذنة") or a note is not a label standing on the minaret
    if (t.text.trim().length > 24 || /تفاصيل|تفصيل|detail|قطاع|section|واجه|elev|تسليح|جدول/i.test(t.text)) continue;
    let c: Pt | null = null, r = 0;
    for (const a of d.arcs) {
      if (a.r < 800 || a.r > 3500 || sweepOf(a) < 300) continue;
      if (Math.hypot(a.c.x - t.at.x, a.c.y - t.at.y) > Math.max(a.r, 2500)) continue;
      if (a.r > r) { r = a.r; c = a.c; }
    }
    const stair = stairs.find((s) => Math.hypot(s.c.x - (c ?? t.at).x, s.c.y - (c ?? t.at).y) < 3000);
    if (!c && stair) { c = stair.c; r = stair.outer + 300; }
    if (!c) { c = t.at; r = 1500; }
    if (out.some((m) => Math.hypot(m.c.x - c!.x, m.c.y - c!.y) < m.r + r)) continue;
    out.push({ c, r, by: "label", stair: !!stair });
  }
  return out;
}

/** a dome drawn on the plan: its circle (the opening under it) */
export interface DomeMark { c: Pt; r: number }

/**
 * Domes of a mosque or a hall: a full circle of 4 to 20 m across with a second one a little inside it (the shell's
 * two faces), which is how an architect shows on the plan the dome over it. A single circle is not taken (a ceiling,
 * a pattern in the floor). Only found and said: its load comes from the dome the engineer enters (special/dome.ts).
 */
export function findDomes(d: ParsedDrawing, mosque: boolean): DomeMark[] {
  if (!mosque) return [];
  const full = [...d.arcs, ...(d.ceilingRings ?? [])].filter((a) => a.r >= 2000 && a.r <= 10_000 && sweepOf(a) >= 350).sort((a, b) => b.r - a.r);
  const out: DomeMark[] = [];
  for (const a of full) {
    if (out.some((o) => Math.hypot(o.c.x - a.c.x, o.c.y - a.c.y) < o.r)) continue;
    if (full.some((b) => b.r < a.r * 0.99 && b.r > a.r * 0.7 && Math.hypot(b.c.x - a.c.x, b.c.y - a.c.y) < 100)) out.push({ c: a.c, r: a.r });
  }
  return out;
}

/** the hole a round stair leaves in the floor: the square that holds it */
export const roundStairOpenings = (stairs: RoundStair[]): { at: Pt; w: number; h: number; kind: "well" }[] =>
  stairs.map((s) => ({ at: s.c, w: 2 * s.outer, h: 2 * s.outer, kind: "well" as const }));
