// The shop drawings of the site works (siteWorks.ts): the plan of the yard, the boundary walls, the ramp, the entrances,
// the pool. Every number on them is the design's own; what the design assumed is written on the sheet that uses it.
import { sideBarsOf } from "./beamDetailing";
import { toSide } from "./siteRead";
import { columnName } from "./elementNames";
import { AREA, Pen, arLabel, frame, markWeak, wrapNotes, type DrawingSheet, type SheetMeta } from "./drawings";
import { lapDiameters } from "./codes/active";
import { barMarks, withMarks } from "./barMarks";

/** the numbers, in the bar schedule, of the rows of the site's elements with these marks (walls, slabs, beams) */
const siteMarks = (marks: string[]) => barMarks((r) => (r.element === "wall" || r.element === "slab" || r.element === "beam") && marks.includes(r.mark));
import { SITE, poolSite, rampFlat, rampInner, wallRuns, type SiteDesign, type PoolBeam, type PoolInput, type SiteInputs, type WallDesign } from "./siteWorks";
import type { DesignInputs, Layout, Pt } from "./types";

const v = (en: string, ar: string) => ({ en, ar });
const m2 = (mm: number) => (mm / 1000).toFixed(2);
const lvl = (mm: number) => `${mm > 0 ? "+" : mm < 0 ? "-" : "±"}${Math.abs(mm / 1000).toFixed(2)}`;
type Words = { en: string; ar: string };

/** a dimension: its line, a stroke at each end, its figure beside it (turned along an upright one) */
function dim(pen: Pen, a: Pt, b: Pt, text: string, off = 1.6) {
  pen.line(a, b, "DIM");
  const V = Math.abs(a.x - b.x) < Math.abs(a.y - b.y);
  for (const p of [a, b]) pen.line({ x: p.x - 0.9, y: p.y - 0.9 }, { x: p.x + 0.9, y: p.y + 0.9 }, "DIM");
  pen.text({ x: (a.x + b.x) / 2 - (V ? off : 0), y: (a.y + b.y) / 2 + (V ? 0 : off) }, 2.5, text, arLabel(text), "DIM", { ltr: true, ...(V ? { rot: 90 } : {}) });
}
/** a leader from a bar to its name */
function lead(pen: Pen, from: Pt, to: Pt, en: string, ar: string) {
  pen.line(from, to, "TEXT");
  const right = to.x >= from.x;
  pen.text({ x: to.x + (right ? 1 : -1), y: to.y - 0.9 }, 2.5, en, ar, "TEXT", { align: right ? "l" : "r" });
}
const level = (pen: Pen, at: Pt, mm: number, w = 12) => { pen.line({ x: at.x, y: at.y }, { x: at.x + w, y: at.y }, "DIM"); pen.text({ x: at.x + w / 2, y: at.y + 1 }, 2.5, lvl(mm), lvl(mm), "DIM", { ltr: true }); };
const box = (pen: Pen, x: number, y: number, w: number, h: number) => { pen.rect(x, y, w, h, "COLUMN"); pen.solidRect(x, y, w, h); };
const shape = (pen: Pen, p: Pt[]) => { p.forEach((a, i) => pen.line(a, p[(i + 1) % p.length], "COLUMN")); pen.solid(p); };
const dots = (pen: Pen, a: Pt, b: Pt, step: number) => { const l = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.floor(l / step)); for (let i = 0; i <= n; i++) pen.circle({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }, 0.45, "STEEL", true); };
const caption = (pen: Pen, x: number, y: number, en: string, ar: string) => pen.text({ x, y }, 3.8, en, ar, "TEXT", { bold: true });
const rows = (list: [Words, string][]) => list.map(([a, b]) => [a, b] as (string | Words)[]);

/** each beam's section with its bars, side by side; 1:20 */
function beamSections(pen: Pen, x: number, y: number, beams: PoolBeam[]) {
  const k = 1 / 20;
  beams.forEach((g, i) => {
    const w = g.b * k, h = g.h * k, x0 = x + i * 42, c = 25 * k + 0.9, y0 = y - h;
    pen.begin(20, { x: x0, y: y0 });
    box(pen, x0, y0, w, h);
    pen.rect(x0 + c - 0.5, y0 + c - 0.5, w - 2 * c + 1, h - 2 * c + 1, "STEEL");
    for (const [b, at] of [[g.bottom, y0 + c + 0.3], [g.top, y0 + h - c - 0.3]] as const) for (let q = 0; q < b.count; q++) pen.circle({ x: x0 + c + 0.4 + ((w - 2 * c - 0.8) * q) / Math.max(1, b.count - 1), y: at }, Math.max(0.45, (b.dia * k) / 2), "STEEL", true);
    pen.label({ x: x0 + w / 2, y: y + 2 }, 2.5, g.top.label, "TEXT"); pen.label({ x: x0 + w / 2, y: y0 - 4 }, 2.5, g.bottom.label, "TEXT"); pen.label({ x: x0 + w / 2, y: y0 - 8 }, 2.5, g.stirrups, "TEXT");
    pen.label({ x: x0 + w / 2, y: y0 - 14 }, 3.2, `${g.mark}  ${g.b}×${g.h}`, "TEXT", { bold: true });
    pen.end();
  });
  caption(pen, x + (beams.length * 42) / 2 - 12, y + 9, "BEAM SECTIONS  1:20", "قطاعات الكمرات  1:20");
}

