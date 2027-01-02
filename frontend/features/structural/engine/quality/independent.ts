// Checks that do the work again another way.
//
// validation.ts checks the slabs, the beams and the load balance; geometryCheck.ts and issues.ts the shapes. What
// nothing looked at from outside: whether the walls read are really drawn, the columns under their moments, the
// foundations, the bar schedule against the design, and the sheets themselves. Each check here has its own arithmetic.
// The strengths of the materials come from the code in force (they are the code's, not the designer's); the functions
// that sized the members are never called.
import { outsideMap } from "../outside";
import { pointInPolygon } from "../polygon";
import { ANOMALY } from "../anomalies";
import type { DrawingSet } from "../drawings";
import { barsOutsideConcrete } from "../sheetBars";
import type { BarSchedule } from "../bbs";
import { BEAM_COVER, TIE_DIA, WORKING_DIVISOR, barCentre, columnFyd, blockDepthRatio, columnStressBlock, family, punchingQcupFooting, withCode } from "../codes/active";
import { designFloorIsBuilt, realFloors } from "../floorSet";
import { load, onGround } from "../footings";
import { ultimateWeight } from "../standingWeight";
import { planFit } from "../planFit";
import { CLEAR_UNDER_BEAM, storeyHeights } from "../storeys";
import { openingTrimmers } from "../slabDetailing";
import type { Solid } from "../solids";
import type { DesignInputs, DesignResult, Layout, ParsedDrawing, Pt, Wall } from "../types";
import type { FloorColumnsDiffer, StoreyDoubt, titlesAgainstLevels } from "../buildingFloors";
import type { CheckVerdict, GateId, QualityCheck } from "./types";

export interface QualityContext {
  layout: Layout;
  design: DesignResult;
  inputs: DesignInputs;
  set?: DrawingSet | null;
  bbs?: BarSchedule | null;
  solids?: Solid[] | null;
  /** the plan as read (absent for a building with no drawing) */
  read?: {
    drawing: Pick<ParsedDrawing, "segments">;
    walls: Wall[];
    doors: { r: number }[];
    archColumns: { at: Pt }[];
    /** the rooms the architect named, where their names stand */
    rooms?: { at: Pt; text: string }[];
    /** drawn by the engineer over a picture: there are no lines to hold it against */
    traced?: boolean;
    /** what the file's other sheets say of this building (buildingFloors.ts); absent for a file of one plan */
    file?: { storeys: StoreyDoubt | null; /** the sections or the plans say how many storeys there are */ told: boolean; titles: ReturnType<typeof titlesAgainstLevels>; columns: FloorColumnsDiffer[]; /** floors whose own columns could be compared */ compared: number; /** floors built with another's plan: their own could not be laid over the building */ unread?: string[] };
  };
  /** what the engineer still has to answer about the reading, and about unusual results */
  openAsks?: number;
  openNotices?: number;
  /** the engineer said that the large part of the floor under no slab is meant (a yard, a terrace) */
  bareFloorMeant?: boolean;
  /** the drawing looks like something other than an architect's plan */
  doubt?: string | null;
  /** edits were made after this design: everything below is of the model before them */
  stale?: boolean;
  approved?: boolean;
}

export interface Finding { verdict: CheckVerdict; detail: string; elements?: string[]; at?: Pt[]; notNeeded?: boolean }
interface Rule { id: string; gate: GateId; title: { en: string; ar: string }; run: (c: QualityContext) => Finding; /** left out of the list altogether for a building with nothing of the kind */ when?: (c: QualityContext) => boolean }
interface AnyItem { k: string; en?: string; ar?: string }

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
const r1 = (v: number) => Math.round(v * 10) / 10;
const list = (xs: string[], n = 8) => xs.slice(0, n).join(", ") + (xs.length > n ? ` +${xs.length - n}` : "");
const notRun = (detail: string): Finding => ({ verdict: "not-run", detail });
/** nothing of the kind in this building */
const notNeeded = (detail: string): Finding => ({ verdict: "not-run", detail, notNeeded: true });
const wallLength = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