function sitePlan(meta: SheetMeta, layout: Layout, site: SiteInputs, d: SiteDesign, no: string): DrawingSheet {
  const pen = new Pen(), xs = site.outer.map((p) => p.x), ys = site.outer.map((p) => p.y), x0 = Math.min(...xs), y0 = Math.min(...ys), W = Math.max(...xs) - x0, D = Math.max(...ys) - y0;
  const sc = [50, 75, 100, 150, 200].find((s) => W / s < (AREA.x1 - AREA.x0) * 0.6 && D / s < AREA.y1 - AREA.y0 - 60) ?? 200, k = 1 / sc;
  frame(pen, meta, no, v("SITE WORKS PLAN: BOUNDARY WALLS, RAMP, ENTRANCES", "مسقط أعمال الموقع: حوائط السور والرامب والمداخل"), `1:${sc}`);
  const ox = AREA.x0 + 28, oy = AREA.y0 + 34, at = (p: Pt) => ({ x: ox + (p.x - x0) * k, y: oy + (p.y - y0) * k });
  const ring = (p: Pt[]) => p.forEach((a, i) => pen.line(at(a), at(p[(i + 1) % p.length]), "COLUMN"));
  ring(site.outer); ring(site.inner);
  const cols = layout.columns.filter((c) => !c.roofPost), cx = site.outer.reduce((s, p) => s + p.x, 0) / site.outer.length, cy = site.outer.reduce((s, p) => s + p.y, 0) / site.outer.length;
  site.outer.forEach((a, i) => {
    const b = site.outer[(i + 1) % site.outer.length], l = Math.hypot(b.x - a.x, b.y - a.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    let nx = (b.y - a.y) / l, ny = -(b.x - a.x) / l;
    if (nx * (mid.x - cx) + ny * (mid.y - cy) < 0) { nx = -nx; ny = -ny; }
    const o = (p: Pt, q: number) => { const r = at(p); return { x: r.x + nx * q, y: r.y + ny * q }; };
    const sloped = Math.abs(a.x - b.x) > 60 && Math.abs(a.y - b.y) > 60;
    if (sloped) { pen.line(o(a, 9), o(b, 9), "DIM"); pen.text(o(mid, 13), 2.5, m2(l), arLabel(m2(l)), "DIM", { ltr: true }); } else dim(pen, o(a, 9), o(b, 9), m2(l));
    const runs = wallRuns(site.outer, cols.map((c) => c.at)).filter((r) => [r.a, r.b].every((p) => toSide(p, a, b) < 5));
    for (const r of runs) pen.label(o({ x: (r.a.x + r.b.x) / 2, y: (r.a.y + r.b.y) / 2 }, 4), 3.2, r.kind === "propped" ? "RW2" : "RW1", "TEXT", { bold: true });
    // where the wall's bars change: measured from the corner
    if (!sloped) runs.slice(1).forEach((r) => { pen.line(o(r.a, -4), o(r.a, 7), "DIM"); pen.label(o(r.a, -7), 2.2, m2(Math.hypot(r.a.x - a.x, r.a.y - a.y)), "DIM"); });
  });
  // the building over it
  const X = layout.grid.x.map((g) => g.pos), Y = layout.grid.y.map((g) => g.pos);
  layout.inside.forEach((r, i) => r.forEach((q, j) => {
    if (!q) return;
    const out = (a: number, b: number) => !layout.inside[a]?.[b];
    const [p00, p10, p01, p11] = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]].map(([a, b]) => at({ x: X[a], y: Y[b] }));
    if (out(i - 1, j)) pen.line(p00, p01, "PC", true);
    if (out(i + 1, j)) pen.line(p10, p11, "PC", true);
    if (out(i, j - 1)) pen.line(p00, p10, "PC", true);
    if (out(i, j + 1)) pen.line(p01, p11, "PC", true);
  }));
  for (const c of cols) { const p = at(c.at); pen.rect(p.x - 2.5, p.y - 2.5, 5, 5, "COLUMN", { fill: true }); pen.label({ x: p.x + 6, y: p.y + 3.4 }, 2.2, c.id, "TEXT"); }
  if (site.ramp && d.ramp) {
    const a = at(site.ramp.min), b = at(site.ramp.max), V = site.ramp.high === "N" || site.ramp.high === "S", up = site.ramp.high === "N" || site.ramp.high === "E";
    pen.rect(a.x, a.y, b.x - a.x, b.y - a.y, "COLUMN");
    const lo = V ? { x: (a.x + b.x) / 2, y: up ? a.y : b.y } : { x: up ? a.x : b.x, y: (a.y + b.y) / 2 }, hi = V ? { x: lo.x, y: up ? b.y : a.y } : { x: up ? b.x : a.x, y: lo.y };
    for (const q of V ? [{ x: a.x, y: lo.y }, { x: b.x, y: lo.y }] : [{ x: lo.x, y: a.y }, { x: lo.x, y: b.y }]) pen.line(q, hi, "PC");
    pen.text({ x: (a.x + b.x) / 2 - 3, y: (a.y + b.y) / 2 }, 2.8, `RAMP  ${(d.ramp.slope * 100).toFixed(1)}%`, `رامب السيارات  ${(d.ramp.slope * 100).toFixed(1)}%`, "TEXT", { rot: V ? 90 : 0, bold: true });
    pen.text({ x: lo.x + (V ? 8 : 0), y: lo.y - 4 }, 2.5, lvl(-site.yard), lvl(-site.yard), "DIM", { ltr: true });
    pen.text({ x: hi.x + (V ? 8 : 0), y: hi.y + 2 }, 2.5, lvl(site.ramp.drop - site.yard), lvl(site.ramp.drop - site.yard), "DIM", { ltr: true });
    // the flat at its head, up to the plot's wall
    const fl = rampFlat(site);
    if (fl) { const p = at(fl.min), q = at(fl.max); pen.rect(p.x, p.y, q.x - p.x, q.y - p.y, "COLUMN"); pen.text({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 - 1 }, 2, `flat RS1 ${(fl.run / 1000).toFixed(2)} m`, `بلاطة مستوية RS1 ${(fl.run / 1000).toFixed(2)} م`, "TEXT"); }
    // its inner wall, where the building's edge is
    const far = (rampInner(site)?.out ?? -1) > 0; // (on the building's side, whichever side of the plot the ramp is on)
    pen.rect(V ? (far ? b.x : a.x - 200 * k) : a.x, V ? a.y : far ? b.y : a.y - 200 * k, V ? 200 * k : b.x - a.x, V ? b.y - a.y : 200 * k, "COLUMN", { fill: true });
    pen.label({ x: V ? (far ? b.x + 200 * k + 5 : a.x - 200 * k - 5) : (a.x + b.x) / 2, y: V ? (a.y + b.y) / 2 : far ? b.y + 200 * k + 4 : a.y - 200 * k - 4 }, 2.8, "RW3", "TEXT", { bold: true, ...(V ? { rot: 90 } : {}) });
  }
  (site.bridges ?? []).forEach((b, i) => {
    const l = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
    let n = { x: -(b.b.y - b.a.y) / l, y: (b.b.x - b.a.x) / l };
    if (n.x * (cx - b.a.x) + n.y * (cy - b.a.y) < 0) n = { x: -n.x, y: -n.y };
    const p = [b.a, b.b, { x: b.b.x + n.x * b.span, y: b.b.y + n.y * b.span }, { x: b.a.x + n.x * b.span, y: b.a.y + n.y * b.span }].map(at);
    p.forEach((q, j) => pen.line(q, p[(j + 1) % 4], "COLUMN"));
    const c = { x: (p[0].x + p[2].x) / 2, y: (p[0].y + p[2].y) / 2 };
    pen.text(c, 2.8, `EB${i + 1}  t=${d.bridges[i].t}  ${lvl(SITE.entry)}`, `EB${i + 1}  t=${d.bridges[i].t}  ${lvl(SITE.entry)}`, "TEXT", { ltr: true, bold: true });
  });
  caption(pen, ox + (W * k) / 2, AREA.y0 + 12, `SITE WORKS PLAN  1:${sc}`, `مسقط أعمال الموقع  1:${sc}`);
  const x = AREA.x0 + (AREA.x1 - AREA.x0) * 0.66, w = AREA.x1 - x - 4;
  let y = AREA.y1 - 6;
  const index = [
    ...d.walls.map((q) => [q.mark, q.kind === "free" ? v("Boundary wall, free top", "حائط السور، حر من أعلى") : v("Boundary wall held by the ground slab", "حائط السور المسنود بسقف الجراج"), `${q.t} mm`, d.sheets?.walls ?? ""]),
    ...(d.ramp ? [["RW3", v("Ramp's inner wall", "حائط الرامب الداخلي"), `${d.ramp.walls.t} mm`, d.sheets?.ramp ?? ""], ["RS1", v("Ramp slab", "بلاطة الرامب"), `${d.ramp.t} mm`, d.sheets?.ramp ?? ""]] : []),
    ...d.bridges.map((q) => [q.mark, v("Entrance slab over the yard", "بلاطة مدخل فوق المنور"), `${q.t} mm`, d.sheets?.bridges ?? ""]),
  ] as (string | Words)[][];
  // (an entrance slab's rows in the bar schedule: the slab, its steps and its dropped beam)
  const beamOf = new Map(d.bridges.map((q) => [q.mark, q.beam?.mark]));
  y -= pen.table(x, y, ...withMarks([w * 0.18, w * 0.42, w * 0.2, w * 0.2], [v("MARK", "الرمز"), v("ELEMENT", "العنصر"), v("THICKNESS", "السمك"), v("SHEET", "اللوحة")], index,
    index.map(([m]) => siteMarks([m as string, `${m as string}-ST`, ...(beamOf.get(m as string) ? [beamOf.get(m as string)!] : [])]))), v("SITE WORKS", "أعمال الموقع"));
  wrapNotes(pen, x, y - 6, w, [
    v(`The raft runs under the whole plot to the outer face of the boundary wall (${d.plot} m²) and does not pass it.`, `اللبشة تحت كامل الأرض حتى الوجه الخارجي لحائط السور (${d.plot} م²) ولا تتجاوزه إلى أرض الجار.`),
    v("The sides of the excavation next to neighbours and streets must be shored: the shoring is not part of this design.", "جوانب الحفر الملاصقة للجيران والشوارع تحتاج سندًا أثناء الحفر، وتصميم السند ليس ضمن هذا العمل."),
    v("Ground water was taken as below the raft: confirm by the soil report.", "المياه الجوفية مفترضة أسفل اللبشة: يؤكدها تقرير التربة."),
    ...(d.ramp?.steep ? [v(`The architect's ramp falls ${m2(d.ramp.drop)} m in ${m2(d.ramp.length)} m = ${(d.ramp.slope * 100).toFixed(1)}%, too steep for a car. It needs ${m2(d.ramp.need[0])} m for ${SITE.slopeMost * 100}% or ${m2(d.ramp.need[1])} m for ${SITE.slopeGood * 100}%. To be agreed with the architect before building.`, `رامب المعماري ينزل ${m2(d.ramp.drop)} م في طول ${m2(d.ramp.length)} م = ${(d.ramp.slope * 100).toFixed(1)}%، وهو ميل أشد من المناسب للسيارات. يلزم طول ${m2(d.ramp.need[0])} م لميل ${SITE.slopeMost * 100}% أو ${m2(d.ramp.need[1])} م لميل ${SITE.slopeGood * 100}%. يُتفق عليه مع المعماري قبل التنفيذ.`)] : []),
  ], 3.3);
  return { no, title: v("SITE WORKS PLAN", "مسقط أعمال الموقع"), scale: sc, items: pen.items, concrete: pen.concrete };
}

/** one boundary wall: its section on the raft's edge, earth on the right */
function wallSection(pen: Pen, x0: number, yb: number, w: WallDesign, raftH: number, sc: number, inputs: DesignInputs, ground: number) {
  const k = 1 / sc, t = w.t * k, Hw = w.Hw * k, rh = raftH * k, run = 1900 * k, c = SITE.cover * k, lap = lapDiameters(inputs.fcu, inputs.fy);
  box(pen, x0 - run, yb - rh, run + t, rh);
  box(pen, x0, yb, t, Hw);
  pen.line({ x: x0 - run, y: yb - rh - 100 * k }, { x: x0 + t, y: yb - rh - 100 * k }, "PC");
  const street = yb + w.H * k, slab = 170 * k;
  if (w.kind === "propped") { box(pen, x0 - run, yb + Hw, run + t, slab); level(pen, { x: x0 - run - 14, y: yb + Hw + slab }, ground); }
  else { pen.rect(x0, yb + Hw, t, 14, "PC", { dash: true }); pen.text({ x: x0 + t / 2, y: yb + Hw + 16 }, 2.5, "fence by the architect", "سور معماري", "TEXT"); }
  // earth
  pen.line({ x: x0 + t, y: street }, { x: x0 + t + 34, y: street }, "PC");
  for (let y = yb - rh + 3; y < street - 3; y += 5) pen.line({ x: x0 + t + 1, y }, { x: x0 + t + 4.5, y: y + 3 }, "PC");
  level(pen, { x: x0 + t + 20, y: street }, 0);
  level(pen, { x: x0 - run - 14, y: yb + SITE.below * k }, SITE.below - w.H);
  // bars
  const top = yb + Hw + (w.kind === "propped" ? slab : 0) - c, e = x0 + t - c, i = x0 + c, lo = yb - rh + 1.4 * c;
  pen.line({ x: e, y: lo }, { x: e, y: top }, "STEEL"); pen.line({ x: e, y: lo }, { x: e - 1000 * k, y: lo }, "STEEL");
  pen.line({ x: i, y: lo + 1.2 }, { x: i, y: top }, "STEEL"); pen.line({ x: i, y: lo + 1.2 }, { x: i - 600 * k, y: lo + 1.2 }, "STEEL");
  pen.line({ x: i, y: top }, { x: e, y: top }, "STEEL");
  dots(pen, { x: e - 1, y: yb + 3 }, { x: e - 1, y: yb + Hw - 2 }, 200 * k); dots(pen, { x: i + 1, y: yb + 3 }, { x: i + 1, y: yb + Hw - 2 }, 200 * k);
  pen.line({ x: x0 - run + c, y: yb - rh + c }, { x: x0 + t - c, y: yb - rh + c }, "STEEL"); pen.line({ x: x0 - run + c, y: yb - c }, { x: x0 + t - c, y: yb - c }, "STEEL");
  // names
  const lapE = Math.ceil((lap * w.earth.dia) / 50) * 50;
  lead(pen, { x: e, y: yb + Hw * 0.62 }, { x: x0 + t + 14, y: yb + Hw * 0.62 }, `earth face ${w.earth.label}`, `وجه التربة ${arLabel(w.earth.label)}`);
  lead(pen, { x: i, y: yb + Hw * 0.8 }, { x: x0 - 10, y: yb + Hw * 0.8 }, `inner face ${w.inner.label}`, `الوجه الداخلي ${arLabel(w.inner.label)}`);
  lead(pen, { x: i + 1, y: yb + Hw * 0.5 }, { x: x0 - 10, y: yb + Hw * 0.5 }, `horizontal, each face ${w.horizontal.label}`, `أفقي لكل وجه ${arLabel(w.horizontal.label)}`);
  lead(pen, { x: e, y: yb + lapE * k * 0.6 }, { x: x0 + t + 14, y: yb + lapE * k * 0.6 }, `lap ${lapE} mm over the raft`, `وصلة تراكب ${lapE} مم فوق اللبشة`);
  pen.text({ x: x0 - run / 2, y: yb - rh / 2 - 1 }, 2.6, `RAFT t=${raftH}`, `اللبشة سمك ${raftH}`, "TEXT");
  dim(pen, { x: x0, y: yb - rh - 8 }, { x: x0 + t, y: yb - rh - 8 }, String(w.t));
  dim(pen, { x: x0 - run - 18, y: yb }, { x: x0 - run - 18, y: yb + Hw }, String(w.Hw));
  caption(pen, x0 - run / 4, yb - rh - 20, `${w.mark}  1:${sc}`, `${w.mark}  1:${sc}`);
}