/** how much of each wall's two faces lies on a drawn line, 0…1 */
export function drawnShare(walls: Wall[], segments: { a: Pt; b: Pt }[]): number[] {
  const CELL = 500, TOL = 40;
  const grid = new Map<string, number[]>();
  const put = (x: number, y: number, i: number) => {
    const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`, g = grid.get(k);
    if (!g) grid.set(k, [i]);
    else if (g[g.length - 1] !== i) g.push(i);
  };
  segments.forEach((s, i) => {
    const n = Math.max(1, Math.ceil(Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) / (CELL / 2)));
    for (let k = 0; k <= n; k++) put(s.a.x + ((s.b.x - s.a.x) * k) / n, s.a.y + ((s.b.y - s.a.y) * k) / n, i);
  });
  const near = (p: Pt) => {
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of grid.get(`${Math.floor(p.x / CELL) + dx},${Math.floor(p.y / CELL) + dy}`) ?? []) {
          const { a, b } = segments[i], ux = b.x - a.x, uy = b.y - a.y;
          const t = Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.y - a.y) * uy) / (ux * ux + uy * uy || 1)));
          if (Math.hypot(p.x - a.x - t * ux, p.y - a.y - t * uy) <= TOL) return true;
        }
    return false;
  };
  return walls.map((w) => {
    const L = wallLength(w) || 1, nx = -(w.b.y - w.a.y) / L, ny = (w.b.x - w.a.x) / L, n = Math.max(4, Math.round(L / 250));
    let hit = 0;
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = w.a.x + (w.b.x - w.a.x) * t, y = w.a.y + (w.b.y - w.a.y) * t;
      for (const s of [-1, 1]) if (near({ x: x + (s * nx * w.thickness) / 2, y: y + (s * ny * w.thickness) / 2 })) hit++;
    }
    return hit / (2 * n);
  });
}

/**
 * The moment a column section carries together with an axial load, kN·m (null: not even the load). The section is cut
 * into strips and the depth in compression moved until the forces balance; its bars stand round its sides one by one.
 */
export const fibreMoment = (width: number, depth: number, bars: { count: number; area: number }, fcu: number, fy: number, pu: number): number | null => fibreAt(width, depth, bars, fcu, fy, pu, 1);
/** the same with the larger factors of a small eccentricity */
export function fibreMomentSafe(width: number, depth: number, bars: { count: number; area: number }, fcu: number, fy: number, pu: number): number | null {
  return raised((g) => fibreAt(width, depth, bars, fcu, fy, pu, g), (m) => (pu > 0 && m !== null ? (1000 * m) / (pu * depth) : Infinity));
}
function fibreAt(width: number, depth: number, bars: { count: number; area: number }, fcu: number, fy: number, pu: number, g: number): number | null {
  const EDGE = barCentre(), STRIPS = 60, fc = columnStressBlock(fcu) / g, fs = columnFyd(fy) / g;
  const n = Math.max(4, bars.count), one = bars.area / n;
  const ys: number[] = [EDGE, EDGE, depth - EDGE, depth - EDGE];
  const side = Math.floor(((n - 4) / 2) * ((depth - 2 * EDGE) / Math.max(1, width + depth - 4 * EDGE)));
  for (let k = 1; k <= side; k++) { const y = EDGE + ((depth - 2 * EDGE) * k) / (side + 1); ys.push(y, y); }
  while (ys.length < n) ys.push(ys.length % 2 ? EDGE : depth - EDGE);
  const at = (c: number) => {
    let N = 0, M = 0;
    // each strip counts for the part of it inside the block, so the force has no steps
    const strip = depth / STRIPS, block = Math.min(0.8 * c, depth);
    for (let k = 0; k < STRIPS; k++) {
      const y0 = k * strip, in_ = Math.max(0, Math.min(strip, block - y0)), f = fc * width * in_;
      N += f; M += f * (depth / 2 - y0 - in_ / 2);
    }
    for (const y of ys) { const f = one * Math.max(-fs, Math.min(fs, 200_000 * 0.003 * (1 - y / c))); N += f; M += f * (depth / 2 - y); }
    return { N: N / 1000, M: M / 1e6 };
  };
  let lo = 0.02 * depth, hi = 20 * depth;
  if (at(hi).N < pu) return null;
  if (at(lo).N > pu) return at(lo).M;
  for (let k = 0; k < 60; k++) { const c = (lo + hi) / 2; if (at(c).N < pu) lo = c; else hi = c; }
  return at(hi).M;
}

const textsOf = (set: DrawingSet) => set.sheets.flatMap((s) => (s.items as AnyItem[]).flatMap((i) => (i.k === "text" ? [i.en ?? "", i.ar ?? ""] : [])));
/** what the platform designs and draws, and has no rows for in the bar schedule */
function unscheduled(c: QualityContext): string[] {
  const rows = c.bbs!.rows, out: string[] = [], walls = c.design.lateral?.walls ?? [];
  if (walls.length && !walls.every((w) => rows.some((r) => r.element === "core-wall" && r.mark === w.id))) out.push(`${walls.length} concrete walls round the lifts and stairs`);
  if (c.set?.piles && !rows.some((r) => /^P(ILE)?\b/.test(r.mark))) out.push(`${c.set.piles.total} piles (each ${c.set.piles.pileBars}, spiral ${c.set.piles.pileSpiral}; their length is the soil report's)`);
  const flat = realFloors(c.layout, c.design, c.inputs).filter((f) => f.design.system === "flat").flatMap((f) => f.design.slabs.filter((s) => s.kind === "flat"));
  if (flat.length && !rows.some((r) => r.element === "slab" && (r.bar === "top-x" || r.bar === "top-y"))) out.push("the flat slabs' top mesh and strips");
  if (realFloors(c.layout, c.design, c.inputs).some((f) => openingTrimmers(f.layout, f.design.slabs).length) && !rows.some((r) => r.bar === "trimmer")) out.push("the bars round the openings");
  return out;
}
const has3d = "no 3-D analysis of this design";

/**
 * A result with the material factors ECP 203-2025 Eq. 3-16 gives a section pressed and bent: both 7/6 − (e/t)/3 times the
 * usual ones, never less than them. `et` is the e/t of a result; halved in between, for a section loses strength as they grow.
 */
function raised<T>(of: (g: number) => T, et: (r: T) => number): T {
  if (family !== "ECP") return of(1);
  let lo = 1, hi = 7 / 6;
  for (let i = 0; i < 10; i++) { const g = (lo + hi) / 2; if (7 / 6 - et(of(g)) / 3 > g) lo = g; else hi = g; }
  return of(hi < 1.0002 ? 1 : hi);
}

/**
 * The part of a column's strength that a load with moments both ways uses, by its own arithmetic: the bars as they are
 * drawn (their number, round the section), the pressed concrete cut exactly out of the section, and the strain planes tried one after the other for
 * the one that holds the load and whose moment points the same way. (columnSway.ts, which sized it, is not called.)
 */
export const biaxialShare = (b: number, t: number, bars: { count: number; area: number }, fcu: number, fy: number, q: { n: number; strong: number; weak: number }): number => shareAt(b, t, bars, fcu, fy, q, 1);
/** the same with the larger factors of a small eccentricity */
export function biaxialShareSafe(b: number, t: number, bars: { count: number; area: number }, fcu: number, fy: number, q: { n: number; strong: number; weak: number }): number {
  const e = q.n > 0 ? Math.max((1000 * q.strong) / (q.n * Math.max(b, t)), (1000 * q.weak) / (q.n * Math.min(b, t))) : Infinity;
  return raised((g) => shareAt(b, t, bars, fcu, fy, q, g), (use) => (use > 0 && use < Infinity ? e / use : 0));
}
function shareAt(b: number, t: number, bars: { count: number; area: number }, fcu: number, fy: number, q: { n: number; strong: number; weak: number }, g: number): number {
  const small = Math.min(b, t), big = Math.max(b, t), e = barCentre(), fc = columnStressBlock(fcu) / g, fs = columnFyd(fy) / g, a1 = blockDepthRatio(fcu), one = bars.area / bars.count;
  // one at each corner, the others shared by the faces by their length; none between the corners of a short face under 300 mm
  const steel: Pt[] = [], X = big / 2 - e, Y = small / 2 - e, pairs = Math.max(0, Math.round((bars.count - 4) / 2)), long = small < 300 ? pairs : Math.round((pairs * big) / (big + small));
  for (const x of [-X, X]) for (const y of [-Y, Y]) steel.push({ x, y });
  for (let k = 1; k <= long; k++) for (const y of [-Y, Y]) steel.push({ x: -X + (2 * X * k) / (long + 1), y });
  for (let k = 1; k <= pairs - long; k++) for (const x of [-X, X]) steel.push({ x, y: -Y + (2 * Y * k) / (pairs - long + 1) });
  const box: Pt[] = [{ x: -big / 2, y: -small / 2 }, { x: big / 2, y: -small / 2 }, { x: big / 2, y: small / 2 }, { x: -big / 2, y: small / 2 }];
  const at = (th: number, c: number) => {
    const cx = Math.cos(th), cy = Math.sin(th), top = (big * cx + small * cy) / 2;
    let n = 0, mx = 0, my = 0;
    const put = (F: number, x: number, y: number) => { n += F; mx += F * x; my += F * y; };
    // the part of the section within the pressed depth: its corners, then its area and centre in triangles from the first
    const cut: Pt[] = [], over = (p: Pt) => p.x * cx + p.y * cy - (top - a1 * c);
    box.forEach((p, i) => { const q = box[(i + 1) % 4], u = over(p), v = over(q); if (u >= 0) cut.push(p); if (u * v < 0) cut.push({ x: p.x + ((q.x - p.x) * u) / (u - v), y: p.y + ((q.y - p.y) * u) / (u - v) }); });
    for (let i = 1; i + 1 < cut.length; i++) { const [p, q, r] = [cut[0], cut[i], cut[i + 1]]; put((fc * Math.abs((q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y))) / 2, (p.x + q.x + r.x) / 3, (p.y + q.y + r.y) / 3); }
    for (const p of steel) put(one * Math.max(-fs, Math.min(fs, 600 * (1 - (top - p.x * cx - p.y * cy) / c))), p.x, p.y);
    return { n: n / 1000, mx: mx / 1e6, my: my / 1e6 };
  };
  const holds = (th: number) => { let lo = 2, hi = 5 * big; if (at(th, hi).n < q.n) return null; for (let k = 0; k < 24; k++) { const c = (lo + hi) / 2; if (at(th, c).n < q.n) lo = c; else hi = c; } return at(th, hi); };
  const M = Math.hypot(q.strong, q.weak), want = Math.atan2(q.weak, q.strong);
  if (M < 1) return holds(0) ? 0 : Infinity;
  let lo = 0, hi = Math.PI / 2, r = holds(0);
  for (let k = 0; k < 14 && r; k++) { const th = (lo + hi) / 2; r = holds(th); if (r && Math.atan2(r.my, r.mx) < want) lo = th; else hi = th; }
  return r ? M / Math.hypot(r.mx, r.my) : Infinity;
}

/**
 * Every element with a design of its own outside the grid's slabs, beams and columns (those are in the design's own two
 * lists), and whether that design holds. Each of them said "not enough" in a warning only, which no stamp reads (DL-01).
 */
export function apartElements(d: DesignResult): { name: string; ok: boolean }[] {
  const one = (name: string, x?: { ok: boolean } | null) => (x ? [{ name, ok: x.ok }] : []);
  const drawn = (f: Pick<DesignResult, "slopedBeams">, tag = "") => (f.slopedBeams ?? []).flatMap((b) => one(tag + b.id, b));
  const site = d.site, special = d.special;
  return [
    ...drawn(d), ...(d.otherFloors ?? []).flatMap((f, k) => (f.count > 0 ? drawn(f, `F${k + 1}-`) : [])),
    ...(d.transfers ?? []).filter((t) => t.below > 0).flatMap((t) => one(`transfer ${t.id}`, t)),
    ...[...(d.cantilevers ?? []), ...(d.otherFloors ?? []).flatMap((f) => (f.count > 0 ? f.cantilevers ?? [] : []))].flatMap((x) => one(`balcony ${x.id}`, x)),
    ...(d.stairs ?? []).flatMap((s) => one(`stair ${s.id}`, s)), ...(d.floorStairs ?? []).flatMap((s) => one(`stair ${s.design.id}`, s.design)),
    ...one("dome", special?.dome?.design), ...one("truss", special?.truss), ...one("minaret", special?.minaret),
    ...(site?.walls ?? []).flatMap((w, k) => one(`boundary wall ${k + 1}`, w)), ...one("ramp", site?.ramp),
    ...(site?.bridges ?? []).flatMap((b) => [...one(`entrance ${b.mark}`, b), ...one(`entrance beam ${b.beam?.mark}`, b.beam)]),
    ...one("pool", site?.pool), ...(site?.pool?.beams ?? []).flatMap((b) => one(`pool beam ${b.mark}`, b)),
  ];
}

/**
 * The pressure under a square foundation when the soil cannot pull: past the middle third only a part of it touches,
 * and that part carries everything. `max` and `min` are P/A ± 6M/B³, as the design gives them.
 */
export function pressureWithUplift(f: { B: number; qmax: number; qmin: number }): { q: number; touching: number } {
  const mean = (f.qmax + f.qmin) / 2, e = mean > 0 ? (((f.qmax - f.qmin) / 2 / mean) * f.B) / 6 : Infinity;
  if (e <= f.B / 6) return { q: f.qmax, touching: 1 };
  const reach = 3 * (f.B / 2 - e);
  return reach <= 0 ? { q: Infinity, touching: 0 } : { q: (2 * mean * f.B) / reach, touching: reach / f.B };
}

/** names that are not of a room under a slab: outside the building, or open to the sky */
const OPEN_AIR = /حديق|فناء|حوش|منور|مسبح|حمام سباح|سطح|شارع|موقف|مواقف|ممر خارج|ارتداد|جار|رصيف|سلم|درج|مصعد|فراغ|garden|yard|court|pool|roof|street|road|parking|setback|neighbou?r|void|stair|lift|elev|duct|shaft|open to/i;
/** The rooms named on the plan that stand in no slab, no balcony and no opening, though within the building's own extent. */
export function uncoveredRooms(c: QualityContext): { at: Pt; text: string }[] {
  const { slabs, openings = [], stairs = [], cantilevers = [] } = c.layout, cols = c.layout.columns.map((k) => k.at);
  if (!c.read?.rooms?.length || !slabs.length || !cols.length) return [];
  const x0 = Math.min(...cols.map((p) => p.x)), x1 = Math.max(...cols.map((p) => p.x)), y0 = Math.min(...cols.map((p) => p.y)), y1 = Math.max(...cols.map((p) => p.y));
  const inBox = (p: Pt, r: { min: Pt; max: Pt }, by = 0) => p.x >= r.min.x - by && p.x <= r.max.x + by && p.y >= r.min.y - by && p.y <= r.max.y + by;
  return c.read.rooms.filter(({ at: p, text }) => !OPEN_AIR.test(text) && p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1
    && !slabs.some((s) => inBox(p, s, 300)) && !cantilevers.some((s) => inBox(p, s, 300)) && !stairs.some((s) => inBox(p, s))
    && !openings.some((o) => Math.abs(p.x - o.at.x) <= o.w / 2 && Math.abs(p.y - o.at.y) <= o.h / 2));
}

export const RULES: Rule[] = [
  // ── the floor ──
  {
    // geometryCheck.ts only asks for a look, because the walls it is measured against may be a fence's. A large part of
    // the floor without a slab still must not go out as a design until the engineer has said which it is.
    id: "floor-covered", gate: "geometry", title: { en: "No large part of the floor is left without a slab", ar: "لا جزء كبير من الدور بلا بلاطة" },
    run: (c) => {
      const item = c.design.geometry?.items.find((i) => i.id === "slab-gaps");
      if (!item || item.share === undefined) return notRun("the floor inside the walls is not known");
      const detail = `${pct(item.share)} of the floor under no slab (asked beyond ${pct(ANOMALY.maxBareFloor)})`;
      if (item.share <= ANOMALY.maxBareFloor) return { verdict: "pass", detail };
      return c.bareFloorMeant ? { verdict: "review", detail: `${detail}; the engineer said it is meant`, at: item.at } : { verdict: "fail", detail, at: item.at };
    },
  },
  {
    // a wide gap in the outer wall lets the outside in, and the room behind it was no floor: the walls alone cannot tell (RD-05)
    id: "rooms-covered", gate: "geometry", title: { en: "Every room the architect named has a slab", ar: "كل غرفة سمّاها المعماري فوقها بلاطة" },
    when: (c) => uncoveredRooms(c).length > 0,
    run: (c) => { const out = uncoveredRooms(c); return { verdict: "review", detail: `no slab over: ${list(out.map((r) => r.text))}; a gap in its outer wall, or a yard`, at: out.map((r) => r.at) }; },
  },
  // ── the file ──
  {
    // where the platform placed the columns itself: do they, their beams and the slab's edge fit the architect's plan?
    id: "plan-fit", gate: "geometry", title: { en: "The columns, beams and slab edges fit the architect's plan", ar: "الأعمدة والكمرات وحدود البلاطة منطبقة على مسقط المعماري" },
    run: (c) => {
      if (!c.read) return notRun("no plan was read");
      if (c.read.archColumns.length >= 4) {
        // (said of all of them however many the platform had added: P-222)
        const own = c.layout.columns.filter((k) => !k.arch);
        return own.length ? { verdict: "review", detail: `columns the architect did not draw: ${list(own.map((k) => k.id))}`, elements: own.map((k) => k.id), at: own.map((k) => k.at) } : { verdict: "pass", detail: "the columns are the architect's own" };
      }
      const own = c.layout.settled ? { ...c.layout, columns: c.layout.columns.map((k) => ({ ...k, arch: undefined })) } : c.layout;
      const f = planFit(own, c.read.walls), beams = new Map(c.layout.beams.map((b) => [b.id, b]));
      const across = f.across.length ? [`beams across an opening: ${list(f.across)}`] : [];
      const beyond = f.beyond.length ? [`slab edges past the façade's wall: ${list(f.beyond.map((b) => `${b.id} by ${b.by} mm`))}`] : [];
      const off = f.off.length ? [`columns in no wall: ${list(f.off)}`] : [];
      const at = [...f.across, ...f.beyond.map((b) => b.id)].map((id) => beams.get(id)!).map((b) => ({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 }));
      if (across.length || beyond.length) return { verdict: "review", detail: [...across, ...beyond, ...off].join("; "), elements: [...f.across, ...f.beyond.map((b) => b.id), ...f.off], at };
      return off.length ? { verdict: "warn", detail: off[0], elements: f.off } : { verdict: "pass", detail: `${c.layout.columns.length} columns in the walls` };
    },
  },
  {
    // the number of storeys and their height, against what the sections (or, without them, the plans) say
    id: "storeys-file", gate: "input", title: { en: "The storeys entered are those the file shows", ar: "عدد الأدوار وارتفاعها المُدخلان كما في الملف" },
    run: (c) => {
      const f = c.read?.file;
      if (!f) return notNeeded("one plan only: nothing to compare with");
      const wrong = f.titles.map((x) => `"${x.below}" is marked ${x.levels[0].toFixed(2)} and "${x.above}" ${x.levels[1].toFixed(2)}`);
      const d = f.storeys, said = d ? [`entered ${c.inputs.floors} storeys of ${(c.inputs.floorHeight / 1000).toFixed(2)} m; the ${d.from === "levels" ? "levels written on the sections" : "plans of the file"} show ${d.storeys}${d.height ? ` of ${d.height.toFixed(2)} m` : ""}`] : [];
      if (said.length || wrong.length) return { verdict: "review", detail: [...said, ...wrong].join("; ") };
      return f.told ? { verdict: "pass", detail: `${c.inputs.floors} storeys` } : notRun("neither the sections nor the plans tell how many storeys there are");
    },
  },
  {
    // every floor's own drawn columns, against the columns the model stands on it
    id: "columns-floors", gate: "geometry", title: { en: "Every floor has the columns drawn on its own plan", ar: "أعمدة كل دور هي المرسومة في مسقطه" },
    run: (c) => {
      const f = c.read?.file;
      if (!f) return notNeeded("one plan only: nothing to compare with");
      if (f.unread?.length) return { verdict: "review", detail: `built with another floor's plan, their own could not be laid over the building: ${f.unread.join(", ")}` };
      if (!f.compared) return notRun("no other floor's plan draws the building's columns");
      if (!f.columns.length) return { verdict: "pass", detail: `${f.compared} floors compared` };
      return {
        verdict: "review", elements: [...new Set(f.columns.flatMap((x) => x.undrawn))], at: f.columns.flatMap((x) => x.missing),
        detail: f.columns.map((x) => `${x.title}: ${[x.undrawn.length ? `in the model and not drawn ${list(x.undrawn)}` : "", x.missing.length ? `drawn and not in the model ${x.missing.length}` : ""].filter(Boolean).join(", ")}`).join("; "),
      };
    },
  },
  {
    // the stair as the building has it: within the floor it serves, and with a hole in the slab it climbs through
    id: "stair-well", gate: "geometry", title: { en: "Every stair is inside the building and has its well in the slabs", ar: "كل سلم داخل المبنى وله بئر مفتوحة في البلاطات" },
    run: (c) => {
      if (!c.solids) return notRun("the 3-D building was not made");
      const box = (s: Solid) => ({ x0: s.cx - s.sx / 2, x1: s.cx + s.sx / 2, y0: s.cy - s.sy / 2, y1: s.cy + s.sy / 2 });
      const stairs = new Map<string, { id: string; storey: number; x0: number; x1: number; y0: number; y1: number }>();
      for (const s of c.solids) {
        if (s.kind !== "stair" || /entrance/.test(s.label)) continue;
        const id = s.label.split(" ")[0], k = `${id}@${s.storey}`, b = box(s), o = stairs.get(k);
        stairs.set(k, o ? { ...o, x0: Math.min(o.x0, b.x0), x1: Math.max(o.x1, b.x1), y0: Math.min(o.y0, b.y0), y1: Math.max(o.y1, b.y1) } : { id, storey: s.storey, ...b });
      }
      if (!stairs.size) return { verdict: "pass", detail: "no stair between floors" };
      const out = new Set<string>(), shut = new Set<string>(), outline = c.layout.floorLines?.length ? outsideMap(c.layout.floorLines) : null;
      for (const s of stairs.values()) {
        const slabs = c.solids.filter((q) => q.kind === "slab" && q.storey === s.storey), area = (s.x1 - s.x0) * (s.y1 - s.y0);
        if (!slabs.length || area <= 0) continue;
        const bs = slabs.map(box), ext = { x0: Math.min(...bs.map((b) => b.x0)), x1: Math.max(...bs.map((b) => b.x1)), y0: Math.min(...bs.map((b) => b.y0)), y1: Math.max(...bs.map((b) => b.y1)) };
        // (a bay the walls build out for it, past the slabs, is the building too)
        const within = !!outline && [s.x0 + 0.3, s.x1 - 0.3].every((x) => [s.y0 + 0.3, s.y1 - 0.3].every((y) => outline.inside({ x: x * 1000, y: y * 1000 })));
        if (!within && (s.x0 < ext.x0 - 0.3 || s.x1 > ext.x1 + 0.3 || s.y0 < ext.y0 - 0.3 || s.y1 > ext.y1 + 0.3)) out.add(s.id);
        // the slab's own shape, not its box: an L-shaped panel goes round a stair without covering it
        const N = 12, covered = (p: { x: number; y: number }) => slabs.some((q, i) => (q.poly ? pointInPolygon(p, q.poly) : p.x > bs[i].x0 && p.x < bs[i].x1 && p.y > bs[i].y0 && p.y < bs[i].y1) && !(q.holes ?? []).some((h) => pointInPolygon(p, h)));
        let under = 0;
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (covered({ x: s.x0 + ((i + 0.5) / N) * (s.x1 - s.x0), y: s.y0 + ((j + 0.5) / N) * (s.y1 - s.y0) })) under++;
        if (under > 0.5 * N * N) shut.add(s.id);
      }
      if (!out.size && !shut.size) return { verdict: "pass", detail: `${new Set([...stairs.values()].map((s) => s.id)).size} stairs` };
      return { verdict: "review", detail: [out.size ? `past the building's edge: ${list([...out])}` : "", shut.size ? `no well in the slab: ${list([...shut])}` : ""].filter(Boolean).join("; "), elements: [...out, ...shut] };
    },
  },
  {
    id: "in-plan", gate: "input", title: { en: "The drawing is an architect's floor plan", ar: "اللوحة مسقط معماري" },
    run: (c) => !c.read ? notRun("no drawing") : c.doubt ? { verdict: "review", detail: c.doubt } : { verdict: "pass", detail: `${c.read.drawing.segments.length} lines` },
  },
  {
    id: "in-scale", gate: "input", title: { en: "Door leaves have a door's size (the drawing's scale)", ar: "أبواب المسقط بمقاس أبواب حقيقية (مقياس الرسم)" },
    run: (c) => {
      if (!c.read || c.read.doors.length < 3) return notRun("fewer than 3 doors read");
      // three quarters up the list: a row of narrow toilet doors must not stand for the rooms' doors
      const r = c.read.doors.map((d) => d.r).sort((a, b) => a - b), m = r[Math.floor(r.length * 0.75)];
      return { verdict: m >= 600 && m <= 1500 ? "pass" : "review", detail: `${r.length} doors, a room's door ${Math.round(m)} mm (600–1500)` };
    },
  },
  // ── what was read ──
  {
    id: "rec-walls", gate: "recognition", title: { en: "Every wall read is drawn: its two faces are on lines of the drawing", ar: "كل حائط مقروء مرسوم فعلاً: وجهاه على خطوط في اللوحة" },
    run: (c) => {
      if (!c.read?.walls.length) return notRun("no walls read");
      if (c.read.traced) return notNeeded("drawn by the engineer over a picture");
      const walls = c.read.walls, share = drawnShare(walls, c.read.drawing.segments), bad = walls.filter((_, i) => share[i] < 0.5);
      const off = bad.reduce((s, w) => s + wallLength(w), 0) / (walls.reduce((s, w) => s + wallLength(w), 0) || 1);
      return {
        verdict: off > 0.1 ? "review" : bad.length ? "warn" : "pass",
        detail: `${walls.length} walls, ${bad.length} with less than half of their faces drawn (${pct(off)} of the length)`,
        at: bad.slice(0, 12).map((w) => ({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 })),
      };
    },
  },
  {
    id: "rec-columns", gate: "recognition", title: { en: "Every column the architect drew is a column of the model", ar: "كل عمود رسمه المعماري موجود في النموذج" },
    run: (c) => {
      if (!c.read?.archColumns.length) return notNeeded("the plan has no drawn columns");
      if (!c.layout.columns.some((k) => k.arch)) return { verdict: "review", detail: `${c.read.archColumns.length} columns drawn, none taken for the design` };
      const lost = c.read.archColumns.filter((a) => !c.layout.columns.some((k) => Math.hypot(k.at.x - a.at.x, k.at.y - a.at.y) <= 350));
      return { verdict: lost.length ? "review" : "pass", detail: `${c.read.archColumns.length} drawn, ${lost.length} with no column of the model within 35 cm`, at: lost.map((l) => l.at) };
    },
  },
  {
    id: "rec-asks", gate: "recognition", title: { en: "The doubtful parts of the reading are answered", ar: "أُجيب عن الأجزاء المشكوك فيها في القراءة" },
    run: (c) => c.openAsks === undefined ? notRun("not known here") : { verdict: c.openAsks ? "review" : "pass", detail: `${c.openAsks} not answered` },
  },
  // ── the analysis ──
  {
    id: "an-made", gate: "analysis", title: { en: "The building was analysed in 3-D and its loads reach the ground", ar: "حُلّل المبنى ثلاثي الأبعاد ووصلت أحماله إلى الأرض" },
    run: (c) => {
      const m = c.design.model3d;
      return m ? { verdict: Math.abs(m.equilibrium - 1) <= 0.01 ? "pass" : "fail", detail: `reactions / loads = ${m.equilibrium}` } : notRun(has3d);
    },
  },
  {
    id: "an-balance", gate: "analysis", title: { en: "Every load case and every storey is in equilibrium", ar: "كل حالة تحميل وكل دور في اتزان" },
    run: (c) => {
      const s = c.design.model3d?.stability;
      if (!s) return notRun(has3d);
      // from the loads and the reactions themselves, not from the verdict made of them
      const w = Math.max(0, ...s.patterns.filter((p) => Math.abs(p.applied) > 1).map((p) => Math.abs(p.reacted / p.applied) - 1).map(Math.abs), ...s.storeys.map((x) => Math.abs(x.axialBalance - 1)));
      return { verdict: w <= 0.01 ? "pass" : w <= 0.03 ? "review" : "fail", detail: `${s.patterns.length} load cases, ${s.storeys.length} storeys; worst departure ${pct(w)}` };
    },
  },
  {
    id: "an-sway", gate: "analysis", title: { en: "The building is stable under sway (second order)", ar: "المبنى مستقر تحت الإزاحة الجانبية (الدرجة الثانية)" },
    run: (c) => {
      const s = c.design.model3d?.stability;
      return s ? { verdict: s.verdict === "unstable" ? "fail" : s.verdict === "second-order" ? "review" : s.verdict === "amplify" ? "warn" : "pass", detail: `θ = ${s.theta} at ${s.at} (${s.rule})` } : notRun(has3d);
    },
  },
  {
    id: "an-members", gate: "analysis", title: { en: "The members were compared with the 3-D analysis", ar: "قورنت العناصر بالتحليل ثلاثي الأبعاد" },
    run: (c) => {
      const m = c.design.model3d;
      if (!m) return notRun(has3d);
      // the columns are compared for their load under gravity only: their moments under the earthquake are an-column-sway's
      const what = `${m.comparison.columns.length} columns (their load under gravity), ${m.comparison.beamsPos.length} beams`;
      return { verdict: m.failed.length ? "review" : "pass", detail: `${m.failed.length ? `need a larger section: ${list(m.failed)}; ` : ""}${what}`, elements: m.failed };
    },
  },
  {
    id: "an-column-sway", gate: "analysis", title: { en: "Columns carry the earthquake's and the wind's forces of the 3-D analysis", ar: "الأعمدة تتحمل قوى الزلازل والرياح الناتجة من التحليل ثلاثي الأبعاد" },
    run: (c) => {
      const L = c.design.lateral;
      if (!L) return notNeeded("no lateral design");
      const by = new Map((c.set?.levels ?? []).map((l) => [l.type, l.levels]));
      if (!L.columnCases || !by.size) return notRun("the columns' moments are the simple method's (shear × half the storey): not held against the 3-D analysis");
      const bad = new Set<string>();
      let worst = 0, name = "", n = 0;
      for (const k of c.design.columns) (L.columnCases[k.id] ?? []).forEach((cases, i) => {
        const row = by.get(k.type)?.find((r) => i + 1 >= r.fromFloor && i + 1 <= r.toFloor);
        if (!row || !cases.length) return;
        n++;
        // the four that ask most: the largest moment each way, and the least and the largest load
        const top = (f: (q: (typeof cases)[number]) => number) => cases.reduce((p, q) => (f(q) > f(p) ? q : p));
        for (const q of new Set([top((x) => x.strong), top((x) => x.weak), top((x) => -x.n), top((x) => x.n), top((x) => x.strong / Math.max(row.b, row.t) + x.weak / Math.min(row.b, row.t))])) {
          const use = biaxialShareSafe(row.b, row.t, row.bars, c.inputs.fcu, c.inputs.fy, q);
          if (use > worst) { worst = use; name = `${k.id} floor ${i + 1}`; }
          if (use > 1.07) bad.add(k.id);
        }
      });
      if (!n) return notRun("no column is in both the analysis and the schedule");
      const over = [...bad];
      return { verdict: over.length ? "fail" : "pass", detail: `${n} column storeys, both ways at once; worst ${name} ${worst === Infinity ? "beyond its axial strength" : pct(worst)}${over.length ? `; over: ${list(over)}` : ""}`, elements: over };
    },
  },
  // ── the design ──
  {
    id: "ds-apart", gate: "design", title: { en: "Every other element designed is strong enough (drawn beams, transfers, stairs, roof and site works)", ar: "كل عنصر آخر مصمَّم كافٍ (الكمرات المرسومة والناقلة والسلالم وأعمال السطح والموقع)" },
    when: (c) => apartElements(c.design).some((x) => !x.ok),
    run: (c) => {
      const all = apartElements(c.design), bad = all.filter((x) => !x.ok).map((x) => x.name);
      return { verdict: "fail", detail: `${bad.length} of ${all.length} not enough: ${list(bad)}`, elements: bad };
    },
  },
  {
    id: "ds-minaret-base", gate: "design", title: { en: "The minaret's foundation stays on the soil", ar: "قاعدة المئذنة مرتكزة على التربة" },
    when: (c) => !!c.design.special?.minaret,
    run: (c) => {
      const m = c.design.special!.minaret!, { B, t } = m.foundation;
      const mean = m.weight / (B * B) + (t / 1000) * 25, bend = (6 * Math.max(m.wind.moment, m.quake.moment / 1.4)) / B ** 3;
      const { q, touching } = pressureWithUplift({ B, qmax: mean + bend, qmin: mean - bend }), limit = 1.33 * c.inputs.soilBearing; // the limit its own design uses
      const detail = `${Math.round(touching * 100)}% of it touches the soil; ${q === Infinity ? "it overturns" : `${Math.round(q)} kN/m² of ${Math.round(limit)}`}`;
      return { verdict: q > 1.02 * limit || touching < 0.49 ? "fail" : "pass", detail };
    },
  },
  {
    id: "ds-column-moment", gate: "design", title: { en: "Columns carry their load with their moment (section cut into strips)", ar: "الأعمدة تتحمل حملها مع عزمها (بتقسيم القطاع إلى شرائح)" },
    run: (c) => {
      const cols = c.design.columns.filter((k) => k.gravity);
      if (!cols.length) return notRun("the design gives no column moments");
      const bad = new Set<string>();
      let worst = 0, name = "";
      for (const k of cols) {
        const long = Math.max(k.b, k.t), short = Math.min(k.b, k.t), g = k.gravity!;
        for (const [m, along] of [[g.dX, g.xIsLong], [g.dY, !g.xIsLong]] as const) {
          if (!(m > 0)) continue;
          const cap = fibreMomentSafe(along ? short : long, along ? long : short, k.bars, c.inputs.fcu, c.inputs.fy, k.pu), use = cap && cap > 0 ? m / cap : 9;
          if (use > worst) { worst = use; name = k.id; }
          // two ways of standing the same bars round a section differ by a few per cent
          if (use > 1.07) bad.add(k.id);
        }
      }
      const over = [...bad];
      return { verdict: over.length ? "review" : "pass", detail: `${cols.length} columns; worst ${name} ${worst >= 9 ? "beyond its axial strength" : pct(worst)}${over.length ? `; over: ${list(over)}` : ""}`, elements: over };
    },
  },
  {
    id: "ds-foundation-all", gate: "design", title: { en: "Every column that reaches the ground stands on a foundation", ar: "كل عمود يصل إلى الأرض يقف على أساس" },
    run: (c) => {
      if (!c.set) return notRun("no foundation was made");
      const cols = onGround(c.layout, c.design).layout.columns, o = c.set.raft;
      const on = new Set(c.set.footings.flatMap((f) => (f.parts ? f.parts.map((p) => p.id) : [f.id])));
      const out = cols.filter((k) => (o ? k.at.x < o.x0 || k.at.x > o.x1 || k.at.y < o.y0 || k.at.y > o.y1 : !on.has(k.id))).map((k) => k.id);
      return { verdict: out.length ? "fail" : "pass", detail: `${cols.length} columns, ${out.length} with none${out.length ? `: ${list(out)}` : ""}`, elements: out };
    },
  },
  {
    id: "ds-soil", gate: "design", title: { en: "The soil under the foundations is within its allowable pressure", ar: "ضغط التربة تحت الأساسات في حدود المسموح" },
    run: (c) => {
      if (!c.set) return notRun("no foundation was made");
      if (c.set.piles) return notNeeded("piles: the load goes through them");
      const pu = new Map(onGround(c.layout, c.design).design.columns.map((k) => [k.id, load(k)])), qa = c.inputs.soilBearing;
      if (c.set.raft) {
        const total = [...pu.values()].reduce((s, v) => s + v, c.set.raft.core ?? 0), q = c.set.raft.qWork;
        return { verdict: q > 1.02 * qa ? "fail" : "pass", detail: `raft ${r1(q)} of ${qa} kN/m² (${Math.round(total)} kN ultimate on ${r1(c.set.raft.area)} m²)` };
      }
      // the working load is the ultimate over 1.6 at the least, whatever the mix of dead and live: what is over here is over surely
      const bad = new Set<string>();
      let worst = 0;
      for (const f of c.set.footings) {
        const P = (f.parts ? f.parts.map((p) => p.id) : [f.id]).reduce((s, id) => s + (pu.get(id) ?? 0), f.core ?? 0), q = P / 1.6 / ((f.L / 1000) * (f.B / 1000));
        worst = Math.max(worst, q / qa);
        if (q > 1.02 * qa) bad.add(f.type);
      }
      return { verdict: bad.size ? "fail" : "pass", detail: `${c.set.footings.length} footings, the worst at ${pct(worst)} or more of the allowable${bad.size ? `; over: ${list([...bad])}` : ""}`, elements: [...bad] };
    },
  },
  {
    id: "ds-headroom", gate: "design", title: { en: "A door's height is left under every beam", ar: "تحت كل كمرة ارتفاع يكفي باباً" },
    run: (c) => {
      const H = storeyHeights(c.inputs), under = (k: number) => (k === 0 ? c.inputs.basement?.height : H[k - 1]) ?? c.inputs.floorHeight;
      const low: { id: string; name: string; clear: number }[] = [];
      let least = Infinity;
      for (const f of realFloors(c.layout, c.design, c.inputs)) {
        const h = Math.min(...f.slabs.map(under));
        for (const b of f.design.beams) {
          least = Math.min(least, h - b.h);
          if (h - b.h < CLEAR_UNDER_BEAM) low.push({ id: b.id, name: `${b.id} ${b.b}×${b.h} (${f.slabs.join(", ")})`, clear: h - b.h });
        }
      }
      if (!Number.isFinite(least)) return notRun("no beams");
      return { verdict: low.length ? "review" : "pass", detail: `least ${r1(least / 1000)} m from slab to beam, ${CLEAR_UNDER_BEAM / 1000} m asked${low.length ? `; under it: ${list(low.map((x) => x.name))}` : ""}`, elements: [...new Set(low.map((x) => x.id))] };
    },
  },
  {
    id: "ds-punching", gate: "design", title: { en: "Isolated footings are deep enough for punching", ar: "سُمك القواعد المنفصلة كافٍ للاختراق" },
    run: (c) => {
      if (!c.set || c.set.raft || c.set.piles) return notNeeded("no isolated footings");
      if (family !== "ECP") return notRun("written for the Egyptian code only");
      const col = new Map(c.design.columns.map((k) => [k.id, k])), bad = new Set<string>();
      let worst = 0, n = 0;
      for (const f of c.set.footings) {
        const k = col.get(f.id);
        if (f.parts || !k) continue;
        n++;
        const d = f.h - 80, small = Math.min(k.b, k.t), large = Math.max(k.b, k.t), P = load(k);
        const out = 1 - Math.min(1, ((small + d) * (large + d)) / (f.L * f.B)), v = (P * 1000 * out) / (2 * (small + large + 2 * d) * d);
        const use = v / punchingQcupFooting(c.inputs.fcu, small, large, d);
        worst = Math.max(worst, use);
        if (use > 1.05) bad.add(f.type);
      }
      return n ? { verdict: bad.size ? "fail" : "pass", detail: `${n} footings, worst ${pct(worst)}${bad.size ? `; over: ${list([...bad])}` : ""}`, elements: [...bad] } : notNeeded("no isolated footings");
    },
  },
  {
    id: "ds-column-axial", gate: "design", title: { en: "Column loads add up to what the foundations are given", ar: "مجموع أحمال الأعمدة يساوي ما أُعطي للأساسات" },
    run: (c) => {
      if (!c.set || c.set.piles) return notRun("no footings or raft");
      const sum = onGround(c.layout, c.design).design.columns.reduce((s, k) => s + load(k), 0), stands = c.set.raft?.weight ? c.design.weight : undefined;
      // (the building at one time, where the raft's pressure is of that; the columns, each at its largest, bring no less)
      const total = stands ? ultimateWeight(stands) : sum;
      if (stands && !stands.walls && !(c.set.raft!.core ?? 0) && sum < 0.98 * total) return { verdict: "fail", detail: `the columns bring ${Math.round(sum)} kN of the building's ${Math.round(total)} kN (ultimate)` };
      // (a raft's pressure has its own weight in it, a tenth of the columns' load: taken off, the columns are compared with the columns)
      const given = c.set.raft ? (c.set.raft.qAverage * c.set.raft.area) / 1.1 - (c.set.raft.core ?? 0) / WORKING_DIVISOR : c.set.footings.reduce((s, f) => s + f.pWork - (f.core ?? 0) / WORKING_DIVISOR, 0), k = total / (given || 1);
      return { verdict: k >= 1.2 && k <= 1.65 ? "pass" : "fail", detail: `ultimate ${Math.round(total)} kN / working ${Math.round(given)} kN = ${Math.round(k * 100) / 100} (1.2–1.65)` };
    },
  },
  {
    // what the design of the foundations itself says is not enough, or is left to the engineer: written on one sheet, it must be in the verdict of all
    id: "ds-notes", gate: "design", title: { en: "The foundations' and the walls' own notes ask for nothing more", ar: "لا تطلب ملاحظات الأساسات والحوائط شيئاً إضافياً" },
    run: (c) => {
      if (!c.set) return notRun("no foundation was made");
      const of = (keys: string[]) => c.set!.warnings.filter((w) => keys.includes(w.split(":")[0]));
      const bad = of(["piles-needed", "footings-quake-failed", "pile-cap-failed"]), ask = of(["pile-data-missing", "piles-quake", "piles-core", "pile-group-large", "pile-caps-overlap", "raft-eccentric", "raft-crack", "raft-quake", "core-beam-weak", "core-beam-through"]);
      return { verdict: bad.length ? "fail" : ask.length ? "review" : "pass", detail: list([...bad, ...ask]) };
    },
  },
  // ── the steel ──
  {
    id: "rf-schedule", gate: "reinforcement", title: { en: "Every member designed is in the bar schedule", ar: "كل عنصر مصمَّم موجود في جدول تفريد الحديد" },
    run: (c) => {
      if (!c.bbs) return notRun("no bar schedule");
      const marks = new Set(c.bbs.rows.map((r) => r.mark.split(" ")[0])), out: string[] = [];
      const of = (f: Pick<DesignResult, "beams" | "slabs" | "slopedBeams">, tag = "") => [...new Set(f.beams.map((x) => x.type)), ...f.slabs.map((s) => s.id), ...(f.slopedBeams ?? []).map((x) => x.id)].map((id) => tag + id);
      // what is built, and only that: the plan the columns start from may be no slab's (P-134), and each floor with a
      // plan of its own and the roof have their own rows
      const own = designFloorIsBuilt(realFloors(c.layout, c.design, c.inputs)) ? of(c.design) : [], many = c.inputs.floors > 1 && !!c.design.roof;
      const others = many ? (c.design.otherFloors ?? []).flatMap((f, k) => (f.count > 0 ? of(f, `F${k + 1}-`) : [])) : [];
      const roof = many ? of({ beams: c.design.roof!.beams, slabs: c.design.roof!.slabs }, "R-") : [];
      for (const b of [...own, ...others, ...roof, ...new Set(c.design.columns.map((x) => x.type))]) if (!marks.has(b)) out.push(b);
      const none = unscheduled(c);
      return { verdict: out.length ? "fail" : none.length ? "review" : "pass", detail: `${c.bbs.rows.length} rows; missing ${out.length}${out.length ? `: ${list(out)}` : ""}${none.length ? `; its steel is not in the schedule nor in the quantities: ${none.join(", ")}` : ""}`, elements: out };
    },
  },
  {
    id: "rf-weight", gate: "reinforcement", title: { en: "The schedule's steel weight adds up, bar by bar", ar: "وزن الحديد في الجدول مطابق لجمع أسياخه" },
    run: (c) => {
      if (!c.bbs) return notRun("no bar schedule");
      // 7850 kg/m³ on the bar's own section, not the Φ²/162 of the schedule
      const kg = c.bbs.rows.reduce((s, r) => s + r.perMember * r.members * r.length * (r.times ?? 1) * ((Math.PI * r.dia * r.dia) / 4e6) * 7850, 0), k = kg / (c.bbs.totalKg || 1);
      return { verdict: Math.abs(k - 1) <= 0.01 ? "pass" : "fail", detail: `${Math.round(kg)} kg against ${Math.round(c.bbs.totalKg)} kg` };
    },
  },
  {
    id: "rf-fits", gate: "reinforcement", title: { en: "The bottom bars fit in their beams (two layers at most)", ar: "عرض الكمرات يتسع لحديدها السفلي (طبقتان على الأكثر)" },
    run: (c) => {
      const bad = c.design.beams.filter((b) => { const gap = Math.max(25, b.bottom.dia); return 2 * Math.floor((b.b - 2 * (BEAM_COVER + TIE_DIA) + gap) / (b.bottom.dia + gap)) < b.bottom.count; });
      return { verdict: bad.length ? "review" : "pass", detail: `${c.design.beams.length} beams, ${bad.length} too crowded${bad.length ? `: ${list([...new Set(bad.map((b) => `${b.type} ${b.b}×${b.h} ${b.bottom.label}`))], 4)}` : ""}`, elements: bad.map((b) => b.id) };
    },
  },
  // ── the sheets ──
  {
    id: "dr-current", gate: "drawings", title: { en: "The sheets are of the model as it is now", ar: "اللوحات للنموذج بحالته الحالية" },
    run: (c) => !c.set ? notRun("no sheets") : { verdict: c.stale ? "fail" : "pass", detail: c.stale ? "edited after the design was made" : `${c.set.sheets.length} sheets` },
  },
  {
    id: "dr-clean", gate: "drawings", title: { en: "No sheet has an empty number or a lost point", ar: "لا توجد لوحة بها رقم فارغ أو نقطة بلا مكان" },
    run: (c) => {
      if (!c.set) return notRun("no sheets");
      const lost = (v: unknown): boolean => (typeof v === "number" ? !Number.isFinite(v) : Array.isArray(v) ? v.some(lost) : !!v && typeof v === "object" ? Object.values(v).some(lost) : false);
      const bad = c.set.sheets.filter((s) => (s.items as AnyItem[]).some((i) => (i.k === "text" && /\b(NaN|undefined|null|Infinity)\b/.test(`${i.en ?? ""} ${i.ar ?? ""}`)) || lost(i))).map((s) => s.no);
      return { verdict: bad.length ? "fail" : "pass", detail: bad.length ? list(bad) : `${c.set.sheets.length} sheets`, elements: bad };
    },
  },
  {
    id: "dr-members", gate: "drawings", title: { en: "Every type designed is on the sheets with its steel", ar: "كل نموذج مصمَّم مكتوب على اللوحات بتسليحه" },
    run: (c) => {
      if (!c.set) return notRun("no sheets");
      const all = textsOf(c.set), words = new Set(all.flatMap((t) => t.split(/[^\w'-]+/))), out: string[] = [];
      const has = (s: string) => all.some((t) => t.includes(s));
      for (const l of c.set.levels) if (!words.has(l.type) || !has(l.levels[0].bars.label)) out.push(l.type);
      if (c.set.raft) { if (!has(c.set.raft.bottom.label) || !has(c.set.raft.top.label)) out.push("raft"); }
      else for (const f of new Map(c.set.footings.map((x) => [x.type, x])).values()) if (!words.has(f.type) || !has(f.meshL.label)) out.push(f.type);
      // of every slab that is built: the plan the columns were laid on may be none of them, and its beams are then on no sheet
      for (const f of realFloors(c.layout, c.design, c.inputs)) for (const s of f.design.slopedBeams ?? []) if ((!words.has(s.id) || !has(s.bottom.label)) && !out.includes(s.id)) out.push(s.id);
      return { verdict: out.length ? "fail" : "pass", detail: out.length ? `not found: ${list(out)}` : `${c.set.levels.length} column types, ${c.set.raft ? "raft" : `${new Set(c.set.footings.map((f) => f.type)).size} footing types`}`, elements: out };
    },
  },
  {
    id: "dr-bars", gate: "drawings", title: { en: "In the details, every bar is inside its concrete", ar: "في التفاصيل، كل سيخ داخل خرسانته" },
    run: (c) => {
      const detailed = c.set?.sheets.filter((s) => s.concrete?.length) ?? [];
      if (!detailed.length) return notNeeded("no detail sheets");
      const bad = detailed.map((s) => ({ no: s.no, n: barsOutsideConcrete(s).length })).filter((x) => x.n);
      return { verdict: bad.length ? "review" : "pass", detail: bad.length ? list(bad.map((b) => `${b.no}: ${b.n}`)) : `${detailed.length} detail sheets`, elements: bad.map((b) => b.no) };
    },
  },
  {
    id: "dr-volume", gate: "drawings", title: { en: "The 3-D building and the quantities have the same columns", ar: "حجم الأعمدة في المجسّم يطابق جدول الكميات" },
    run: (c) => {
      const said = c.set?.quantities.rows.find((r) => r.key === "columns")?.concrete ?? 0;
      if (!c.solids || !said) return notRun("no 3-D building or no quantities");
      const seen = c.solids.filter((s) => s.kind === "column").reduce((v, s) => v + s.sx * s.sy * s.sz, 0);
      return { verdict: Math.abs(seen / said - 1) <= 0.05 ? "pass" : "review", detail: `3-D ${r1(seen)} m³, quantities ${r1(said)} m³` };
    },
  },
  // ── the engineer ──
  {
    id: "rv-notices", gate: "review", title: { en: "Unusual results are answered", ar: "أُجيب عن النتائج غير المعتادة" },
    run: (c) => c.openNotices === undefined ? notRun("not known here") : { verdict: c.openNotices ? "review" : "pass", detail: `${c.openNotices} not answered` },
  },
  {
    id: "rv-approved", gate: "review", title: { en: "The engineer approved the model as it is now", ar: "اعتمد المهندس النموذج بحالته الحالية" },
    run: (c) => ({ verdict: c.approved ? "pass" : "review", detail: c.approved ? "" : "not yet" }),
  },
];

/** Each check by itself: one that breaks is a check not made, and says so. */
export function independentChecks(c: QualityContext): QualityCheck[] {
  return withCode(c.inputs.profile, () => RULES.filter((r) => !r.when || r.when(c)).map((r) => {
    let f: Finding;
    try { f = r.run(c); } catch (e) { f = notRun(`the check stopped: ${(e as Error).message}`); }
    return { id: r.id, gate: r.gate, title: r.title, verdict: f.verdict, detail: f.detail, elements: f.elements ?? [], at: f.at ?? [], floor: 0, by: "independent" as const, ...(f.notNeeded ? { notNeeded: true } : {}) };
  }));
}