function wallSheet(meta: SheetMeta, site: SiteInputs, d: SiteDesign, raftH: number, inputs: DesignInputs, no: string): DrawingSheet {
  const pen = new Pen(), sc = 20;
  frame(pen, meta, no, v("BOUNDARY RETAINING WALLS", "حوائط السور السائدة للتربة"), `1:${sc}`);
  const W = (AREA.x1 - AREA.x0) * 0.62 / Math.max(1, d.walls.length);
  d.walls.forEach((w, i) => wallSection(pen, AREA.x0 + W * i + W * 0.58, AREA.y0 + 90, w, raftH, sc, inputs, site.ground ?? 900));
  const x = AREA.x0 + (AREA.x1 - AREA.x0) * 0.66, w = AREA.x1 - x - 4, cols = [w * 0.5, ...d.walls.map(() => (w * 0.5) / d.walls.length)];
  const row = (a: Words, f: (q: WallDesign) => string) => [a, ...d.walls.map(f)];
  let y = AREA.y1 - 6;
  y -= pen.table(x, y, cols, [v("ITEM", "البند"), ...d.walls.map((q) => v(q.mark, q.mark))], [
    row(v("Earth held over the raft", "ارتفاع التربة فوق اللبشة"), (q) => `${m2(q.H)} m`), row(v("Length", "الطول"), (q) => `${q.length} m`),
    row(v("Earth pressure at the base", "ضغط التربة عند القاعدة"), (q) => `${q.p} kN/m²`), row(v("Surcharge pressure", "ضغط الحمل الإضافي"), (q) => `${q.q} kN/m²`),
    row(v("Ultimate moment at the base", "العزم الأقصى عند القاعدة"), (q) => `${q.m} kN.m/m`), row(v("Ultimate span moment", "عزم البحر الأقصى"), (q) => `${q.mSpan} kN.m/m`),
    row(v("Ultimate shear at the base", "القص الأقصى عند القاعدة"), (q) => `${q.v} kN/m`), row(v("Force on the ground slab", "القوة على سقف الجراج"), (q) => (q.prop ? `${q.prop} kN/m` : "-")),
    row(v("Earth face, vertical", "رأسي وجه التربة"), (q) => q.earth.label), row(v("Inner face, vertical", "رأسي الوجه الداخلي"), (q) => q.inner.label),
    row(v("Horizontal, each face", "أفقي لكل وجه"), (q) => q.horizontal.label), row(v("Crack width", "عرض الشرخ"), (q) => `${q.crack.toFixed(2)} mm`),
  ] as (string | Words)[][], v("WALL DESIGN", "تصميم الحوائط"));
  wrapNotes(pen, x, y - 6, w, [
    v("Earth at rest, 18 kN/m³, with 10 kN/m² on the street beside the wall; factor 1.6. No water behind the wall: a drain or weep holes are needed.", "التربة في حالة السكون، وزنها 18 كن/م³، ومعها 10 كن/م² على الشارع بجوار الحائط، ومعامل 1.6. لا مياه خلف الحائط: يلزم صرف خلفه أو فتحات تصريف."),
    v(`A fence up to ${m2(site.fence ?? SITE.fence)} m on the free wall, with a wind of ${SITE.wind} kN/m², is in its moment.`, `سور حتى ${m2(site.fence ?? SITE.fence)} م فوق الحائط الحر، مع رياح ${SITE.wind} كن/م²، داخل في العزم.`),
    v("RW2 is held at its top by the ground floor slab: do not backfill behind it before that slab is cast and has its strength.", "الحائط RW2 مسنود من أعلى بسقف الجراج: لا يُردم خلفه قبل صب السقف ووصوله لمقاومته."),
    v("Horizontal bars lap 60 diameters, staggered; corners take L bars of the same size, a lap each way.", "الحديد الأفقي وصلاته 60 مرة القطر بالتبادل، والأركان بأسياخ زاوية من نفس القطر بطول وصلة في كل اتجاه."),
    v(`Concrete cover ${SITE.cover} mm. Expansion joints and waterproofing by the architect's details.`, `الغطاء الخرساني ${SITE.cover} مم. الفواصل والعزل حسب تفاصيل المعماري.`),
  ], 3.3);
  return { no, title: v("BOUNDARY RETAINING WALLS", "حوائط السور السائدة"), scale: sc, items: pen.items, concrete: pen.concrete };
}

function rampSheet(meta: SheetMeta, site: SiteInputs, d: SiteDesign, raftH: number, no: string): DrawingSheet {
  const pen = new Pen(), r = d.ramp!, sc = 50, k = 1 / sc;
  frame(pen, meta, no, v("CAR RAMP", "رامب السيارات"), "1:50, 1:25");
  // long section: low end on the left
  const x0 = AREA.x0 + 34, yb = AREA.y1 - 120, L = r.length * k, H = r.drop * k, t = r.t * k, up = (x: number) => yb + (H * (x - x0)) / L;
  shape(pen, [{ x: x0, y: yb - t }, { x: x0 + L, y: yb + H - t }, { x: x0 + L, y: yb + H }, { x: x0, y: yb }]);
  box(pen, x0 - 26, yb - SITE.below * k - raftH * k, L + 40, raftH * k);
  const c = 30 * k + 0.5;
  pen.line({ x: x0 + 1, y: up(x0 + 1) - t + c }, { x: x0 + L - 1, y: up(x0 + L - 1) - t + c }, "STEEL");
  pen.line({ x: x0 + 1, y: up(x0 + 1) - c }, { x: x0 + L - 1, y: up(x0 + L - 1) - c }, "STEEL");
  level(pen, { x: x0 - 24, y: yb }, -site.yard); level(pen, { x: x0 + L + 6, y: yb + H }, r.drop - site.yard);
  dim(pen, { x: x0, y: yb - 26 }, { x: x0 + L, y: yb - 26 }, String(r.length)); dim(pen, { x: x0 + L + 24, y: yb }, { x: x0 + L + 24, y: yb + H }, String(r.drop));
  pen.text({ x: x0 + L * 0.42, y: up(x0 + L * 0.42) + 5 }, 3, `slope ${(r.slope * 100).toFixed(1)}%`, `الميل ${(r.slope * 100).toFixed(1)}%`, "TEXT", { bold: true });
  lead(pen, { x: x0 + L * 0.7, y: up(x0 + L * 0.7) - t + c }, { x: x0 + L * 0.76, y: yb + 6 }, `along the ramp ${r.spread.label}, top and bottom`, `بطول الرامب ${arLabel(r.spread.label)} علوي وسفلي`);
  caption(pen, x0 + L / 2, yb - 40, "SECTION ALONG THE RAMP  1:50", "قطاع طولي في الرامب  1:50");
  // cross-section at the middle of its height
  const s = 25, q = 1 / s, cx = AREA.x0 + 120, cy = AREA.y0 + 70, w3 = r.walls.t * q, w1 = (d.walls.find((w) => w.kind === "free")?.t ?? site.t) * q, B = r.width * q, h = (r.drop / 2) * q, st = r.t * q, rh = Math.min(raftH, 600) * q;
  pen.begin(s, { x: cx, y: cy });
  box(pen, cx - w3 - 24, cy - rh, w3 + B + w1 + 24, rh);
  box(pen, cx - w3, cy, w3, h); box(pen, cx + B, cy, w1, r.drop * q);
  box(pen, cx, cy + h - st, B, st);
  const g = 25 * q + 0.5;
  pen.line({ x: cx - w3 + 2, y: cy + h - st + g }, { x: cx + B + w1 - 3, y: cy + h - st + g }, "STEEL"); pen.line({ x: cx - w3 + 2, y: cy + h - g }, { x: cx + B + w1 - 3, y: cy + h - g }, "STEEL");
  dots(pen, { x: cx + 3, y: cy + h - st + g + 0.9 }, { x: cx + B - 3, y: cy + h - st + g + 0.9 }, 200 * q);
  for (const x of [cx - w3 + 2, cx - 2]) pen.line({ x, y: cy - rh + 2 }, { x, y: cy + h - 2 }, "STEEL");
  lead(pen, { x: cx + B * 0.5, y: cy + h - st + g }, { x: cx + B * 0.62, y: cy + h - st - 12 }, `bottom, across ${r.main.label}`, `سفلي عرضي ${arLabel(r.main.label)}`);
  lead(pen, { x: cx + B * 0.4, y: cy + h - g }, { x: cx + B * 0.5, y: cy + h + 12 }, `top, across ${r.top.label}`, `علوي عرضي ${arLabel(r.top.label)}`);
  lead(pen, { x: cx - w3 + 2, y: cy + h * 0.45 }, { x: cx - w3 - 14, y: cy + h * 0.45 }, `RW3 each face, each way ${r.walls.bars.label}`, `RW3 لكل وجه في الاتجاهين ${arLabel(r.walls.bars.label)}`);
  pen.label({ x: cx + B + w1 + 8, y: cy + r.drop * q * 0.8 }, 3, "RW1", "TEXT", { bold: true });
  dim(pen, { x: cx, y: cy - rh - 8 }, { x: cx + B, y: cy - rh - 8 }, String(r.width)); dim(pen, { x: cx - w3, y: cy - rh - 8 }, { x: cx, y: cy - rh - 8 }, String(r.walls.t)); dim(pen, { x: cx + B, y: cy - rh - 8 }, { x: cx + B + w1, y: cy - rh - 8 }, String(Math.round(w1 * s)));
  dim(pen, { x: cx + B * 0.12, y: cy + h - st }, { x: cx + B * 0.12, y: cy + h }, String(r.t));
  caption(pen, cx + B / 2, cy - rh - 22, "SECTION ACROSS THE RAMP  1:25", "قطاع عرضي في الرامب  1:25");
  pen.end();
  const x = AREA.x0 + (AREA.x1 - AREA.x0) * 0.66, w = AREA.x1 - x - 4;
  let y = AREA.y1 - 6;
  y -= pen.table(x, y, [w * 0.6, w * 0.4], [v("ITEM", "البند"), v("VALUE", "القيمة")], rows([
    [v("Clear width", "العرض الصافي"), `${m2(r.width)} m`], [v("Length on plan", "الطول على المسقط"), `${m2(r.length)} m`], [v("Fall", "فرق المنسوب"), `${m2(r.drop)} m`], [v("Slope", "الميل"), `${(r.slope * 100).toFixed(1)}%`],
    [v("Length for 18%", "الطول اللازم لميل 18%"), `${m2(r.need[0])} m`], [v("Length for 15%", "الطول اللازم لميل 15%"), `${m2(r.need[1])} m`],
    [v("Live load of cars", "الحمل الحي للسيارات"), `${SITE.rampLive} kN/m²`], [v("Ultimate load", "الحمل الأقصى"), `${r.wu} kN/m²`], [v("Ultimate moment", "العزم الأقصى"), `${r.mu} kN.m/m`], [v("Ultimate shear", "القص الأقصى"), `${r.vu} kN/m`], [v("Deflection in time", "الترخيم مع الزمن"), `${r.deflection} mm`],
  ]), v("RAMP DESIGN", "تصميم الرامب"));
  wrapNotes(pen, x, y - 6, w, [
    ...(r.steep ? [v(`NOT FOR BUILDING AS DRAWN: ${(r.slope * 100).toFixed(1)}% is too steep for a car. Choices for the architect: a longer ramp, or a higher garage floor (a fall of ${m2(SITE.slopeMost * r.length)} m gives ${SITE.slopeMost * 100}%). The slab and its bars stay the same for a gentler slope.`, `لا يُنفَّذ بهذا الميل: ${(r.slope * 100).toFixed(1)}% أشد من المناسب للسيارات. البدائل أمام المعماري: رامب أطول، أو رفع أرضية الجراج (نزول ${m2(SITE.slopeMost * r.length)} م يعطي ${SITE.slopeMost * 100}%). البلاطة وتسليحها كما هما مع ميل أهدأ.`)] : []),
    v("The slope limits are common practice for private garages, not a clause of the structural code. A gentler piece is needed at each end.", "حدود الميل عُرف شائع للجراجات الخاصة وليست بندًا في الكود الإنشائي. يلزم جزء أهدأ ميلًا عند كل طرف."),
    v("The slab spans across, from RW1 to RW3. RW3 takes the place of the building's brick wall below the ramp: any window there opens above the ramp's surface.", "البلاطة تعمل عرضيًا من RW1 إلى RW3. الحائط RW3 يحل محل حائط الطوب أسفل الرامب، وأي شباك فيه تكون جلسته أعلى من سطح الرامب."),
    v("Main bars run into both walls a full anchorage. Surface roughened; a drain with a grating at the low end.", "الأسياخ الرئيسية تدخل في الحائطين بطول رباط كامل. السطح خشن، ومجرى صرف بجريلة عند الطرف المنخفض."),
  ], 3.3);
  return { no, title: v("CAR RAMP", "رامب السيارات"), scale: sc, items: pen.items, concrete: pen.concrete };
}

function bridgeSheet(meta: SheetMeta, site: SiteInputs, layout: Layout, d: SiteDesign, no: string): DrawingSheet {
  const pen = new Pen(), sc = 20, k = 1 / sc, ground = site.ground ?? 900;
  frame(pen, meta, no, v("ENTRANCE SLABS OVER THE YARD", "بلاطات المداخل فوق المنور"), `1:${sc}`);
  const b = d.bridges[0], t = b.t * k, wt = (d.walls.find((w) => w.kind === "free")?.t ?? site.t) * k, S = (b.span - 250) * k, x0 = AREA.x0 + 60, y0 = AREA.y0 + 250, bw = 300 * k, bh = (b.beam?.h ?? 500) * k, c = 25 * k + 0.4;
  const n = Math.max(1, b.steps), tread = 300 * k, rise = ((ground - SITE.entry) / n) * k;
  box(pen, x0 - wt, y0 - 60, wt, 60 - t); box(pen, x0 - wt, y0 - t, wt + S, t);
  box(pen, x0 + S, y0 - bh, bw, bh);
  // the steps on their waist, up to the ground floor's slab
  const sx = x0 + S + bw, run = (n - 1) * tread, top = y0 + rise * n, waist = t * 1.15, poly: Pt[] = [{ x: sx, y: y0 - waist }, { x: sx, y: y0 }];
  for (let i = 0; i < n; i++) { poly.push({ x: sx + i * tread, y: y0 + (i + 1) * rise }, { x: sx + (i + 1) * tread, y: y0 + (i + 1) * rise }); }
  poly.push({ x: sx + run + tread, y: top - waist }, { x: sx + tread, y: y0 - waist + rise * 0.6 });
  shape(pen, poly);
  // the steps' own bars, along their soffit
  { const a = { x: sx + tread, y: y0 - waist + rise * 0.6 }, e = { x: sx + run + tread, y: top - waist }, l = Math.hypot(e.x - a.x, e.y - a.y), nx = -(e.y - a.y) / l, ny = (e.x - a.x) / l, q = (p: Pt) => ({ x: p.x + nx * c, y: p.y + ny * c });
    pen.line({ x: sx + 0.5, y: y0 - waist + c + 0.2 }, q({ x: a.x, y: a.y }), "STEEL"); pen.line(q(a), q({ x: e.x - nx * 0 - 1, y: e.y - ((e.y - a.y) / (e.x - a.x)) }), "STEEL");
    lead(pen, q({ x: (a.x + e.x) / 2, y: (a.y + e.y) / 2 }), { x: (a.x + e.x) / 2 + 14, y: (a.y + e.y) / 2 - 16 }, `steps: ${b.main.label}`, `الدرجات: ${arLabel(b.main.label)}`); }
  box(pen, sx + run + tread, top - 500 * k, bw, 500 * k);
  box(pen, sx + run + tread + bw, top - 170 * k, 40, 170 * k);
  pen.line({ x: x0 - wt + 2, y: y0 - t + c }, { x: x0 + S + bw - 2, y: y0 - t + c }, "STEEL"); pen.line({ x: x0 - wt + 2, y: y0 - c }, { x: x0 + S + bw - 2, y: y0 - c }, "STEEL");
  dots(pen, { x: x0 + 3, y: y0 - t + c + 0.9 }, { x: x0 + S - 3, y: y0 - t + c + 0.9 }, 200 * k);
  level(pen, { x: x0 + 8, y: y0 }, SITE.entry); level(pen, { x: sx + run + tread + bw + 6, y: top }, ground); level(pen, { x: x0 + 4, y: y0 - 55 }, -site.yard);
  lead(pen, { x: x0 + S * 0.6, y: y0 - t + c }, { x: x0 + S * 0.7, y: y0 - t - 14 }, `bottom ${b.main.label}`, `سفلي ${arLabel(b.main.label)}`);
  lead(pen, { x: x0 + S * 0.35, y: y0 - c }, { x: x0 + S * 0.45, y: y0 + 14 }, `top ${b.top.label}`, `علوي ${arLabel(b.top.label)}`);
  lead(pen, { x: x0 + 6, y: y0 - t + c + 0.9 }, { x: x0 + 14, y: y0 - t - 24 }, `spread ${b.spread.label}`, `توزيع ${arLabel(b.spread.label)}`);
  pen.text({ x: x0 + S + bw / 2, y: y0 - bh - 5 }, 2.8, "DB (table)", "DB (الجدول)", "TEXT", { bold: true });
  dim(pen, { x: x0, y: y0 - 70 }, { x: x0 + S, y: y0 - 70 }, String(Math.round(b.span - 250))); dim(pen, { x: sx, y: y0 - 70 }, { x: sx + run + tread, y: y0 - 70 }, `${n}×300`); dim(pen, { x: x0 + 3, y: y0 - t }, { x: x0 + 3, y: y0 }, String(b.t));
  caption(pen, x0 + S, y0 - 84, `SECTION THROUGH THE ENTRANCE  1:${sc}`, `قطاع في المدخل  1:${sc}`);
  const x = AREA.x0 + (AREA.x1 - AREA.x0) * 0.6, w = AREA.x1 - x - 4;
  let y = AREA.y1 - 6;
  y -= pen.table(x, y, ...withMarks([0.12, 0.16, 0.16, 0.12, 0.22, 0.22].map((q) => q * w), [v("SLAB", "البلاطة"), v("SPAN", "البحر"), v("WIDTH", "العرض"), v("t", "السمك"), v("BOTTOM", "سفلي"), v("TOP", "علوي")], d.bridges.map((q) => [q.mark, `${m2(q.span)} m`, `${m2(q.width)} m`, String(q.t), q.main.label, q.top.label]), d.bridges.map((q) => siteMarks([q.mark, `${q.mark}-ST`]))), v("ENTRANCE SLABS", "بلاطات المداخل"));
  const beams = d.bridges.flatMap((q) => (q.beam ? [q.beam] : []));
  if (beams.length) beamSections(pen, x + 10, AREA.y0 + 100, beams);
  if (beams.length) y -= 4 + pen.table(x, y - 4, ...withMarks([0.24, 0.12, 0.14, 0.13, 0.12, 0.11, 0.14].map((q) => q * w),[v("BEAM", "الكمرة"), v("SPAN", "البحر"), v("b×h", "القطاع"), v("BOTTOM", "سفلي"), v("TOP", "علوي"), v("SIDE", "جانبي"), v("STIRRUPS", "الكانات")], beams.map((q) => [v(`${q.mark} (${q.ends.map((c) => columnName(layout, c).en.replace("column ", "")).join(" / ")})`, `${q.mark} (${q.ends.map((c) => columnName(layout, c).ar.replace("عمود ", "")).join(" / ")})`), `${m2(q.span)} m`, `${q.b}×${q.h}`, q.bottom.label, q.top.label, sideBarsOf(q.h)?.label ?? "—", q.stirrups]), beams.map((q) => siteMarks([q.mark]))), v("DROPPED BEAMS AT THE ENTRANCES", "الكمرات الساقطة عند المداخل"));
  wrapNotes(pen, x, y - 8, w, [
    v(`The ground floor's edge beam would close the entrance (slab ${lvl(ground)}, entrance ${lvl(SITE.entry)}): at each entrance it is this dropped beam, its top at ${lvl(SITE.entry)}, between the same columns.`, `كمرة حافة سقف الجراج تسد المدخل (السقف ${lvl(ground)} والمدخل ${lvl(SITE.entry)}): عند كل مدخل تكون هذه الكمرة الساقطة، وسطحها عند ${lvl(SITE.entry)}، بين العمودين نفسيهما.`),
    v(`The steps are a slab of the same thickness and bars as the entrance slab, from the dropped beam to the ground floor's slab.`, `الدرجات بلاطة بنفس سمك وتسليح بلاطة المدخل، من الكمرة الساقطة إلى سقف الجراج.`),
    v(`Live load ${SITE.bridgeLive} kN/m²; no car stands on these slabs.`, `الحمل الحي ${SITE.bridgeLive} كن/م²، ولا تقف سيارات على هذه البلاطات.`),
    v("The wall top is lowered under the slab's bearing; the slab bears on its whole thickness, its bars hooked into the wall.", "يُخفض رأس الحائط عند ارتكاز البلاطة، وترتكز على كامل سمكه، وأسياخها بخطاف داخل الحائط."),
  ], 3.3);
  return { no, title: v("ENTRANCE SLABS", "بلاطات المداخل"), scale: sc, items: pen.items, concrete: pen.concrete };
}

/** A column that holds the pool: its section and bars in the storey under the roof (the columns' schedule), to draw where it goes on up to the pool. */
export interface PoolStub { id: string; b: number; t: number; bars: string; ties: string }

/**
 * The columns under the pool where they go on above the roof slab, up to the underside of its base: the sheet said they
 * rise there and drew nothing of it (P-282). Their own bars go on and are hooked into the base; no bar is added.
 */
function poolStubs(pen: Pen, x: number, y: number, w: number, stubs: PoolStub[], rise: number, baseT: number) {
  const z = 1 / 20, s = [...stubs].sort((a, b) => Math.max(b.b, b.t) - Math.max(a.b, a.t))[0], cw = Math.max(s.b, s.t) * z, H = rise * z, bt = baseT * z, st = 200 * z, c = 40 * z;
  const ex = x + 40, ey = y;
  pen.begin(20, { x: ex, y: ey });
  // the roof slab, the column under it, the part above it, the pool's base on it
  pen.rect(ex - cw / 2 - 22, ey - st, cw + 44, st, "COLUMN"); pen.rect(ex - cw / 2, ey - st - 26, cw, 26, "COLUMN");
  pen.rect(ex - cw / 2, ey, cw, H, "COLUMN"); pen.rect(ex - cw / 2 - 22, ey + H, cw + 44, bt, "COLUMN");
  // its bars: on from the column below, a standard hook into the base; its ties at half their spacing all the way up
  for (const sg of [-1, 1]) { const bx = ex + sg * (cw / 2 - c); pen.line({ x: bx, y: ey - st - 26 }, { x: bx, y: ey + H + bt - c }, "STEEL"); pen.line({ x: bx, y: ey + H + bt - c }, { x: bx - sg * 7, y: ey + H + bt - c }, "STEEL"); }
  for (let ty = ey + 2.5; ty < ey + H - 1; ty += 5) pen.line({ x: ex - cw / 2 + c, y: ty }, { x: ex + cw / 2 - c, y: ty }, "STEEL");
  lead(pen, { x: ex + cw / 2 - c, y: ey + H * 0.7 }, { x: ex + cw / 2 + 30, y: ey + H * 0.7 }, `${s.bars}: the column's own bars go on, hooked into the base`, `${arLabel(s.bars)}: أسياخ العمود نفسها تستمر وتُجنَّش داخل القاعدة`);
  lead(pen, { x: ex + cw / 2 - c, y: ey + H * 0.3 }, { x: ex + cw / 2 + 30, y: ey + H * 0.3 }, `ties ${s.ties}, at half their spacing`, `كانات ${arLabel(s.ties)} بنصف تقسيطها`);
  pen.text({ x: ex - cw / 2 - 24, y: ey - st / 2 - 1 }, 2.3, "roof slab", "بلاطة السطح", "TEXT", { align: "r" });
  pen.text({ x: ex - cw / 2 - 24, y: ey + H + bt / 2 - 1 }, 2.3, "pool base", "قاعدة الحمام", "TEXT", { align: "r" });
  dim(pen, { x: ex - cw / 2 - 8, y: ey }, { x: ex - cw / 2 - 8, y: ey + H }, String(rise));
  caption(pen, ex + 20, ey - st - 36, `COLUMN ${s.id} ABOVE THE ROOF SLAB  1:20`, `العمود ${s.id} فوق بلاطة السطح  1:20`);
  pen.end();
  pen.table(x + 210, y + H + bt, [0.16, 0.2, 0.24, 0.24, 0.16].map((q) => q * (w - 214)), [v("COLUMN", "العمود"), v("SECTION", "القطاع"), v("BARS", "الأسياخ"), v("TIES", "الكانات"), v("RISE mm", "الارتفاع مم")], stubs.map((q) => [q.id, `${q.b / 10}×${q.t / 10}`, q.bars, q.ties, String(rise)]), v("COLUMNS UNDER THE POOL, ABOVE THE ROOF SLAB", "أعمدة الحمام فوق بلاطة السطح"));
}

function poolSheet(meta: SheetMeta, site: SiteInputs, layout: Layout, d: SiteDesign, no: string, stubs: PoolStub[] = []): DrawingSheet {
  const pen = new Pen(), p = d.pool!, q = site.pool!, sc = 50, k = 1 / sc, tw = p.wall.t;
  frame(pen, meta, no, v("ROOF SWIMMING POOL", "حمام السباحة على السطح"), "1:50, 1:25");
  // plan with its beams and the columns that hold them
  const held = layout.columns.filter((c) => p.beams.some((b) => b.ends.includes(c.id)) || p.perColumn[c.id]), xs = [q.min.x - tw, q.max.x + tw, ...held.map((c) => c.at.x)], ys = [q.min.y - tw, q.max.y + tw, ...held.map((c) => c.at.y)];
  const X0 = Math.min(...xs), Y0 = Math.min(...ys), W = (Math.max(...xs) - X0) * k, ox = AREA.x0 + 34, oy = AREA.y1 - 24 - (Math.max(...ys) - Y0) * k, at = (a: Pt) => ({ x: ox + (a.x - X0) * k, y: oy + (a.y - Y0) * k });
  const a = at(q.min), b = at(q.max);
  pen.rect(a.x, a.y, b.x - a.x, b.y - a.y, "COLUMN"); pen.rect(a.x - tw * k, a.y - tw * k, b.x - a.x + 2 * tw * k, b.y - a.y + 2 * tw * k, "COLUMN");
  for (const g of p.beams) {
    const f = at(g.from), e = at(g.to), V = Math.abs(f.x - e.x) < Math.abs(f.y - e.y), w = (g.b * k) / 2;
    for (const s of [-w, w]) pen.line({ x: f.x + (V ? s : 0), y: f.y + (V ? 0 : s) }, { x: e.x + (V ? s : 0), y: e.y + (V ? 0 : s) }, "BEAM", true);
    pen.label({ x: (f.x + e.x) / 2 + (V ? (f.x < (a.x + b.x) / 2 ? -7 : 7) : 0), y: (f.y + e.y) / 2 + (V ? 0 : f.y < (a.y + b.y) / 2 ? -7 : 6) }, 2.8, `${g.mark} ${g.b}×${g.h}`, "TEXT", V ? { rot: 90 } : {});
  }
  for (const c of held) { const s = at(c.at); pen.rect(s.x - 3.5, s.y - 3.5, 7, 7, "COLUMN", { fill: true }); pen.label({ x: s.x + 8, y: s.y + 4 }, 2.6, c.id, "TEXT"); }
  dim(pen, { x: a.x, y: a.y + 9 }, { x: b.x, y: a.y + 9 }, String(p.lx)); dim(pen, { x: a.x + 9, y: a.y }, { x: a.x + 9, y: b.y }, String(p.ly));
  pen.text({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 2.8, `base t=${p.base.t}: ${p.base.main.label} along x`, `القاعدة سمك ${p.base.t}: ${arLabel(p.base.main.label)} في الاتجاه الأفقي`, "TEXT");
  caption(pen, ox + W / 2, oy - 18, "PLAN  1:50", "المسقط  1:50");
  // section
  const s = 25, z = 1 / s, cx = AREA.x0 + 60, cy = AREA.y0 + 60, t = tw * z, B = p.lx * z, bt = p.base.t * z, h = p.wall.h * z, g = p.beams[0], bw = g.b * z, bh = g.h * z, c = 40 * z;
  pen.begin(s, { x: cx, y: cy });
  box(pen, cx - t, cy - bt, B + 2 * t, bt); box(pen, cx - t, cy, t, h); box(pen, cx + B, cy, t, h);
  for (const x of [cx - t / 2 - bw / 2, cx + B + t / 2 - bw / 2]) box(pen, x, cy - bh, bw, bh - bt);
  pen.line({ x: cx, y: cy + p.depth * z }, { x: cx + B, y: cy + p.depth * z }, "PC", true); pen.text({ x: cx + B / 2, y: cy + p.depth * z + 1.2 }, 2.5, "water", "سطح المياه", "TEXT");
  pen.line({ x: cx - t + c, y: cy - bt + c }, { x: cx + B + t - c, y: cy - bt + c }, "STEEL"); pen.line({ x: cx - t + c, y: cy - c }, { x: cx + B + t - c, y: cy - c }, "STEEL");
  for (const x of [cx - t + c, cx - c, cx + B + c, cx + B + t - c]) pen.line({ x, y: cy - bt + c }, { x, y: cy + h - c }, "STEEL");
  dots(pen, { x: cx - t + c + 0.9, y: cy + 3 }, { x: cx - t + c + 0.9, y: cy + h - 3 }, 200 * z); dots(pen, { x: cx + 3, y: cy - bt + c + 0.9 }, { x: cx + B - 3, y: cy - bt + c + 0.9 }, 200 * z);
  lead(pen, { x: cx - c, y: cy + h * 0.6 }, { x: cx + 12, y: cy + h * 0.6 }, `vertical, each face ${p.wall.bars.label}`, `رأسي لكل وجه ${arLabel(p.wall.bars.label)}`);
  lead(pen, { x: cx - t + c + 0.9, y: cy + h * 0.35 }, { x: cx + 12, y: cy + h * 0.35 }, `horizontal, each face ${p.wall.horizontal.label}`, `أفقي لكل وجه ${arLabel(p.wall.horizontal.label)}`);
  lead(pen, { x: cx + B * 0.55, y: cy - bt + c }, { x: cx + B * 0.62, y: cy - bt - 10 }, `bottom ${p.base.main.label}`, `سفلي ${arLabel(p.base.main.label)}`);
  lead(pen, { x: cx + B * 0.7, y: cy - c }, { x: cx + B * 0.76, y: cy + 9 }, `top ${p.base.top.label}`, `علوي ${arLabel(p.base.top.label)}`);
  dim(pen, { x: cx + B + t + 10, y: cy }, { x: cx + B + t + 10, y: cy + h }, String(p.wall.h)); dim(pen, { x: cx + B + t + 10, y: cy - bt }, { x: cx + B + t + 10, y: cy }, String(p.base.t), 3);
  caption(pen, cx + B / 2, cy - bh - 16, "SECTION  1:25", "قطاع  1:25");
  pen.end();
  const x = AREA.x0 + (AREA.x1 - AREA.x0) * 0.6, w = AREA.x1 - x - 4;
  beamSections(pen, x + 10, AREA.y0 + 110, p.beams);
  if (stubs.length) poolStubs(pen, AREA.x0 + 24, AREA.y0 + 200, x - AREA.x0 - 40, stubs, Math.max(...p.beams.map((u) => u.h)), p.base.t);
  let y = AREA.y1 - 6;
  y -= pen.table(x, y, ...withMarks([0.1, 0.12, 0.14, 0.12, 0.13, 0.12, 0.11, 0.16].map((u) => u * w), [v("BEAM", "الكمرة"), v("SPAN", "البحر"), v("b×h", "القطاع"), v("Mu kN.m", "العزم"), v("BOTTOM", "سفلي"), v("TOP", "علوي"), v("SIDE", "جانبي"), v("STIRRUPS", "الكانات")], p.beams.map((u) => [u.mark, `${m2(u.span)} m`, `${u.b}×${u.h}`, String(u.mu), u.bottom.label, u.top.label, sideBarsOf(u.h)?.label ?? "—", u.stirrups]), p.beams.map((u) => siteMarks([u.mark]))), v("POOL BEAMS", "كمرات الحمام"));
  y -= 4 + pen.table(x, y - 4, [w * 0.5, w * 0.5], [v("COLUMN", "العمود"), v("ULTIMATE LOAD FROM THE POOL", "الحمل الأقصى من الحمام")], Object.entries(p.perColumn).map(([id, n]) => [id, `${n} kN`]), v("LOAD ON THE COLUMNS (IN THEIR DESIGN)", "الحمل على الأعمدة (داخل في تصميمها)"));
  wrapNotes(pen, x, y - 8, w, [
    v(`ASSUMED: the drawing gives no depth. Water ${m2(p.depth)} m, freeboard ${SITE.freeboard} mm. Another depth is another design.`, `مفترض: الرسم لا يذكر العمق. المياه ${m2(p.depth)} م وفوقها ${SITE.freeboard} مم. أي عمق آخر يحتاج تصميمًا جديدًا.`),
    v("The pool stands on its own beams over the roof slab, on the building's columns; the slab under it carries none of it. Its rim is therefore above the architect's deck: to be agreed with the architect, or the depth reduced.", "الحمام محمول على كمراته الخاصة فوق بلاطة السطح وعلى أعمدة المبنى، ولا تحمل البلاطة منه شيئًا. لذلك تعلو حافته عن الأرضية الخشبية في رسم المعماري: يُتفق عليه معه، أو يُقلل العمق."),
    v("Columns that hold a beam end rise to the underside of the pool's base, with their own bars and ties (detail on this sheet).", "الأعمدة التي ترتكز عليها كمرات الحمام ترتفع حتى أسفل قاعدته بأسياخها وكاناتها نفسها (التفصيلة في هذه اللوحة)."),
    v("Water-tight concrete, water bars at the joints, a water test before the finishes. Pumps and the water's treatment are by others.", "خرسانة مانعة للمياه، وشرائط منع تسرب عند الفواصل، واختبار مياه قبل التشطيب. المضخات والمعالجة على جهة أخرى."),
  ], 3.3);
  return { no, title: v("ROOF SWIMMING POOL", "حمام السباحة على السطح"), scale: sc, items: pen.items, concrete: pen.concrete };
}

/** the pool's own sheet, for a building with no other works round it (P-315) */
export function poolAloneSheet(meta: SheetMeta, layout: Layout, pool: PoolInput, design: SiteDesign, no: string, stubs: PoolStub[] = []): DrawingSheet {
  return markWeak(poolSheet(meta, poolSite(pool), layout, { ...design, sheets: { pool: no } }, no, stubs), weakOn(design).pool);
}

/** what of each sheet's elements does not carry its loads */
const weakOn = (d: SiteDesign) => ({
  walls: d.walls.filter((w) => !w.ok).map((w) => v(w.mark, w.mark)),
  ramp: d.ramp && !d.ramp.ok ? [v("RAMP", "المنحدر")] : [],
  bridges: d.bridges.flatMap((b) => [...(b.ok ? [] : [v(b.mark, b.mark)]), ...(b.beam && !b.beam.ok ? [v(b.beam.mark, b.beam.mark)] : [])]),
  pool: d.pool && !d.pool.ok ? [v("POOL", "حمام السباحة"), ...d.pool.beams.filter((b) => !b.ok).map((b) => v(b.mark, b.mark))] : [],
});

/** the sheets of the site works, numbered on from `next` */
export function siteSheets(meta: SheetMeta, layout: Layout, site: SiteInputs, design: SiteDesign, raftH: number, inputs: DesignInputs, first: number, stubs: PoolStub[] = []): DrawingSheet[] {
  const make: ["walls" | "ramp" | "bridges" | "pool", (d: SiteDesign, no: string) => DrawingSheet][] = [["walls", (d, no) => wallSheet(meta, site, d, raftH, inputs, no)]];
  if (design.ramp) make.push(["ramp", (d, no) => rampSheet(meta, site, d, raftH, no)]);
  if (design.bridges.length) make.push(["bridges", (d, no) => bridgeSheet(meta, site, layout, d, no)]);
  if (design.pool) make.push(["pool", (d, no) => poolSheet(meta, site, layout, d, no, stubs)]);
  const no = (i: number) => `S-${String(first + i).padStart(2, "0")}`, d: SiteDesign = { ...design, sheets: Object.fromEntries(make.map(([key], i) => [key, no(i + 1)])) };
  return [sitePlan(meta, layout, site, d, no(0)), ...make.map(([key, f], i) => markWeak(f(d, no(i + 1)), weakOn(design)[key]))];
}
