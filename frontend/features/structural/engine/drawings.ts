// The final structural drawing set, Egyptian office style: A1 sheets with a
// frame and title block — axes & columns (+ column schedule by floors),
// foundations (+ footing schedule), slab reinforcement, beam details
// (+ beam schedule), general notes. Everything is built in paper millimetres
// once, then rendered to SVG (preview / PDF) and DXF (AutoCAD).
import { arAxis } from "./axisNames";
import { beamName, columnName } from "./elementNames";
import { poolAloneSheet, siteSheets } from "./siteSheets";
import { LEAST_BLOCKS, SOLID_FROM_AXIS, blocksFrom, solidFrom, type Side } from "./hourdi";
import { checkStatus, type CheckStatus, noteChecks } from "./checkStatus";
import { designChecks } from "./quality/designChecks";
import type { DesignInputs, DesignResult, Layout, Pt, SlabDesign, Wall } from "./types";
import { columnOrientation, columnRect } from "./orientation";
import { HANGER, stirrupWords } from "./punchingStirrups";
import { builtTransfers, transferAnchor } from "./transferBeams";
import { capsAsFootings, designPiles, type PileFoundation } from "./piles";
import { columnLevels, sectionInStorey, floorRange, type ColumnTypeLevels } from "./levels";
import { designFootings, designRaft, onGround, PC_PROJECTION, PC_THICKNESS, plainUnder, type FootingDesign, type RaftDesign } from "./footings";
import { beamSchedule } from "./schedules";
import { verificationSummary } from "./codes";
import { checkDesignInputs } from "./codes/basis";
import { BEAM_COVER, TIE_BEAM, TIE_DIA, stairLiveMin, codeNames, family, tieSpacingRule, lapDiameters as codeLap, topLapDiameters, withCode } from "./codes/active";
import { designTieBeams, type TieBeamDesign } from "./tieBeams";
import { pointInPolygon } from "./polygon";
import { boxOpening } from "./planFit";
import { BEAM_HANGERS, sideBarsOf } from "./beamDetailing";
import { TRIMMER_PAST, edgeTops, flatStrips, openingTrimmers } from "./slabDetailing";
import { CRACK_LIMIT } from "./crackWidth";
import { barsAcross, FOOTING_COVER, starterBars } from "./foundationDetailing";
import { mixedCodeLines } from "./codes/methods";
import { TEMPORARY_SOIL } from "./footingQuake";
import { FOOT_ON } from "./stairSupports";
import { groundRise } from "./stairs";
import { crossTieAt, tieZones, extraBars } from "./columnDetailing";
import { storeyHeights as storeyHeightsOf } from "./storeys";
import { undesigned } from "./slopedBeams";
import { endSupports } from "./clearSpan";
import { beamsOverSupports, endTop, slabPairTop } from "./supportTops";
import { wallDetailSheets } from "./wallSheets";
import { barSchedule, type BbsRow } from "./bbs";
import { EM_PER_CAP, estimateWidth } from "./cadArabic";
import { END_ZONE, middleStirrups, stirrupsShown } from "./stirrupZones";
import { BAR_MARK_HEAD, BAR_TAG_NOTE, barMarks, barTag, floorBarMarks, floorBarTag, floorPrefix, onFloor, withBarSchedule, withMarks } from "./barMarks";
import { buildingQuantities, type BuildingQuantities } from "./quantities";
import { siteDatum, slabLevels, storeyHeights } from "./storeys";
import { columnPlans, columnsStanding, realFloors, storeyRange, type RealFloor } from "./floorSet";
import { parseStirrups } from "./stirrups";
import { beamsOnWalls, beamsThroughShafts, heldCores, type BeamOnWall } from "./coreSupport";
export { arAxis };

export type Layer =
  | "FRAME" | "TITLE" | "GRID" | "DIM" | "COLUMN" | "BEAM" | "SLAB-BOT" | "SLAB-TOP"
  | "FOOTING" | "PC" | "STEEL" | "TABLE" | "TEXT" | "ARCH";

/**
 * A detail drawn on the sheet at a scale of its own (a beam section at 1:20 on a sheet whose plan is 1:100): the
 * scale it is drawn at, and the paper point it is drawn about. On paper it is where it is; in the CAD file, where
 * the sheet is laid out at true size, the detail is drawn about that point at ITS scale, so that it measures true.
 */
export interface DetailScale { ds?: number; dorg?: Pt; /** drawn on paper only: the CAD file has a dimension entity (Dim) in its place */ paper?: boolean }
/**
 * A distance written on a plan, in metres. On paper it is lines and a text; in the CAD file it is a DIMENSION, which
 * measures what it spans: the engineer moves an axis and its figure follows.
 */
export interface Dim {
  /** what it spans: the feet of its two extension lines, mm on paper */
  a: Pt;
  b: Pt;
  /** the y of a level dimension line, the x of an upright one, and how far the extension lines run past it */
  at: number;
  way: "H" | "V";
  past: number;
  /** half a tick */
  tick: number;
  /** the figure: its words, height, place (the middle of its foot) */
  s: string;
  h: number;
  text: Pt;
}
export type Item = DetailScale & (
  | { k: "line"; a: Pt; b: Pt; layer: Layer; dash?: boolean; w?: number }
  | { k: "rect"; x: number; y: number; w: number; h: number; layer: Layer; fill?: boolean; dash?: boolean }
  | { k: "circle"; c: Pt; r: number; layer: Layer; fill?: boolean }
  | { k: "text"; at: Pt; h: number; en: string; ar?: string; layer: Layer; align?: "l" | "c" | "r"; rot?: number; bold?: boolean; arRight?: number; ltr?: boolean }
);

export interface DrawingSheet {
  no: string; // S-01…
  title: { en: string; ar: string };
  /** 1:scale of the plan on this sheet (details note their own scale) */
  scale: number;
  items: Item[];
  /** outlines of the concrete in the details (not drawn): the bars must lie inside */
  concrete?: Pt[][];
  /** its dimensions, for the CAD file */
  dims?: Dim[];
  /** where the items of its status stamp begin (they are its last ones) */
  stampFrom?: number;
}

export interface SheetMeta {
  project: string;
  engineer?: string;
  date: string;
  /** the design the sheets were made from (quality/versions.ts): printed in the title block */
  revision?: string;
}

export const PAPER = { w: 841, h: 594 }; // A1 landscape, mm
const FRAME = { x0: 20, y0: 10, x1: 831, y1: 584 };
const TB_W = 120; // title block width
export const AREA = { x0: FRAME.x0 + 6, y0: FRAME.y0 + 6, x1: FRAME.x1 - TB_W - 6, y1: FRAME.y1 - 6 };
const SCALES = [50, 75, 100, 125, 150, 200, 250, 300, 400, 500];

/** ECP 203 development / lap length in bar diameters for deformed bars. */
/** the numbers, in the bar schedule, of the rows of a footing type (a pile cap, the raft) and of a tie beam type */
const footingMarks = (type: string, bar?: (b: string) => boolean) => barMarks((r) => r.element === "footing" && r.mark === type && r.bar !== "starter" && (!bar || bar(r.bar)));
const tieMarks = (type: string) => barMarks((r) => r.element === "tie-beam" && r.mark === type);

export function lapDiameters(inputs: DesignInputs): number {
  return codeLap(inputs.fcu, inputs.fy);
}

// ---------------------------------------------------------------- helpers

/** Axis letters used on Egyptian drawings for the lettered direction. */

/**
 * Engineering codes in Arabic, as Egyptian offices write them: C3 → ع3
 * (عمود), B2 → ك2 (كمرة), F1 → ق1 (قاعدة), S4 → ب4 (بلاطة); "/m'" → "/م";
 * "(2 layers)" → "(صفين)"; L= → ط= (طول); t= → ت= (تخانة). Digits become
 * Arabic-Indic at render time.
 */
export function arLabel(s: string): string {
  const code: Record<string, string> = { C: "ع", B: "ك", F: "ق", S: "ب", W: "ح" };
  return s
    .replace(/\bCF(\d+)/g, "ق م$1")
    .replace(/\bFW(\d+)/g, "ق ح$1") // the footing under a lift's or a stair's walls
    .replace(/\bTB(\d+)/g, "م$1") // tie beam (ميدة)
    .replace(/ \+ top /g, " + علوي ")
    .replace(/\b([CBFSW])(\d+)a\b/g, (_m, k: string, n: string) => code[k] + n + "أ") // C1a: the heavier columns of type C1
    .replace(/\b([CBFSW])(\d+)/g, (_m, k: string, n: string) => code[k] + n)
    .replace(/\/m''?/g, "/م")
    .replace(/\(2 layers\)/g, "(صفين)")
    .replace(/\((\d+) legs\)/g, "($1 فروع)")
    .replace(/\bL=/g, "ط=")
    .replace(/\bt=/g, "ت=")
    .replace(/ hidden\b/g, " مخفية")
    .replace(/\bstraight\b/g, "عدل")
    .replace(/\bbent\b/g, "مكسح")
    .replace(/\bdistribution\b/g, "توزيع")
    .replace(/ top \/rib\b/g, " علوي /عصب")
    .replace(/\/rib\b/g, "/عصب")
    .replace(/\bCS\b/g, "شريحة عمود")
    .replace(/\bMS\b/g, "شريحة وسط")
    .replace(/\b2-way\b/g, "اتجاهين")
    .replace(/\btop mesh\b/g, "شبكة علوية")
    .replace(/\btop\b/g, "علوي")
    .replace(/\bbot\b/g, "سفلي");
}

export class Pen {
  items: Item[] = [];
  /**
   * The concrete of every detail, as closed outlines (not drawn): every bar
   * drawn on the STEEL layer must lie inside one of them (checked by the tests).
   */
  concrete: Pt[][] = [];
  dims: Dim[] = [];
  /** draws a dimension's lines and figures for the paper, and keeps what the CAD file needs to have it as a DIMENSION */
  dimensions(dims: Dim[], draw: () => void) { const was = this.scope; this.scope = { ...was, paper: true }; draw(); this.scope = was; this.dims.push(...dims); }
  /** the detail being drawn: every item pushed between begin() and end() carries its scale */
  private scope: DetailScale = {};
  begin(scale: number, origin: Pt) { this.scope = { ds: scale, dorg: origin }; }
  end() { this.scope = {}; }
  solid(poly: Pt[]) { this.concrete.push(poly); }
  solidRect(x: number, y: number, w: number, h: number) {
    this.concrete.push([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]);
  }
  line(a: Pt, b: Pt, layer: Layer, dash = false) { this.items.push({ k: "line", a, b, layer, dash, ...this.scope }); }
  rect(x: number, y: number, w: number, h: number, layer: Layer, o: { fill?: boolean; dash?: boolean } = {}) {
    this.items.push({ k: "rect", x, y, w, h, layer, ...o, ...this.scope });
  }
  circle(c: Pt, r: number, layer: Layer, fill = false) { this.items.push({ k: "circle", c, r, layer, fill, ...this.scope }); }
  // arRight: for left-aligned paragraphs, where the Arabic version is right-aligned instead.
  // ltr: an engineering label ("ك٢ (٢٥×٧٠)", "٥Φ١٠/م") read left to right even in Arabic.
  text(at: Pt, h: number, en: string, ar: string | undefined, layer: Layer, o: { align?: "l" | "c" | "r"; rot?: number; bold?: boolean; arRight?: number; ltr?: boolean } = {}) {
    this.items.push({ k: "text", at, h, en, ar, layer, align: o.align ?? "c", rot: o.rot, bold: o.bold, arRight: o.arRight, ltr: o.ltr, ...this.scope });
  }
  /** the numbers of a label's bars in the bar schedule (barMarks.ts), a text of its own after the label just written */
  tag(no: string, ar = no, gap = 4) {
    const of = this.items[this.items.length - 1];
    if (!no || of?.k !== "text") return;
    const w = Math.max(estimateWidth(of.en, of.h / EM_PER_CAP), estimateWidth(of.ar ?? of.en, of.h / EM_PER_CAP));
    const past = (of.align === "l" ? w : w / 2) + gap;
    this.text(of.rot === 90 ? { x: of.at.x, y: of.at.y + past } : { x: of.at.x + past, y: of.at.y }, of.h, no.trim(), ar.trim(), of.layer, { align: "l", ltr: no === ar, rot: of.rot });
  }
  /** An engineering label: Arabic version from arLabel, always left to right. */
  label(at: Pt, h: number, en: string, layer: Layer, o: { align?: "l" | "c" | "r"; rot?: number; bold?: boolean } = {}) {
    this.text(at, h, en, arLabel(en), layer, { ...o, ltr: true });
  }
  /** Table with a header row; returns its height. Cells are {en, ar?}. */
  table(x: number, yTop: number, cols: number[], head: { en: string; ar: string }[], rows: (string | { en: string; ar: string })[][], title?: { en: string; ar: string }) {
    let y = yTop;
    const W = cols.reduce((a, b) => a + b, 0);
    if (title) {
      this.text({ x: x + W / 2, y: y - 5 }, 4, title.en, title.ar, "TABLE", { bold: true });
      y -= 9;
    }
    const rh = 8;
    // string cells are engineering values (left to right, Arabic codes); {en, ar} cells are words
    const all: { en: string; ar: string; ltr?: boolean }[][] = [
      head.map((h) => h),
      ...rows.map((r) => r.map((c) => (typeof c === "string" ? { en: c, ar: arLabel(c), ltr: true } : c))),
    ];
    this.rect(x, y - rh * all.length, W, rh * all.length, "TABLE");
    all.forEach((row, ri) => {
      const ry = y - rh * (ri + 1);
      if (ri > 0) this.line({ x, y: ry + rh }, { x: x + W, y: ry + rh }, "TABLE");
      let cx = x;
      row.forEach((cell, ci) => {
        if (ci > 0 && ri === 0) this.line({ x: cx, y: y }, { x: cx, y: y - rh * all.length }, "TABLE");
        this.text({ x: cx + cols[ci] / 2, y: ry + rh / 2 - 1.2 }, ri === 0 ? 2.9 : 2.8, cell.en, cell.ar, "TABLE", { bold: ri === 0 || ci === 0, ltr: cell.ltr });
        cx += cols[ci];
      });
    });
    return yTop - (y - rh * all.length) + 4;
  }
}

/** a text cut between its words into lines of at most `most` characters */
function wrapWords(s: string, most: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const word of s.split(" ")) {
    if ((cur + " " + word).trim().length > most && cur) {
      out.push(cur);
      cur = word;
    } else cur = (cur + " " + word).trim();
  }
  if (cur) out.push(cur);
  return out;
}

/** Numbered notes wrapped to a width; returns the y under the last line. */
export function wrapNotes(pen: Pen, x: number, yTop: number, w: number, notes: { en: string; ar: string }[], size: number, o: { boldFirst?: boolean; dash?: boolean } = {}): number {
  let y = yTop;
  const perLine = Math.max(30, Math.floor(w / (size * 0.52)));
  notes.forEach((n, i) => {
    const en = wrapWords(`${i + 1}. ${n.en}`, perLine), ar = wrapWords(`${i + 1}${o.dash ? "-" : "."} ${n.ar}`, perLine);
    const lines = Math.max(en.length, ar.length);
    for (let k = 0; k < lines; k++)
      pen.text({ x: x + 1, y: y - k * size * 1.45 }, size, en[k] ?? "", ar[k] ?? "", "TEXT", { align: "l", arRight: x + w - 1, bold: o.boldFirst && i === 0 });
    y -= lines * size * 1.45 + 0.8;
  });
  return y;
}

/** In red over the sheet: the elements on it that do not carry their loads, by name (DL-03). Nothing when all do. */
export function markWeak(sheet: DrawingSheet, names: { en: string; ar: string }[]): DrawingSheet {
  if (!names.length) return sheet;
  const few = names.slice(0, 8), more = names.length - few.length;
  const en = `NOT ADEQUATE, NOT FOR CONSTRUCTION: ${few.map((q) => q.en).join(", ")}${more ? ` + ${more}` : ""}`, ar = `غير كافٍ ولا يصلح للتنفيذ: ${few.map((q) => q.ar).join("، ")}${more ? ` + ${more}` : ""}`;
  return { ...sheet, items: [...sheet.items, { k: "text", at: { x: AREA.x0 + 2, y: AREA.y1 + 1.4 }, h: 3.4, en, ar, layer: "STEEL", align: "l", bold: true }] };
}

export function frame(pen: Pen, meta: SheetMeta, no: string, title: { en: string; ar: string }, scaleNote: string) {
  pen.rect(0, 0, PAPER.w, PAPER.h, "FRAME");
  pen.rect(FRAME.x0, FRAME.y0, FRAME.x1 - FRAME.x0, FRAME.y1 - FRAME.y0, "FRAME");
  const x0 = FRAME.x1 - TB_W, x1 = FRAME.x1, cx = (x0 + x1) / 2;
  pen.line({ x: x0, y: FRAME.y0 }, { x: x0, y: FRAME.y1 }, "FRAME");
  let y = FRAME.y1;
  const row = (h: number, draw: (top: number, bottom: number) => void) => {
    draw(y, y - h);
    y -= h;
    pen.line({ x: x0, y }, { x: x1, y }, "TITLE");
  };
  row(34, (top) => {
    pen.text({ x: cx, y: top - 15 }, 11, "CLINKA", "CLINKA", "TITLE", { bold: true });
    pen.text({ x: cx, y: top - 26 }, 3.2, "Engineering platform — clinkaeng.com", "منصة كلينكا الهندسية — clinkaeng.com", "TITLE");
  });
  row(26, (top) => {
    pen.text({ x: cx, y: top - 7 }, 3, "PROJECT", "المشروع", "TITLE");
    pen.text({ x: cx, y: top - 17 }, 4.5, meta.project, meta.project, "TITLE", { bold: true });
  });
  row(30, (top) => {
    pen.text({ x: cx, y: top - 7 }, 3, "DRAWING", "اللوحة", "TITLE");
    // a title wider than the block takes two or three smaller lines
    const room = TB_W - 8, fit = (h: number, wide: number) => Math.floor(room / (h * wide));
    if (title.en.length <= fit(5, 0.62) && title.ar.length <= fit(5, 0.5)) pen.text({ x: cx, y: top - 18 }, 5, title.en, title.ar, "TITLE", { bold: true });
    else {
      const h = 4, en = wrapWords(title.en, fit(h, 0.62)), ar = wrapWords(title.ar, fit(h, 0.5)), k = Math.max(en.length, ar.length);
      for (let i = 0; i < k; i++) pen.text({ x: cx, y: top - (k > 2 ? 13.5 : 15.5) - i * 6 }, h, en[i] ?? "", ar[i] ?? "", "TITLE", { bold: true });
    }
  });
  const cell2 = (lab: { en: string; ar: string }, val: string) =>
    row(16, (top) => {
      pen.text({ x: cx, y: top - 6 }, 2.8, lab.en, lab.ar, "TITLE");
      pen.text({ x: cx, y: top - 13 }, 4, val, val, "TITLE", { bold: true });
    });
  cell2({ en: "SCALE", ar: "مقياس الرسم" }, scaleNote);
  cell2({ en: "DATE", ar: "التاريخ" }, meta.date);
  // the design every sheet of the set was made from: a sheet of another design is seen at once (P-279)
  if (meta.revision) cell2({ en: "DESIGN REVISION", ar: "نسخة التصميم" }, meta.revision);
  cell2({ en: "SHEET No.", ar: "رقم اللوحة" }, no);
  row(26, (top) => {
    pen.text({ x: cx, y: top - 7 }, 3, "STRUCTURAL ENGINEER", "المهندس الإنشائي", "TITLE");
    pen.text({ x: cx, y: top - 17 }, 4, meta.engineer || "....................", meta.engineer || "....................", "TITLE");
  });
  row(30, (top) => {
    pen.text({ x: cx, y: top - 7 }, 3, "SIGNATURE / STAMP", "التوقيع / الختم", "TITLE");
  });
  // disclaimer fills the rest
  const lines = [
    { en: "PRELIMINARY DESIGN GENERATED BY", ar: "تصميم مبدئي تم إعداده بواسطة" },
    { en: "CLINKA STRUCTURAL ASSISTANT.", ar: "المساعد الإنشائي في منصة كلينكا." },
    family !== "ECP" ? { en: `SEISMIC & WIND: EQUIVALENT LATERAL FORCE (${codeNames().loads}).`, ar: `الزلازل والرياح: القوى الجانبية المكافئة (${codeNames().loads}).` } : { en: "SEISMIC & WIND: EQUIVALENT STATIC (ECP 201).", ar: "الزلازل والرياح: قوى استاتيكية مكافئة (ECP 201)." },
    { en: "TO BE REVIEWED AND STAMPED BY A", ar: "يجب مراجعته واعتماده وختمه من" },
    { en: "LICENSED STRUCTURAL ENGINEER BEFORE USE.", ar: "مهندس إنشائي مرخّص قبل التنفيذ." },
  ];
  lines.forEach((l, i) => pen.text({ x: cx, y: y - 10 - i * 6 }, 2.8, l.en, l.ar, "TITLE"));
}

/** what stands out past the outer axes (foundations): `real` mm of the building and `paper` mm of its own dimensions; the axis dimensions go beyond it */
interface Past { real: number; paper: number }

/** Chooses the plan scale and returns a real-mm → paper-mm mapping. */
function planMapping(layout: Layout, area: { x0: number; y0: number; x1: number; y1: number }, past: Past = { real: 0, paper: 0 }) {
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const minX = xs[0], maxX = xs[xs.length - 1], minY = ys[0], maxY = ys[ys.length - 1];
  const W = maxX - minX, H = maxY - minY;
  const aw = area.x1 - area.x0 - 90, ah = area.y1 - area.y0 - 90; // room for bubbles & dims on all four sides
  const scale = SCALES.find((s) => { const more = 2 * (past.real / s + past.paper); return W / s + more <= aw && H / s + more <= ah; }) ?? SCALES[SCALES.length - 1];
  const ox = area.x0 + 45 + (aw - W / scale) / 2;
  const oy = area.y0 + 45 + (ah - H / scale) / 2;
  const P = (p: Pt): Pt => ({ x: ox + (p.x - minX) / scale, y: oy + (p.y - minY) / scale });
  return { P, scale, minX, maxX, minY, maxY, past: past.real / scale + past.paper };
}

function drawGrid(pen: Pen, layout: Layout, m: ReturnType<typeof planMapping>) {
  const xs = layout.grid.x, ys = layout.grid.y;
  const top = m.P({ x: m.minX, y: m.maxY }).y + m.past, bottom = m.P({ x: m.minX, y: m.minY }).y - m.past;
  const left = m.P({ x: m.minX, y: m.minY }).x - m.past, right = m.P({ x: m.maxX, y: m.minY }).x + m.past;
  const ext = 30, r = 4;
  // stagger close bubbles into rows
  const rowsOf = (pos: number[]) => {
    const rows: number[] = [];
    pos.forEach((p, k) => {
      let rr = 0;
      while (pos.some((q, j) => j < k && rows[j] === rr && Math.abs(q - p) < 2.2 * r)) rr++;
      rows.push(rr);
    });
    return rows;
  };
  const px = xs.map((g) => m.P({ x: g.pos, y: m.minY }).x);
  const py = ys.map((g) => m.P({ x: m.minX, y: g.pos }).y);
  const rx = rowsOf(px), ry = rowsOf(py);
  // the axes run past the plan on both sides with a bubble at each end, as the
  // engineers' sheets show them, so a column is read from any side of the sheet
  xs.forEach((g, i) => {
    const x = px[i], t = top + ext + r + rx[i] * 2.4 * r, b = bottom - ext - r - rx[i] * 2.4 * r;
    pen.line({ x, y: b + r }, { x, y: t - r }, "GRID", true);
    for (const by of [t, b]) {
      pen.circle({ x, y: by }, r, "GRID");
      pen.text({ x, y: by - 1.5 }, 4, g.id, arAxis(g.id), "GRID", { bold: true });
    }
  });
  ys.forEach((g, j) => {
    const y = py[j], l = left - ext - r - ry[j] * 2.4 * r, rt = right + ext + r + ry[j] * 2.4 * r;
    pen.line({ x: rt - r, y }, { x: l + r, y }, "GRID", true);
    for (const bx of [l, rt]) {
      pen.circle({ x: bx, y }, r, "GRID");
      pen.text({ x: bx, y: y - 1.5 }, 4, g.id, arAxis(g.id), "GRID", { bold: true });
    }
  });
  // Chain dimensions between axes (m) on all four sides, then the overall
  // dimension. Labels that do not fit between two axes alternate to the other
  // side of the dimension line.
  const DH = 3.2; // dimension text size (mm on paper)
  const fits = (gap: number, s: string) => gap > s.length * DH * 0.58 + 1;
  const tick = (c: Pt) => pen.line({ x: c.x - 1, y: c.y - 1 }, { x: c.x + 1, y: c.y + 1 }, "DIM");
  // along X, below (out = -1) and above (out = +1) the plan
  for (const out of [-1, 1]) {
    const edge = out < 0 ? bottom : top;
    const dy = edge + out * 9, dims: Dim[] = [], foot = edge + out * 2;
    pen.dimensions(dims, () => {
    pen.line({ x: px[0] - 2, y: dy }, { x: px[px.length - 1] + 2, y: dy }, "DIM");
    let flip = false;
    px.forEach((x, i) => {
      pen.line({ x, y: dy + out * 1.5 }, { x, y: edge + out * 2 }, "DIM");
      tick({ x, y: dy });
      if (i === 0) return;
      const s = ((xs[i].pos - xs[i - 1].pos) / 1000).toFixed(2);
      flip = fits(x - px[i - 1], s) ? false : !flip;
      const above = out > 0 ? !flip : flip;
      const text = { x: (px[i - 1] + x) / 2, y: above ? dy + 1 : dy - DH - 1.2 };
      pen.text(text, DH, s, undefined, "DIM");
      dims.push({ a: { x: px[i - 1], y: foot }, b: { x, y: foot }, at: dy, way: "H", past: out * 1.5, tick: 1, s, h: DH, text });
    });
    const dy2 = dy + out * (2 * DH + 6);
    pen.line({ x: px[0], y: dy2 }, { x: px[px.length - 1], y: dy2 }, "DIM");
    tick({ x: px[0], y: dy2 });
    tick({ x: px[px.length - 1], y: dy2 });
    const whole = ((m.maxX - m.minX) / 1000).toFixed(2), text = { x: (px[0] + px[px.length - 1]) / 2, y: dy2 + 1 };
    pen.text(text, DH + 0.6, whole, undefined, "DIM", { bold: true });
    if (px.length > 1) dims.push({ a: { x: px[0], y: dy2 }, b: { x: px[px.length - 1], y: dy2 }, at: dy2, way: "H", past: 0, tick: 1, s: whole, h: DH + 0.6, text });
    });
  }
  // along Y, right (out = +1) and left (out = -1) of the plan
  for (const out of [1, -1]) {
    const edge = out > 0 ? right : left;
    const dx = edge + out * 9, dims: Dim[] = [], foot = edge + out * 2;
    pen.dimensions(dims, () => {
    pen.line({ x: dx, y: py[0] - 2 }, { x: dx, y: py[py.length - 1] + 2 }, "DIM");
    let flip = false;
    py.forEach((y, j) => {
      pen.line({ x: edge + out * 2, y }, { x: dx + out * 1.5, y }, "DIM");
      tick({ x: dx, y });
      if (j === 0) return;
      const s = ((ys[j].pos - ys[j - 1].pos) / 1000).toFixed(2);
      flip = fits(y - py[j - 1], s) ? false : !flip;
      const text = { x: flip ? dx + DH + 1.2 : dx - 1, y: (py[j - 1] + y) / 2 };
      pen.text(text, DH, s, undefined, "DIM", { rot: 90 });
      dims.push({ a: { x: foot, y: py[j - 1] }, b: { x: foot, y }, at: dx, way: "V", past: out * 1.5, tick: 1, s, h: DH, text });
    });
    const dx2 = dx + out * (2 * DH + 6);
    pen.line({ x: dx2, y: py[0] }, { x: dx2, y: py[py.length - 1] }, "DIM");
    tick({ x: dx2, y: py[0] });
    tick({ x: dx2, y: py[py.length - 1] });
    const whole = ((m.maxY - m.minY) / 1000).toFixed(2), text = { x: dx2 - 1, y: (py[0] + py[py.length - 1]) / 2 };
    pen.text(text, DH + 0.6, whole, undefined, "DIM", { rot: 90, bold: true });
    if (py.length > 1) dims.push({ a: { x: dx2, y: py[0] }, b: { x: dx2, y: py[py.length - 1] }, at: dx2, way: "V", past: 0, tick: 1, s: whole, h: DH + 0.6, text });
    });
  }
}
/** A rectangle outlined and hatched with 45° lines, as columns are drawn on Egyptian sheets. */
function hatchRect(pen: Pen, x: number, y: number, w: number, h: number, layer: Layer, gap = 0.9) {
  pen.rect(x, y, w, h, layer);
  for (let k = gap; k < w + h; k += gap) {
    // the line x - y = const across the rectangle, clipped to it
    const x0 = Math.max(0, k - h), y0 = Math.min(h, k), x1 = Math.min(w, k), y1 = Math.max(0, k - w);
    if (x1 - x0 > 0.05) pen.line({ x: x + x0, y: y + y0 }, { x: x + x1, y: y + y1 }, layer);
  }
}

const cm = (mm: number) => { const v = Math.round(mm) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
/**
 * "X 12.5+12.5  Y 30+30": the column's faces from the axis that runs through it each way, cm — along X the face on
 * the side of the first axis then the other, along Y the lower then the upper. null with no axis there.
 */
export function columnOffsets(layout: Layout, c: Layout["columns"][number], r: { minX: number; minY: number; maxX: number; maxY: number }): string | null {
  const ax = layout.grid.x[c.xi]?.pos, ay = layout.grid.y[c.yi]?.pos;
  if (ax === undefined || ay === undefined) return null;
  return `X ${cm(ax - r.minX)}+${cm(r.maxX - ax)}  Y ${cm(ay - r.minY)}+${cm(r.maxY - ay)}`;
}
function drawColumns(pen: Pen, layout: Layout, design: DesignResult, walls: Wall[], m: ReturnType<typeof planMapping>, tags = true, detail = false) {
  const d = new Map(design.columns.map((c) => [c.id, c]));
  for (const c of layout.columns) {
    const cd = d.get(c.id);
    if (!cd) continue;
    const r = columnRect(c, cd.b, cd.t, columnOrientation(c, walls));
    const a = m.P({ x: r.minX, y: r.minY }), b = m.P({ x: r.maxX, y: r.maxY });
    if (c.arch?.round) pen.circle(m.P(c.at), Math.max(0.5, cd.b / 2 / m.scale), "COLUMN", true);
    else if (c.arch?.angle) {
      // a column drawn turned is drawn turned: its outline, and lines across it for the hatch
      const cc = { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 }, hw = (r.maxX - r.minX) / 2, hh = (r.maxY - r.minY) / 2;
      const rad = (c.arch.angle * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);
      const Q = (u: number, v: number) => m.P({ x: cc.x + u * cs - v * sn, y: cc.y + u * sn + v * cs });
      const q = [Q(-hw, -hh), Q(hw, -hh), Q(hw, hh), Q(-hw, hh)];
      q.forEach((p0, k) => pen.line(p0, q[(k + 1) % 4], "COLUMN"));
      for (let k = 1; k < 4; k++) pen.line(Q(-hw + (2 * hw * k) / 4, -hh), Q(-hw + (2 * hw * k) / 4, hh), "COLUMN");
    } else hatchRect(pen, a.x, a.y, Math.max(b.x - a.x, 0.6), Math.max(b.y - a.y, 0.6), "COLUMN");
    if (tags) pen.label({ x: b.x + 1.2, y: b.y + 0.8 }, 3, cd.type, "COLUMN", { align: "l", bold: true });
    // on the setting-out sheet the engineers write each column's size and bars under it
    if (tags && detail) {
      pen.label({ x: b.x + 1.2, y: a.y - 2.2 }, 2, `${cd.b / 10}×${cd.t / 10}`, "COLUMN", { align: "l" });
      pen.label({ x: b.x + 1.2, y: a.y - 4.6 }, 2, cd.bars.label, "COLUMN", { align: "l" });
      // its faces from its two axes (cm): the carpenter sets the column's box out from the axis strings
      const off = columnOffsets(layout, c, r);
      if (off && !c.arch?.round && !c.arch?.angle) pen.text({ x: b.x + 1.2, y: a.y - 6.8 }, 1.7, off, off, "DIM", { align: "l", ltr: true });
    }
  }
  drawShearWalls(pen, design, m, tags);
}

/** Core shear walls: filled bands with their name (ح1 …). */
function drawShearWalls(pen: Pen, design: DesignResult, m: ReturnType<typeof planMapping>, tags = true) {
  for (const w of design.lateral?.walls ?? []) {
    const ht = w.thickness / 2;
    const lo = { x: Math.min(w.a.x, w.b.x) - ht, y: Math.min(w.a.y, w.b.y) - ht };
    const hi = { x: Math.max(w.a.x, w.b.x) + ht, y: Math.max(w.a.y, w.b.y) + ht };
    const a = m.P(lo), b = m.P(hi);
    pen.rect(a.x, a.y, Math.max(b.x - a.x, 0.6), Math.max(b.y - a.y, 0.6), "COLUMN", { fill: true });
    if (tags) {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (w.dir === "X") pen.label({ x: mid.x, y: b.y + 1 }, 2.6, w.id, "COLUMN", { bold: true });
      else pen.label({ x: b.x + 1, y: mid.y }, 2.6, w.id, "COLUMN", { align: "l", bold: true });
    }
  }
}

/** the transfer beams in this slab: they take the place of the floor's own beams on their line */
type Transfers = NonNullable<DesignResult["transfers"]>;
function drawBeams(pen: Pen, layout: Layout, design: DesignResult, m: ReturnType<typeof planMapping>, tags: boolean, transfers: Transfers = []) {
  const d = new Map(design.beams.map((b) => [b.id, b]));
  for (const t of transfers) {
    const hw = t.b0 / 2, X = t.axis === "X", off = X ? { x: 0, y: hw } : { x: hw, y: 0 };
    for (const s of [-1, 1]) pen.line(m.P({ x: t.a.x + s * off.x, y: t.a.y + s * off.y }), m.P({ x: t.b.x + s * off.x, y: t.b.y + s * off.y }), "BEAM");
    const mid = m.P({ x: (t.a.x + t.b.x) / 2 + off.x, y: (t.a.y + t.b.y) / 2 + off.y }), label = `${t.id} (${t.b0 / 10}×${t.h / 10})`;
    if (tags) { if (X) pen.label({ x: mid.x, y: mid.y + 1 }, 2.4, label, "BEAM"); else pen.label({ x: mid.x + 3.2, y: mid.y }, 2.4, label, "BEAM", { rot: 90 }); }
  }
  const under = (bm: Layout["beams"][number]) => transfers.some((t) => {
    if (t.axis !== bm.axis) return false;
    const X = t.axis === "X", v = X ? (bm.a.x + bm.b.x) / 2 : (bm.a.y + bm.b.y) / 2, e = X ? [t.a.x, t.b.x] : [t.a.y, t.b.y];
    return Math.abs(X ? t.a.y - bm.a.y : t.a.x - bm.a.x) < 60 && v > Math.min(...e) && v < Math.max(...e);
  });
  for (const bm of layout.beams) {
    if (under(bm)) continue;
    const bd = d.get(bm.id);
    if (!bd && design.system === "flat") continue; // a flat slab has no beam on its inner lines: none is drawn
    const hw = (bd?.b ?? 250) / 2;
    const off = bm.axis === "X" ? { x: 0, y: hw } : { x: hw, y: 0 };
    const a1 = m.P({ x: bm.a.x - off.x, y: bm.a.y - off.y }), b1 = m.P({ x: bm.b.x - off.x, y: bm.b.y - off.y });
    const a2 = m.P({ x: bm.a.x + off.x, y: bm.a.y + off.y }), b2 = m.P({ x: bm.b.x + off.x, y: bm.b.y + off.y });
    pen.line(a1, b1, "BEAM", !bd?.hidden);
    pen.line(a2, b2, "BEAM", !bd?.hidden);
    if (bd?.hidden) {
      // hidden beam: a solid band in the slab, hatched like the engineers draw it
      const len = Math.hypot(b1.x - a1.x, b1.y - a1.y);
      const step = 2.2;
      for (let s = step / 2; s < len; s += step) {
        const f = s / len;
        const p = { x: a1.x + (b1.x - a1.x) * f, y: a1.y + (b1.y - a1.y) * f };
        const q = { x: a2.x + (b2.x - a2.x) * f, y: a2.y + (b2.y - a2.y) * f };
        const sh = bm.axis === "X" ? { x: 1, y: 0 } : { x: 0, y: 1 };
        pen.line(p, { x: q.x + sh.x, y: q.y + sh.y }, "BEAM");
      }
    }
    if (tags && bd) {
      const mid = { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 };
      const label = `${bd.type} (${bd.b / 10}×${bd.h / 10})${bd.hidden ? " hidden" : ""}`;
      if (bm.axis === "X") pen.label({ x: mid.x, y: mid.y + 1 }, 2.4, label, "BEAM");
      else pen.label({ x: mid.x + 3.2, y: mid.y }, 2.4, label, "BEAM", { rot: 90 });
    }
  }
}

/**
 * Places a plan and its schedule on the sheet: schedule beside the plan, or
 * under it for long buildings — whichever lets the plan be drawn bigger.
 */
function arrange(layout: Layout, tableHeight: number, past?: Past) {
  const side = { ...AREA, x1: AREA.x0 + (AREA.x1 - AREA.x0) * 0.62 };
  const below = { ...AREA, y0: AREA.y0 + tableHeight };
  const ms = planMapping(layout, side, past), mb = planMapping(layout, below, past);
  if (mb.scale < ms.scale) {
    return { planArea: below, m: mb, box: { x: AREA.x0 + 4, yTop: AREA.y0 + tableHeight - 4, w: (AREA.x1 - AREA.x0) * 0.6 } };
  }
  return { planArea: side, m: ms, box: { x: side.x1 + 8, yTop: AREA.y1 - 4, w: AREA.x1 - side.x1 - 8 } };
}

/**
 * The level table of the Egyptian sheets: the top of every slab. Measured from the TOP OF THE FOOTINGS — the only
 * datum the design knows; the architect's ±0.00 and the founding depth of the soil report are not inputs, and the
 * table says so instead of guessing them. Storeys of the same height in a row are written as one line.
 */
export function levelRows(inputs: DesignInputs): { from: number; to: number; h: number; lo: number; hi: number }[] {
  const hs = storeyHeights(inputs), lv = slabLevels(inputs);
  const rows: { from: number; to: number; h: number; lo: number; hi: number }[] = [];
  hs.forEach((h, i) => {
    const last = rows[rows.length - 1];
    if (last && last.h === h) { last.to = i + 1; last.hi = lv[i]; }
    else rows.push({ from: i + 1, to: i + 1, h, lo: lv[i], hi: lv[i] });
  });
  return rows;
}
function levelTable(pen: Pen, x: number, yTop: number, w: number, inputs: DesignInputs, design: DesignResult, floors: RealFloor[]): number {
  const f = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
  const hs = storeyHeights(inputs), n = hs.length;
  // one row for neighbouring slabs of the same plan and the same storey height
  const rows: { from: number; to: number; h: number; lo: number; hi: number; t: string }[] = [];
  for (const fl of floors) {
    const t = [...new Set(fl.design.slabs.map((s) => s.thickness))].sort((a, b) => a - b).map((v) => v / 10).join(" / ") || String(fl.design.slabThickness / 10);
    fl.slabs.forEach((s, i) => {
      const h = s === 0 ? inputs.basement?.height ?? 0 : hs[s - 1], last = rows[rows.length - 1];
      if (i > 0 && last && last.h === h) { last.to = s; last.hi = fl.levels[i]; }
      else rows.push({ from: s, to: s, h, lo: fl.levels[i], hi: fl.levels[i], t });
    });
  }
  const name = (a: number, b: number) => (a === n && a === b ? { en: `${a} — roof`, ar: `${a} — السطح` } : (({ en, ar }) => ({ en: `${a === b ? a : `${a}–${b}`} — over ${en}`, ar: `${a === b ? a : `${a}–${b}`} — سقف ${ar}` }))(storeyRange(a, b, inputs)));
  const h = pen.table(x, yTop, [w * 0.44, w * 0.16, w * 0.24, w * 0.16],
    [{ en: "SLAB", ar: "السقف" }, { en: "STOREY m", ar: "ارتفاع الدور م" }, { en: "TOP OF SLAB m", ar: "منسوب ظهر البلاطة م" }, { en: "t cm", ar: "السُمك سم" }],
    rows.map((r) => [name(r.from, r.to), (r.h / 1000).toFixed(2), r.from === r.to ? f(r.lo) : `${f(r.lo)} … ${f(r.hi)}`, r.t]),
    inputs.basement ? { en: "LEVELS (above the ground floor's slab)", ar: "جدول المناسيب (من ظهر بلاطة الدور الأرضي)" } : inputs.site ? { en: "LEVELS (the street is 0.00)", ar: "جدول المناسيب (الشارع 0.00)" } : { en: "LEVELS (above the top of the footings)", ar: "جدول المناسيب (من ظهر القواعد)" });
  const datum = inputs.basement ? { en: "top of the slab over the basement", ar: "ظهر بلاطة سقف البدروم" } : { en: "top of the reinforced footings", ar: "ظهر القواعد المسلحة" };
  void design;
  if (inputs.site) {
    const low = f(siteDatum(inputs));
    pen.text({ x, y: yTop - h - 1 }, 2.2, `Datum 0.00 = the street, as on the architect's plans; the top of the raft is ${low}. The slabs are below these levels by their thickness; the finishes are over them.`, `المنسوب 0.00 = الشارع كما في لوحات المعماري، وظهر اللبشة عند ${low}. البلاطات أسفل هذه المناسيب بسُمكها، والتشطيب فوقها.`, "TEXT", { align: "l", arRight: x + w });
    return h + 8;
  }
  pen.text({ x, y: yTop - h - 1 }, 2.2,
    `Datum 0.00 = ${datum.en}. The slabs are below these levels by their thickness. The architect's ±0.00 and the founding depth (soil report) are not known to this design: the engineer ties this table to them.`,
    `المنسوب 0.00 = ${datum.ar}. البلاطات أسفل هذه المناسيب بسُمكها. منسوب ±0.00 المعماري وعمق التأسيس (تقرير التربة) غير معلومين لهذا التصميم: يربط المهندس هذا الجدول بهما.`,
    "TEXT", { align: "l", arRight: x + w });
  return h + 8;
}

// ---------------------------------------------------------------- sheets

function axesColumnsSheet(meta: SheetMeta, layout: Layout, design: DesignResult, walls: Wall[], levels: ColumnTypeLevels[], inputs: DesignInputs): DrawingSheet {
  const pen = new Pen();
  // the notes and the level table are measured first: under a long building they stand beside the schedule, and the
  // strip kept for them is as high as they need (they ran off the sheet's edge)
  const floors = realFloors(layout, design, inputs, levels);
  const notesAndLevels = (on: Pen, nx: number, ny: number, nw: number) => {
    const yl = notesBlock(on, nx, ny, nw, { en: "COLUMN NOTES", ar: "ملاحظات الأعمدة" }, [...columnNotes(inputs), ...(design.transfers ?? []).filter((q) => q.ok && q.below > 0).map((q) => ({ en: `Column ${q.column} is not on this plan: it starts at slab ${q.below} on a transfer beam (${q.b0 / 10}×${q.h / 10} cm, first size), whose final design and details are the engineer's.`, ar: `العمود ${q.column} غير موقّع هنا: يبدأ من ظهر بلاطة الدور ${q.below} على كمرة تحويل (${q.b0 / 10}×${q.h / 10} سم مقاس مبدئي)، ويستكمل المهندس تصميمها وتفاصيلها.` }))]);
    return yl - 4 - levelTable(on, nx, yl - 4, Math.min(nw, 150), inputs, design, floors);
  };
  const wide = AREA.x1 - AREA.x0, sideX = AREA.x0 + 4 + wide * 0.6 + 10, sideW = AREA.x1 - 4 - sideX;
  const { planArea, m, box } = arrange(layout, Math.max((levels.length + 1) * 8 + 30, 10 - notesAndLevels(new Pen(), 0, 0, sideW)));
  const title = { en: "SETTING-OUT OF AXES & COLUMNS", ar: "لوحة المحاور وتوقيع الأعمدة" };
  frame(pen, meta, "S-01", title, `1:${m.scale}`);
  drawGrid(pen, layout, m);
  // (a column on a transfer beam does not stand on the ground: it is not set out here)
  drawColumns(pen, onGround(layout, design).layout, design, walls, m, true, true);
  pen.text({ x: (planArea.x0 + planArea.x1) / 2, y: planArea.y0 + 2 }, 5, `${title.en}  1:${m.scale}`, `${title.ar}  1:${m.scale}`, "TEXT", { bold: true });

  // column schedule by floors
  const ranges = levels[0]?.levels ?? [];
  const x = box.x;
  const W = box.w;
  const first = 14, cnt = 10;
  const per = Math.max(22, (W - first - cnt) / Math.max(1, ranges.length));
  const head = [
    { en: "TYPE", ar: "النوع" },
    { en: "No.", ar: "العدد" },
    ...ranges.map((l) => ({ en: `FLOORS ${floorRange(l)}`, ar: `الأدوار ${floorRange(l)}` })),
  ];
  // rows: one row per type; when a type steps at other floors, show its own ranges in the cell text
  const rows = levels.map((r) => [
    r.type,
    String(r.count),
    ...ranges.map((l0) => {
      const l = r.levels.find((q) => q.fromFloor <= l0.fromFloor && q.toFloor >= l0.fromFloor) ?? r.levels[0];
      return `${l.b / 10}×${l.t / 10}  ${l.bars.label}`;
    }),
  ]);
  let y = box.yTop;
  // no column at all (a plan read without one): no schedule rather than a crash
  // (a type's rows in the bar schedule: its bars and ties storey by storey, and its starter bars in the foundation)
  const colMarks = levels.map((r) => barMarks((q) => (q.element === "column" && q.mark.startsWith(`${r.type} (`)) || (q.element === "footing" && q.bar === "starter" && q.mark === r.type)));
  if (levels.length) y -= pen.table(x, y, ...withMarks([first, cnt, ...ranges.map(() => per)], head, rows, colMarks), { en: "COLUMNS SCHEDULE (cm)", ar: "جدول الأعمدة (سم)" });
  const ties = [...new Set(levels.flatMap((r) => r.levels.map((l) => l.ties)))].join(" / ");
  pen.text({ x, y: y - 2 }, 2.4, `Ties ${ties} — max spacing ${family === "ACI" ? "16Φ (48Φ of the tie, least side)" : "15Φ"}; 2 sets at every slab level`, `الكانات ${ties} — بحد أقصى ${family === "ACI" ? "16Φ (و48 مرة قطر الكانة، وأصغر بعد)" : "15Φ"}، وكانتان عند منسوب كل بلاطة`, "TEXT", { align: "l", arRight: x + W });
  pen.text({ x, y: y - 7 }, 2.4, `Lap length ≥ ${lapDiameters(inputs)}Φ, staggered; floors counted from the lowest level`, `طول الوصلات ≥ ${lapDiameters(inputs)}Φ بالتبادل؛ ترقيم الأدوار من أسفل`, "TEXT", { align: "l", arRight: x + W });
  if (planArea.y0 > AREA.y0) notesAndLevels(pen, sideX, box.yTop, sideW);
  else notesAndLevels(pen, x, y - 12, W);
  return { no: "S-01", title, scale: m.scale, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

function foundationSheet(meta: SheetMeta, layout: Layout, design: DesignResult, walls: Wall[], footings: FootingDesign[], raft: RaftDesign | null, warnings: string[], inputs: DesignInputs, ties: TieBeamDesign[] = [], piles: PileFoundation | null = null): DrawingSheet {
  const pen = new Pen();
  const capOf = new Map((piles?.caps ?? []).map((c) => [c.id, c]));
  const footingTypes = new Set(footings.map((f) => f.type)).size;
  // the tables' own height: the footings', then the tie beams' and their sections (the notes stand beside them)
  const tieTypes = new Set(ties.map((t) => t.type)).size;
  const tables = ((raft ? 6 : footingTypes) + 1) * 8 + 55, tieRoom = !raft && !piles && ties.length ? (tieTypes + 1) * 8 + 17 + 22 + Math.max(...ties.map((t) => t.h)) / 20 : 0;
  // the axis dimensions stand past the outer footings and their own dimensions, not across them (DL-22)
  const gx = layout.grid.x.map((g) => g.pos), gy = layout.grid.y.map((g) => g.pos), pcOut = plainUnder(!!piles).out;
  const ends = raft ? raft.pcOutline.flatMap((s) => [s.a, s.b]) : footings.flatMap((f) => { const hx = (f.orient === "X" ? f.L : f.B) / 2 + pcOut, hy = (f.orient === "X" ? f.B : f.L) / 2 + pcOut; return [{ x: f.at.x - hx, y: f.at.y - hy }, { x: f.at.x + hx, y: f.at.y + hy }]; });
  const past: Past = { real: Math.max(0, ...ends.flatMap((p) => [gx[0] - p.x, p.x - gx[gx.length - 1], gy[0] - p.y, p.y - gy[gy.length - 1]])), paper: raft ? 0 : 5 };
  const { planArea, m, box } = arrange(layout, tieRoom ? (footingTypes + 1) * 8 + 21 + tieRoom : tables, past);
  const title = { en: "FOUNDATION PLAN", ar: "لوحة الأساسات" };
  frame(pen, meta, "S-02", title, `1:${m.scale}`);
  drawGrid(pen, layout, m);
  const x = box.x;
  const W = box.w;
  let y = box.yTop;
  const notes: { en: string; ar: string }[] = [
    { en: `Allowable net soil pressure assumed ${inputs.soilBearing} kN/m² (${(inputs.soilBearing / 100).toFixed(2)} kg/cm²) — confirm by a soil report.`, ar: `جهد التربة الصافي المسموح المفترض ${inputs.soilBearing} كن/م² (${(inputs.soilBearing / 100).toFixed(2)} كجم/سم²) — يؤكَّد بتقرير تربة.` },
    inputs.site ? { en: `Plain concrete ${PC_THICKNESS / 10} cm thick under the raft, to the plot's line.`, ar: `خرسانة عادية سمك ${PC_THICKNESS / 10} سم أسفل اللبشة حتى حد الأرض، ولا تتجاوزه.` } : { en: `Plain concrete ${PC_THICKNESS / 10} cm thick under the foundation, ${PC_PROJECTION / 10} cm projection.`, ar: `خرسانة عادية سمك ${PC_THICKNESS / 10} سم أسفل الأساسات وبروز ${PC_PROJECTION / 10} سم من كل جانب.` },
    { en: "Column starter bars to be anchored in the foundation with standard hooks.", ar: "تُثبَّت قضبان انتظار الأعمدة داخل الأساسات بجنشات قياسية." },
    ...(design.stairs?.length ? [{
      en: `Stair starter bars: under the foot of the ground-floor flight, starter bars of the stair's main steel (${design.stairs[0].main.label}) are left in the tie beam there, projecting ${lapDiameters(inputs)}Φ. Where no tie beam runs under the foot of the stair, the engineer adds one.`,
      ar: `أشاير بادي السلم: تُترك أشاير بتسليح السلم الرئيسي (${arLabel(design.stairs[0].main.label)}) في السمل أسفل بداية قلبة الدور الأرضي، تبرز ${lapDiameters(inputs)} مرة القطر. وحيث لا يوجد سمل تحت بادي السلم يضيفه المهندس.`,
    }] : []),
  ];

  if (raft) {
    // one raft under the whole building
    // the raft follows the building: its edges, and the plain concrete beyond them
    for (const s of raft.pcOutline) pen.line(m.P(s.a), m.P(s.b), "PC", true);
    const own = inputs.site?.outer, edge = own ? own.map((a, i) => ({ a, b: own[(i + 1) % own.length] })) : raft.outline;
    for (const s of edge) pen.line(m.P(s.a), m.P(s.b), "FOOTING");
    const c = m.P({ x: raft.x0, y: raft.y0 }), d = m.P({ x: raft.x1, y: raft.y1 });
    pen.text({ x: (c.x + d.x) / 2, y: c.y + 3 }, 3, `RAFT  t = ${raft.h / 10} cm`, `لبشة مسلحة  سمك ${raft.h / 10} سم`, "FOOTING", { bold: true });
    {
      // the two meshes, each way, as bar symbols with their steel: bottom (blue), top (orange) — see the raft detail sheet
      const w = d.x - c.x, hh = d.y - c.y, cx = (c.x + d.x) / 2, cy = (c.y + d.y) / 2, hk = 1.5;
      const bar = (a: Pt, b: Pt, layer: Layer, lab: string, ar: string, vertical: boolean, up: boolean) => {
        pen.line(a, b, layer);
        const t = (q: Pt): Pt => (vertical ? { x: q.x + (up ? hk : -hk), y: q.y } : { x: q.x, y: q.y + (up ? hk : -hk) });
        pen.line(a, t(a), layer); pen.line(b, t(b), layer);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (vertical) pen.text({ x: mid.x + (up ? 2.6 : -1.2), y: mid.y }, 2.2, lab, ar, layer, { rot: 90, bold: true, ltr: true });
        else pen.text({ x: mid.x, y: mid.y + (up ? 0.9 : -3) }, 2.2, lab, ar, layer, { bold: true, ltr: true });
      };
      const bl = raft.bottom.label, tl = raft.top.label;
      bar({ x: cx - w * 0.3, y: cy - hh * 0.12 }, { x: cx + w * 0.3, y: cy - hh * 0.12 }, "SLAB-BOT", `BOTTOM ${bl}`, `سفلي ${arLabel(bl)}`, false, true);
      bar({ x: cx - w * 0.12, y: cy - hh * 0.3 }, { x: cx - w * 0.12, y: cy + hh * 0.3 }, "SLAB-BOT", `BOTTOM ${bl}`, `سفلي ${arLabel(bl)}`, true, true);
      bar({ x: cx - w * 0.3, y: cy + hh * 0.14 }, { x: cx + w * 0.3, y: cy + hh * 0.14 }, "SLAB-TOP", `TOP ${tl}`, `علوي ${arLabel(tl)}`, false, false);
      bar({ x: cx + w * 0.14, y: cy - hh * 0.3 }, { x: cx + w * 0.14, y: cy + hh * 0.3 }, "SLAB-TOP", `TOP ${tl}`, `علوي ${arLabel(tl)}`, true, false);
    }
    drawColumns(pen, onGround(layout, design).layout, design, walls, m, false);
    // the bars added under the columns: each drawn at its length, with its mark
    const at = new Map(layout.columns.map((k) => [k.id, k.at]));
    // … and under the lifts' and stairs' walls
    drawShearWalls(pen, design, m);
    heldCores(layout).forEach((c, k) => c.legs.forEach((l, i) => at.set(`K${k + 1}-${i + 1}`, { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 })));
    if (raft.core) notes.push({ en: "The raft carries the concrete walls of the lifts and stairs too: their weight, and their pressure along their length. The earthquake's or the wind's moment is taken for the whole building at the raft's edge, not at each wall's foot: the engineer checks it there.", ar: "تحمل اللبشة أيضاً الحوائط الخرسانية للمصاعد والسلالم: وزنها وضغطها على امتداد طولها. وعزم الزلازل أو الرياح محسوب للمبنى كله عند حرف اللبشة، لا عند قدم كل حائط: يراجعه المهندس هناك." });
    for (const e of raft.extra) {
      const q = at.get(e.id);
      if (!q) continue;
      const X = e.dir === "X", p = (v: number) => m.P(X ? { x: q.x + v, y: q.y } : { x: q.x, y: q.y + v }), a = p(-e.back), b = p(e.fore), o = 2.2;
      const A = X ? { x: a.x, y: a.y - o } : { x: a.x - o, y: a.y }, B = X ? { x: b.x, y: b.y - o } : { x: b.x - o, y: b.y };
      pen.line(A, B, "SLAB-BOT");
      if (X) pen.text({ x: B.x - 3, y: B.y - 2.4 }, 1.9, e.mark, e.mark, "SLAB-BOT", { bold: true, ltr: true });
      else pen.text({ x: B.x - 1, y: B.y - 3 }, 1.9, e.mark, e.mark, "SLAB-BOT", { rot: 90, bold: true, ltr: true });
    }
    y -= pen.table(
      x, y,
      [W * 0.4, W * 0.6],
      [{ en: "ITEM", ar: "البند" }, { en: "VALUE", ar: "القيمة" }],
      [
        [{ en: "Thickness", ar: "السمك" }, { en: `${raft.h / 10} cm`, ar: `${raft.h / 10} سم` }],
        [{ en: "Bottom mesh (each way)", ar: "الشبكة السفلية (في الاتجاهين)" }, raft.bottom.label],
        [{ en: "Top mesh (each way)", ar: "الشبكة العلوية (في الاتجاهين)" }, raft.top.label],
        [{ en: "Extra bottom bars under columns", ar: "حديد سفلي إضافي تحت الأعمدة" }, raft.extra.length ? { en: `E1 … E${new Set(raft.extra.map((e) => e.mark)).size}: see the raft details sheet`, ar: `E1 … E${new Set(raft.extra.map((e) => e.mark)).size}: راجع لوحة تفاصيل اللبشة` } : { en: "none needed", ar: "غير مطلوب" }],
        [{ en: "Area (follows the building)", ar: "المساحة (تتبع شكل المبنى)" }, own ? { en: `${Math.round(raft.area)} m², to the plot's line`, ar: `${Math.round(raft.area)} م²، حتى حد الأرض ولا تتجاوزه` } : { en: `${Math.round(raft.area)} m², edge ${(raft.projection / 1000).toFixed(2)} m beyond the column lines`, ar: `${Math.round(raft.area)} م²، ويبرز الحرف عن محاور الأعمدة ${(raft.projection / 1000).toFixed(2)} م` }],
        ...(raft.weight ? [[{ en: "Building's weight on the raft, unfactored", ar: "وزن المبنى على اللبشة (أحمال تشغيلية)" }, `${raft.weight} kN`] as [Note, string]] : []),
        [{ en: "Working soil pressure: average / largest (edge)", ar: "ضغط التربة التشغيلي: المتوسط / الأقصى (عند الحرف)" }, `${Math.round(raft.qAverage)} / ${Math.round(raft.qWork)} kN/m²`],
        ...(raft.qQuake !== undefined ? [[{ en: "Edge pressure with the lateral loads (allowed: static + 1/3)", ar: "ضغط الحرف مع الأحمال الأفقية (المسموح: الدائم + الثلث)" }, `${Math.round(raft.qQuake)} / ${Math.round(TEMPORARY_SOIL * inputs.soilBearing)} kN/m²`] as [Note, string]] : []),
        ...(raft.springs ? [[{ en: "Largest local pressure, raft on soil springs", ar: "أكبر ضغط موضعي (اللبشة على سوست تربة)" }, `${Math.round(raft.springs.qPeak)} kN/m²`] as [Note, string]] : []),
        [{ en: "Resultant of the loads from the raft centre", ar: "بُعد محصلة الأحمال عن مركز اللبشة" }, `ex ${(Math.abs(raft.eccentricity.x) / 1000).toFixed(2)} m, ey ${(Math.abs(raft.eccentricity.y) / 1000).toFixed(2)} m`],
      ],
      { en: "RAFT SCHEDULE", ar: "جدول اللبشة" },
    );
    notes.push({ en: "Isolated footings would overlap under these loads, so a raft is proposed.", ar: "القواعد المنفصلة تتداخل تحت هذه الأحمال، لذلك اقتُرحت لبشة مسلحة." });
    if (raft.qAverage <= inputs.soilBearing && raft.qWork > inputs.soilBearing)
      // the soil carries the building, but not at the heavier edge: the raft is to be centred under the loads
      notes.unshift({ en: `ECCENTRIC: the average soil pressure (${Math.round(raft.qAverage)} kN/m²) is within the allowable ${Math.round(inputs.soilBearing)} kN/m², but the loads' resultant is off the raft's centre and the edge pressure reaches ${Math.round(raft.qWork)} kN/m². ${inputs.site ? "The raft is at the plot's line and cannot go further: lighten the heavier side, improve the soil, or use piles." : "Extend the raft on the heavier side until the resultant is at its centre, or use piles."}`, ar: `لامركزية: متوسط ضغط التربة (${Math.round(raft.qAverage)} كن/م²) في حدود المسموح (${Math.round(inputs.soilBearing)} كن/م²)، لكن محصلة الأحمال بعيدة عن مركز اللبشة فيصل الضغط عند الحرف إلى ${Math.round(raft.qWork)} كن/م². ${inputs.site ? "اللبشة واصلة إلى حد الأرض ولا يمكن مدّها: خفّف الأحمال في الناحية الأثقل، أو حسّن التربة، أو استخدم خوازيق." : "مُدّ اللبشة ناحية الأحمال الأثقل حتى تقع المحصلة في مركزها، أو استخدم خوازيق."}` });
    if (raft.qAverage > inputs.soilBearing) {
      // first of the notes, and across the plan: this raft is not a foundation to build
      notes.unshift({ en: `NOT ADEQUATE: the soil pressure under the raft (${Math.round(raft.qAverage)} kN/m²) exceeds the allowable ${Math.round(inputs.soilBearing)} kN/m². Piles are needed: enter the pile diameter and safe load from the soil report to get the pile layout.`, ar: `غير كافية: ضغط التربة أسفل اللبشة (${Math.round(raft.qAverage)} كن/م²) أكبر من المسموح (${Math.round(inputs.soilBearing)} كن/م²). يلزم خوازيق: أدخل قطر الخازوق وحمله الآمن من تقرير التربة لتحصل على توزيع الخوازيق.` });
      pen.text({ x: (c.x + d.x) / 2, y: c.y + 9 }, 3.4, "RAFT NOT ADEQUATE — PILES NEEDED", "اللبشة غير كافية — يلزم خوازيق", "STEEL", { bold: true });
    }
    if (raft.springs) {
      const lo = Math.round(raft.springs.ks[0]), hi = Math.round(raft.springs.ks[2]);
      notes.push({ en: `The raft is solved on soil springs of ${lo} to ${hi} kN/m³, estimated from the allowable pressure, and designed for the worst. The soil report is to give the real modulus and the settlement, which this design does not calculate.`, ar: `حُلَّت اللبشة على سوست تربة من ${lo} إلى ${hi} كن/م³ مقدّرة من الجهد المسموح، وصُمِّمت على الأسوأ. يُؤخذ المعامل الفعلي والهبوط من تقرير التربة، فهذا التصميم لا يحسب الهبوط.` });
      if (raft.springs.qPeak > inputs.soilBearing && raft.qWork <= inputs.soilBearing) notes.push({ en: `On the stiffest of these soils the pressure reaches ${Math.round(raft.springs.qPeak)} kN/m² locally, above the allowable ${Math.round(inputs.soilBearing)} kN/m², although the average is within it: the soil engineer is to accept it.`, ar: `على أصلب هذه القيم يصل الضغط موضعيًا إلى ${Math.round(raft.springs.qPeak)} كن/م²، أعلى من المسموح ${Math.round(inputs.soilBearing)} كن/م²، مع أن المتوسط في الحدود: يلزم قبول مهندس التربة.` });
    } else notes.push({ en: "The raft could not be solved on soil springs: its steel is by the hand rule and is to be checked by a full analysis.", ar: "تعذّر حل اللبشة على سوست تربة: تسليحها بالقاعدة اليدوية ويلزم مراجعته بتحليل كامل." });
  } else {
    for (const f of footings) {
      const hx = (f.orient === "X" ? f.L : f.B) / 2, hy = (f.orient === "X" ? f.B : f.L) / 2;
      const pc = plainUnder(!!piles).out;
      const a = m.P({ x: f.at.x - hx - pc, y: f.at.y - hy - pc }), b = m.P({ x: f.at.x + hx + pc, y: f.at.y + hy + pc });
      pen.rect(a.x, a.y, b.x - a.x, b.y - a.y, "PC", { dash: true });
      const c = m.P({ x: f.at.x - hx, y: f.at.y - hy }), d = m.P({ x: f.at.x + hx, y: f.at.y + hy });
      pen.rect(c.x, c.y, d.x - c.x, d.y - c.y, "FOOTING");
      pen.label({ x: (c.x + d.x) / 2, y: c.y + 1.2 }, 2.6, f.type, "FOOTING", { bold: true });
      // a pile cap: its piles, to scale
      const cap = capOf.get(f.id);
      if (cap && piles) {
        const r = Math.abs(m.P({ x: piles.diameter / 2, y: 0 }).x - m.P({ x: 0, y: 0 }).x);
        for (const p of cap.piles) pen.circle(m.P({ x: f.at.x + p.dx, y: f.at.y + p.dy }), r, "FOOTING");
      }
      // setting out from the axes, as the engineers dimension every footing: its
      // edges from the column axis both ways (m), under it and beside it
      {
        const ax = m.P({ x: f.at.x, y: f.at.y });
        // beyond the plain concrete's line, under it and beside it — or above it and on the other side where a neighbour stands there
        const DH = 2.5, gap = 1.4, room = gap + DH + 0.8;
        const taken = (x0: number, y0: number, x1: number, y1: number) => footings.some((g) => {
          if (g === f) return false;
          const gX = (g.orient === "X" ? g.L : g.B) / 2, gY = (g.orient === "X" ? g.B : g.L) / 2, p = m.P({ x: g.at.x - gX, y: g.at.y - gY }), q = m.P({ x: g.at.x + gX, y: g.at.y + gY });
          return p.x < x1 && x0 < q.x && p.y < y1 && y0 < q.y;
        });
        const up = taken(c.x, a.y - room, d.x, a.y) && !taken(c.x, b.y, d.x, b.y + room), aside = taken(a.x - room, c.y, a.x, d.y) && !taken(b.x, c.y, b.x + room, d.y);
        const ty = up ? b.y + gap : a.y - gap, tx = aside ? b.x + gap : a.x - gap, sy = up ? ty + 0.5 : ty - DH * 0.72 - 0.5, sx = aside ? tx + DH * 0.72 + 0.5 : tx - 0.5;
        const tickAt = (q: Pt) => pen.line({ x: q.x - 0.5, y: q.y - 0.5 }, { x: q.x + 0.5, y: q.y + 0.5 }, "DIM");
        const w = (hx / 1000).toFixed(2), v = (hy / 1000).toFixed(2), H = { at: ty, way: "H" as const, past: 0, tick: 0.5, s: w, h: DH }, V = { at: tx, way: "V" as const, past: 0, tick: 0.5, s: v, h: DH };
        pen.dimensions([
          { ...H, a: { x: c.x, y: ty }, b: { x: ax.x, y: ty }, text: { x: (c.x + ax.x) / 2, y: sy } }, { ...H, a: { x: ax.x, y: ty }, b: { x: d.x, y: ty }, text: { x: (ax.x + d.x) / 2, y: sy } },
          { ...V, a: { x: tx, y: c.y }, b: { x: tx, y: ax.y }, text: { x: sx, y: (c.y + ax.y) / 2 } }, { ...V, a: { x: tx, y: ax.y }, b: { x: tx, y: d.y }, text: { x: sx, y: (ax.y + d.y) / 2 } },
        ], () => {
        pen.line({ x: c.x, y: ty }, { x: d.x, y: ty }, "DIM");
        for (const xx of [c.x, ax.x, d.x]) tickAt({ x: xx, y: ty });
        pen.text({ x: (c.x + ax.x) / 2, y: sy }, DH, (hx / 1000).toFixed(2), undefined, "DIM");
        pen.text({ x: (ax.x + d.x) / 2, y: sy }, DH, (hx / 1000).toFixed(2), undefined, "DIM");
        pen.line({ x: tx, y: c.y }, { x: tx, y: d.y }, "DIM");
        for (const yy of [c.y, ax.y, d.y]) tickAt({ x: tx, y: yy });
        pen.text({ x: sx, y: (c.y + ax.y) / 2 }, DH, (hy / 1000).toFixed(2), undefined, "DIM", { rot: 90 });
        pen.text({ x: sx, y: (ax.y + d.y) / 2 }, DH, (hy / 1000).toFixed(2), undefined, "DIM", { rot: 90 });
        });
      }
    }
    // tie beams between the footings: two dashed lines and the type
    const gxs = layout.grid.x.map((g) => g.pos), gys = layout.grid.y.map((g) => g.pos);
    // the footing (isolated or combined) under a column position, as a rectangle
    const rectOf = (f: FootingDesign) => {
      const hx = (f.orient === "X" ? f.L : f.B) / 2, hy = (f.orient === "X" ? f.B : f.L) / 2;
      return { x0: f.at.x - hx, x1: f.at.x + hx, y0: f.at.y - hy, y1: f.at.y + hy };
    };
    const under = (p: { x: number; y: number }) =>
      footings.find((g) => (g.parts ?? [{ dx: 0, dy: 0 }]).some((q) => Math.abs(g.at.x + q.dx - p.x) < 1 && Math.abs(g.at.y + q.dy - p.y) < 1));
    // how far a tie beam starting (or ending) at p runs inside its footing: it stops at the edge
    const inside = (p: { x: number; y: number }, axis: "X" | "Y", forward: boolean) => {
      const f = under(p);
      if (!f) return 0;
      const r = rectOf(f);
      return axis === "X" ? (forward ? r.x1 - p.x : p.x - r.x0) : forward ? r.y1 - p.y : p.y - r.y0;
    };
    for (const t of ties) {
      const a0 = t.axis === "X" ? { x: gxs[t.from], y: gys[t.line] } : { x: gxs[t.line], y: gys[t.from] };
      const b0 = t.axis === "X" ? { x: gxs[t.to], y: gys[t.line] } : { x: gxs[t.line], y: gys[t.to] };
      const fa = under(a0);
      if (fa && fa === under(b0)) continue; // both columns on one combined footing
      const ha = inside(a0, t.axis, true), hb = inside(b0, t.axis, false);
      const a = t.axis === "X" ? { x: a0.x + ha, y: a0.y } : { x: a0.x, y: a0.y + ha };
      const b = t.axis === "X" ? { x: b0.x - hb, y: b0.y } : { x: b0.x, y: b0.y - hb };
      if ((t.axis === "X" ? b.x - a.x : b.y - a.y) <= 0) continue; // footings touching: no visible tie
      for (const s of [-1, 1]) {
        const o = (s * t.b) / 2;
        const p = m.P(t.axis === "X" ? { x: a.x, y: a.y + o } : { x: a.x + o, y: a.y });
        const q = m.P(t.axis === "X" ? { x: b.x, y: b.y + o } : { x: b.x + o, y: b.y });
        pen.line(p, q, "BEAM", true);
      }
      const mid = m.P({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      pen.label(t.axis === "X" ? { x: mid.x, y: mid.y + 1.5 } : { x: mid.x - 1.5, y: mid.y }, 2.2, t.type, "BEAM", t.axis === "X" ? {} : { rot: 90 });
    }
    drawColumns(pen, onGround(layout, design).layout, design, walls, m, false);
    const types = [...new Map(footings.map((f) => [f.type, f])).values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }));
    // the schedule the way Egyptian sheets give it: the plain concrete base and the
    // reinforced footing each with length, width and depth, then the bottom mesh
    // along the long and the short side (m, 2 decimals, as on site)
    const mm = (v: number) => (v / 1000).toFixed(2);
    const v2 = (en: string, ar: string) => ({ en, ar });
    if (piles) {
      // pile caps: piles per cap, plan and depth, bottom steel each way; then the pile itself
      const caps = [...new Map(piles.caps.map((c) => [c.type, c])).values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }));
      y -= pen.table(
        x, y,
        ...withMarks([W * 0.1, W * 0.08, W * 0.1, W * 0.1, W * 0.1, W * 0.1, W * 0.21, W * 0.21],
        [v2("CAP", "الهامة"), v2("No.", "العدد"), v2("PILES", "الخوازيق"), v2("L", "الطول"), v2("B", "العرض"), v2("t", "الارتفاع"), v2("BOTTOM // L", "سفلي في الطول"), v2("BOTTOM // B", "سفلي في العرض")],
        caps.map((c) => [c.type, String(piles.caps.filter((g) => g.type === c.type).length), String(c.piles.length), mm(c.L), mm(c.B), mm(c.h), c.bottomX.label, c.bottomY.label]),
        caps.map((c) => footingMarks(c.type))),
        v2("PILE CAPS SCHEDULE (m)", "جدول هامات الخوازيق (م)"),
      );
      y -= 4;
      y -= pen.table(
        x, y,
        [W * 0.4, W * 0.6],
        [v2("PILE", "الخازوق"), v2("VALUE", "القيمة")],
        [
          [v2("Diameter", "القطر"), v2(`${piles.diameter / 10} cm`, `${piles.diameter / 10} سم`)],
          [v2("Safe working load (soil report)", "الحمل الآمن (من تقرير التربة)"), `${Math.round(piles.capacity)} kN`],
          [v2("Number of piles", "عدد الخوازيق"), String(piles.total)],
          [v2("Centre to centre", "المسافة بين المحاور"), v2(`${(piles.spacing / 1000).toFixed(2)} m (3 diameters)`, `${(piles.spacing / 1000).toFixed(2)} م (3 أقطار)`)],
          [v2("Longitudinal bars", "التسليح الطولي"), piles.pileBars],
          [v2("Spiral", "الكانة الحلزونية"), piles.pileSpiral],
          [v2("Length", "الطول"), v2("from the soil report", "حسب تقرير التربة")],
        ],
        v2("PILE DATA", "بيانات الخازوق"),
      );
      notes.splice(0, notes.length,
        v2(`Piles ${piles.diameter / 10} cm, safe working load ${Math.round(piles.capacity)} kN each, as given by the engineer from the soil report. Pile length, type and testing per the soil report.`, `خوازيق قطر ${piles.diameter / 10} سم بحمل آمن ${Math.round(piles.capacity)} كن للخازوق، كما أدخله المهندس من تقرير التربة. طول الخازوق ونوعه واختبارات التحميل حسب تقرير التربة.`),
        v2("Piles are cut 7.5 cm into the cap and their bars anchored in it a full development length.", "يدخل الخازوق 7.5 سم داخل الهامة ويمتد تسليحه داخلها بطول تماسك كامل."),
        v2("Cap bottom mesh both ways with the bars bent up at the edges; side bars Φ12 every 20 cm round the cap; plain concrete 10 cm under the caps.", "شبكة سفلية للهامة في الاتجاهين تُكسَّح أطرافها لأعلى، وحديد جانبي Φ12 كل 20 سم حول الهامة، وخرسانة عادية 10 سم أسفل الهامات."),
        v2("A cap on one pile or two is tied both ways by the tie beams shown.", "الهامة على خازوق واحد أو اثنين تُربط في الاتجاهين بالميدات المبيّنة."),
        v2("Column starter bars to be anchored in the cap with standard hooks.", "تُثبَّت قضبان انتظار الأعمدة داخل الهامات بجنشات قياسية."),
      );
      if (piles.caps.some((c) => c.parts)) notes.push(v2("A cap under several columns has a top mesh as well (see the details sheet).", "الهامة تحت أكثر من عمود لها شبكة علوية أيضاً (انظر لوحة التفاصيل)."));
      // too many piles for caps: say so on the sheet, first
      if (piles.warnings.some((w) => /^pile-(caps-overlap|cap-failed|group-large)/.test(w)))
        notes.unshift(v2(
          "NOT PRACTICAL AS DRAWN: piles of this capacity are too many for caps under the columns. Use a stronger pile (larger diameter / longer), or a piled raft designed by the engineer.",
          "غير عملي كما هو مرسوم: الخوازيق بهذه القدرة كثيرة جداً على هامات تحت الأعمدة. استخدم خازوقاً أقوى (قطر أكبر / أطول)، أو لبشة على خوازيق يصممها المهندس.",
        ));
    } else
    y -= pen.table(
      x, y,
      ...withMarks([W * 0.08, W * 0.07, W * 0.085, W * 0.085, W * 0.08, W * 0.085, W * 0.085, W * 0.08, W * 0.175, W * 0.175],
      [
        v2("TYPE", "نموذج"), v2("No.", "العدد"),
        v2("PC L", "عادية طول"), v2("PC B", "عادية عرض"), v2("PC t", "عادية ارتفاع"),
        v2("RC L", "مسلحة طول"), v2("RC B", "مسلحة عرض"), v2("RC t", "مسلحة ارتفاع"),
        v2("BOTTOM LONG", "سفلي الطويل"), v2("BOTTOM SHORT", "سفلي القصير"),
      ],
      types.map((f) => [
        f.type, String(footings.filter((g) => g.type === f.type).length),
        mm(f.L + 2 * PC_PROJECTION), mm(f.B + 2 * PC_PROJECTION), mm(PC_THICKNESS),
        mm(f.L), mm(f.B), mm(f.h),
        f.top ? `${f.meshL.label} + top ${f.top.label}` : f.meshL.label, f.meshB.label,
      ]),
      types.map((f) => footingMarks(f.type))),
      v2("PLAIN & REINFORCED FOOTINGS SCHEDULE (m)", "جدول القواعد العادية والمسلحة (م)"),
    );
    // the tie beams on the same sheet, as the engineers put them under the footings
    if (ties.length) {
      const tt = [...new Map(ties.map((t) => [t.type, t])).values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }));
      y -= 4;
      y -= pen.table(
        x, y,
        ...withMarks([W * 0.12, W * 0.1, W * 0.18, W * 0.2, W * 0.2, W * 0.2],
        [v2("TYPE", "نموذج"), v2("No.", "العدد"), v2("b×h cm", "القطاع سم"), v2("TOP", "علوي"), v2("BOTTOM", "سفلي"), v2("STIRRUPS", "كانات")],
        tt.map((t) => [t.type, String(ties.filter((u) => u.type === t.type).length), `${t.b / 10}×${t.h / 10}`, t.top.label, t.bottom.label, t.stirrups]),
        tt.map((t) => tieMarks(t.type))),
        v2("TIE BEAMS SCHEDULE", "جدول الميدات"),
      );
      // a section of every tie beam type beside the schedule, 1:20, as the engineers
      // draw them on the foundation sheet: concrete, stirrup, top and bottom bars
      const shown = tt.slice(0, 4), ks = 1 / 20, slot = W / shown.length;
      const tallest = Math.max(...shown.map((t) => t.h * ks));
      const top0 = y - 12;
      shown.forEach((t, i) => {
        const bw = t.b * ks, bh = t.h * ks;
        const sx = x + slot * i + slot / 2 - bw / 2, sy = top0 - bh;
        pen.begin(20, { x: sx, y: sy });
        pen.rect(sx, sy, bw, bh, "BEAM");
        pen.solidRect(sx, sy, bw, bh);
        pen.rect(sx + 1.2, sy + 1.2, bw - 2.4, bh - 2.4, "STEEL");
        const dots = (n: number, yy: number) => {
          for (let k = 0; k < n; k++) pen.circle({ x: sx + 2 + (k * (bw - 4)) / Math.max(1, n - 1), y: yy }, 0.55, "STEEL", true);
        };
        dots(Math.min(t.bottom.count, 6), sy + 2);
        dots(Math.min(t.top.count, 6), sy + bh - 2);
        pen.label({ x: sx + bw / 2, y: sy + bh + 1.2 }, 1.9, t.top.label, "STEEL");
        pen.label({ x: sx + bw / 2, y: sy - 2.8 }, 1.9, t.bottom.label, "STEEL");
        pen.label({ x: sx + bw + 1, y: sy + bh / 2 }, 1.8, t.stirrups, "STEEL", { align: "l" });
        pen.text({ x: sx + bw / 2, y: top0 - tallest - 7 }, 2.2, `SECTION ${t.type} ${t.b / 10}×${t.h / 10}`, `قطاع في الميدة ${arLabel(t.type)} ${t.b / 10}×${t.h / 10}`, "TEXT", { bold: true });
        pen.end();
      });
      y = top0 - tallest - 10;
    }
    const shaken = footings.filter((f) => f.quake);
    if (shaken.length && !piles) {
      const q = Math.round(Math.max(...shaken.map((f) => Math.min(9999, f.quake!.q)))), lim = Math.round(shaken[0].quake!.limit), bad = [...new Set(shaken.filter((f) => !f.quake!.ok).map((f) => f.type))];
      notes.splice(1, 0, {
        en: `Checked with the lateral loads' moment at the columns' feet: soil pressure up to ${q} kN/m², at least half of each footing pressed${bad.length ? ` — NOT ENOUGH under ${bad.join(", ")}` : ""}. Allowed then: ${lim} kN/m² (the static value + 1/3, for a load lasting seconds) — the soil report confirms it. What the tie beams would take of the moment is not counted.`,
        ar: `رُوجعت القواعد تحت عزم الأحمال الأفقية عند أسفل الأعمدة: أقصى ضغط على التربة ${q} كن/م²، ويبقى نصف كل قاعدة على الأقل مضغوطاً${bad.length ? ` — غير كافية أسفل ${bad.join("، ")}` : ""}. المسموح حينها ${lim} كن/م² (المسموح الدائم + الثلث، لحمل يدوم ثواني) — يؤكده تقرير التربة. ولم يُحسب ما تتحمله الميدات من العزم.`,
      });
    }
    if (footings.some((f) => f.parts))
      notes.push({ en: "CF = combined footing under neighbouring columns whose footings would overlap: bottom mesh both ways and a top mesh between the columns.", ar: "ق م = قاعدة مشتركة تحت أعمدة متجاورة كانت قواعدها ستتداخل: شبكة سفلية في الاتجاهين وشبكة علوية بين الأعمدة." });
  }
  pen.text({ x: (planArea.x0 + planArea.x1) / 2, y: planArea.y0 + 2 }, 5, `${title.en}  1:${m.scale}`, `${title.ar}  1:${m.scale}`, "TEXT", { bold: true });
  // under the plan the tables leave the sheet's other side free: the notes go there; beside the plan, under the tables
  const under = planArea.y0 > AREA.y0;
  notesBlock(pen, under ? x + W + 8 : x, under ? box.yTop : y - 2, under ? AREA.x1 - (x + W + 8) - 2 : W, { en: "FOUNDATION NOTES", ar: "ملاحظات الأساسات" }, [...notes, ...foundationNotes(inputs)]);
  return { no: "S-02", title, scale: m.scale, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

function slabSheet(
  meta: SheetMeta, layout: Layout, design: DesignResult, walls: Wall[],
  o: { no?: string; title?: { en: string; ar: string }; extraNote?: { en: string; ar: string }; inputs?: DesignInputs; transfers?: Transfers } = {},
): DrawingSheet {
  const pen = new Pen();
  // beam reinforcement panel on the left (sheet reads right to left), plan beside the title block
  const panelW = (AREA.x1 - AREA.x0) * 0.3;
  const planArea = { ...AREA, x0: AREA.x0 + panelW + 6, y0: AREA.y0 + 10 };
  const m = planMapping(layout, planArea);
  const no = o.no ?? "S-03";
  const title = o.title ?? { en: "TYPICAL FLOOR SLAB REINFORCEMENT", ar: "تسليح بلاطة الدور المتكرر" };
  frame(pen, meta, no, title, `1:${m.scale}`);
  // under the beams: the slab notes and how the bars are laid, as on the engineers' sheets
  const yNotes = beamPanel(pen, design, AREA.x0, AREA.y1 - 2, panelW);
  const ySteps = o.inputs ? notesBlock(pen, AREA.x0, yNotes, panelW, { en: "SLAB NOTES", ar: "ملاحظات البلاطات" }, slabNotes(o.inputs, design)) : yNotes;
  notesBlock(pen, AREA.x0, ySteps, panelW, { en: "HOW THE SLAB BARS ARE LAID", ar: "طريقة رص حديد تسليح البلاطات" }, slabLayingSteps(design));
  pen.line({ x: AREA.x0 + panelW + 3, y: AREA.y0 }, { x: AREA.x0 + panelW + 3, y: AREA.y1 }, "TABLE");
  drawGrid(pen, layout, m);
  drawBeams(pen, layout, design, m, true, o.transfers);
  drawColumns(pen, layout, design, walls, m, true);
  const sd = new Map(design.slabs.map((s) => [s.id, s]));
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  // the openings on the sheet (paper coordinates)
  const openingRects = (layout.openings ?? []).map((o) => {
    const q0 = m.P({ x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 }), q1 = m.P({ x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 });
    return { x0: Math.min(q0.x, q1.x), x1: Math.max(q0.x, q1.x), y0: Math.min(q0.y, q1.y), y1: Math.max(q0.y, q1.y) };
  });
  const meshShown = new Set<string>();
  // each bar's number in the schedule beside its label (DL-12): a bar over a beam belongs to two panels, and the panel's
  // mark alone left two rows to choose from
  let tagged = false;
  const slabTag = (ids: string[], bar: string, also: (r: BbsRow) => boolean = () => true, element: BbsRow["element"] = "slab") => {
    const no = barTag((r) => r.element === element && r.bar === bar && ids.some((id) => r.mark === floorPrefix() + id) && also(r));
    if (no) { tagged = true; pen.tag(no, no, 1); }
  };
  for (const p of layout.slabs) {
    const s = sd.get(p.id);
    if (!s) continue;
    const a = m.P(p.min), b = m.P(p.max);
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    const wx = b.x - a.x, wy = b.y - a.y;
    // a panel the stair takes up is drawn as the stair (below), not as a slab
    const stairCover = Math.max(0, ...(layout.stairs ?? []).map((st) => {
      const w = Math.min(st.max.x, p.max.x) - Math.max(st.min.x, p.min.x), h = Math.min(st.max.y, p.max.y) - Math.max(st.min.y, p.min.y);
      return w > 0 && h > 0 ? (w * h) / ((p.max.x - p.min.x) * (p.max.y - p.min.y)) : 0;
    }));
    if (stairCover > 0.5) continue;
    if (s.kind === "ribbed") {
      drawRibbedPanel(pen, m, p, s, [...(layout.openings ?? []), ...(layout.stairs ?? []).map(boxOpening)], beamHalves(layout, design, p), (bar) => slabTag([p.id], bar, () => true, "rib"));
      continue;
    }
    if (s.notes.includes("wet-lowered") && p.wetPart) {
      pen.text({ x: cx, y: b.y - Math.min(5, wy * 0.25) }, Math.min(2.4, wy / 6), "solid; only the wet room drops 10 cm", "مصمتة؛ تهبط غرفة الحمام أو المطبخ وحدها 10 سم", "TEXT", { bold: true });
    } else if (s.notes.includes("wet-lowered")) {
      // lowered wet-room slab: diagonal hatch like the engineers' sheets
      for (let k = -wy; k < wx; k += 2.5) {
        const x0 = Math.max(0, k), y0 = Math.max(0, -k);
        const len = Math.min(wx - x0, wy - y0);
        if (len > 0.5) pen.line({ x: a.x + x0, y: a.y + y0 }, { x: a.x + x0 + len, y: a.y + y0 + len }, "PC");
      }
      pen.text({ x: cx, y: b.y - Math.min(5, wy * 0.25) }, Math.min(2.4, wy / 6), "solid, lowered 10 cm", "مصمتة منخفضة 10 سم", "TEXT", { bold: true });
    }
    if (s.kind === "flat" && s.strips) {
      // the mesh symbol of the Egyptian sheets: a circle hatched both ways, the top
      // mesh written above it and the bottom mesh below, the thickness in a small
      // circle beside; the extra column-strip steel written under it
      const fs0 = Math.min(2, wy / 9);
      const ex = { x: cx, y: a.y + wy * 0.22 };
      pen.text({ x: ex.x, y: ex.y + fs0 * 0.8 }, fs0, `COLUMN STRIP extra top ${s.strips.csTop.label}`, `شريحة الأعمدة: علوي ${arLabel(s.strips.csTop.label)}`, "SLAB-TOP");
      slabTag([p.id], "strip-top");
      pen.text({ x: ex.x, y: ex.y - fs0 * 1.2 }, fs0, `bottom ${s.strips.csBot.label}`, `سفلي ${arLabel(s.strips.csBot.label)}`, "SLAB-BOT");
      slabTag([p.id], "strip-bottom");
      const fst = flatStrips(p, layout.slabs), mt = (v: number) => (v / 1000).toFixed(2);
      pen.text({ x: ex.x, y: ex.y - fs0 * 2.7 }, fs0 * 0.85, `strip ${mt(fst.width)} m; top L = ${mt(fst.reach.x)} (X), ${mt(fst.reach.y)} (Y) m each side of the axis`, `عرض الشريحة ${mt(fst.width)} م؛ طول العلوي من المحور ${mt(fst.reach.x)} (X) و${mt(fst.reach.y)} (Y) م لكل ناحية`, "TEXT");
      pen.label({ x: a.x + wx * 0.15, y: b.y - Math.min(4, wy * 0.2) }, Math.min(2.4, wy / 7), p.id, "TEXT");
      // the meshes have one symbol for all the panels of one steel: each panel's own numbers stand under its name
      for (const [k, face, bars] of [[1, "top", ["top-x", "top-y"]], [2, "bottom", ["bottom-x", "bottom-y"]]] as const) {
        const mesh = barTag((r) => r.element === "slab" && r.mark === floorPrefix() + p.id && (bars as readonly string[]).includes(r.bar)), h = Math.min(1.8, wy / 9);
        if (!mesh) continue;
        tagged = true;
        pen.text({ x: a.x + wx * 0.3, y: b.y - Math.min(4, wy * 0.2) - k * h * 1.35 }, h, `${face} mesh${mesh}`, `${face === "top" ? "الشبكة العلوية" : "الشبكة السفلية"}${mesh}`, face === "top" ? "SLAB-TOP" : "SLAB-BOT");
      }
      // one symbol per mesh, as the engineers draw it, in a panel clear of openings
      const meshKey = `${s.strips.msTop.label}|${s.strips.msBot.label}|${s.thickness}`;
      const clearPanel = !openingRects.some((r) => r.x1 > a.x && r.x0 < b.x && r.y1 > a.y && r.y0 < b.y);
      if (meshShown.has(meshKey) || !clearPanel) continue;
      meshShown.add(meshKey);
      const R = Math.min(5, wx / 6, wy / 6);
      const mc = { x: cx - R * 0.6, y: cy + wy * 0.08 };
      pen.circle(mc, R, "TEXT");
      for (let k = -R + R / 3; k < R; k += R / 3) {
        const h = Math.sqrt(R * R - k * k);
        pen.line({ x: mc.x + k, y: mc.y - h }, { x: mc.x + k, y: mc.y + h }, "SLAB-BOT");
        pen.line({ x: mc.x - h, y: mc.y + k }, { x: mc.x + h, y: mc.y + k }, "SLAB-TOP");
      }
      const fs = Math.min(2.2, R * 0.45);
      pen.text({ x: mc.x, y: mc.y + R + 1 }, fs, `TOP MESH ${s.strips.msTop.label}`, `الشبكة العلوية ${arLabel(s.strips.msTop.label)}`, "SLAB-TOP", { bold: true });
      pen.text({ x: mc.x, y: mc.y - R - fs - 1 }, fs, `BOTTOM MESH ${s.strips.msBot.label}`, `الشبكة السفلية ${arLabel(s.strips.msBot.label)}`, "SLAB-BOT", { bold: true });
      const tc = { x: mc.x + R + R * 0.7, y: mc.y - R * 0.5 };
      pen.circle(tc, R * 0.45, "TEXT");
      pen.label({ x: tc.x, y: tc.y - R * 0.18 }, R * 0.45, `${s.thickness / 10}`, "TEXT", { bold: true });
      continue;
    }
    const shortIsX = p.max.x - p.min.x <= p.max.y - p.min.y;
    const [lx, ly] = shortIsX ? [s.bottomShort.label, s.bottomLong.label] : [s.bottomLong.label, s.bottomShort.label];
    const hook = Math.min(1.6, wy * 0.1);
    // A panel that is not its rectangle (a sloped edge cuts it, an L): its own outline on paper. The edges that are
    // not sides of the rectangle are drawn, the bar lines run only inside the outline, and the marks stand in it —
    // a bar used to be drawn across the whole rectangle, out past the slab's real edge.
    const pp = p.poly && p.poly.length >= 3 ? p.poly.map((q) => m.P(q)) : null;
    const onBox = (q: Pt) => Math.abs(q.x - a.x) < 0.15 || Math.abs(q.x - b.x) < 0.15 || Math.abs(q.y - a.y) < 0.15 || Math.abs(q.y - b.y) < 0.15;
    const sameSide = (q: Pt, r: Pt) => (Math.abs(q.x - r.x) < 0.15 && (Math.abs(q.x - a.x) < 0.15 || Math.abs(q.x - b.x) < 0.15)) || (Math.abs(q.y - r.y) < 0.15 && (Math.abs(q.y - a.y) < 0.15 || Math.abs(q.y - b.y) < 0.15));
    if (pp) pp.forEach((q, k) => { const r = pp[(k + 1) % pp.length]; if (!(onBox(q) && onBox(r) && sameSide(q, r))) pen.line(q, r, "BEAM"); });
    /** the longest stretch of the line y = v (or x = v) that lies inside the outline */
    const chord = (v: number, alongX: boolean): [number, number] | null => {
      if (!pp) return alongX ? [a.x, b.x] : [a.y, b.y];
      const cuts: number[] = [];
      pp.forEach((q, k) => {
        const r = pp[(k + 1) % pp.length];
        const [q0, q1, r0, r1] = alongX ? [q.y, q.x, r.y, r.x] : [q.x, q.y, r.x, r.y];
        if ((q0 <= v && r0 > v) || (r0 <= v && q0 > v)) cuts.push(q1 + ((v - q0) / (r0 - q0)) * (r1 - q1));
      });
      cuts.sort((x, y) => x - y);
      let best: [number, number] | null = null;
      for (let k = 0; k + 1 < cuts.length; k += 2) if (!best || cuts[k + 1] - cuts[k] > best[1] - best[0]) best = [cuts[k], cuts[k + 1]];
      return best;
    };
    // a bar line never crosses an opening: try other places in the panel
    // (nor the stair that climbs through part of it: its box is as open as a well)
    const wells = (layout.stairs ?? []).map((st) => { const u = m.P(st.min), v = m.P(st.max); return { x0: Math.min(u.x, v.x), x1: Math.max(u.x, v.x), y0: Math.min(u.y, v.y), y1: Math.max(u.y, v.y) }; }).filter((r) => r.x1 > a.x + 0.5 && r.x0 < b.x - 0.5 && r.y1 > a.y + 0.5 && r.y0 < b.y - 0.5);
    const holes = openingRects.filter((r) => r.x1 > a.x && r.x0 < b.x && r.y1 > a.y && r.y0 < b.y);
    const clearX = (y: number) => !holes.some((r) => y > r.y0 - 1 && y < r.y1 + 1);
    const clearY = (x: number) => !holes.some((r) => x > r.x0 - 1 && x < r.x1 + 1);
    // …and, in a panel with an outline of its own, where the outline leaves it a good length (a third of the panel)
    const longX = (y: number) => { const c = chord(y, true); return !!c && c[1] - c[0] >= 0.34 * wx; };
    const longY = (x: number) => { const c = chord(x, false); return !!c && c[1] - c[0] >= 0.34 * wy; };
    /** the bar's line cut at the stairs it meets: the longest stretch left */
    const beside = (c: [number, number], v: number, alongX: boolean): [number, number] =>
      wells.reduce<[number, number]>((q, r) => {
        const [lo, hi, s0, s1] = alongX ? [r.y0, r.y1, r.x0, r.x1] : [r.x0, r.x1, r.y0, r.y1];
        if (v < lo || v > hi || s1 <= q[0] || s0 >= q[1]) return q;
        return s0 - q[0] >= q[1] - s1 ? [q[0], s0] : [s1, q[1]];
      }, c);
    const offStair = (v: number, alongX: boolean) => !wells.some((r) => (alongX ? v > r.y0 - 1 && v < r.y1 + 1 : v > r.x0 - 1 && v < r.x1 + 1));
    const yAt = [-0.12, -0.3, 0.3, -0.4, 0.4, 0, 0.18, -0.2].map((f) => cy + f * wy).filter((y) => clearX(y) && longX(y)), yBar = yAt.find((y) => offStair(y, true)) ?? yAt[0];
    const xAt = [0.15, -0.15, 0.32, -0.32, 0.42, 0, 0.24, -0.24].map((f) => cx + f * wx).filter((x) => clearY(x) && longY(x)), xBar = xAt.find((x) => offStair(x, false)) ?? xAt[0];
    // bottom bar along X
    if (yBar !== undefined) {
      const [c0, c1] = beside(chord(yBar, true)!, yBar, true), in0 = c0 + (c1 - c0) * 0.08, in1 = c1 - (c1 - c0) * 0.08;
      pen.line({ x: in0, y: yBar + hook }, { x: in0, y: yBar }, "SLAB-BOT");
      pen.line({ x: in0, y: yBar }, { x: in1, y: yBar }, "SLAB-BOT");
      pen.line({ x: in1, y: yBar }, { x: in1, y: yBar + hook }, "SLAB-BOT");
      pen.label({ x: (c0 + c1) / 2, y: yBar + 0.8 }, Math.min(2.8, wy / 5), lx, "SLAB-BOT");
      slabTag([p.id], "bottom-x");
    }
    // bottom bar along Y
    const hk = Math.min(1.6, wx * 0.1);
    if (xBar !== undefined) {
      const [c0, c1] = beside(chord(xBar, false)!, xBar, false), in0 = c0 + (c1 - c0) * 0.08, in1 = c1 - (c1 - c0) * 0.08;
      pen.line({ x: xBar - hk, y: in0 }, { x: xBar, y: in0 }, "SLAB-BOT");
      pen.line({ x: xBar, y: in0 }, { x: xBar, y: in1 }, "SLAB-BOT");
      pen.line({ x: xBar, y: in1 }, { x: xBar - hk, y: in1 }, "SLAB-BOT");
      pen.label({ x: xBar - 1, y: (c0 + c1) / 2 + (c1 - c0) * 0.15 }, Math.min(2.8, wx / 5), ly, "SLAB-BOT", { rot: 90 });
      slabTag([p.id], "bottom-y");
    }
    // the slab thickness in a diamond (cm), as Egyptian sheets mark it, with the panel name
    const ds = Math.min(2.4, wx / 8, wy / 8);
    // (inside the panel's own outline: its usual corner may lie beyond a sloped edge)
    const corner = { x: a.x + wx * 0.22, y: b.y - Math.min(4, wy * 0.2) };
    const insidePoly = (q: Pt) => { const c = chord(q.y, true); return !!c && q.x > c[0] + ds * 1.5 && q.x < c[1] - ds * 1.5; };
    const dc = !pp || insidePoly(corner) ? corner : [0.3, 0.15, -0.15, -0.3, 0].map((f) => { const c = chord(cy + f * wy, true); return c ? { x: c[0] + (c[1] - c[0]) * 0.25, y: cy + f * wy } : null; }).find((q): q is Pt => !!q && insidePoly(q)) ?? corner;
    pen.line({ x: dc.x - ds * 1.4, y: dc.y }, { x: dc.x, y: dc.y + ds }, "TEXT");
    pen.line({ x: dc.x, y: dc.y + ds }, { x: dc.x + ds * 1.4, y: dc.y }, "TEXT");
    pen.line({ x: dc.x + ds * 1.4, y: dc.y }, { x: dc.x, y: dc.y - ds }, "TEXT");
    pen.line({ x: dc.x, y: dc.y - ds }, { x: dc.x - ds * 1.4, y: dc.y }, "TEXT");
    pen.label({ x: dc.x, y: dc.y - ds * 0.4 }, ds * 0.9, `${s.thickness / 10}`, "TEXT", { bold: true });
    pen.label({ x: dc.x + ds * 2.6, y: dc.y - ds * 0.4 }, ds * 0.75, p.id, "TEXT");
  }
  // top bars across beams with slab on both sides
  const panelAt = new Map<string, string>();
  for (const s of layout.slabs) for (let i = s.xi; i < s.xi2; i++) for (let j = s.yi; j < s.yi2; j++) if (layout.inside[i]?.[j]) panelAt.set(`${i},${j}`, s.id);
  for (const bm of layout.beams) {
    const k = Math.floor((bm.from + bm.to) / 2);
    const sides = bm.axis === "X"
      ? [panelAt.get(`${k},${bm.line - 1}`), panelAt.get(`${k},${bm.line}`)]
      : [panelAt.get(`${bm.line - 1},${k}`), panelAt.get(`${bm.line},${k}`)];
    if (!sides[0] || !sides[1]) continue;
    const s1 = sd.get(sides[0]), s2 = sd.get(sides[1]);
    if (!s1 || !s2) continue;
    // ribs carry their own bent-up bars; flat slabs use strips
    if (s1.kind !== "solid" || s2.kind !== "solid") continue;
    const { bars: top, reach } = slabPairTop(s1, s2); // L/4 into each slab, as the bar schedule cuts it
    const mid = bm.axis === "X"
      ? { x: (xs[k] + xs[k + 1]) / 2 + (xs[k + 1] - xs[k]) * 0.18, y: bm.a.y }
      : { x: bm.a.x, y: (ys[k] + ys[k + 1]) / 2 + (ys[k + 1] - ys[k]) * 0.18 };
    const p1 = m.P(bm.axis === "X" ? { x: mid.x, y: mid.y - reach } : { x: mid.x - reach, y: mid.y });
    const p2 = m.P(bm.axis === "X" ? { x: mid.x, y: mid.y + reach } : { x: mid.x + reach, y: mid.y });
    // the bar as the engineers draw it: a line across the beam with its ends bent
    // down (the 90° hooks of a top bar), its spacing and its length
    pen.line(p1, p2, "SLAB-TOP");
    const hk = 1.3;
    if (bm.axis === "X") {
      pen.line(p1, { x: p1.x - hk, y: p1.y }, "SLAB-TOP");
      pen.line(p2, { x: p2.x - hk, y: p2.y }, "SLAB-TOP");
    } else {
      pen.line(p1, { x: p1.x, y: p1.y - hk }, "SLAB-TOP");
      pen.line(p2, { x: p2.x, y: p2.y - hk }, "SLAB-TOP");
    }
    const L = ((2 * reach) / 1000).toFixed(2);
    const en = `${top.label} TOP EXTRA L=${L}`, ar = `${arLabel(top.label)} إضافي علوي ل=${L} م`;
    if (bm.axis === "X") pen.text({ x: p2.x + 1, y: (p1.y + p2.y) / 2 }, 2, en, ar, "SLAB-TOP", { rot: 90 });
    else pen.text({ x: (p1.x + p2.x) / 2, y: p1.y + 1 }, 2, en, ar, "SLAB-TOP");
    slabTag([sides[0]], "top-edges", (r) => r.slabTop === sides[1]);
  }
  // ---- top steel along the outer edges (slabDetailing.ts): one bar symbol at each outer side of a solid panel,
  // from the edge into the slab, hooked down into the beam, with its steel and its length
  for (const p of layout.slabs) {
    const s = sd.get(p.id);
    // a panel with an outline of its own takes the same steel along its outer sides (said in the notes)
    if (!s || p.poly) continue;
    const covered = (layout.stairs ?? []).some((st) => st.min.x < p.max.x && st.max.x > p.min.x && st.min.y < p.max.y && st.max.y > p.min.y);
    if (covered) continue;
    for (const e of edgeTops(p, s)) {
      const acrossX = e.side === "left" || e.side === "right";
      // a third of the way along the edge, clear of the bottom bar symbols
      const at = acrossX ? p.min.y + (p.max.y - p.min.y) * 0.68 : p.min.x + (p.max.x - p.min.x) * 0.72;
      const edge = e.side === "left" ? p.min.x : e.side === "right" ? p.max.x : e.side === "bottom" ? p.min.y : p.max.y;
      const sign = e.side === "left" || e.side === "bottom" ? 1 : -1;
      const P0 = m.P(acrossX ? { x: edge, y: at } : { x: at, y: edge });
      const P1 = m.P(acrossX ? { x: edge + sign * e.reach, y: at } : { x: at, y: edge + sign * e.reach });
      pen.line(P0, P1, "SLAB-TOP");
      const hk = 1.1;
      pen.line(P0, acrossX ? { x: P0.x, y: P0.y - hk } : { x: P0.x - hk, y: P0.y }, "SLAB-TOP");
      pen.line(P1, acrossX ? { x: P1.x, y: P1.y - hk } : { x: P1.x - hk, y: P1.y }, "SLAB-TOP");
      const L = (e.reach / 1000).toFixed(2);
      const en = `${e.bars.label} TOP EDGE L=${L}`, ar = `${arLabel(e.bars.label)} علوي حافة ط=${L}`;
      const mid = { x: (P0.x + P1.x) / 2, y: (P0.y + P1.y) / 2 };
      if (acrossX) pen.text({ x: mid.x, y: mid.y + 0.7 }, 1.7, en, ar, "SLAB-TOP", { ltr: true });
      else pen.text({ x: mid.x + 2.2, y: mid.y }, 1.7, en, ar, "SLAB-TOP", { rot: 90, ltr: true });
      slabTag([p.id], "top-outer", (r) => r.slabTop === e.side);
    }
  }
  // the drop panels of a flat slab: their outline under the slab (dashed), their size and what they add to its thickness
  for (const p of design.punching ?? []) {
    if (!p.panel) continue;
    const q = p.panel, a = m.P(q.min), b = m.P(q.max);
    pen.line({ x: a.x, y: a.y }, { x: b.x, y: a.y }, "BEAM", true);
    pen.line({ x: b.x, y: a.y }, { x: b.x, y: b.y }, "BEAM", true);
    pen.line({ x: b.x, y: b.y }, { x: a.x, y: b.y }, "BEAM", true);
    pen.line({ x: a.x, y: b.y }, { x: a.x, y: a.y }, "BEAM", true);
    const size = `${((q.max.x - q.min.x) / 1000).toFixed(2)}×${((q.max.y - q.min.y) / 1000).toFixed(2)}`;
    pen.text({ x: (a.x + b.x) / 2, y: a.y - 2.2 }, 1.6, `DROP ${size} +${q.extra / 10} cm`, `سقوط ${size} +${q.extra / 10} سم`, "BEAM");
    { const no = barTag((r) => r.element === "slab" && r.mark === `${floorPrefix()}DP-${p.id}`); if (no) { tagged = true; pen.tag(no, no, 1); } }
  }
  // the solid part round a column inside a hollow-block panel: its outline (dashed) and its size
  for (const p of design.punching ?? []) {
    if (!p.ribs) continue;
    const q = p.ribs.head, a = m.P({ x: q.x0, y: q.y0 }), b = m.P({ x: q.x1, y: q.y1 });
    for (const [u, v] of [[{ x: a.x, y: a.y }, { x: b.x, y: a.y }], [{ x: b.x, y: a.y }, { x: b.x, y: b.y }], [{ x: b.x, y: b.y }, { x: a.x, y: b.y }], [{ x: a.x, y: b.y }, { x: a.x, y: a.y }]]) pen.line(u, v, "BEAM", true);
    const size = `${((q.x1 - q.x0) / 1000).toFixed(2)}×${((q.y1 - q.y0) / 1000).toFixed(2)}`;
    pen.text({ x: (a.x + b.x) / 2, y: b.y + 1 }, 1.6, `SOLID ROUND ${p.id} ${size}`, `مصمت حول ${p.id.replace(/^C(?=\d)/, "ع")} ${size}`, "BEAM");
    // one bar each way of the top steel over the column, as long as it is, with its number and its length
    for (const way of ["x", "y"] as const) {
      const s = p.ribs.top?.[way];
      if (!s) continue;
      const X = way === "x", off = X ? s.y0 + (s.y1 - s.y0) * 0.2 : s.x0 + (s.x1 - s.x0) * 0.2, u = m.P(X ? { x: s.x0, y: off } : { x: off, y: s.y0 }), v = m.P(X ? { x: s.x1, y: off } : { x: off, y: s.y1 }), L = ((X ? s.x1 - s.x0 : s.y1 - s.y0) / 1000).toFixed(2);
      pen.line(u, v, "SLAB-TOP");
      for (const e of [u, v]) pen.line(e, X ? { x: e.x, y: e.y - 1.2 } : { x: e.x + 1.2, y: e.y }, "SLAB-TOP");
      pen.text(X ? { x: (u.x + v.x) / 2, y: u.y + 0.7 } : { x: u.x - 0.7, y: (u.y + v.y) / 2 }, 1.7, `TOP ${s.bars.label} L=${L}`, `علوي ${arLabel(s.bars.label)} ل=${L}`, "SLAB-TOP", X ? {} : { rot: 90 });
      slabTag([`TH-${p.id}`], `top-${way}`);
    }
  }
  // the stirrups that carry punching at a column: every row of every cage, and what they are
  for (const p of design.punching ?? []) {
    const s = p.stirrups;
    if (!s) continue;
    for (const a of s.arms) {
      const xWay = a.side === "left" || a.side === "right", sign = a.side === "left" || a.side === "down" ? -1 : 1;
      const at = (along: number, off: number) => m.P(xWay ? { x: s.at.x + sign * along, y: s.at.y + off } : { x: s.at.x + off, y: s.at.y + sign * along });
      const c0 = at(a.face, -a.width / 2), c1 = at(a.reach, a.width / 2);
      pen.solidRect(Math.min(c0.x, c1.x), Math.min(c0.y, c1.y), Math.abs(c1.x - c0.x), Math.abs(c1.y - c0.y)); // (the slab the cage is in)
      for (let k = 0; k < a.rows; k++) { const r = a.face + s.s / 2 + k * s.s; pen.line(at(r, -a.width / 2), at(r, a.width / 2), "STEEL"); }
      for (const off of [-a.width / 2, a.width / 2]) pen.line(at(a.face, off), at(a.reach, off), "STEEL");
    }
    const low = Math.max(p.panel ? s.at.y - p.panel.min.y : 0, ...s.arms.map((a) => (a.side === "down" ? a.reach : a.width / 2))), t = m.P({ x: s.at.x, y: s.at.y - low }); // (under the drop's own label)
    pen.text({ x: t.x, y: t.y - 4.8 }, 1.6, `PS-${p.id}: Φ${s.dia}@${s.s} mm`, `كانات اختراق PS-${p.id}: Φ${s.dia} كل ${s.s} مم`, "STEEL");
    { const no = barTag((r) => r.element === "slab" && r.mark === `${floorPrefix()}PS-${p.id}`); if (no) { tagged = true; pen.tag(no, no, 1); } }
  }
  // light wells / shafts: an opening with an X, and trimmer bars ("فواتير") on every
  // side no beam runs along — they carry the slab bars the opening cuts: half the cut
  // steel on each side, at least 2Φ12, running 50 cm past each corner
  const trimmers = openingTrimmers(layout, design.slabs);
  for (const [oi, o] of (layout.openings ?? []).entries()) {
    const x0 = o.at.x - o.w / 2, x1 = o.at.x + o.w / 2, y0 = o.at.y - o.h / 2, y1 = o.at.y + o.h / 2;
    const a = m.P({ x: x0, y: y0 }), b = m.P({ x: x1, y: y1 });
    pen.rect(a.x, a.y, b.x - a.x, b.y - a.y, "TEXT");
    pen.line(a, b, "TEXT", true);
    pen.line({ x: a.x, y: b.y }, { x: b.x, y: a.y }, "TEXT", true);
    // internal dimensions, as the engineers give them for every opening: its size
    // and its edge from the nearest axis on each side (m)
    {
      const DH = 1.8;
      const nearAxis = (v: number, axes: number[]) => axes.reduce((p, q) => (Math.abs(q - v) < Math.abs(p - v) ? q : p), axes[0]);
      const ax = nearAxis(x0, xs), ay = nearAxis(y0, ys);
      // inside the opening: the only place on the plan nothing else is drawn
      const dyL = Math.min(a.y, b.y) + 3;
      const dxL = Math.min(a.x, b.x) + 3;
      const dimH = (u0: number, u1: number, yy: number) => {
        const p0 = m.P({ x: u0, y: y0 }).x, p1 = m.P({ x: u1, y: y0 }).x;
        if (Math.abs(p1 - p0) < 0.5) return;
        pen.line({ x: p0, y: yy }, { x: p1, y: yy }, "DIM");
        for (const px of [p0, p1]) pen.line({ x: px - 0.6, y: yy - 0.6 }, { x: px + 0.6, y: yy + 0.6 }, "DIM");
        pen.text({ x: (p0 + p1) / 2, y: yy + 0.5 }, DH, (Math.abs(u1 - u0) / 1000).toFixed(2), undefined, "DIM");
      };
      const dimV = (u0: number, u1: number, xx: number) => {
        const p0 = m.P({ x: x0, y: u0 }).y, p1 = m.P({ x: x0, y: u1 }).y;
        if (Math.abs(p1 - p0) < 0.5) return;
        pen.line({ x: xx, y: p0 }, { x: xx, y: p1 }, "DIM");
        for (const py of [p0, p1]) pen.line({ x: xx - 0.6, y: py - 0.6 }, { x: xx + 0.6, y: py + 0.6 }, "DIM");
        pen.text({ x: xx - 0.5, y: (p0 + p1) / 2 }, DH, (Math.abs(u1 - u0) / 1000).toFixed(2), undefined, "DIM", { rot: 90 });
      };
      dimH(x0, x1, dyL);
      if (Math.abs(ax - x0) > 300) dimH(Math.min(ax, x0), Math.max(ax, x0), dyL);
      dimV(y0, y1, dxL);
      if (Math.abs(ay - y0) > 300) dimV(Math.min(ay, y0), Math.max(ay, y0), dxL);
    }
    const well = o.kind === "well";
    const eye =(layout.stairs ?? []).some((st) => o.at.x > st.min.x && o.at.x < st.max.x && o.at.y > st.min.y && o.at.y < st.max.y);
    pen.text({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 1.8 }, 2.2, eye ? "STAIR WELL" : well && !o.lift ? "LIGHT WELL" : "LIFT SHAFT", eye ? "فتحة السلم" : well && !o.lift ? "منور" : "بئر مصعد", "TEXT", { bold: true });
    if (eye) continue; // the flights frame the stair eye: no slab is cut there
    // the bars round it, where no beam runs (slabDetailing.ts: what the bar schedule counts)
    for (const s of trimmers.filter((q) => q.opening === oi)) {
      const off = s.at + s.out * 100;
      const p = s.horizontal ? m.P({ x: s.from - TRIMMER_PAST, y: off }) : m.P({ x: off, y: s.from - TRIMMER_PAST });
      const q = s.horizontal ? m.P({ x: s.to + TRIMMER_PAST, y: off }) : m.P({ x: off, y: s.to + TRIMMER_PAST });
      pen.line(p, q, "SLAB-BOT");
      // bars across the opening width are cut by it: the side along X takes the Y bars
      const bars = `${s.count}Φ${s.dia}`;
      const at = s.horizontal ? { x: (p.x + q.x) / 2, y: p.y + s.out * -1.4 } : { x: p.x + s.out * 1.4, y: (p.y + q.y) / 2 };
      pen.text(at, 1.9, `${bars} TRIMMER`, `${bars} فواتير`, "SLAB-BOT", s.horizontal ? {} : { rot: 90 });
      slabTag([`OP${oi + 1}`], "trimmer", (r) => r.dia === s.dia);
    }
  }
  // ---- balconies (cantilever slabs): the outline, the main TOP bars from the tip back into the floor slab by their
  // anchorage, the distribution bars along the beam, the thickness. They are designed (cantilevers.ts) and counted
  // in the bar schedule; a sheet without them left the most dangerous steel of the building undrawn.
  {
    const cd = new Map((design.cantilevers ?? []).map((c) => [c.id, c]));
    const noOf = (id: string, top: boolean) => { const no = barTag((r) => r.element === "cantilever" && r.mark === floorPrefix() + id && (r.bar === "top") === top); if (no) tagged = true; return no; };
    for (const c of layout.cantilevers ?? []) {
      const d = cd.get(c.id);
      const a = m.P(c.min), b = m.P(c.max);
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      if (c.poly && c.line) {
        // along a sloped façade: its own outline, and its bars square to that façade
        c.poly.forEach((p, k) => pen.line(m.P(p), m.P(c.poly![(k + 1) % c.poly!.length]), "BEAM"));
        if (!d) continue;
        const { a: A, b: B } = c.line, L = Math.hypot(B.x - A.x, B.y - A.y) || 1, g = { x: c.poly.reduce((s, q) => s + q.x, 0) / c.poly.length, y: c.poly.reduce((s, q) => s + q.y, 0) / c.poly.length };
        const s = (g.x - A.x) * -(B.y - A.y) + (g.y - A.y) * (B.x - A.x) > 0 ? 1 : -1, n = { x: (-(B.y - A.y) / L) * s, y: ((B.x - A.x) / L) * s }, on = (f: number, out: number) => m.P({ x: A.x + (B.x - A.x) * f + n.x * out, y: A.y + (B.y - A.y) * f + n.y * out });
        let turn = (Math.atan2(n.y, n.x) * 180) / Math.PI; if (turn > 90) turn -= 180; if (turn <= -90) turn += 180;
        let along = (Math.atan2(B.y - A.y, B.x - A.x) * 180) / Math.PI; if (along > 90) along -= 180; if (along <= -90) along += 180;
        const back = Math.min(d.anchorBack, 2500);
        pen.line(on(0.5, c.projection - 80), on(0.5, -back), "SLAB-TOP");
        const len = ((c.projection + d.anchorBack) / 1000).toFixed(2);
        pen.text(on(0.46, -back / 2), 2, `${d.top.label} TOP L=${len}${noOf(c.id, true)}`, `${arLabel(d.top.label)} علوي ط=${len}${noOf(c.id, true)}`, "SLAB-TOP", { bold: true, rot: Math.round(turn), ltr: true });
        pen.line(on(0.1, c.projection * 0.55), on(0.9, c.projection * 0.55), "SLAB-BOT");
        pen.label(on(0.28, c.projection * 0.7), 1.8, d.bottom.label + noOf(c.id, false), "SLAB-BOT", { rot: Math.round(along) });
        pen.text(on(0.8, c.projection * 0.3), 1.9, `${c.id} t=${d.t / 10}${d.ok ? "" : " !"}`, `${c.id} ت=${d.t / 10}${d.ok ? "" : " !"}`, "TEXT", { bold: true, rot: Math.round(along), ltr: true });
        if (d.solidBehind) {
          pen.line(on(0.02, -d.solidBehind), on(0.98, -d.solidBehind), "SLAB-TOP", true);
          pen.text(on(0.75, -d.solidBehind / 2), 1.8, `SOLID ${d.solidBehind / 10} cm`, `مصمت ${d.solidBehind / 10} سم`, "SLAB-TOP", { rot: Math.round(along) });
        }
        continue;
      }
      pen.rect(x0, y0, x1 - x0, y1 - y0, "BEAM");
      if (!d) continue;
      const alongX = c.side === "+X" || c.side === "-X", sign = c.side.startsWith("+") ? 1 : -1;
      // the beam line and the tip, along the direction the balcony projects
      const beamAt = alongX ? (sign > 0 ? c.min.x : c.max.x) : (sign > 0 ? c.min.y : c.max.y);
      const tip = beamAt + sign * c.projection, back = beamAt - sign * d.anchorBack;
      const midAcross = d.anchorAt ?? (alongX ? (c.min.y + c.max.y) / 2 : (c.min.x + c.max.x) / 2);
      const q = (along: number, across: number) => m.P(alongX ? { x: along, y: across } : { x: across, y: along });
      const t0 = q(tip - sign * 50, midAcross), t1 = q(back, midAcross);
      pen.line(t0, t1, "SLAB-TOP");
      // bent down at the tip, hooked at the inner end
      const hk = 1.3;
      pen.line(t0, alongX ? { x: t0.x, y: t0.y - hk } : { x: t0.x - hk, y: t0.y }, "SLAB-TOP");
      pen.line(t1, alongX ? { x: t1.x, y: t1.y - hk } : { x: t1.x - hk, y: t1.y }, "SLAB-TOP");
      const L = ((c.projection + d.anchorBack) / 1000).toFixed(2);
      const lab = `${d.top.label} TOP L=${L}`;
      const lm = { x: (t0.x + t1.x) / 2, y: (t0.y + t1.y) / 2 };
      const labAr = `${arLabel(d.top.label)} علوي ط=${L}`;
      if (alongX) pen.text({ x: lm.x, y: lm.y + 0.8 }, 2, lab, labAr, "SLAB-TOP", { bold: true, ltr: true });
      else pen.text({ x: lm.x + 2.6, y: lm.y }, 2, lab, labAr, "SLAB-TOP", { bold: true, rot: 90, ltr: true });
      pen.tag(noOf(c.id, true), undefined, 1);
      // distribution bars along the beam, at mid-projection
      const dAlong = beamAt + sign * c.projection * 0.55;
      const lo = alongX ? c.min.y : c.min.x, hi = alongX ? c.max.y : c.max.x;
      const d0 = q(dAlong, lo + (hi - lo) * 0.1), d1 = q(dAlong, hi - (hi - lo) * 0.1);
      pen.line(d0, d1, "SLAB-BOT");
      const dm = q(dAlong, lo + (hi - lo) * 0.28);
      if (alongX) pen.label({ x: dm.x + 2.4, y: dm.y }, 1.8, d.bottom.label, "SLAB-BOT", { rot: 90 });
      else pen.label({ x: dm.x, y: dm.y + 0.7 }, 1.8, d.bottom.label, "SLAB-BOT");
      pen.tag(noOf(c.id, false), undefined, 1);
      const tag = q(beamAt + sign * c.projection * 0.25, lo + (hi - lo) * 0.82);
      pen.text(tag, 1.9, `${c.id} t=${d.t / 10}${d.ok ? "" : " !"}`, `${c.id} ت=${d.t / 10}${d.ok ? "" : " !"}`, "TEXT", { bold: true, ltr: true });
      // how far it stands out, for the carpenter
      const [p0, p1] = [q(beamAt, lo + (hi - lo) * 0.94), q(beamAt + sign * c.projection, lo + (hi - lo) * 0.94)];
      pen.line(p0, p1, "DIM");
      pen.text({ x: (p0.x + p1.x) / 2 - (alongX ? 0 : 0.6), y: (p0.y + p1.y) / 2 + (alongX ? 0.6 : 0) }, 1.8, (c.projection / 1000).toFixed(2), undefined, "DIM", { ltr: true, ...(alongX ? {} : { rot: 90 }) });
      if (d.backed === false) pen.text(q(beamAt + sign * c.projection * 0.8, lo + (hi - lo) * 0.5), 1.9, d.twisted ? "NO SLAB BEHIND: BEAM DESIGNED FOR TORSION — CLOSED STIRRUPS" : "NO SLAB BEHIND: BEAM IN TORSION — NOT DESIGNED", d.twisted ? "لا بلاطة خلف الكمرة: الكمرة مصمَّمة على اللَّيّ — كانات مغلقة" : "لا بلاطة خلف الكمرة: الكمرة تحت لَيّ — غير مصمَّم", "SLAB-TOP", { bold: true, rot: alongX ? 90 : 0 });
    }
  }
  // ---- beams off the grid (under sloped walls, or drawn by the engineer): in their place on this sheet too, by
  // their width, dashed, with their name and section; their steel is on the sheet of beams under sloped walls
  for (const sb of design.slopedBeams ?? []) {
    const len = Math.hypot(sb.b.x - sb.a.x, sb.b.y - sb.a.y) || 1;
    const nx = (-(sb.b.y - sb.a.y) / len) * (sb.b0 / 2), ny = ((sb.b.x - sb.a.x) / len) * (sb.b0 / 2);
    pen.line(m.P({ x: sb.a.x + nx, y: sb.a.y + ny }), m.P({ x: sb.b.x + nx, y: sb.b.y + ny }), "BEAM", true);
    pen.line(m.P({ x: sb.a.x - nx, y: sb.a.y - ny }), m.P({ x: sb.b.x - nx, y: sb.b.y - ny }), "BEAM", true);
    const mid = m.P({ x: (sb.a.x + sb.b.x) / 2, y: (sb.a.y + sb.b.y) / 2 });
    let ang = (Math.atan2(sb.b.y - sb.a.y, sb.b.x - sb.a.x) * 180) / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang <= -90) ang += 180;
    const up = { x: -Math.sin((ang * Math.PI) / 180) * 1.6, y: Math.cos((ang * Math.PI) / 180) * 1.6 };
    pen.label({ x: mid.x + up.x, y: mid.y + up.y }, 2.2, `${sb.id} (${sb.b0 / 10}×${sb.h / 10})`, "BEAM", { rot: Math.round(ang), bold: true });
  }
  // ---- the entrances' steps: no slab there
  for (const w of layout.entranceWells ?? []) {
    const q = w.map((p) => m.P(p));
    q.forEach((p, k) => pen.line(p, q[(k + 1) % q.length], "SLAB-BOT", true));
    pen.line(q[0], q[2], "SLAB-BOT", true); pen.line(q[1], q[3], "SLAB-BOT", true);
    pen.text({ x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 + 1.8 }, 2.2, "ENTRANCE STEPS: NO SLAB", "درجات المدخل: لا بلاطة", "TEXT", { bold: true });
  }
  // ---- free edges: a side of a slab with no beam and no wall under it (made by the engineer's cut, or the side of
  // a slab he drew that is on no axis). Marked on the edge itself, with the edge steel to place along it.
  let freeEdges = 0;
  for (const p of layout.slabs) {
    if (!p.poly || !p.edgeFree?.some(Boolean)) continue;
    const pc = { x: p.poly.reduce((s, q) => s + q.x, 0) / p.poly.length, y: p.poly.reduce((s, q) => s + q.y, 0) / p.poly.length };
    p.poly.forEach((qa, k) => {
      if (!p.edgeFree![k]) return;
      const qb = p.poly![(k + 1) % p.poly!.length];
      const A = m.P(qa), B = m.P(qb), C = m.P(pc);
      const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
      // a second line just inside the slab, and short ticks between the two: the edge reads as a band
      let ox = -(B.y - A.y) / len, oy = (B.x - A.x) / len;
      if ((C.x - A.x) * ox + (C.y - A.y) * oy < 0) { ox = -ox; oy = -oy; }
      const off = 0.9;
      pen.line(A, B, "SLAB-TOP");
      pen.line({ x: A.x + ox * off, y: A.y + oy * off }, { x: B.x + ox * off, y: B.y + oy * off }, "SLAB-TOP");
      for (let s = 1.5; s < len; s += 3) { const f = s / len, u = { x: A.x + (B.x - A.x) * f, y: A.y + (B.y - A.y) * f }; pen.line(u, { x: u.x + ox * off, y: u.y + oy * off }, "SLAB-TOP"); }
      let ang = (Math.atan2(B.y - A.y, B.x - A.x) * 180) / Math.PI;
      if (ang > 90) ang -= 180;
      if (ang <= -90) ang += 180;
      const mid = { x: (A.x + B.x) / 2 + ox * 2.6, y: (A.y + B.y) / 2 + oy * 2.6 };
      if (len > 12) pen.text(mid, 1.9, "FREE EDGE", "حافة حرة", "SLAB-TOP", { rot: Math.round(ang), bold: true });
      freeEdges++;
    });
  }
  if (freeEdges) {
    pen.text({ x: planArea.x0 + 2, y: AREA.y0 + 17 }, 2.4,
      `FREE EDGE (${freeEdges}): no beam and no wall under this side of the slab. Along it: U-bars of the slab's main bars (same diameter and spacing), legs 50 cm each face, and 2Φ12 inside the bend, top and bottom. Typical edge detail — the engineer confirms it, or puts a beam under the edge.`,
      `حافة حرة (${freeEdges}): لا كمرة ولا حائط تحت هذا الضلع من البلاطة. يوضع بطولها: كانات على شكل U بقطر وتقسيط التسليح الرئيسي للبلاطة، طول كل فرع 50 سم، و2Φ12 داخل الثنية علوي وسفلي. تفصيلة حافة نمطية — يعتمدها المهندس أو يضع كمرة تحت الحافة.`,
      "TEXT", { align: "l", arRight: AREA.x1 - 2, bold: true });
  }
  // the stair on the plan, as the engineers draw it: its outline, the treads, the
  // walking arrow, the main bottom bars along each flight and the top bars over
  // the supports, with a pointer to the stair detail sheet
  for (const st of layout.stairs ?? []) {
    const sdz = (design.stairs ?? []).find((x) => x.id === st.id);
    const a = m.P(st.min), b = m.P(st.max);
    pen.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y), "TEXT");
    for (const fl of st.flights) {
      const p = m.P(fl.min), q = m.P(fl.max);
      const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y);
      pen.rect(x0, y0, x1 - x0, y1 - y0, "TEXT");
      const g = fl.going / m.scale;
      if (fl.dir === "X") for (let x = x0 + g; x < x1 - 0.2; x += g) pen.line({ x, y: y0 }, { x, y: y1 }, "TEXT");
      else for (let y = y0 + g; y < y1 - 0.2; y += g) pen.line({ x: x0, y }, { x: x1, y }, "TEXT");
      // walking arrow along the middle of the flight
      const mid = fl.dir === "X" ? { a: { x: x0 + 0.5, y: (y0 + y1) / 2 }, b: { x: x1 - 0.5, y: (y0 + y1) / 2 } } : { a: { x: (x0 + x1) / 2, y: y0 + 0.5 }, b: { x: (x0 + x1) / 2, y: y1 - 0.5 } };
      pen.line(mid.a, mid.b, "TEXT");
      if (fl.dir === "X") {
        pen.line(mid.b, { x: mid.b.x - 1.5, y: mid.b.y + 0.8 }, "TEXT");
        pen.line(mid.b, { x: mid.b.x - 1.5, y: mid.b.y - 0.8 }, "TEXT");
      } else {
        pen.line(mid.b, { x: mid.b.x + 0.8, y: mid.b.y - 1.5 }, "TEXT");
        pen.line(mid.b, { x: mid.b.x - 0.8, y: mid.b.y - 1.5 }, "TEXT");
      }
      if (!sdz) continue;
      // main bottom bars: along the flight, past it into the landing, hooked at both ends
      const off = fl.dir === "X" ? y0 + (y1 - y0) * 0.25 : x0 + (x1 - x0) * 0.25;
      const land = fl.width / m.scale;
      const s0 = fl.dir === "X" ? { x: x0 - land * 0.8, y: off } : { x: off, y: y0 - land * 0.8 };
      const s1 = fl.dir === "X" ? { x: x1 + land * 0.8, y: off } : { x: off, y: y1 + land * 0.8 };
      pen.line(s0, s1, "SLAB-BOT");
      const hk = 1.2;
      if (fl.dir === "X") {
        pen.line(s0, { x: s0.x, y: s0.y + hk }, "SLAB-BOT");
        pen.line(s1, { x: s1.x, y: s1.y + hk }, "SLAB-BOT");
        pen.text({ x: (x0 + x1) / 2, y: off - 2.6 }, 1.9, `${sdz.main.label} MAIN BOTTOM`, `${arLabel(sdz.main.label)} سفلي رئيسي`, "SLAB-BOT");
      } else {
        pen.line(s0, { x: s0.x + hk, y: s0.y }, "SLAB-BOT");
        pen.line(s1, { x: s1.x + hk, y: s1.y }, "SLAB-BOT");
        pen.text({ x: off - 1.2, y: (y0 + y1) / 2 }, 1.9, `${sdz.main.label} MAIN BOTTOM`, `${arLabel(sdz.main.label)} سفلي رئيسي`, "SLAB-BOT", { rot: 90 });
      }
      // top bars over the floor-beam end of the flight
      const tl = (fl.width * 0.6) / m.scale;
      const t0 = fl.dir === "X" ? { x: x0 - tl / 2, y: y0 + (y1 - y0) * 0.7 } : { x: x0 + (x1 - x0) * 0.7, y: y0 - tl / 2 };
      const t1 = fl.dir === "X" ? { x: x0 + tl / 2, y: t0.y } : { x: t0.x, y: y0 + tl / 2 };
      pen.line(t0, t1, "SLAB-TOP");
      if (fl.dir === "X") pen.text({ x: x0, y: t0.y + 0.8 }, 1.7, `${sdz.top.label} TOP`, `${arLabel(sdz.top.label)} علوي`, "SLAB-TOP");
      else pen.text({ x: t0.x + 0.8, y: y0 }, 1.7, `${sdz.top.label} TOP`, `${arLabel(sdz.top.label)} علوي`, "SLAB-TOP", { rot: 90 });
    }
    const lab = sdz
      ? { en: `STAIR ${st.id} t=${sdz.t / 10} cm — distribution ${sdz.distribution.label} — see stair sheet`, ar: `سلم ${st.id} سمك ${sdz.t / 10} سم — توزيع ${arLabel(sdz.distribution.label)} — انظر لوحة السلم` }
      : { en: `STAIR ${st.id}`, ar: `سلم ${st.id}` };
    pen.text({ x: (a.x + b.x) / 2, y: Math.max(a.y, b.y) + 1.2 }, 2, lab.en, lab.ar, "TEXT", { bold: true });
  }
  const sys = design.system ?? "solid";
  const t10 = design.slabThickness / 10;
  const rib = design.slabs.find((s) => s.rib)?.rib;
  // ("auto" that came out solid everywhere is no mixed floor)
  const oneKind = !rib && !layout.halls && !layout.slabs.some((p) => p.system === "hourdi" || p.system === "hidden");
  const sysNote =
    sys === "auto"
      ? {
          en: `${oneKind ? "" : "MIXED: "}${oneKind ? "SOLID" : "solid"} ${(design.thinSlabThickness ?? design.slabThickness) / 10} cm on dropped beams${rib ? `, hourdi ${t10} cm` : ""}${layout.halls ? ", beam grid over the hall" : ""}`,
          ar: `${oneKind ? "" : "مختلط: "}مصمت ${(design.thinSlabThickness ?? design.slabThickness) / 10} سم بكمرات ساقطة${rib ? `، وهوردي ${t10} سم بكمرات مدفونة` : ""}${layout.halls ? "، وكمرات متقاطعة في الصالة" : ""}`,
        }
      : sys === "hidden"
        ? { en: `SOLID SLAB t = ${t10} cm WITH HIDDEN BEAMS`, ar: `بلاطات مصمتة سمك ${t10} سم بكمرات مدفونة` }
        : sys === "hourdi" && rib
      ? { en: `HOLLOW-BLOCK RIBBED SLAB t = ${t10} cm (${rib.blockH / 10}+5)`, ar: `بلاطات هوردي سمك ${t10} سم (${rib.blockH / 10}+5)` }
      : sys === "flat"
        ? { en: `FLAT SLAB t = ${t10} cm`, ar: `فلات سلاب سمك ${t10} سم` }
        : { en: `SLAB t = ${t10} cm`, ar: `سمك البلاطة ${t10} سم` };
  pen.text({ x: (planArea.x0 + planArea.x1) / 2, y: AREA.y0 + 10.5 }, 5, `${title.en}  1:${m.scale} — ${sysNote.en}`, `${title.ar}  1:${m.scale} — ${sysNote.ar}`, "TEXT", { bold: true });
  pen.text({ x: planArea.x0 + 2, y: AREA.y0 + 2 }, 2.4, "Blue: bottom bars — orange: top bars over beams and balcony top bars, with their length L (m) — dashed double line off the axes: a beam under a sloped wall or drawn by the engineer", "الأزرق: تسليح سفلي — البرتقالي: تسليح علوي فوق الكمرات وتسليح البلكونات العلوي بطوله ط (م) — الخط المزدوج المتقطع خارج المحاور: كمرة تحت حائط مائل أو مرسومة", "TEXT", { align: "l", arRight: AREA.x1 - 2 });
  if (o.extraNote) pen.text({ x: planArea.x0 + 2, y: AREA.y0 + 5.5 }, 2.4, o.extraNote.en, o.extraNote.ar, "TEXT", { align: "l", arRight: AREA.x1 - 2 });
  if (tagged) pen.text({ x: planArea.x0 + 2, y: AREA.y0 + 2 }, 2.2, BAR_TAG_NOTE.en, BAR_TAG_NOTE.ar, "TEXT", { align: "l" });
  return { no, title, scale: m.scale, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** the marks of a floor's beams in the bar schedule begin with this (bbs.ts) */
export const floorMark = (f: RealFloor) => (f.kind === "ground" ? "BS-" : f.kind === "other" ? `F${(f.other ?? 0) + 1}-` : f.kind === "roof" && f.key === "R" ? "R-" : "");

/** The sheets of one real floor of the building: its slab, then its beams' details, then its beams under sloped walls. */
function floorSheets(meta: SheetMeta, f: RealFloor, design: DesignResult, walls: Wall[], inputs: DesignInputs, next: (made: number) => string, all: RealFloor[], layout: Layout): DrawingSheet[] {
  const out: DrawingSheet[] = [];
  const no = () => next(out.length);
  const own = !!design.roof;
  const mark = f.kind === "roof" && !own ? "" : floorMark(f);
  const name = f.plan ? { en: `${f.title.en} (${f.plan})`, ar: `${f.title.ar} (${f.plan})` } : f.title;
  const typical = f.kind === "typical" && f.slabs.length > 1;
  const title = f.kind === "roof"
    ? { en: "ROOF SLAB REINFORCEMENT", ar: "تسليح بلاطة السطح" }
    : { en: `${typical ? "TYPICAL FLOOR " : ""}SLAB REINFORCEMENT — ${name.en.toUpperCase()}`, ar: `تسليح ${typical ? "البلاطة المتكررة" : "بلاطة"} — ${name.ar}` };
  const used = inputs.roofAccessible !== false, rr = design.roofRoom, cols = rr ? Object.keys(rr.perColumn).join(", ") : "";
  const ended = f.other !== undefined ? design.otherFloors?.[f.other]?.ended ?? [] : [];
  const lv = f.levels.map((v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`).join(", ");
  const en = [`${f.title.en}; top of slab ${lv} m.`], ar = [`${f.title.ar}؛ منسوب ظهر البلاطة ${lv} م.`];
  if (f.kind === "roof") {
    en.push(`Roof: finishes + insulation, live load ${used ? "for a used roof" : "for maintenance only"}; parapet on the edge beams, no partition walls.${rr ? ` Stair room${inputs.roofRoom?.tanks ? ` + ${inputs.roofRoom.tanks} m³ tanks` : ""} over the core on columns ${cols}.` : ""}`);
    ar.push(`السطح: تشطيبات وعزل، وحمل حي ${used ? "لسطح مستخدم" : "للصيانة فقط"}؛ جدار حاجز على الكمرات الطرفية، ولا حوائط داخلية.${rr ? ` غرفة سلم${inputs.roofRoom?.tanks ? ` + خزانات ${inputs.roofRoom.tanks} م³` : ""} فوق بيت السلم على الأعمدة ${cols}.` : ""}`);
  }
  if (f.kind === "other") {
    en.push(`This floor's own plan${f.plan ? ` (${f.plan})` : ""} on the building's columns.${ended.length ? ` Columns that do not reach it: ${ended.join(", ")}.` : ""}`);
    ar.push(`مسقط هذا الدور${f.plan ? ` (${f.plan})` : ""} على أعمدة المبنى نفسها.${ended.length ? ` أعمدة لا تصل إليه: ${ended.map(arLabel).join("، ")}.` : ""}`);
  }
  if (f.kind === "ground") {
    en.push(`The ground floor's slab, over the basement${f.plan ? `, from the ground floor's own plan (${f.plan}) on the building's columns` : ""}.`);
    ar.push(`بلاطة أرضية الدور الأرضي، فوق البدروم${f.plan ? `، من مسقط الدور الأرضي نفسه (${f.plan}) على أعمدة المبنى` : ""}.`);
  }
  const transfers = f.kind === "roof" ? [] : builtTransfers(design).filter((t) => f.slabs.includes(t.below));
  for (const t of transfers) {
    en.push(`${t.id} is a TRANSFER BEAM ${t.b0}×${t.h} mm: column ${t.column} starts on it (${t.P} kN). Bottom ${t.bottom.label}, top ${t.top.label}, stirrups ${t.stirrups}. Its detail is on the transfer beams' sheet; a preliminary design the engineer checks before it is built.`);
    ar.push(`${arLabel(t.id)} كمرة تحويل ${t.b0}×${t.h} مم: يبدأ العمود ${arLabel(t.column)} من فوقها (${t.P} ك.ن). سفلي ${arLabel(t.bottom.label)}، علوي ${arLabel(t.top.label)}، كانات ${arLabel(t.stirrups)}. تفصيلها في لوحة كمرات التحويل؛ تصميم مبدئي يراجعه المهندس قبل التنفيذ.`);
  }
  if (mark) { en.push(`Its marks begin with ${mark} in the bar schedule.`); ar.push(`رموزه في جدول تفريد الحديد تبدأ بـ ${mark}`); }
  out.push(slabSheet(meta, f.layout, f.design, walls, { inputs: { ...inputs, liveLoad: f.live, floorCover: f.finishes }, no: no(), title, extraNote: { en: en.join(" "), ar: ar.join(" ") }, transfers }));
  const types = beamSchedule(f.design);
  for (let i = 0; i * 4 < Math.max(1, types.length); i++) out.push(beamSheet(meta, f.design, inputs, no(), i + 1, types.slice(i * 4, i * 4 + 4), name, f.layout, walls));
  // the transfer beams in this slab, two a sheet
  for (let i = 0; i < transfers.length; i += 2) out.push(transferSheet(meta, layout, design, walls, inputs, no(), transfers.slice(i, i + 2), Math.floor(i / 2) + 1, Math.ceil(transfers.length / 2), name));
  // beams under sloped walls: a key plan and their schedule, 22 a sheet
  const sloped = f.design.slopedBeams ?? [];
  // beams passing over the lifts' and stairs' concrete walls: their top bars there, 22 a sheet
  const over = beamsOnWalls(f.layout, f.design.beams, inputs);
  for (let i = 0; i < over.length; i += 22) out.push(coreBeamSheet(meta, f.layout, design, f.design, walls, no(), over.slice(i, i + 22), Math.floor(i / 22) + 1, Math.ceil(over.length / 22), name));
  // the roof has the same ones as the floor under it when both are built on one plan: once, on that floor's sheet
  if (!all.some((g) => g !== f && f.kind === "roof" && g.design.slopedBeams === f.design.slopedBeams))
    for (let i = 0; i < sloped.length; i += 22) out.push(slopedBeamSheet(meta, f.layout, f.design, walls, no(), sloped.slice(i, i + 22), Math.floor(i / 22) + 1, Math.ceil(sloped.length / 22), name));
  return out;
}

/** The columns of the storeys above, where their sections change or some of them end: the setting-out of those storeys. */
function upperColumnsSheet(meta: SheetMeta, layout: Layout, design: DesignResult, walls: Wall[], plan: ReturnType<typeof columnPlans>[number], below: ReturnType<typeof columnPlans>[number], no: string, inputs: DesignInputs): DrawingSheet {
  const pen = new Pen();
  const r = storeyRange(plan.from, plan.to, inputs);
  const title = { en: `COLUMNS PLAN — ${r.en.toUpperCase()}`, ar: `مسقط الأعمدة — ${r.ar}` };
  const was = new Map(below.columns.map((c) => [c.id, c]));
  const kinds = new Map<string, { c: DesignResult["columns"][number]; count: number; from: string }>();
  for (const c of plan.columns) {
    const w = was.get(c.id);
    const from = w && (w.b !== c.b || w.t !== c.t || w.bars.label !== c.bars.label) ? `${w.b / 10}×${w.t / 10}  ${w.bars.label}` : "";
    const key = `${c.type}|${c.b}|${c.t}|${c.bars.label}|${from}`, k = kinds.get(key);
    if (k) k.count++;
    else kinds.set(key, { c, count: 1, from });
  }
  const { planArea, m, box } = arrange(layout, (kinds.size + 1) * 8 + 24);
  frame(pen, meta, no, title, `1:${m.scale}`);
  drawGrid(pen, layout, m);
  drawColumns(pen, layout, { ...design, columns: plan.columns }, walls, m, true, true);
  // the ones that ended below: their place, crossed out
  const ended = new Set(plan.ended);
  for (const c of layout.columns) {
    if (!ended.has(c.id)) continue;
    const q = m.P(c.at);
    pen.line({ x: q.x - 1.4, y: q.y - 1.4 }, { x: q.x + 1.4, y: q.y + 1.4 }, "PC");
    pen.line({ x: q.x - 1.4, y: q.y + 1.4 }, { x: q.x + 1.4, y: q.y - 1.4 }, "PC");
  }
  pen.text({ x: (planArea.x0 + planArea.x1) / 2, y: planArea.y0 + 2 }, 5, `${title.en}  1:${m.scale}`, `${title.ar}  1:${m.scale}`, "TEXT", { bold: true });
  const W = box.w;
  let y = box.yTop;
  y -= pen.table(box.x, y, [W * 0.12, W * 0.1, W * 0.36, W * 0.42],
    [{ en: "TYPE", ar: "النوع" }, { en: "No.", ar: "العدد" }, { en: "HERE", ar: "هنا" }, { en: "IN THE STOREY BELOW", ar: "في الدور الأسفل" }],
    [...kinds.values()].sort((a, b) => a.c.type.localeCompare(b.c.type, "en", { numeric: true })).map((k) => [k.c.type, String(k.count), `${k.c.b / 10}×${k.c.t / 10}  ${k.c.bars.label}`, k.from || { en: "the same", ar: "نفسه" }]),
    { en: `COLUMNS OF THE ${r.en.toUpperCase()} (cm)`, ar: `أعمدة ${r.ar} (سم)` });
  pen.text({ x: box.x, y: y - 2 }, 2.4,
    `Dimensions from the axes: sheet S-01.${plan.ended.length ? ` Crossed out: the column ends at the slab below (${plan.ended.join(", ")}).` : ""}`,
    `أبعاد الأعمدة من المحاور: لوحة S-01.${plan.ended.length ? ` المشطوب: عمود ينتهي عند السقف الأسفل (${plan.ended.map(arLabel).join("، ")}).` : ""}`,
    "TEXT", { align: "l", arRight: box.x + W });
  return { no, title, scale: m.scale, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** Bars of a column section placed round its perimeter: corners first, the rest along the long faces. */
export function columnBarLayout(count: number, b: number, t: number): { along: number; across: number } {
  // b ≤ t: the long faces run along t
  const extra = Math.max(0, count - 4);
  const pairs = Math.floor(extra / 2);
  const ratio = t / Math.max(b, 1);
  // share the extra bars between long and short faces by their lengths (long faces get more)
  let onLong = Math.round((pairs * ratio) / (ratio + 1));
  let onShort = pairs - onLong;
  if (b < 300) {
    onLong += onShort;
    onShort = 0; // narrow columns: bars on the long faces only
  }
  return { along: 2 + onLong, across: 2 + onShort }; // bars on each long face, on each short face (corners included)
}

/**
 * Column details: the cross-section of every column type at every group of
 * floors, with its bars and ties (and cross-ties when a face holds more than
 * three bars), and a typical elevation: starter bars from the footing, laps
 * above each slab, closer ties at the ends of each storey.
 */
function columnDetailSheet(meta: SheetMeta, levels: ColumnTypeLevels[], inputs: DesignInputs, no: string, part: number, total: number): DrawingSheet {
  const pen = new Pen();
  const title = total > 1
    ? { en: `COLUMNS DETAILS (${part}/${total})`, ar: `تفاصيل الأعمدة (${part}/${total})` }
    : { en: "COLUMNS DETAILS", ar: "تفاصيل الأعمدة" };
  const groups = levels[0]?.levels ?? [];
  const elevW = 150;
  const labelW = 26;
  const W = AREA.x1 - AREA.x0 - elevW - 10, H = AREA.y1 - AREA.y0 - 16;
  const cw = (W - labelW) / Math.max(1, groups.length), ch = H / Math.max(1, levels.length);
  const biggest = Math.max(...levels.flatMap((r) => r.levels.map((l) => Math.max(l.b, l.t))), 300);
  const sc = [10, 15, 20, 25].find((s) => biggest / s <= Math.min(cw, ch) * 0.62) ?? 25;
  frame(pen, meta, no, title, `1:${sc}`);
  const k = 1 / sc;
  const x0 = AREA.x0 + elevW + 10; // the sections sit right of the elevation
  const top = AREA.y1 - 10;
  // header: floor groups
  pen.text({ x: x0 + labelW / 2, y: top - 2 }, 3, "TYPE", "النوع", "TEXT", { bold: true });
  groups.forEach((g, j) => pen.text({ x: x0 + labelW + (j + 0.5) * cw, y: top - 2 }, 3, `FLOORS ${floorRange(g)}`, `الأدوار ${floorRange(g)}`, "TEXT", { bold: true }));
  pen.line({ x: x0, y: top - 5 }, { x: AREA.x1, y: top - 5 }, "TABLE");
  levels.forEach((r, i) => {
    const rowTop = top - 6 - i * ch;
    pen.text({ x: x0 + labelW / 2, y: rowTop - ch / 2 }, 4, r.type, arLabel(r.type), "TEXT", { bold: true });
    pen.text({ x: x0 + labelW / 2, y: rowTop - ch / 2 - 5 }, 2.4, `(${r.count})`, `(عدد ${r.count})`, "TEXT");
    if (i > 0) pen.line({ x: x0, y: rowTop }, { x: AREA.x1, y: rowTop }, "TABLE");
    groups.forEach((g0, j) => {
      const l = r.levels.find((q) => q.fromFloor <= g0.fromFloor && q.toFloor >= g0.fromFloor) ?? r.levels[0];
      const bb = Math.min(l.b, l.t), tt = Math.max(l.b, l.t);
      const w = bb * k, h = tt * k; // drawn with the long side vertical
      const cx = x0 + labelW + (j + 0.5) * cw, cy = rowTop - ch / 2 + 3;
      pen.rect(cx - w / 2, cy - h / 2, w, h, "COLUMN");
      pen.solidRect(cx - w / 2, cy - h / 2, w, h);
      const c = 30 * k; // cover to the bar centre ≈ 25 + tie
      pen.rect(cx - w / 2 + c * 0.7, cy - h / 2 + c * 0.7, w - 1.4 * c, h - 1.4 * c, "STEEL");
      const { along, across } = columnBarLayout(l.bars.count, bb, tt);
      const r0 = Math.max(0.45, (l.bars.dia * k) / 2);
      const pts: { x: number; y: number }[] = [];
      for (let q = 0; q < along; q++) {
        const yy = cy - h / 2 + c + (q * (h - 2 * c)) / (along - 1);
        pts.push({ x: cx - w / 2 + c, y: yy }, { x: cx + w / 2 - c, y: yy });
      }
      for (let q = 1; q < across - 1; q++) {
        const xx = cx - w / 2 + c + (q * (w - 2 * c)) / (across - 1);
        pts.push({ x: xx, y: cy - h / 2 + c }, { x: xx, y: cy + h / 2 - c });
      }
      for (const p of pts) pen.circle(p, r0, "STEEL", true);
      // cross-ties (columnDetailing.ts): of the bars between the corners on a face, every other one is held across
      // the section to the bar opposite — on the long faces and on the short ones
      for (const q of crossTieAt(along, { side: tt, dia: l.bars.dia })) {
        const yy = cy - h / 2 + c + (q * (h - 2 * c)) / (along - 1);
        pen.line({ x: cx - w / 2 + c, y: yy }, { x: cx + w / 2 - c, y: yy }, "STEEL");
      }
      for (const q of crossTieAt(across, { side: bb, dia: l.bars.dia })) {
        const xx = cx - w / 2 + c + (q * (w - 2 * c)) / (across - 1);
        pen.line({ x: xx, y: cy - h / 2 + c }, { x: xx, y: cy + h / 2 - c }, "STEEL");
      }
      // the tie's two 135° hooks, turned into the core at one corner
      {
        const hx = cx - w / 2 + c * 0.7, hy = cy + h / 2 - c * 0.7, hl = Math.min(3, Math.max(1.4, (10 * 8) / sc));
        pen.line({ x: hx + 0.8, y: hy }, { x: hx + 0.8 + hl * 0.7, y: hy - hl * 0.7 }, "STEEL");
        pen.line({ x: hx, y: hy - 0.8 }, { x: hx + hl * 0.7, y: hy - 0.8 - hl * 0.7 }, "STEEL");
      }
      pen.text({ x: cx, y: cy - h / 2 - 4 }, 2.6, `${bb / 10}×${tt / 10}`, `${bb / 10}×${tt / 10}`, "DIM", { bold: true, ltr: true });
      // (the schedule's rows of these storeys: "C1 (1–3)", the basement's "C1 (B)" with the lowest)
      const ofStoreys = (bar: string) => barTag((q) => {
        const m = q.element === "column" && q.bar === bar && q.mark.startsWith(`${r.type} (`) ? /\((B|\d+)(?:–(\d+))?\)/.exec(q.mark) : null;
        return !!m && (m[1] === "B" ? l === r.levels[0] : Number(m[1]) >= l.fromFloor && Number(m[2] ?? m[1]) <= l.toFloor);
      });
      const noV = ofStoreys("vertical"), noT = ofStoreys("tie");
      pen.text({ x: cx, y: cy - h / 2 - 8 }, 2.4, l.bars.label, arLabel(l.bars.label), "TEXT");
      pen.tag(noV + (noT && `, ties${noT}`), noV + (noT && `، كانات${noT}`));
      {
        // this section's own lap, and its ties: half the spacing over Lo at both ends of every storey
        const s0 = Number(/@\s*(\d+)/.exec(l.ties)?.[1] ?? 200);
        const z = tieZones(Math.max(...storeyHeightsOf(inputs).slice(l.fromFloor - 1, l.toFloor)), tt, s0);
        const lapCm = Math.ceil((lapDiameters(inputs) * l.bars.dia) / 50) * 5;
        pen.text({ x: cx, y: cy - h / 2 - 11.5 }, 2.1, `ties ${l.ties}; @${z.sEnd} over ${z.lo / 10} cm at each end`, `كانات ${arLabel(l.ties)}؛ كل ${z.sEnd} مم على ${z.lo / 10} سم من كل طرف`, "TEXT");
        pen.text({ x: cx, y: cy - h / 2 - 14.6 }, 2.1, `lap ${lapCm} cm`, `الوصلة ${lapCm} سم`, "TEXT");
        // more bars than the storey below has: the others have nothing to lap with, they start inside the column below
        const more = extraBars(l.bars, r.levels[r.levels.indexOf(l) - 1]?.bars);
        if (more) pen.text({ x: cx, y: cy - h / 2 - 17.7 }, 2.1, `${more} of these bars start ${lapCm} cm below this floor`, `${more} من هذه الأسياخ تبدأ أسفل هذا الدور بمقدار ${lapCm} سم`, "STEEL", { bold: true });
      }
    });
  });
  // typical elevation on the left: footing, two storeys, laps and close ties
  const ex = AREA.x0 + elevW / 2, eb = AREA.y0 + 30, storey = (AREA.y1 - AREA.y0 - 70) / 2;
  const cwid = 14;
  pen.rect(ex - 30, eb - 12, 60, 12, "FOOTING"); // footing
  pen.solidRect(ex - 30, eb - 12, 60, 12);
  for (let s = 0; s < 2; s++) {
    const y0 = eb + s * storey;
    pen.rect(ex - cwid / 2, y0, cwid, storey - 8, "COLUMN");
    pen.rect(ex - 40, y0 + storey - 8, 80, 8, "BEAM"); // slab + beam band
    pen.solidRect(ex - cwid / 2, y0, cwid, storey - 8);
    pen.solidRect(ex - 40, y0 + storey - 8, 80, 8);
    // lap zone just above the slab / footing
    // the lap drawn is that of the thickest bar on this sheet (each section's own lap is written under it)
    const lapDia = Math.max(12, ...levels.flatMap((r) => r.levels.map((l) => l.bars.dia)));
    const lapH = Math.min(storey * 0.3, (lapDiameters(inputs) * lapDia) / 25);
    for (const side of [-1, 1]) {
      pen.line({ x: ex + side * (cwid / 2 - 2), y: y0 - (s === 0 ? 10 : 0) }, { x: ex + side * (cwid / 2 - 2), y: y0 + storey + lapH * (s === 1 ? 0 : 1) }, "STEEL");
      pen.line({ x: ex + side * (cwid / 2 - 3.2), y: y0 }, { x: ex + side * (cwid / 2 - 3.2), y: y0 + lapH }, "STEEL");
    }
    // ties: close near both ends of the storey, wider in the middle
    const end = storey * 0.17;
    for (let yy = y0 + 1.5; yy < y0 + storey - 8; ) {
      pen.line({ x: ex - cwid / 2 + 1, y: yy }, { x: ex + cwid / 2 - 1, y: yy }, "STEEL");
      const near = yy - y0 < end || y0 + storey - 8 - yy < end;
      yy += near ? 2.5 : 5;
    }
    pen.text({ x: ex + cwid / 2 + 3, y: y0 + lapH / 2 }, 2.2, `lap ${lapDiameters(inputs)}Φ`, `وصلة ${lapDiameters(inputs)}Φ`, "DIM", { align: "l" });
    pen.text({ x: ex - cwid / 2 - 3, y: y0 + end / 2 }, 2.2, "ties @ s/2", "كانات s/2", "DIM", { align: "r" });
    pen.text({ x: ex - cwid / 2 - 3, y: y0 + storey / 2 }, 2.2, "ties @ s", "كانات s", "DIM", { align: "r" });
  }
  pen.text({ x: ex, y: eb - 17 }, 2.4, "starters hooked on the footing mesh", "قضبان انتظار مجنّشة على شبكة القاعدة", "TEXT");
  pen.text({ x: ex, y: AREA.y1 - 6 }, 3.2, "TYPICAL ELEVATION", "واجهة نموذجية", "TEXT", { bold: true });
  const notes = [
    { en: "Laps above each slab, staggered: not more than half the bars lapped at one level.", ar: "الوصلات فوق كل بلاطة وبالتبادل: لا يوصَل أكثر من نصف الأسياخ عند المنسوب نفسه." },
    { en: "Ties at half spacing over 1/6 of the storey (≥ 50 cm) at both ends, and through the beam-column joint.", ar: "الكانات بنصف المسافة على سُدس ارتفاع الدور (50 سم على الأقل) من الطرفين، وداخل تقاطع الكمرة مع العمود." },
    { en: "Cross-ties hold every other bar between the corners, on the long faces and on the short ones (as drawn in each section); the ties and cross-ties end in 135° hooks turned into the core.", ar: "روابط عرضية تمسك الأسياخ بين الأركان بالتناوب على الأوجه الطويلة والقصيرة (كما هو مرسوم في كل قطاع)؛ وتنتهي الكانات والروابط بجنشات 135° داخل القلب." },
    { en: "Under each section: its lap length, and the length Lo at both ends of every storey where the ties are at the closer spacing.", ar: "تحت كل قطاع: طول وصلته، والطول Lo من طرفي كل دور الذي تُكثَّف فيه الكانات." },
    { en: "Where the section reduces at a floor, the bars of the larger section are cranked into the smaller one at a slope of 1 in 6 inside the beam depth, or stopped and replaced by starters — the engineer chooses.", ar: "عند تصغير القطاع في دور تُكسَّح أسياخ القطاع الأكبر إلى داخل الأصغر بميل 1 إلى 6 داخل عمق الكمرة، أو تُوقف وتُستبدل بأشاير — حسب اختيار المهندس." },
  ];
  notes[3] = { en: `${notes[3].en} ${BAR_TAG_NOTE.en}.`, ar: `${notes[3].ar} ${BAR_TAG_NOTE.ar}.` };
  notes.forEach((n, i) => pen.text({ x: AREA.x0 + 2, y: AREA.y0 + 16 - i * 5 }, 2.2, `${i + 1}. ${n.en}`, `${i + 1}. ${n.ar}`, "TEXT", { align: "l", arRight: AREA.x0 + elevW + 4 }));
  pen.line({ x: AREA.x0 + elevW + 6, y: AREA.y0 }, { x: AREA.x0 + elevW + 6, y: AREA.y1 }, "TABLE");
  return { no, title, scale: sc, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/**
 * Footing and tie beam details: for each footing type a plan with its bottom
 * mesh both ways and a section through it (plain concrete, the footing, the
 * mesh, the column with its starter bars hooked on the mesh, the tie beam
 * meeting it), then the tie beam schedule and a typical tie beam section.
 */
/**
 * Raft details: a section through the raft's edge and a column, to scale — the plain concrete, the raft, its two
 * meshes with the designed number of bars a metre, the edge bars closed round the edge, the chairs that carry the
 * top mesh, the column's starter bars — and the mesh table with where each mesh may be lapped.
 */
function raftDetailSheet(meta: SheetMeta, design: DesignResult, inputs: DesignInputs, raft: RaftDesign, no: string): DrawingSheet {
  const pen = new Pen();
  const title = { en: "RAFT DETAILS", ar: "تفاصيل اللبشة المسلحة" };
  const col = [...design.columns].sort((a, b) => Math.max(b.b, b.t) - Math.max(a.b, a.t))[0];
  // a raft that stops at the plot's line: the column stands on its edge, narrow side out, and nothing passes the line (P-236)
  const atLine = !!inputs.site, colW = col ? (atLine ? Math.min(col.b, col.t) : Math.max(col.b, col.t)) : 500, proj = atLine ? colW / 2 : raft.projection, pcOut = atLine ? 0 : PC_PROJECTION;
  // shown: the edge, the first column and two metres of raft beyond it
  const shown = proj + colW / 2 + 2500;
  const availW = (AREA.x1 - AREA.x0) * 0.62, availH = (AREA.y1 - AREA.y0) * 0.55;
  const sc = [10, 15, 20, 25, 30, 40, 50].find((s) => (shown + pcOut) / s <= availW && (raft.h + PC_THICKNESS + 900) / s <= availH) ?? 50;
  frame(pen, meta, no, title, `1:${sc}`);
  const k = 1 / sc;
  const x0 = AREA.x0 + 40 + pcOut * k, yb = AREA.y0 + 150;
  const W = shown * k, h = raft.h * k, pcT = PC_THICKNESS * k, c = FOOTING_COVER * k;
  // plain concrete and the raft
  pen.rect(x0 - pcOut * k, yb, W + pcOut * k, pcT, "PC");
  pen.rect(x0, yb + pcT, W, h, "FOOTING");
  pen.solidRect(x0, yb + pcT, W, h);
  // break line at the cut end
  pen.line({ x: x0 + W, y: yb - 3 }, { x: x0 + W, y: yb + pcT + h + 3 }, "DIM", true);
  const yBot = yb + pcT + c, yTop = yb + pcT + h - c;
  // bottom mesh: bent up at the edge; top mesh: bent down at the edge, lapping it
  pen.line({ x: x0 + c, y: yBot }, { x: x0 + W - 0.5, y: yBot }, "STEEL");
  pen.line({ x: x0 + c, y: yBot }, { x: x0 + c, y: yTop - 1.5 }, "STEEL");
  pen.line({ x: x0 + c + 1.2, y: yTop }, { x: x0 + W - 0.5, y: yTop }, "STEEL");
  pen.line({ x: x0 + c + 1.2, y: yTop }, { x: x0 + c + 1.2, y: yBot + 1.5 }, "STEEL");
  // the bars across the section, at their designed spacing
  const sB = 1000 / raft.bottom.count, sT = 1000 / raft.top.count;
  for (let u = FOOTING_COVER + 60; u < shown - 60; u += sB) pen.circle({ x: x0 + u * k, y: yBot + 1 }, 0.45, "STEEL", true);
  for (let u = FOOTING_COVER + 60; u < shown - 60; u += sT) pen.circle({ x: x0 + u * k, y: yTop - 1 }, 0.45, "STEEL", true);
  // chairs: one a metre, standing on the bottom mesh and carrying the top mesh
  for (let u = proj + colW / 2 + 500; u < shown - 200; u += 1000) {
    const cx = x0 + u * k;
    pen.line({ x: cx, y: yBot + 1.6 }, { x: cx, y: yTop - 1.6 }, "STEEL");
    pen.line({ x: cx - 2, y: yBot + 1.6 }, { x: cx, y: yBot + 1.6 }, "STEEL");
    pen.line({ x: cx, y: yTop - 1.6 }, { x: cx + 2, y: yTop - 1.6 }, "STEEL");
  }
  // the column and its starter bars
  const cxc = x0 + proj * k, cw = colW * k, stub = 28;
  pen.rect(cxc - cw / 2, yb + pcT + h, cw, stub, "COLUMN");
  pen.solidRect(cxc - cw / 2, yb + pcT + h, cw, stub);
  for (const s of [-1, 1]) {
    const xb = cxc + s * (cw / 2 - 25 * k);
    pen.line({ x: xb, y: yb + pcT + h + stub }, { x: xb, y: yBot + 2 }, "STEEL");
    pen.line({ x: xb, y: yBot + 2 }, { x: xb + s * Math.min(8, Math.max(2, (s > 0 ? W - proj * k - cw / 2 : proj * k - cw / 2) - c - 1)), y: yBot + 2 }, "STEEL");
  }
  for (let yy = yBot + 6; yy < yb + pcT + h - 1; yy += 6) pen.line({ x: cxc - cw / 2 + 25 * k, y: yy }, { x: cxc + cw / 2 - 25 * k, y: yy }, "STEEL");
  // what is what
  const lab = (at: Pt, en: string, ar: string, layer: Layer = "TEXT") => pen.text(at, 2.8, en, ar, layer, { align: "l" });
  const tx = x0 + W + 8;
  const noTop = barTag((q) => q.element === "footing" && q.mark === "RAFT" && q.bar.startsWith("top")), noBottom = barTag((q) => q.element === "footing" && q.mark === "RAFT" && q.bar.startsWith("bottom")), noChair = barTag((q) => q.element === "footing" && q.mark === "RAFT" && q.bar === "chair");
  lab({ x: tx, y: yTop - 1 }, `TOP MESH ${raft.top.label} each way`, `الشبكة العلوية ${arLabel(raft.top.label)} في الاتجاهين`, "STEEL");
  pen.tag(noTop);
  lab({ x: tx, y: yBot - 1 }, `BOTTOM MESH ${raft.bottom.label} each way`, `الشبكة السفلية ${arLabel(raft.bottom.label)} في الاتجاهين`, "STEEL");
  pen.tag(noBottom);
  lab({ x: tx, y: (yBot + yTop) / 2 }, "CHAIRS Φ16, one every m² of raft", "كراسي Φ16، واحد لكل م² من اللبشة");
  pen.tag(noChair);
  lab({ x: tx, y: yb + pcT / 2 - 1 }, `PLAIN CONCRETE ${PC_THICKNESS / 10} cm, ${atLine ? "to the raft's edge" : `${pcOut / 10} cm beyond the raft`}`, `خرسانة عادية ${PC_THICKNESS / 10} سم، ${atLine ? "حتى حرف اللبشة" : `تبرز ${pcOut / 10} سم عن اللبشة`}`);
  pen.text({ x: x0 - pcOut * k - 3, y: yb + pcT + h / 2 }, 2.6, `t = ${raft.h / 10}`, `ت = ${raft.h / 10}`, "DIM", { align: "r", ltr: true });
  pen.text({ x: x0 + (proj * k) / 2, y: yb - 6 }, 2.4, `${(proj / 1000).toFixed(2)} m`, `${(proj / 1000).toFixed(2)} م`, "DIM");
  pen.line({ x: x0, y: yb - 3 }, { x: cxc, y: yb - 3 }, "DIM");
  const st = col ? starterBars(col.bars, raft.h, lapDiameters(inputs)) : null;
  if (st) pen.text({ x: cxc, y: yb + pcT + h + stub + 4 }, 2.4, `starters ${st.count}Φ${st.dia}: ${st.above / 10} cm above the raft (lap), leg ${st.leg / 10} cm on the bottom mesh`, `أشاير ${st.count}Φ${st.dia}: تبرز ${st.above / 10} سم فوق اللبشة (وصلة)، ورجل ${st.leg / 10} سم على الشبكة السفلية`, "TEXT");
  if (noTop || noBottom) pen.text({ x: x0 + W / 2, y: yb - 19 }, 2.2, BAR_TAG_NOTE.en, BAR_TAG_NOTE.ar, "TEXT");
  pen.text({ x: x0 + W / 2, y: yb - 14 }, 3.4, `SECTION AT THE RAFT'S EDGE AND A COLUMN  1:${sc}`, `قطاع عند حرف اللبشة وعمود  1:${sc}`, "TEXT", { bold: true });
  // the table and the notes
  const v = (en: string, ar: string) => ({ en, ar });
  const tw = Math.min(260, AREA.x1 - AREA.x0 - 20);
  let y = AREA.y1 - 6;
  y -= pen.table(AREA.x0 + 10, y, ...withMarks([tw * 0.3, tw * 0.25, tw * 0.45],
    [v("MESH", "الشبكة"), v("BARS EACH WAY", "التسليح في الاتجاهين"), v("LAPS", "الوصلات")],
    [
      [v("Bottom", "السفلية"), raft.bottom.label, v(`${lapDiameters(inputs)}Φ, staggered, in the middle of the spans between columns — never under a column`, `${lapDiameters(inputs)} مرة القطر بالتبادل، في منتصف البحور بين الأعمدة — وتُمنع تحت الأعمدة`)],
      [v("Top", "العلوية"), raft.top.label, v(`${lapDiameters(inputs)}Φ, staggered, on the column lines — never in the middle of a span`, `${lapDiameters(inputs)} مرة القطر بالتبادل، على خطوط الأعمدة — وتُمنع في منتصف البحور`)],
    ], [footingMarks("RAFT", (b) => b.startsWith("bottom")), footingMarks("RAFT", (b) => b.startsWith("top"))], [0, 1]), v(`RAFT REINFORCEMENT — t = ${raft.h / 10} cm`, `تسليح اللبشة — السُمك ${raft.h / 10} سم`));
  const kinds = [...new Map(raft.extra.map((e) => [e.mark, e])).values()].sort((a, b) => a.mark.localeCompare(b.mark, "en", { numeric: true }));
  if (kinds.length) {
    // two marks a row: a raft of many column loads has many kinds
    const cell = (e: (typeof kinds)[number] | undefined) => (e ? [`${e.mark} ×${raft.extra.filter((q) => q.mark === e.mark).length}`, `${e.count}Φ${e.bars.dia}`, `${(e.width / 1000).toFixed(2)} / ${((e.back + e.fore) / 1000).toFixed(2)}`, footingMarks(`RAFT ${e.mark}`) || "—"] : ["", "", "", ""]);
    const half = Math.ceil(kinds.length / 2), head = [v("MARK", "الرمز"), v("BARS", "الأسياخ"), v("WIDTH / LENGTH m", "العرض / الطول م"), BAR_MARK_HEAD];
    y -= 4 + pen.table(AREA.x0 + 10, y - 4, [0.12, 0.11, 0.17, 0.1, 0.12, 0.11, 0.17, 0.1].map((s) => s * tw), [...head, ...head], Array.from({ length: half }, (_, i) => [...cell(kinds[i]), ...cell(kinds[i + half])]), v("EXTRA BOTTOM BARS UNDER THE COLUMNS", "حديد سفلي إضافي تحت الأعمدة"));
  }
  const notes = [
    v("The raft bends upward between the columns: the bottom mesh is in tension under the columns and the top mesh in the spans. The laps are placed away from each mesh's tension.", "اللبشة تنحني لأعلى بين الأعمدة: الشبكة السفلية مشدودة تحت الأعمدة والعلوية مشدودة في البحور، ولذلك تُبعَد الوصلات عن مناطق الشد لكل شبكة."),
    v("At the edge the bottom bars turn up and the top bars turn down, lapping each other over the raft's depth.", "عند الحرف تُكسَّح الأسياخ السفلية لأعلى والعلوية لأسفل، وتتراكب على ارتفاع اللبشة."),
    v("The meshes are the same over the whole raft. The extra bars E are laid in the bottom mesh's gaps, centred on their column over the width given; at the raft's edge they turn up like the mesh. The earthquake's bending of the raft is not included.", "الشبكتان ثابتتان على كامل اللبشة. توضع الأسياخ الإضافية E بين أسياخ الشبكة السفلية، متمركزة على العمود بالعرض المذكور، وتُكسَّح عند حرف اللبشة مثل الشبكة. لا يشمل التصميم انحناء اللبشة من الزلازل."),
    v("Insulation under and round the raft as the soil report asks.", "العزل أسفل اللبشة وحولها حسب توصيات تقرير التربة."),
  ];
  notes.forEach((n, i) => pen.text({ x: AREA.x0 + 10, y: y - 3 - i * 6 }, 2.6, `${i + 1}. ${n.en}`, `${i + 1}. ${n.ar}`, "TEXT", { align: "l", arRight: AREA.x0 + 10 + tw }));
  return { no, title, scale: sc, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/**
 * A structural section through the building, to scale, along the axis that carries the most columns: the footings
 * (or the raft), every column with the section it has at each floor, the beams on that axis by their depth, the
 * slabs by their thickness, and the level of every slab. A section of the STRUCTURE as designed: the ground, the
 * finishes and the founding depth are not known to the design and are not drawn.
 */
function sectionSheet(meta: SheetMeta, layout: Layout, design: DesignResult, walls: Wall[], inputs: DesignInputs, levels: ColumnTypeLevels[], footings: FootingDesign[], raft: RaftDesign | null, ties: TieBeamDesign[], no: string): DrawingSheet | null {
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  if (xs.length < 2 || !layout.columns.length) return null;
  // the axis along X with the most columns (the first of them)
  let line = 0, most = 0;
  ys.forEach((_, j) => { const c = layout.columns.filter((k) => k.yi === j).length; if (c > most) { most = c; line = j; } });
  const cols = layout.columns.filter((k) => k.yi === line).sort((a, b) => a.at.x - b.at.x);
  if (cols.length < 2) return null;
  const pen = new Pen();
  const axis = layout.grid.y[line].id;
  const title = { en: `STRUCTURAL SECTION ALONG AXIS ${axis}`, ar: `قطاع إنشائي على المحور ${arAxis(axis)}` };
  // measured from the foundation: a basement storey first, when there is one
  const bh = inputs.basement?.height ?? 0, first = bh ? 0 : 1;
  const hs = [...(bh ? [bh] : []), ...storeyHeightsOf(inputs)], lv = [...(bh ? [bh / 1000] : []), ...slabLevels(inputs).map((v) => v + bh / 1000)];
  const standing = columnsStanding(layout, design, inputs);
  const floors = realFloors(layout, design, inputs, levels);
  const total = hs.reduce((s, h) => s + h, 0);
  const deepest = raft ? raft.h : Math.max(0, ...footings.map((f) => f.h));
  const below = deepest + PC_THICKNESS + 400;
  const x0w = cols[0].at.x, x1w = cols[cols.length - 1].at.x;
  const availW = AREA.x1 - AREA.x0 - 110, availH = AREA.y1 - AREA.y0 - 50;
  const sc = SCALES.find((s) => (x1w - x0w + 3000) / s <= availW && (total + below) / s <= availH) ?? SCALES[SCALES.length - 1];
  frame(pen, meta, no, title, `1:${sc}`);
  const k = 1 / sc;
  const ox = AREA.x0 + 60 + (availW - (x1w - x0w) * k) / 2, oy = AREA.y0 + 30 + below * k;
  const X = (x: number) => ox + (x - x0w) * k, Z = (z: number) => oy + z * k;
  const typeOf = new Map(design.columns.map((c) => [c.id, c]));
  const levelsOf = new Map(levels.map((t) => [t.type, t.levels]));
  // the plain concrete and the foundations
  if (raft) {
    pen.rect(X(x0w) - (raft.projection + (design.site?.walls.length ? 0 : PC_PROJECTION)) * k, Z(-raft.h - PC_THICKNESS), (x1w - x0w + 2 * raft.projection + 2 * (design.site?.walls.length ? 0 : PC_PROJECTION)) * k, PC_THICKNESS * k, "PC");
    pen.rect(X(x0w) - raft.projection * k, Z(-raft.h), (x1w - x0w + 2 * raft.projection) * k, raft.h * k, "FOOTING");
    pen.text({ x: X((x0w + x1w) / 2), y: Z(-raft.h / 2) - 1 }, 2.6, `RAFT t=${raft.h / 10}`, `لبشة ت=${raft.h / 10}`, "FOOTING", { bold: true, ltr: true });
  } else
    for (const c of cols) {
      const f = footings.find((g) => (g.parts ? g.parts.some((q) => q.id === c.id) : g.id === c.id));
      if (!f) continue;
      const w = f.orient === "X" ? f.L : f.B;
      pen.rect(X(f.at.x) - (w / 2 + PC_PROJECTION) * k, Z(-f.h - PC_THICKNESS), (w + 2 * PC_PROJECTION) * k, PC_THICKNESS * k, "PC");
      pen.rect(X(f.at.x) - (w / 2) * k, Z(-f.h), w * k, f.h * k, "FOOTING");
      pen.label({ x: X(f.at.x), y: Z(-f.h / 2) - 1 }, 2.2, f.type, "FOOTING", { bold: true });
    }
  // tie beams on this axis: standing on the footings
  for (const t of ties) {
    if (t.axis !== "X" || t.line !== line) continue;
    pen.rect(X(xs[t.from]), Z(0), (xs[t.to] - xs[t.from]) * k, t.h * k, "BEAM", { dash: true });
    pen.label({ x: X((xs[t.from] + xs[t.to]) / 2), y: Z(t.h) + 0.8 }, 1.9, t.type, "BEAM");
  }
  // the columns, storey by storey, with the section each has there
  for (const c of cols) {
    const cd = typeOf.get(c.id);
    if (!cd) continue;
    const alongX = columnOrientation(c, walls) === "X";
    const groups = levelsOf.get(cd.type) ?? [];
    let z = 0;
    hs.forEach((h, s) => {
      const at = Math.max(1, s + first); // the basement storey has the lowest storey's section
      if (standing[at - 1] && !standing[at - 1].has(c.id)) { z += h; return; }
      const g = groups.find((q) => q.fromFloor <= at && q.toFloor >= at);
      // its side along this axis: the long side when the column lies along X
      const b = g ? Math.min(g.b, g.t) : cd.b, t = g ? Math.max(g.b, g.t) : cd.t;
      const w = alongX ? t : b;
      pen.rect(X(c.at.x) - (w / 2) * k, Z(z), w * k, h * k, "COLUMN");
      // the size is written where it changes
      const prev = s > 0 ? groups.find((q) => q.fromFloor <= Math.max(1, at - 1) && q.toFloor >= Math.max(1, at - 1)) : undefined;
      if (g && g !== prev) pen.text({ x: X(c.at.x) + (w / 2) * k + 1, y: Z(z + h / 2) }, 1.8, `${b / 10}×${t / 10}`, `${b / 10}×${t / 10}`, "COLUMN", { align: "l", ltr: true });
      z += h;
    });
    pen.label({ x: X(c.at.x), y: Z(total) + 2 }, 2.4, cd.type, "COLUMN", { bold: true });
  }
  // every floor: the slab by its thickness, the beams on this axis by their depth
  const ext = 600, yAxis = layout.grid.y[line].pos;
  const lvl = (m: number) => { const v = m - bh / 1000; return `${v >= 0 ? "+" : ""}${v.toFixed(2)}`; };
  lv.forEach((m, s) => {
    const z = m * 1000;
    const fl = floors.find((f) => f.slabs.includes(s + first));
    const fd = fl?.design ?? design, fLay = fl?.layout ?? layout;
    const bd = new Map(fd.beams.map((b) => [b.id, b]));
    // its panels that meet this axis, by their own thickness: no slab is drawn where the floor has none
    const tOf = new Map(fd.slabs.map((q) => [q.id, q.thickness]));
    const runs = fLay.slabs.filter((p) => p.min.y <= yAxis + 10 && p.max.y >= yAxis - 10).map((p) => ({ a: p.min.x, b: p.max.x, t: tOf.get(p.id) ?? fd.slabThickness })).sort((p, q) => p.a - q.a);
    const merged: typeof runs = [];
    for (const r of runs) { const last = merged[merged.length - 1]; if (last && last.t === r.t && r.a <= last.b + 10) last.b = Math.max(last.b, r.b); else merged.push({ ...r }); }
    const t = merged.length ? Math.max(...merged.map((r) => r.t)) : fd.slabThickness;
    for (const r of merged) pen.rect(X(r.a) - 150 * k, Z(z - r.t), (r.b - r.a + 300) * k, r.t * k, "BEAM");
    const onAxis = fLay.beams.filter((b) => b.axis === "X" && Math.abs(b.a.y - yAxis) < 10);
    const named = !fl || fl.slabs[0] === s + first; // the beams' names once for each plan
    for (const b of onAxis) {
      const d = bd.get(b.id);
      if (!d || d.hidden || d.h <= t) continue;
      pen.rect(X(b.a.x), Z(z - d.h), (b.b.x - b.a.x) * k, (d.h - t) * k, "BEAM");
      if (named) pen.label({ x: X((b.a.x + b.b.x) / 2), y: Z(z - d.h) - 2.4 }, 1.8, `${d.type} (${d.b / 10}×${d.h / 10})`, "BEAM");
    }
    // the level of the slab's top, and the storey's height
    const lx = X(x1w) + ext * k + 6;
    pen.line({ x: X(x1w) + ext * k, y: Z(z) }, { x: lx + 22, y: Z(z) }, "DIM");
    pen.line({ x: lx, y: Z(z) }, { x: lx + 1.4, y: Z(z) + 2 }, "DIM");
    pen.line({ x: lx + 1.4, y: Z(z) + 2 }, { x: lx + 2.8, y: Z(z) }, "DIM");
    pen.text({ x: lx + 5, y: Z(z) + 0.8 }, 2.6, lvl(m + siteDatum(inputs)), lvl(m + siteDatum(inputs)), "DIM", { align: "l", bold: true, ltr: true });
    pen.text({ x: lx + 5, y: Z(z) - 3 }, 1.9, `slab t=${t / 10}`, `بلاطة ت=${t / 10}`, "DIM", { align: "l", ltr: true });
    const dx = X(x0w) - ext * k - 8;
    pen.line({ x: dx, y: Z(z - hs[s]) }, { x: dx, y: Z(z) }, "DIM");
    pen.line({ x: dx - 1, y: Z(z) - 1 }, { x: dx + 1, y: Z(z) + 1 }, "DIM");
    pen.text({ x: dx - 1.2, y: Z(z - hs[s] / 2) }, 2.2, (hs[s] / 1000).toFixed(2), (hs[s] / 1000).toFixed(2), "DIM", { rot: 90, ltr: true });
  });
  // the datum
  pen.line({ x: X(x0w) - ext * k - 12, y: Z(0) }, { x: X(x1w) + ext * k + 28, y: Z(0) }, "DIM", true);
  pen.text({ x: X(x1w) + ext * k + 11, y: Z(0) + 0.8 }, 2.6, bh ? lvl(0) : inputs.site ? lvl(siteDatum(inputs)) : "0.00", bh ? lvl(0) : inputs.site ? lvl(siteDatum(inputs)) : "0.00", "DIM", { align: "l", bold: true, ltr: true });
  // the axes of the columns
  for (const c of cols) {
    const g = layout.grid.x[c.xi];
    pen.line({ x: X(c.at.x), y: Z(-below + 200) }, { x: X(c.at.x), y: Z(total) + 8 }, "GRID", true);
    pen.circle({ x: X(c.at.x), y: Z(total) + 12 }, 4, "GRID");
    pen.text({ x: X(c.at.x), y: Z(total) + 10.6 }, 3.2, g?.id ?? "", g ? arAxis(g.id) : "", "GRID", { bold: true });
  }
  for (let i = 0; i + 1 < cols.length; i++) {
    const a = X(cols[i].at.x), b = X(cols[i + 1].at.x), y = Z(-below + 150);
    pen.line({ x: a, y }, { x: b, y }, "DIM");
    pen.text({ x: (a + b) / 2, y: y + 0.8 }, 2.2, ((cols[i + 1].at.x - cols[i].at.x) / 1000).toFixed(2), ((cols[i + 1].at.x - cols[i].at.x) / 1000).toFixed(2), "DIM", { ltr: true });
  }
  pen.text({ x: (AREA.x0 + AREA.x1) / 2, y: AREA.y0 + 12 }, 5, `${title.en}  1:${sc}`, `${title.ar}  1:${sc}`, "TEXT", { bold: true });
  pen.text({ x: AREA.x0 + 4, y: AREA.y0 + 5 }, 2.4,
    `A section of the structure as designed, to scale: sizes, depths and levels. ${bh ? "Levels from the slab over the basement (0.00); the basement walls are on their own sheet." : inputs.site ? "Levels from the street (0.00)." : "Levels from the top of the footings (0.00)."} The ground level, the finishes and the founding depth are not known to the design and are not drawn; the reinforcement is on the detail sheets.`,
    `قطاع في الهيكل الإنشائي كما صُمِّم، بمقياس الرسم: القطاعات والأعماق والمناسيب. ${bh ? "المناسيب من ظهر بلاطة سقف البدروم (0.00)؛ وحوائط البدروم في لوحتها." : inputs.site ? "المناسيب من الشارع (0.00)." : "المناسيب من ظهر القواعد (0.00)."} منسوب الأرض والتشطيبات وعمق التأسيس غير معلومة للتصميم وغير مرسومة؛ والتسليح في لوحات التفاصيل.`,
    "TEXT", { align: "l", arRight: AREA.x1 - 4 });
  return { no, title, scale: sc, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** The quantities of the whole building, with the rule each is measured by. */
function quantitiesSheet(meta: SheetMeta, q: BuildingQuantities, no: string): DrawingSheet {
  const pen = new Pen();
  const title = { en: "QUANTITIES", ar: "حصر الكميات" };
  frame(pen, meta, no, title, "—");
  const v = (en: string, ar: string) => ({ en, ar });
  const name: Record<string, { en: string; ar: string }> = {
    slabs: v("Slabs", "البلاطات"), beams: v("Beams (below the slab)", "الكمرات (أسفل البلاطة)"), columns: v("Columns", "الأعمدة"), stairs: v("Stairs", "السلالم"),
    balconies: v("Balconies", "البلكونات"), "basement-walls": v("Basement walls", "حوائط البدروم"), "core-walls": v("Lift and stair walls", "حوائط المصعد والسلم"), site: v("Boundary walls, ramp, entrances, pool", "السور والرامب والمداخل والحمام"), footings: v("Footings", "القواعد المسلحة"), raft: v("Raft", "اللبشة المسلحة"), "tie-beams": v("Tie beams", "الميدات"), plain: v("Plain concrete", "الخرسانة العادية"),
  };
  const x = AREA.x0 + 10, w = 250;
  let y = AREA.y1 - 6;
  y -= pen.table(x, y, [w * 0.46, w * 0.27, w * 0.27],
    [v("ITEM", "البند"), v("CONCRETE m³", "الخرسانة م³"), v("FORMWORK m²", "الشدة الخشبية م²")],
    [
      ...q.rows.map((r) => [name[r.key], r.concrete.toFixed(1), r.formwork > 0 ? r.formwork.toFixed(1) : "—"]),
      [v("REINFORCED CONCRETE", "إجمالي الخرسانة المسلحة"), q.rc.toFixed(1), q.formwork.toFixed(1)],
      [v("PLAIN CONCRETE", "إجمالي الخرسانة العادية"), q.pc.toFixed(1), "—"],
    ], v(`CONCRETE AND FORMWORK — ${q.floors} floor slab${q.floors === 1 ? "" : "s"}`, `الخرسانة والشدة — ${q.floors} سقف`));
  if (q.blocks > 0) { pen.text({ x, y: y - 2 }, 3, `Hollow blocks: about ${q.blocks} pieces`, `بلوكات الهوردي: حوالي ${q.blocks} بلوك`, "TEXT", { align: "l", arRight: x + w, bold: true }); y -= 8; }
  if (q.byFloor.length) {
    y -= 4;
    y -= pen.table(x, y, [w * 0.4, w * 0.12, w * 0.16, w * 0.16, w * 0.16],
      [v("FLOOR", "الدور"), v("SLABS", "عدد الأسقف"), v("SLABS m³", "البلاطات م³"), v("BEAMS m³", "الكمرات م³"), v("FORMWORK m²", "الشدة م²")],
      q.byFloor.map((f) => [f.title, String(f.times), f.slabs.toFixed(1), f.beams.toFixed(1), f.formwork.toFixed(1)]),
      v("SLABS AND BEAMS FLOOR BY FLOOR", "البلاطات والكمرات دورًا بدور"));
  }
  let yLow = y;
  if (q.steel) {
    const x2 = x + w + 20, w2 = 150;
    let y2 = AREA.y1 - 6;
    y2 -= pen.table(x2, y2, [w2 * 0.4, w2 * 0.6], [v("DIAMETER", "القطر"), v("WEIGHT t", "الوزن طن")],
      [...q.steel.byDiameter.map((d) => [`Φ${d.dia}`, (d.kg / 1000).toFixed(2)]), [v("TOTAL", "الإجمالي"), (q.steel.totalKg / 1000).toFixed(2)]],
      v("STEEL (from the bar schedule)", "حديد التسليح (من جدول تفريد الحديد)"));
    pen.text({ x: x2, y: y2 - 2 }, 2.8, `${q.steel.perM3} kg of steel per m³ of reinforced concrete`, `${q.steel.perM3} كجم حديد لكل م³ خرسانة مسلحة`, "TEXT", { align: "l", arRight: x2 + w2, bold: true });
    yLow = Math.min(yLow, y2 - 8);
  }
  const notes = [
    v("Slabs by their real area × thickness (a ribbed slab: its topping and ribs); every floor slab is counted with its own plan.", "البلاطات بمساحتها الحقيقية × السُمك (الهوردي: البلاطة العلوية والأعصاب)؛ وكل سقف محسوب بمسقطه."),
    v("Beams by what hangs below the slab; columns by their section × the storey height, through the slab.", "الكمرات بما يسقط أسفل البلاطة؛ والأعمدة بقطاعها × ارتفاع الدور مارّة خلال البلاطة."),
    v("Formwork: slab soffits; sides and soffit of dropped beams; the four faces of columns; sides of footings and tie beams.", "الشدة: بطنيات البلاطات؛ جوانب وبطنيات الكمرات الساقطة؛ أوجه الأعمدة الأربعة؛ جوانب القواعد والميدات."),
    v("Openings in the slabs are not deducted and nothing is added for waste. Piles and special elements are not in this table.", "لا تُخصم فتحات البلاطات ولا تُضاف نسبة هالك. الخوازيق والعناصر الخاصة خارج هذا الجدول."),
    v("Measured quantities of the design as it stands, for a first estimate — not a contractor's bill of quantities.", "كميات مقيسة للتصميم كما هو، لتقدير أولي — وليست مقايسة مقاول."),
    v("The full bar bending schedule, bar by bar, is a table of its own issued with these sheets (a file for Excel): it is not printed here.", "جدول تفريد الحديد الكامل، سيخاً سيخاً، ملف مستقل يُسلَّم مع هذه اللوحات (Excel) وليس مطبوعاً هنا."),
    v("The column «BBS No.» in the tables of these sheets gives, for every element, the numbers of its rows in that schedule.", "عمود «رقم التفريد» في جداول هذه اللوحات يعطي لكل عنصر أرقام بنوده في ذلك الجدول."),
  ];
  notes.forEach((n, i) => pen.text({ x, y: yLow - 6 - i * 6.5 }, 2.6, `${i + 1}. ${n.en}`, `${i + 1}. ${n.ar}`, "TEXT", { align: "l", arRight: x + w + 170 }));
  return { no, title, scale: 1, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** footing types detailed on one sheet */
const FOOTINGS_PER_SHEET = 6;
function footingDetailSheet(meta: SheetMeta, design: DesignResult, inputs: DesignInputs, footings: FootingDesign[], tiesAll: TieBeamDesign[], no: string, piles: PileFoundation | null = null, page = 0, pages = 1): DrawingSheet {
  const pen = new Pen();
  const part = pages > 1 ? ` (${page + 1}/${pages})` : "";
  // the tie beams are on the first of these sheets
  const ties = page === 0 ? tiesAll : [];
  const title = piles ? { en: `PILE CAPS & TIE BEAMS DETAILS${part}`, ar: `تفاصيل هامات الخوازيق والميدات${part}` } : { en: `FOOTINGS & TIE BEAMS DETAILS${part}`, ar: `تفاصيل تسليح القواعد والميدات${part}` };
  // under a pile cap: 10 cm of blinding instead of the plain-concrete footing
  const { out: PCP, t: PCT } = plainUnder(!!piles);
  const capOf = new Map((piles?.caps ?? []).map((c) => [c.id, c]));
  const types = [...new Map(footings.map((f) => [f.type, f])).values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true })).slice(page * FOOTINGS_PER_SHEET, (page + 1) * FOOTINGS_PER_SHEET);
  const colOf = new Map(design.columns.map((c) => [c.id, c]));
  const W = AREA.x1 - AREA.x0, H = AREA.y1 - AREA.y0;
  const tieW = ties.length ? W * 0.3 : 0;
  const cols = 3, rows = 2;
  const cw = (W - tieW - 10) / cols, ch = (H - 10) / rows;
  const largest = Math.max(...types.map((f) => Math.max(f.L, f.B) + 2 * PCP), 1000);
  // plan on top of the section in each cell: both get almost the whole cell width
  const tallest = Math.max(...types.map((f) => f.B + 2 * PCP + PCT + f.h + (piles ? 1500 : 900)), 1000);
  const sc = [20, 25, 30, 40, 50, 75, 100, 150].find((s) => largest / s <= cw * 0.85 && tallest / s <= ch - 40) ?? 200;
  frame(pen, meta, no, title, `1:${sc}`);
  const k = 1 / sc;
  types.forEach((f, idx) => {
    const cx0 = AREA.x0 + tieW + 10 + (idx % cols) * cw; // cell left
    const cyTop = AREA.y1 - Math.floor(idx / cols) * ch; // cell top
    const col = colOf.get(f.id);
    const cL = (col ? Math.max(col.b, col.t) : 300) * k;
    const L = f.L * k, B = f.B * k, h = f.h * k, pc = PCP * k, pcT = PCT * k;
    const cap = capOf.get(f.id);
    const nPiles = cap ? ` — ${cap.piles.length} ${cap.piles.length === 1 ? "pile" : "piles"}` : "", nPilesAr = cap ? ` — ${cap.piles.length} خازوق` : "";
    pen.text({ x: cx0 + cw / 2, y: cyTop - 6 }, 4, `${f.type} — ${f.L / 10}×${f.B / 10}×${f.h / 10} cm (${footings.filter((g) => g.type === f.type).length})${nPiles}`, `${arLabel(f.type)} — ${f.L / 10}×${f.B / 10}×${f.h / 10} سم (عدد ${footings.filter((g) => g.type === f.type).length})${nPilesAr}`, "TEXT", { bold: true });
    // plan (left half of the cell)
    const px = cx0 + cw / 2, py = cyTop - 14 - (B + 2 * pc) / 2;
    pen.rect(px - L / 2 - pc, py - B / 2 - pc, L + 2 * pc, B + 2 * pc, "PC", { dash: true });
    pen.rect(px - L / 2, py - B / 2, L, B, "FOOTING");
    pen.solidRect(px - L / 2, py - B / 2, L, B);
    // the column(s): one in the middle, or each column of a combined footing at its place
    const colB = (col ? Math.min(col.b, col.t) : 300);
    const parts = f.parts ?? [{ id: f.id, dx: 0, dy: 0, w: cL / k, d: colB }];
    for (const q of parts) pen.rect(px + q.dx * k - (q.w * k) / 2, py + q.dy * k - (q.d * k) / 2, q.w * k, q.d * k, "COLUMN", { fill: true });
    // the piles under the cap, to scale
    if (cap && piles) for (const q of cap.piles) pen.circle({ x: px + q.dx * k, y: py + q.dy * k }, (piles.diameter / 2) * k, "PC");
    const c = 50 * k;
    // the mesh as designed: every bar of it, at its spacing (the bars along L lie across B, and the other way)
    const nL = barsAcross(f.meshL.count, f.B - 100), nB = barsAcross(f.meshB.count, f.L - 100);
    for (let i = 0; i < nL; i++) {
      const yy = py - B / 2 + c + (i * (B - 2 * c)) / Math.max(1, nL - 1);
      pen.line({ x: px - L / 2 + c, y: yy }, { x: px + L / 2 - c, y: yy }, "STEEL");
    }
    for (let i = 0; i < nB; i++) {
      const xx = px - L / 2 + c + (i * (L - 2 * c)) / Math.max(1, nB - 1);
      pen.line({ x: xx, y: py - B / 2 + c }, { x: xx, y: py + B / 2 - c }, "STEEL");
    }
    const noOf = (bar: string) => barTag((q) => q.element === "footing" && q.mark === f.type && q.bar === bar), noL = noOf("bottom-x"), noB = noOf("bottom-y");
    pen.text({ x: px, y: py + B / 2 + pc + 2 }, 2.4, `∥L ${nL}Φ${f.meshL.dia} (${f.meshL.label})`, `في اتجاه L ${nL}Φ${f.meshL.dia} (${arLabel(f.meshL.label)})`, "TEXT");
    pen.tag(noL);
    pen.text({ x: px, y: py - B / 2 - pc - 4 }, 2.4, `∥B ${nB}Φ${f.meshB.dia} (${f.meshB.label})`, `في اتجاه B ${nB}Φ${f.meshB.dia} (${arLabel(f.meshB.label)})`, "TEXT");
    pen.tag(noB);
    pen.text({ x: px, y: py - B / 2 - pc - 8 }, 2.6, "PLAN", "مسقط", "TEXT", { bold: true });
    // section (right half): plain concrete, footing, column stub with starter bars
    // cut along the longer side: that is where the columns of a combined footing and the piles of a cap show
    const alongY = f.B > f.L, SL = alongY ? B : L;
    const sAt = (q: { dx: number; dy: number }) => (alongY ? q.dy : q.dx), sW = (q: { w: number; d: number }) => (alongY ? q.d : q.w);
    const sx = cx0 + cw / 2, sy = py - B / 2 - pc - 22 - pcT - h - 25; // bottom of plain concrete, under the plan
    pen.rect(sx - SL / 2 - pc, sy, SL + 2 * pc, pcT, "PC");
    pen.rect(sx - SL / 2, sy + pcT, SL, h, "FOOTING");
    pen.solidRect(sx - SL / 2, sy + pcT, SL, h);
    const stub = 25;
    // column stubs: the column, or every column of a combined footing at its place along L
    for (const q of parts) {
      const qL = sW(q) * k, qx = sx + sAt(q) * k;
      pen.rect(qx - qL / 2, sy + pcT + h, qL, stub, "COLUMN");
      pen.solidRect(qx - qL / 2, sy + pcT + h, qL, stub);
      pen.line({ x: qx - qL / 2, y: sy + pcT + h + stub }, { x: qx - qL / 2 + 3, y: sy + pcT + h + stub + 2 }, "COLUMN");
    }
    if (f.top) {
      // top mesh of a combined footing, between the columns
      const yt = sy + pcT + h - c;
      pen.line({ x: sx - SL / 2 + c, y: yt - 1.2 }, { x: sx + SL / 2 - c, y: yt - 1.2 }, "STEEL");
      pen.text({ x: sx, y: sy + pcT + h - c - 4 }, 2.2, `top ${f.top.label}`, `علوي ${arLabel(f.top.label)}`, "TEXT");
      pen.tag(noOf("top"));
    }
    // bottom mesh: bars along L as a line, bars along B as dots
    const yb = sy + pcT + c;
    pen.line({ x: sx - SL / 2 + c, y: yb + 1.2 }, { x: sx + SL / 2 - c, y: yb + 1.2 }, "STEEL");
    pen.line({ x: sx - SL / 2 + c, y: yb + 1.2 }, { x: sx - SL / 2 + c, y: yb + h * 0.5 }, "STEEL");
    pen.line({ x: sx + SL / 2 - c, y: yb + 1.2 }, { x: sx + SL / 2 - c, y: yb + h * 0.5 }, "STEEL");
    // the bars that cross the section, one dot each: the designed number
    const nDots = alongY ? nL : nB;
    for (let i = 0; i < nDots; i++) pen.circle({ x: sx - SL / 2 + c + 1 + (i * (SL - 2 * c - 2)) / Math.max(1, nDots - 1), y: yb + 0.4 }, 0.45, "STEEL", true);
    if (cap && piles) {
      // the piles: cut 7.5 cm into the cap, their bars anchored in it; broken off below
      const pr = (piles.diameter / 2) * k, stubP = Math.min(22, Math.max(12, piles.diameter * k));
      const xsP = [...new Set(cap.piles.map((q) => Math.round(sAt(q))))];
      for (const dx of xsP) {
        const x = sx + dx * k;
        pen.rect(x - pr, sy - stubP, 2 * pr, stubP + pcT + 75 * k, "FOOTING", { dash: true });
        pen.solidRect(x - pr, sy - stubP, 2 * pr, stubP + pcT + 75 * k);
        // break line at the bottom
        pen.line({ x: x - pr - 1, y: sy - stubP }, { x: x + pr + 1, y: sy - stubP }, "DIM");
        // pile bars up into the cap
        for (const s of [-1, 1]) pen.line({ x: x + s * (pr - 60 * k), y: sy - stubP + 1 }, { x: x + s * (pr - 60 * k), y: sy + pcT + Math.min(h - c - 2, Math.max(8, h * 0.6)) }, "STEEL");
      }
      pen.text({ x: sx, y: sy - stubP - 3.5 }, 2.2, `pile Ø${piles.diameter / 10} cm — ${piles.pileBars}, spiral ${piles.pileSpiral}; bars anchored in the cap`, `خازوق قطر ${piles.diameter / 10} سم — ${arLabel(piles.pileBars)}، كانة حلزونية ${arLabel(piles.pileSpiral)}؛ يمتد تسليحه داخل الهامة`, "TEXT");
    }
    // starter bars (أشاير) of every column: down to the mesh, hooked outward along it
    for (const q of parts) {
      const qL = sW(q) * k, qx = sx + sAt(q) * k;
      for (const s of [-1, 1]) {
        const xb = qx + s * (qL / 2 - 25 * k);
        pen.line({ x: xb, y: sy + pcT + h + stub }, { x: xb, y: yb + 2.2 }, "STEEL");
        // the hook runs outward along the mesh, never past the footing's edge (cover kept)
        const room = s > 0 ? sx + SL / 2 - c - xb : xb - (sx - SL / 2 + c);
        pen.line({ x: xb, y: yb + 2.2 }, { x: xb + s * Math.max(0, Math.min(SL / 4, 12, qL, room - 0.5)), y: yb + 2.2 }, "STEEL");
      }
      // ties inside the footing hold the starter bars
      for (let yy = yb + 6; yy < sy + pcT + h - 1; yy += 6) pen.line({ x: qx - qL / 2 + 25 * k, y: yy }, { x: qx + qL / 2 - 25 * k, y: yy }, "STEEL");
    }
    // dimensions
    pen.text({ x: sx + SL / 2 + pc + 1.5, y: sy + pcT + h / 2 }, 2.2, `${f.h / 10}`, `${f.h / 10}`, "DIM", { align: "l" });
    pen.text({ x: sx + SL / 2 + pc + 1.5, y: sy + pcT / 2 }, 2.2, `${PCT / 10} PC`, `${PCT / 10} ع`, "DIM", { align: "l" });
    pen.text({ x: sx + SL / 2 + pc + 1.5, y: sy - 3 }, 2.4, `${alongY ? "B" : "L"} = ${(alongY ? f.B : f.L) / 10}`, `${alongY ? "B" : "L"} = ${(alongY ? f.B : f.L) / 10}`, "DIM", { align: "l" });
    {
      // the starter bars with their number and lengths (foundationDetailing.ts: the bar schedule orders the same)
      const st = col ? starterBars(col.bars, f.h, lapDiameters(inputs)) : null;
      const en = st ? `starters ${st.count}Φ${st.dia}: ${st.above / 10} cm above the footing (lap), leg ${st.leg / 10} cm on the mesh, L=${(st.length / 1000).toFixed(2)} m` : "starters as the column bars";
      const ar = st ? `أشاير ${st.count}Φ${st.dia}: تبرز ${st.above / 10} سم فوق القاعدة (وصلة)، ورجل ${st.leg / 10} سم على الشبكة، ط=${(st.length / 1000).toFixed(2)} م` : "أشاير كتسليح العمود";
      pen.text({ x: sx, y: sy + pcT + h + stub + 4 }, 2.2, en, ar, "TEXT");
    }
    pen.text({ x: sx, y: sy - (cap && piles ? Math.min(22, Math.max(12, piles.diameter * k)) + 8 : 8) }, 2.6, alongY ? "SECTION ALONG B" : "SECTION ALONG L", alongY ? "قطاع في اتجاه B" : "قطاع في اتجاه L", "TEXT", { bold: true });
  });
  // tie beams: schedule and a typical section on the left
  if (ties.length) {
    const x = AREA.x0 + 4, v = (en: string, ar: string) => ({ en, ar });
    let y = AREA.y1 - 6;
    const tt = [...new Map(ties.map((t) => [t.type, t])).values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }));
    y -= pen.table(x, y, ...withMarks([tieW * 0.12, tieW * 0.08, tieW * 0.2, tieW * 0.16, tieW * 0.15, tieW * 0.15, tieW * 0.14],
      [v("TYPE", "النوع"), v("No.", "العدد"), v("ROLE", "الوظيفة"), v("b×h cm", "القطاع سم"), v("TOP", "علوي"), v("BOTTOM", "سفلي"), v("STIRRUPS", "كانات")],
      tt.map((t) => [`${t.type}${t.ok ? "" : " !"}`, String(ties.filter((u) => u.type === t.type).length), t.role === "wall" ? v(`under wall ${t.wall / 10}`, `سمل تحت حائط ${t.wall / 10}`) : v("tie only", "شداد (ربط فقط)"), `${t.b / 10}×${t.h / 10}`, t.top.label, t.bottom.label, t.stirrups]),
      tt.map((t) => tieMarks(t.type))),
      v("TIE BEAMS SCHEDULE", "جدول الميدات"));
    // typical section of the deepest type
    const t0 = tt[0], ks = 1 / 20;
    const bw = t0.b * ks, bh = t0.h * ks;
    const sx = x + tieW / 2 - bw / 2, sy = y - 20 - bh;
    pen.begin(20, { x: sx, y: sy });
    pen.rect(sx, sy, bw, bh, "BEAM");
    pen.solidRect(sx, sy, bw, bh);
    pen.rect(sx + 1.5, sy + 1.5, bw - 3, bh - 3, "STEEL");
    const dots = (n: number, yy: number) => {
      for (let i = 0; i < n; i++) pen.circle({ x: sx + 2.5 + (i * (bw - 5)) / Math.max(1, n - 1), y: yy }, 0.6, "STEEL", true);
    };
    dots(Math.min(t0.bottom.count, 5), sy + 2.5);
    dots(Math.min(t0.top.count, 5), sy + bh - 2.5);
    pen.text({ x: sx + bw / 2, y: sy - 4 }, 2.4, `${t0.type} ${t0.b / 10}×${t0.h / 10} — 1:20`, `${arLabel(t0.type)} ${t0.b / 10}×${t0.h / 10} — 1:20`, "TEXT", { bold: true });
    pen.end();
    const notes = [
      v("Tie beams join every two neighbouring footings at their top; their bars run into the column starter zone a lap length.", "الميدات تربط كل قاعدتين متجاورتين من الأعلى؛ ويمتد تسليحها داخل منطقة قضبان انتظار العمود بطول وصلة."),
      v("ROLE: a beam under a ground-floor wall (سمل) carries that wall as well as tying the footings; a tie (شداد) only ties them. Its width follows the wall on it.", "الوظيفة: السمل تحت حائط الدور الأرضي يحمل الحائط ويربط القواعد؛ والشداد يربط القواعد فقط. وعرض السمل يتبع الحائط الذي فوقه."),
      v("Only the walls on the column lines have a beam here. A ground-floor wall that is NOT on a column line stands on the slab on grade unless the engineer adds a beam under it: such beams are not designed by the platform.", "الميدات هنا تحت الحوائط الواقعة على خطوط الأعمدة فقط. حائط الدور الأرضي غير الواقع على خط أعمدة يرتكز على بلاطة الأرضية ما لم يضف المهندس سملاً تحته: هذه السملات لا تصممها المنصة."),
      v("The floor slab on grade is separate.", "بلاطة الأرضية على التربة منفصلة."),
      v(`Tie force ${Math.round(TIE_BEAM.tieShare * 100)} % of the larger column load (seismic tie), half each face.`, `قوة ربط ${Math.round(TIE_BEAM.tieShare * 100)}% من حمل العمود الأكبر (ربط ضد الزلازل)، نصفها في كل وجه.`),
    ];
    wrapNotes(pen, x, sy - 10, tieW, notes, 2.4);
    pen.line({ x: AREA.x0 + tieW + 5, y: AREA.y0 }, { x: AREA.x0 + tieW + 5, y: AREA.y1 }, "TABLE");
  }
  void inputs;
  return { no, title, scale: sc, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/**
 * Stair details: a longitudinal section of each stair type (the flight and
 * its landing as one waist slab between the floor beam and the landing beam),
 * with the steps, the bottom bars along the soffit crossing at the knee, top
 * bars over both supports and the distribution bars; and the stair schedule.
 */
function stairTypes(design: DesignResult) {
  const seen = new Set<string>();
  return (design.stairs ?? []).filter((s) => {
    const key = `${s.span}|${s.t}|${s.main.label}|${s.going}|${s.riser}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const STAIRS_PER_SHEET = 2;
function stairSheet(meta: SheetMeta, layout: Layout, design: DesignResult, inputs: DesignInputs, no: string, page = 0, pages = 1, raised: ReturnType<typeof groundRise> = null): DrawingSheet {
  const pen = new Pen();
  const part = pages > 1 ? ` (${page + 1}/${pages})` : "";
  const title = { en: `STAIR DETAILS${part}`, ar: `تفاصيل السلالم${part}` };
  // one section per different design
  const seen = new Set<string>();
  const types = (design.stairs ?? []).filter((s) => {
    const key = `${s.span}|${s.t}|${s.main.label}|${s.going}|${s.riser}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const first = page * STAIRS_PER_SHEET;
  const shown = types.slice(first, first + STAIRS_PER_SHEET);
  const tableW = (AREA.x1 - AREA.x0) * 0.42;
  const secX0 = AREA.x0 + tableW + 20;
  const secW = AREA.x1 - secX0 - 10;
  const slotH = (AREA.y1 - AREA.y0 - 20) / Math.max(1, shown.length);
  // the largest usual scale that fits every section (with room for the beams and labels)
  const need = Math.max(1, ...shown.map((s) => (s.span + 600) / (secW - 30)), ...shown.map((s) => (s.risers * s.riser) / 2 / (slotH - 70)));
  const sc = [20, 25, 30, 40, 50].find((v) => v >= need) ?? 50;
  frame(pen, meta, no, title, `1:${sc}`);
  const k = 1 / sc;
  shown.forEach((s, idx) => {
    const name = `ST${first + idx + 1}`;
    // (a flight whose two ends the plan shows is drawn as it is: its span is taken one going longer, on the safe side)
    const treads = s.flightRisers ? s.flightRisers - 1 : Math.max(1, Math.round((s.span - s.width) / s.going));
    const run = treads * s.going * k, landing = s.flightRisers ? s.width * k : (s.span - treads * s.going) * k;
    const rise = (treads + 1) * s.riser * k;
    const t = s.t * k;
    const beam = 250 * k, beamH = 500 * k;
    // the landing beam as designed (never drawn shallower than the bars' legs in it need)
    const lbH = Math.max(500, s.landingBeam?.h ?? 500) * k;
    const total = run + landing + 2 * beam;
    const x0 = secX0 + Math.max(0, (secW - total) / 2) + beam;
    // centred in its slot (slots stack from the top of the sheet)
    const y0 = AREA.y1 - 10 - (idx + 1) * slotH + (slotH - rise) / 2 + 10;
    const cosT = s.going / Math.hypot(s.going, s.riser);
    const tv = t / cosT; // waist thickness measured vertically
    const slope = s.riser / s.going; // the pitch line through the steps' inner corners
    // steps (nosings from the bottom floor up to the landing)
    let px = x0, py = y0;
    for (let i = 0; i <= treads; i++) {
      const ny = py + s.riser * k;
      pen.line({ x: px, y: py }, { x: px, y: ny }, "COLUMN");
      const nx = i < treads ? px + s.going * k : px;
      if (i < treads) pen.line({ x: px, y: ny }, { x: nx, y: ny }, "COLUMN");
      px = nx;
      py = ny;
    }
    const top = y0 + rise; // landing level
    // landing slab top and bottom
    pen.line({ x: x0 + run, y: top }, { x: x0 + run + landing, y: top }, "COLUMN");
    // waist soffit, parallel to the pitch line, from the bottom beam to the knee
    const soffitAt = (x: number) => y0 + (x - x0) * slope - tv;
    const knee = x0 + (top - t + tv - y0) / slope; // where the soffit meets the landing bottom
    pen.line({ x: knee, y: top - t }, { x: x0 + run + landing, y: top - t }, "COLUMN");
    pen.line({ x: x0, y: soffitAt(x0) }, { x: knee, y: soffitAt(knee) }, "COLUMN");
    // supports: floor beam at the foot, landing beam at the far end
    pen.rect(x0 - beam, y0 - beamH, beam, beamH, "BEAM");
    pen.rect(x0 + run + landing, top - lbH, beam, lbH, "BEAM");
    if (s.landingBeam) {
      const lb = s.landingBeam, lx = x0 + run + landing + beam + 2;
      const lines: [string, string][] = [
        [`LANDING BEAM ${lb.b / 10}×${lb.h / 10}, span ${(lb.span / 1000).toFixed(2)} m${lb.ok ? "" : " !"}`, `كمرة البسطة ${lb.b / 10}×${lb.h / 10}، بحر ${(lb.span / 1000).toFixed(2)} م${lb.ok ? "" : " !"}`],
        [`bottom ${lb.bottom.label} — top ${lb.top.label}`, `سفلي ${arLabel(lb.bottom.label)} — علوي ${arLabel(lb.top.label)}`],
        [`stirrups ${lb.stirrups} — end reaction ${Math.round(lb.vu)} kN`, `كانات ${arLabel(lb.stirrups)} — رد فعل الطرف ${Math.round(lb.vu)} ك.ن`],
      ];
      lines.forEach(([en, ar], i) => pen.text({ x: lx, y: top - 4 - i * 3.4 }, 2.1, en, ar, "TEXT", { align: "l" }));
    }
    pen.line({ x: x0 - beam - 15, y: y0 }, { x: x0, y: y0 }, "COLUMN");
    pen.text({ x: x0 - beam - 8, y: y0 + 1.5 }, 2.4, "floor", "الدور", "TEXT");
    // the concrete: the two beams, and the flight with its steps and the landing as one outline
    const xR = x0 + run + landing + beam; // far face of the landing beam
    pen.solidRect(x0 - beam, y0 - beamH, beam, beamH);
    pen.solidRect(x0 + run + landing, top - lbH, beam, lbH);
    {
      const poly: Pt[] = [{ x: x0, y: soffitAt(x0) }, { x: x0, y: y0 }];
      let qx = x0, qy = y0;
      for (let i = 0; i <= treads; i++) {
        qy += s.riser * k;
        poly.push({ x: qx, y: qy });
        if (i < treads) {
          qx += s.going * k;
          poly.push({ x: qx, y: qy });
        }
      }
      poly.push({ x: x0 + run + landing, y: top }, { x: x0 + run + landing, y: top - t }, { x: knee, y: top - t });
      pen.solid(poly);
    }
    // bars (25 mm cover to the bar centre line)
    const c = 25 * k;
    const sb = (x: number) => soffitAt(x) + c; // bottom bars, along the soffit
    const wt = (x: number) => y0 + (x - x0) * slope - c; // top bars, just under the step corners
    const ld = 40 * 12 * k; // development length past the knee (40 Φ)
    // flight bottom bar: from a leg in the floor beam, along the soffit, through the
    // knee into the landing up to its top cover, then along the landing top
    const xLeg = x0 - beam + c;
    // it ends a little under the landing's top bars (and their distribution bars), not on them
    const yAnchor = top - 2.2 * c;
    const xa = x0 + (yAnchor + tv - c - y0) / slope; // where sb(x) reaches that level
    pen.line({ x: xLeg, y: y0 - beamH + c }, { x: xLeg, y: sb(xLeg) }, "STEEL");
    pen.line({ x: xLeg, y: sb(xLeg) }, { x: xa, y: yAnchor }, "STEEL");
    pen.line({ x: xa, y: yAnchor }, { x: Math.min(xa + ld, xR - 2.2 * c), y: yAnchor }, "STEEL");
    // landing bottom bar: from a leg in the landing beam along the landing soffit,
    // through the knee and up into the flight near its top face (the bars cross)
    pen.line({ x: xR - c, y: top - beamH + c }, { x: xR - c, y: top - t + c }, "STEEL");
    pen.line({ x: xR - c, y: top - t + c }, { x: knee, y: top - t + c }, "STEEL");
    const xb = Math.max(x0, knee - ld * cosT);
    pen.line({ x: knee, y: top - t + c }, { x: xb, y: Math.min(top - t + c, wt(xb)) }, "STEEL");
    // top bars over both supports, a quarter of the span in, each with a leg down into its beam
    const span = run + landing;
    const tl = span / 4;
    const xT1 = x0 - beam + 2.2 * c; // the leg in the floor beam, clear of the bottom bar's
    pen.line({ x: xT1, y: y0 - beamH * 0.6 }, { x: xT1, y: y0 - c }, "STEEL");
    pen.line({ x: xT1, y: y0 - c }, { x: x0, y: y0 - c }, "STEEL");
    pen.line({ x: x0, y: y0 - c }, { x: x0 + tl, y: wt(x0 + tl) }, "STEEL");
    const xT2 = xR - 2.2 * c;
    const endT2 = Math.max(x0 + run + c, x0 + run + landing - tl); // stays in the landing
    pen.line({ x: xT2, y: top - beamH * 0.6 }, { x: xT2, y: top - c }, "STEEL");
    pen.line({ x: xT2, y: top - c }, { x: endT2, y: top - c }, "STEEL");
    // distribution bars (فرش): on the inner side of every layer of main bars
    for (let x = x0 + 4; x < knee - 2; x += 6) pen.circle({ x, y: sb(x) + 0.9 }, 0.45, "STEEL", true);
    for (let x = x0 + run + 3; x < x0 + run + landing - 2; x += 6) pen.circle({ x, y: top - t + c + 0.9 }, 0.45, "STEEL", true);
    for (let x = x0 + 3; x < x0 + tl - 1; x += 6) pen.circle({ x, y: wt(x) - 0.9 }, 0.45, "STEEL", true);
    for (let x = endT2 + 2; x < x0 + run + landing - 1; x += 6) pen.circle({ x, y: top - c - 0.9 }, 0.45, "STEEL", true);
    // labels
    const mid = x0 + run * 0.45;
    pen.line({ x: mid, y: sb(mid) }, { x: mid + 8, y: sb(mid) - 14 }, "TEXT");
    pen.text({ x: mid + 9, y: sb(mid) - 15 }, 2.6, `bottom ${s.main.label}`, `سفلي ${arLabel(s.main.label)}`, "TEXT", { align: "l" });
    pen.text({ x: mid + 9, y: sb(mid) - 19 }, 2.4, `distribution ${s.distribution.label}`, `توزيع ${arLabel(s.distribution.label)}`, "TEXT", { align: "l" });
    pen.line({ x: x0 + tl * 0.6, y: y0 + tl * 0.6 * slope - c }, { x: x0 + tl * 0.6 - 6, y: y0 + tl * 0.6 * slope + 10 }, "TEXT");
    pen.text({ x: x0 + tl * 0.6 - 7, y: y0 + tl * 0.6 * slope + 11 }, 2.4, `top ${s.top.label}`, `علوي ${arLabel(s.top.label)}`, "TEXT", { align: "r" });
    pen.text({ x: x0 + run + landing - tl / 2, y: top + 2 }, 2.4, `top ${s.top.label}`, `علوي ${arLabel(s.top.label)}`, "TEXT");
    // dimensions
    pen.line({ x: x0, y: y0 - beamH - 6 }, { x: x0 + run, y: y0 - beamH - 6 }, "DIM");
    pen.text({ x: x0 + run / 2, y: y0 - beamH - 10 }, 2.4, `${treads} × ${s.going} = ${treads * s.going}`, `${treads} × ${s.going} = ${treads * s.going}`, "DIM");
    pen.line({ x: x0 + run, y: y0 - beamH - 6 }, { x: x0 + run + landing, y: y0 - beamH - 6 }, "DIM");
    pen.text({ x: x0 + run + landing / 2, y: y0 - beamH - 10 }, 2.4, `landing ${Math.round(landing * sc)}`, `بسطة ${Math.round(landing * sc)}`, "DIM");
    pen.text({ x: x0 + run + landing + beam + 3, y: (y0 + top) / 2 }, 2.4, `${treads + 1} × ${s.riser}`, `${treads + 1} × ${s.riser}`, "DIM", { align: "l" });
    pen.text({ x: x0 + run * 0.25, y: soffitAt(x0 + run * 0.25) - 4 }, 2.4, `t = ${s.t / 10} cm`, `t = ${s.t / 10} سم`, "DIM");
    pen.text({ x: x0 + run / 2, y: y0 - beamH - 18 }, 4, `${name} — SECTION 1:${sc}`, `${name} — قطاع 1:${sc}`, "TEXT", { bold: true });
  });
  // schedule and notes on the left
  const x = AREA.x0 + 4;
  let y = AREA.y1 - 6;
  const v = (en: string, ar: string) => ({ en, ar });
  // (a type's rows in the bar schedule: the flights of every stair of this design, and their landing beams)
  const sameStair = (s: (typeof types)[number]) => new Set((design.stairs ?? []).filter((q) => q.span === s.span && q.t === s.t && q.main.label === s.main.label && q.going === s.going && q.riser === s.riser).flatMap((q) => [q.id, `${q.id}-LB`]));
  y -= pen.table(x, y, ...withMarks([tableW * 0.1, tableW * 0.13, tableW * 0.1, tableW * 0.17, tableW * 0.17, tableW * 0.17, tableW * 0.16],
    [v("TYPE", "النوع"), v("SPAN m", "البحر م"), v("t cm", "السمك سم"), v("STEPS", "الدرج"), v("BOTTOM", "سفلي"), v("TOP", "علوي"), v("DIST.", "توزيع")],
    types.map((s, i) => [`ST${i + 1}${s.ok ? "" : " !"}`, (s.span / 1000).toFixed(2), String(s.t / 10), `${s.riser}/${s.going}`, s.main.label, s.top.label, s.distribution.label]),
    types.map((s) => { const ids = sameStair(s); return barMarks((r) => r.element === "stair" && ids.has(r.mark)); })),
    v("STAIR SCHEDULE", "جدول السلالم"));
  const notes = [
    v("Flight and landing act as one waist slab simply supported between the floor beam and the landing beam (wL²/8, on the safe side).", "الشاحط والبسطة بلاطة واحدة بسيطة الارتكاز بين كمرة الدور وكمرة البسطة (wL²/8 في جانب الأمان)."),
    v(`The risers are taken for a storey ${((types[0].storey ?? inputs.floorHeight) / 1000).toFixed(2)} m high: a storey of another height needs its own number of steps, on the architect's drawing.`, `القوائم محسوبة على دور ارتفاعه ${((types[0].storey ?? inputs.floorHeight) / 1000).toFixed(2)} م: الدور الذي يختلف ارتفاعه يلزمه عدد درجات خاص به على رسم المعماري.`),
    ...(raised ? [v(`Ground floor taken ${(raised.rise / 1000).toFixed(2)} m above the foot of the entrance's steps (${raised.risers} risers of ${Math.round(raised.riser)} mm): the stair is drawn alike on every floor and climbs ${(inputs.floorHeight / 1000).toFixed(2)} m. No level is read from the plan: confirm with the architect. Walls holding the fill between the two levels are not designed here.`, `أُخذ منسوب الدور الأرضي أعلى من بداية درج المدخل بمقدار ${(raised.rise / 1000).toFixed(2)} م (${raised.risers} قوائم × ${Math.round(raised.riser)} مم)، لأن السلم مرسوم بالشكل نفسه في كل الأدوار ويصعد ${(inputs.floorHeight / 1000).toFixed(2)} م. لم يُقرأ منسوب من المسقط: يؤكَّد مع المعماري. والحوائط الساندة للردم بين المنسوبين غير مصممة هنا.`)] : []),
    v("At the knee the bottom bars of the flight and of the landing cross and continue a development length — never bend one bar around the inner corner.", "عند الكسرة يتقاطع التسليح السفلي للشاحط والبسطة ويمتد كلٌّ منهما طول تماسك — ويُمنع ثني السيخ حول الركن الداخلي."),
    v(`Steps cast with the waist; live load ${stairLiveMin(inputs.buildingType, inputs.floors)} kN/m² at least.`, `تُصبّ الدرجات مع البلاطة؛ الحمل الحي ${stairLiveMin(inputs.buildingType, inputs.floors)} كن/م² على الأقل.`),
    v("The landing beam spans across the stair and carries half of each flight's load (taken over its whole length, on the safe side). Its two ends stand at mid-height of the storey: see the supports below.", "كمرة البسطة تمتد بعرض السلم وتحمل نصف حمل كل قلبة (مأخوذاً على طولها كله في جانب الأمان). ويرتكز طرفاها عند منتصف ارتفاع الدور: انظر الركائز أدناه."),
    ...(design.stairs ?? []).flatMap((s) => {
      const u = s.supports;
      if (!u) return [v(`${s.id}: its supports are not known from this plan (turned, or one flight read). The engineer places the floor beam and the landing beam's supports.`, `${s.id}: ركائزه غير معروفة من هذا المسقط (مائل، أو قُرئت منه قلبة واحدة). يحدد المهندس كمرة الدور وركائز كمرة البسطة.`)];
      const m = (g: number) => (g / 1000).toFixed(2), out = [];
      out.push(u.floor
        ? v(`${s.id}: the flights' foot rests on floor beam ${beamName(layout, design, u.floor.beam).en}, designed for their reaction (${u.floor.reaction} kN ultimate) besides its floor load.${u.floor.gap > FOOT_ON ? ` THE FOOT STANDS ${m(u.floor.gap)} m FROM THAT BEAM: add a beam under it.` : ""}`, `${s.id}: ترتكز بداية القلبات على كمرة الدور ${beamName(layout, design, u.floor.beam).ar}، وقد صُمِّمت على رد فعلها (${u.floor.reaction} ك.ن أقصى) إضافة إلى حمل الدور.${u.floor.gap > FOOT_ON ? ` بداية القلبة تبعد ${m(u.floor.gap)} م عن هذه الكمرة: تُضاف كمرة أسفلها.` : ""}`)
        : v(`${s.id}: NO FLOOR BEAM NEAR THE FLIGHTS' FOOT: add one.`, `${s.id}: لا توجد كمرة دور قرب بداية القلبات: تُضاف كمرة.`));
      if (u.ends.length) {
        const bad = u.ends.filter((e) => !e.held);
        out.push(bad.length
          ? v(`${s.id}: NO COLUMN UNDER ${bad.length === 2 ? "EITHER END" : "ONE END"} OF THE LANDING BEAM (nearest: ${bad.map((e) => `${columnName(layout, e.column).en} at ${m(e.gap)} m`).join(", ")}). A column or a stub column on the floor beam is needed, for ${Math.round(s.landingBeam.vu)} kN.`, `${s.id}: لا يوجد عمود أسفل ${bad.length === 2 ? "طرفي" : "أحد طرفي"} كمرة البسطة (الأقرب: ${bad.map((e) => `${columnName(layout, e.column).ar} على بعد ${m(e.gap)} م`).join("، ")}). يلزم عمود أو شمعة على كمرة الدور لحمل ${Math.round(s.landingBeam.vu)} ك.ن.`)
          : v(`${s.id}: the landing beam's ends stand on ${u.ends.map((e) => columnName(layout, e.column).en).join(" and ")}, ${Math.round(s.landingBeam.vu)} kN each.`, `${s.id}: يرتكز طرفا كمرة البسطة على ${u.ends.map((e) => columnName(layout, e.column).ar).join(" و")}، بمقدار ${Math.round(s.landingBeam.vu)} ك.ن لكل طرف.`));
      }
      return out;
    }),
  ];
  if (types.length > 2) notes.push(v("Sections drawn for the first two types; the others follow the schedule.", "القطاعات لأول نوعين، والباقي حسب الجدول."));
  if (types.some((s) => !s.ok)) notes.unshift(v("Types marked ! need a thicker waist slab.", "الأنواع المعلَّمة بعلامة ! تحتاج إلى سُمك أكبر."));
  wrapNotes(pen, x, y - 4, tableW, notes, 2.6);
  return { no, title, scale: sc, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** Basement retaining wall: a typical vertical section with its bars, and the table. */
function basementWallSheet(meta: SheetMeta, design: DesignResult, no: string): DrawingSheet {
  const pen = new Pen();
  const w = design.basement!.wall;
  const title = { en: "BASEMENT RETAINING WALL", ar: "الجدار الساند للقبو" };
  const sc = 25; // section scale
  frame(pen, meta, no, title, `1:${sc}`);
  const k = 1 / sc; // mm → paper mm
  const H = w.H * k, t = w.t * k, raftT = 600 * k, toe = 600 * k, topSlab = 200 * k;
  // section on the right half: soil on the right of the wall, basement on the left
  const x0 = AREA.x0 + (AREA.x1 - AREA.x0) * 0.62, yb = AREA.y0 + 60;
  // raft under the wall
  pen.rect(x0 - 3 * toe, yb - raftT, 4 * toe + t, raftT, "COLUMN");
  pen.solidRect(x0 - 3 * toe, yb - raftT, 4 * toe + t, raftT);
  // wall
  pen.rect(x0, yb, t, H, "COLUMN");
  pen.solidRect(x0, yb, t, H);
  // ground-floor slab on top
  pen.rect(x0 - 3 * toe, yb + H, 3 * toe + t, topSlab, "COLUMN");
  pen.solidRect(x0 - 3 * toe, yb + H, 3 * toe + t, topSlab);
  // soil: short hatched lines on the earth side
  for (let y = yb; y < yb + H - 2; y += 4) pen.line({ x: x0 + t + 1, y }, { x: x0 + t + 5, y: y + 3 }, "PC");
  pen.line({ x: x0 + t, y: yb + H }, { x: x0 + t + 30, y: yb + H }, "PC");
  pen.text({ x: x0 + t + 18, y: yb + H / 2 }, 3, "SOIL", "ردم / تربة", "TEXT");
  pen.text({ x: x0 - 3 * toe / 2, y: yb + H / 2 }, 3, "BASEMENT", "البدروم", "TEXT");
  // bars: outside face (earth), inside face, dowels into the raft
  const c = 50 * k;
  pen.line({ x: x0 + t - c, y: yb - raftT + c }, { x: x0 + t - c, y: yb + H + topSlab - c }, "STEEL");
  pen.line({ x: x0 + t - c, y: yb - raftT + c }, { x: x0 - 1.5 * toe, y: yb - raftT + c }, "STEEL");
  pen.line({ x: x0 + c, y: yb - raftT + c }, { x: x0 + c, y: yb + H + topSlab - c }, "STEEL");
  pen.line({ x: x0 + c, y: yb - raftT + c }, { x: x0 + c + 1.2 * toe, y: yb - raftT + c }, "STEEL");
  for (let y = yb + 3; y < yb + H - 1; y += 6) {
    pen.circle({ x: x0 + t - c - 0.9, y }, 0.5, "STEEL", true);
    pen.circle({ x: x0 + c + 0.9, y }, 0.5, "STEEL", true);
  }
  // labels with leaders
  const lab = (y: number, fromX: number, toX: number, en: string, ar: string) => {
    pen.line({ x: fromX, y }, { x: toX, y }, "TEXT");
    pen.text({ x: toX + (toX > fromX ? 1 : -1), y: y - 1 }, 2.6, en, ar, "TEXT", { align: toX > fromX ? "l" : "r" });
  };
  lab(yb + H * 0.25, x0 + t - c, x0 + t + 40, `outside (earth) ${w.outside.label}`, `الوجه الخارجي (جهة الردم) ${arLabel(w.outside.label)}`);
  lab(yb + H * 0.6, x0 + c, x0 - 3 * toe - 8, `inside ${w.inside.label}`, `الوجه الداخلي ${arLabel(w.inside.label)}`);
  lab(yb + H * 0.8, x0 + c + 0.9, x0 - 3 * toe - 8, `horizontal each face ${w.horizontal.label}`, `أفقي لكل وجه ${arLabel(w.horizontal.label)}`);
  // dimensions
  pen.line({ x: x0 + t + 34, y: yb }, { x: x0 + t + 34, y: yb + H }, "DIM");
  pen.text({ x: x0 + t + 36, y: yb + H / 2 + 8 }, 2.6, `H = ${(w.H / 1000).toFixed(2)} m`, `H = ${(w.H / 1000).toFixed(2)} م`, "DIM", { align: "l" });
  pen.line({ x: x0, y: yb + H + topSlab + 4 }, { x: x0 + t, y: yb + H + topSlab + 4 }, "DIM");
  pen.text({ x: x0 + t / 2, y: yb + H + topSlab + 6 }, 2.6, `t = ${w.t / 10} cm`, `t = ${w.t / 10} سم`, "DIM");
  pen.text({ x: x0 + t / 2, y: yb - raftT - 8 }, 4, `TYPICAL SECTION  1:${sc}`, `قطاع نموذجي  1:${sc}`, "TEXT", { bold: true });
  // table and notes on the left
  const x = AREA.x0 + 4, panelW = (AREA.x1 - AREA.x0) * 0.4;
  let y = AREA.y1 - 6;
  const v = (en: string, ar: string) => ({ en, ar });
  const wallMarks = barMarks((r) => r.element === "wall" && r.mark === "W");
  y -= pen.table(x, y, [panelW * 0.6, panelW * 0.4], [v("ITEM", "البند"), v("VALUE", "القيمة")], [
    [v("Retained height", "ارتفاع الردم"), `${(w.H / 1000).toFixed(2)} m`],
    [v("Wall thickness", "سمك الحائط"), `${w.t / 10} cm`],
    [v("Ultimate pressure at the base", "الضغط الأقصى عند القاعدة"), `${w.pBase.toFixed(1)} kN/m²`],
    [v("Surcharge pressure", "ضغط الحمل الإضافي"), `${w.qSur.toFixed(1)} kN/m²`],
    [v("Moment at the base (earth face)", "العزم عند القاعدة (ناحية الردم)"), `${w.mBase.toFixed(1)} kN.m/m`],
    [v("Span moment (inside face)", "عزم البحر (الوجه الداخلي)"), `${w.mSpan.toFixed(1)} kN.m/m`],
    [v("Shear at the base", "القص عند القاعدة"), `${w.vBase.toFixed(1)} kN/m`],
    [v("Outside vertical", "رأسي خارجي"), w.outside.label],
    [v("Inside vertical", "رأسي داخلي"), w.inside.label],
    [v("Horizontal, each face", "أفقي لكل وجه"), w.horizontal.label],
    [v("Wall length around the basement", "طول الجدار حول البدروم"), `${w.perimeter.toFixed(1)} m`],
    ...(wallMarks ? [[BAR_MARK_HEAD, wallMarks]] : []),
  ], v("RETAINING WALL DESIGN", "تصميم حائط السند"));
  const u = design.basement!.uplift;
  if (u) {
    y -= 4;
    y -= pen.table(x, y, [panelW * 0.6, panelW * 0.4], [v("ITEM", "البند"), v("VALUE", "القيمة")], [
      [v("Water head under the floor", "عمق المياه تحت الأرضية"), `${u.head} m`],
      [v("Water uplift", "ضغط المياه إلى الأعلى"), `${u.uplift} kN`],
      [v("Permanent weight", "وزن المبنى الدايم"), `${u.weight} kN`],
      [v("Safety factor (≥ 1.1)", "معامل الأمان (≥ 1.1)"), `${u.fs}${u.ok ? "" : " !"}`],
      [v("Basement floor thickness, not less than", "سُمك أرضية البدروم، لا يقل عن"), `${u.floorT / 10} cm`],
      [v("Floor steel, top and bottom, each way", "حديد الأرضية فوق وتحت في الاتجاهين"), u.top.label],
      ...(u.punch ? [[v("Punching round the worst column (≤ 1)", "الاختراق حول أسوأ عمود (≤ 1)"), `${u.punch.ratio.toFixed(2)} (${u.punch.id})`] as [{ en: string; ar: string }, string]] : []),
    ], v("WATER UPLIFT", "ضغط المياه تحت البدروم"));
  }
  const notes = [
    v("Wall fixed in the raft and propped by the ground-floor slab; at-rest earth pressure (K0 = 0.5), surcharge 10 kN/m².", "الجدار مثبت في اللبشة ومسنود على سقف البدروم؛ ضغط التربة في حالة السكون (K0 = 0.5)، وحمل إضافي 10 كن/م²."),
    v("Outside bars continue into the raft as dowels; laps staggered.", "تسليح الوجه الخارجي يمتد داخل اللبشة كقضبان انتظار، والوصلات بالتبادل."),
    v("Waterproofing on the earth face and a water stop at the raft joint.", "عزل رطوبة على الوجه الخارجي، ومانع تسرب مائي (Water stop) عند وصلة اللبشة."),
    v("Backfill in layers and only after the ground-floor slab is cast.", "الردم على طبقات، وبعد صب سقف البدروم فقط."),
  ];
  if (!w.ok) notes.unshift(v("Wall needs review: steel or shear exceeds the limits at this thickness.", "الجدار يحتاج إلى مراجعة: التسليح أو القص أكبر من المسموح بهذا السُمك."));
  if (u) notes.push(v("Where the foundations are a raft, the raft is this floor: its own sheet gives its thickness and steel, and the greater of the two is built.", "إذا كان الأساس لبشة فهي نفسها أرضية البدروم: سُمكها وتسليحها في لوحتها، وينفَّذ الأكبر من الاثنين."));
  if (u?.needsAnchors) notes.unshift(v("NOT SAFE AGAINST FLOATING: tension piles or ground anchors required (geotechnical design).", "غير آمن ضد الطفو: تلزم خوازيق شد أو مثبّتات أرضية (تصميم جيوتقني)."));
  else if (u && !u.ok) notes.unshift(v("Weight below 1.1 × water uplift: thicken the floor or add tension piles.", "الوزن أقل من 1.1 × ضغط المياه: زِد سُمك الأرضية أو نفّذ خوازيق شد."));
  wrapNotes(pen, x, y - 4, panelW, notes, 2.6, { boldFirst: !w.ok || (!!u && !u.ok) });
  return { no, title, scale: sc, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** half the width of the widest beam along each side of a panel, mm (0: no beam there) */
export function beamHalves(layout: Layout, design: DesignResult, p: Layout["slabs"][number]): Record<Side, number> {
  const out: Record<Side, number> = { left: 0, right: 0, bottom: 0, top: 0 };
  const by = new Map(design.beams.map((b) => [b.id, b]));
  for (const bm of layout.beams) {
    const d = by.get(bm.id);
    if (!d) continue;
    const X = bm.axis === "X", at = X ? (bm.a.y + bm.b.y) / 2 : (bm.a.x + bm.b.x) / 2;
    const lo = Math.min(X ? bm.a.x : bm.a.y, X ? bm.b.x : bm.b.y), hi = Math.max(X ? bm.a.x : bm.a.y, X ? bm.b.x : bm.b.y);
    if (Math.min(hi, X ? p.max.x : p.max.y) - Math.max(lo, X ? p.min.x : p.min.y) < 100) continue;
    for (const [side, edge] of (X ? [["bottom", p.min.y], ["top", p.max.y]] : [["left", p.min.x], ["right", p.max.x]]) as [Side, number][])
      if (Math.abs(at - edge) <= 50) out[side] = Math.max(out[side], d.b / 2);
  }
  return out;
}

/**
 * A hourdi panel drawn the way Egyptian engineers draw it: the hollow blocks
 * as rectangles in rows, the 10 cm gaps between them are the ribs; long
 * blocks in rows for one-way ribs, square blocks for two-way ribs. Blocks stop
 * short of the beams (solid zone). Rib bars and the panel tag in the middle.
 */
function drawRibbedPanel(pen: Pen, m: ReturnType<typeof planMapping>, p: Layout["slabs"][number], s: SlabDesign, openings: NonNullable<Layout["openings"]>, halves: Record<Side, number>, tag: (bar: "rib" | "top" | "top-edges") => void = () => {}) {
  const rib = s.rib!;
  /** the mesh in the topping has no mark of its own on the panel: its name, with its bars' numbers */
  const mesh = (at: Pt, h: number) => { pen.text(at, h, `MESH ${s.top.label}`, `شبكة ${arLabel(s.top.label)}`, "SLAB-TOP"); tag("top-edges"); };
  // solid zone from the beams' axes (mm): 30 cm, or the design's wider one at that side — and never inside a beam's own width
  const solid = Math.max(SOLID_FROM_AXIS, rib.solidStrip ?? 0), zone = { left: solidFrom(rib, "left"), right: solidFrom(rib, "right"), bottom: solidFrom(rib, "bottom"), top: solidFrom(rib, "top") };
  const from = (k: Side) => blocksFrom(zone[k], halves[k]);
  // said on the sheet in each wide zone, between the beam's face and the blocks (not over a hidden beam that fills it): the blocks stop this far from that beam
  for (const k of ["bottom", "top", "left", "right"] as const) {
    if (zone[k] <= SOLID_FROM_AXIS || zone[k] < halves[k] + 200) continue;
    const mark = (halves[k] + zone[k]) / 2;
    const mid = { x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2 }, flat = k === "bottom" || k === "top";
    const c = m.P({ x: k === "left" ? p.min.x + mark : k === "right" ? p.max.x - mark : mid.x, y: k === "bottom" ? p.min.y + mark : k === "top" ? p.max.y - mark : mid.y });
    pen.text(c, 1.9, `SOLID ${zone[k] / 10} cm FROM BEAM (AXIS)`, `مصمت ${zone[k] / 10} سم من الكمرات (من المحور)`, "SLAB-BOT", { bold: true, ...(flat ? {} : { rot: 90 }) });
  }
  const x0 = p.min.x + from("left"), x1 = p.max.x - from("right"), y0 = p.min.y + from("bottom"), y1 = p.max.y - from("top");
  if (x1 - x0 < LEAST_BLOCKS || y1 - y0 < LEAST_BLOCKS) {
    const c = m.P({ x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2 });
    pen.text(c, 1.9, `${p.id} SOLID t=${s.thickness / 10}`, `${p.id} مصمتة ت=${s.thickness / 10}`, "SLAB-BOT", { bold: true });
    pen.label({ x: c.x, y: c.y - 3 }, 1.7, rib.bars, "SLAB-TOP");
    tag("rib");
    if (rib.top) { pen.label({ x: c.x, y: c.y - 5.6 }, 1.7, rib.top, "SLAB-TOP"); tag("top"); }
    mesh({ x: c.x, y: c.y - (rib.top ? 8.2 : 5.6) }, 1.7);
    return;
  }
  const pitch = rib.spacing, blockW = rib.spacing - rib.width;
  const blockLen = rib.dir === "both" ? blockW : 1000; // long blocks drawn per metre along the rib
  // no blocks in an elevator shaft or light well (plus a solid ring around it)
  const inOpening = (ax: number, ay: number, bx: number, by: number) =>
    openings.some((o) => ax < o.at.x + o.w / 2 + 300 && bx > o.at.x - o.w / 2 - 300 && ay < o.at.y + o.h / 2 + 300 && by > o.at.y - o.h / 2 - 300);
  // a panel that is not its rectangle (a sloped wall or the engineer cut it): a block only where it lies wholly in
  // the outline, and the solid zone away from the outline's own edges as from the beams
  const outline = p.poly && p.poly.length >= 3 ? p.poly : null;
  const awayFromEdges = (q: Pt) => !outline || outline.every((u, k) => {
    const v = outline[(k + 1) % outline.length], dx = v.x - u.x, dy = v.y - u.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((q.x - u.x) * dx + (q.y - u.y) * dy) / l2)) : 0;
    // (an edge that is one of the panel's own sides asks for that side's zone, a sloped one for the widest)
    const own = Math.abs(dx) < 1 ? (u.x < (p.min.x + p.max.x) / 2 ? zone.left : zone.right) : Math.abs(dy) < 1 ? (u.y < (p.min.y + p.max.y) / 2 ? zone.bottom : zone.top) : solid;
    return Math.hypot(q.x - (u.x + t * dx), q.y - (u.y + t * dy)) >= own - 1;
  });
  const rect = (ax: number, ay: number, bx: number, by: number) => {
    if (inOpening(ax, ay, bx, by)) return;
    if (rib.heads?.some((h) => ax < h.x1 - 1 && bx > h.x0 + 1 && ay < h.y1 - 1 && by > h.y0 + 1)) return; // (solid round a column)
    if (outline && ![{ x: ax, y: ay }, { x: bx, y: ay }, { x: bx, y: by }, { x: ax, y: by }].every((q) => pointInPolygon(q, outline) && awayFromEdges(q))) return;
    const a = m.P({ x: ax, y: ay }), b = m.P({ x: bx, y: by });
    pen.rect(a.x, a.y, b.x - a.x, b.y - a.y, "SLAB-BOT");
  };
  let count = 0;
  const MAX = 900; // keep big panels light
  // cross ribs (one-way only): solid strips across the span, the blocks stop at them
  const nCross = rib.dir === "both" ? 0 : rib.cross ?? 0;
  const [s0, s1] = rib.dir === "X" ? [p.min.x, p.max.x] : [p.min.y, p.max.y];
  const cuts = Array.from({ length: nCross }, (_, k) => s0 + ((k + 1) * (s1 - s0)) / (nCross + 1));
  /** the parts of [a, b] along the rib that are not inside a cross rib */
  const along = (a: number, b: number): [number, number][] => {
    let parts: [number, number][] = [[a, b]];
    for (const [c, half] of [...cuts.map((v) => [v, rib.width / 2 + 50]), ...(rib.crossAt ?? []).map((v) => [v, rib.width / 2])]) {
      const lo = c - half, hi = c + half;
      parts = parts.flatMap(([u, v]): [number, number][] => (hi <= u || lo >= v ? [[u, v]] : [...(lo > u ? [[u, lo] as [number, number]] : []), ...(hi < v ? [[hi, v] as [number, number]] : [])]));
    }
    return parts.filter(([u, v]) => v - u > 40);
  };
  if (rib.dir === "X" || rib.dir === "both") {
    // ribs run along X: rows of blocks stacked in Y
    for (let y = y0; y + blockW <= y1 && count < MAX; y += pitch) {
      for (let x = x0; x < x1 && count < MAX; x += rib.dir === "both" ? pitch : blockLen) {
        for (const [u, v] of along(x, Math.min(x1, x + blockLen))) rect(u, y, v, y + blockW);
        count++;
      }
    }
  } else {
    for (let x = x0; x + blockW <= x1 && count < MAX; x += pitch) {
      for (let y = y0; y < y1 && count < MAX; y += blockLen) {
        for (const [u, v] of along(y, Math.min(y1, y + blockLen))) rect(x, u, x + blockW, v);
        count++;
      }
    }
  }
  // the cross ribs' name on the first one
  if (cuts.length) {
    const c = cuts[Math.floor(cuts.length / 2)];
    const at = rib.dir === "X" ? m.P({ x: c, y: (p.min.y + p.max.y) / 2 + (p.max.y - p.min.y) / 4 }) : m.P({ x: (p.min.x + p.max.x) / 2 + (p.max.x - p.min.x) / 4, y: c });
    pen.text({ x: at.x, y: at.y }, 1.8, `CROSS RIB ×${cuts.length}`, `عصب عرضي ×${cuts.length}`, "TEXT");
  }
  // the ribs added behind a balcony, by name at their middle
  if (rib.crossAt?.length) {
    const c = rib.crossAt[Math.floor(rib.crossAt.length / 4)]; // clear of the balcony's bar, drawn at its middle
    const at = rib.dir === "X" ? m.P({ x: c, y: p.min.y + (p.max.y - p.min.y) * 0.3 }) : m.P({ x: p.min.x + (p.max.x - p.min.x) * 0.3, y: c });
    pen.text(at, 1.8, `RIBS BEHIND BALCONY ×${rib.crossAt.length}`, `أعصاب خلف البلكونة ×${rib.crossAt.length}`, "TEXT", { bold: true, rot: rib.dir === "X" ? 90 : 0 });
  }
  const a = m.P(p.min), b = m.P(p.max);
  const cx = (a.x + b.x) / 2, fs = Math.min(2.6, (b.y - a.y) / 7);
  // (a column in the middle of the panel: its name goes below the solid part round it)
  const mid = { x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2 }, over = rib.heads?.find((h) => mid.x > h.x0 - 500 && mid.x < h.x1 + 500 && mid.y > h.y0 - 300 && mid.y < h.y1 + 300);
  const cy = over ? m.P({ x: mid.x, y: Math.max((p.min.y + over.y0) / 2, over.y0 - 600) }).y : (a.y + b.y) / 2;
  pen.label({ x: cx, y: cy + 0.5 }, fs, rib.bars, "SLAB-TOP", { bold: true });
  tag("rib");
  if (rib.top) { pen.label({ x: cx, y: cy + 0.5 + fs * 1.4 }, fs * 0.85, rib.top, "SLAB-TOP"); tag("top"); }
  mesh({ x: cx, y: cy - fs * 2.9 }, fs * 0.8);
  pen.label({ x: cx, y: cy - fs * 1.6 }, fs * 0.85, `${p.id} t=${s.thickness / 10} (${rib.blockH / 10}+5)${rib.dir === "both" ? " 2-way" : ""}`, "TEXT");
}

/**
 * Side panel of the slab sheet, as Egyptian offices draw it: the beam
 * reinforcement schedule, then typical longitudinal sections of a
 * continuous and a simple beam showing where each bar goes.
 */
function beamPanel(pen: Pen, design: DesignResult, x: number, yTop: number, w: number) {
  const allTypes = beamSchedule(design);
  const types = allTypes.slice(0, 14);
  let y = yTop;
  y -= pen.table(
    x, y,
    // the Egyptian beam schedule: bars lettered as on the typical beams below —
    // bottom (أ) main, (ب) extra; top (ج) hangers, (د) over the supports
    ...withMarks([w * 0.13, w * 0.14, w * 0.17, w * 0.12, w * 0.17, w * 0.12, w * 0.15],
    [
      { en: "TYPE", ar: "نموذج" }, { en: "b×h (cm)", ar: "القطاع (سم)" }, { en: "BOTTOM a", ar: "سفلي (أ)" },
      { en: "HANGERS b", ar: "علاقات (ب)" }, { en: "TOP c", ar: "علوي (ج)" }, { en: "SIDE", ar: "جانبي" }, { en: "STIRRUPS", ar: "الكانات" },
    ],
    types.map((b) =>
      b.ok
        ? [b.hidden ? `${b.type} hidden` : b.type, `${b.b / 10}×${b.h / 10}`, b.bottom.label, BEAM_HANGERS.label, b.top.label, sideBarsOf(b.h, b.side)?.label ?? "—", stirrupsShown(b)]
        : [b.type, `${b.b / 10}×${b.h / 10}`, { en: "span too long", ar: "البحر كبير" }, "—", { en: "add column", ar: "يلزم عمود" }, "—", "—"],
    ),
    types.map((b) => floorBarMarks("beam", b.type))),
    { en: "BEAMS REINFORCEMENT SCHEDULE", ar: "جدول تسليح الكمرات" },
  );
  if (allTypes.length > types.length) {
    pen.text({ x: x + 2, y: y - 1 }, 2.4, `${types.length} of ${allTypes.length} beam types listed here; every type is in the schedules of the beam detail sheets.`, `المذكور هنا ${types.length} من ${allTypes.length} نموذج كمرات؛ كل النماذج في جداول لوحات تفاصيل الكمرات.`, "TEXT", { align: "l", arRight: x + w - 2, bold: true });
    y -= 6;
  }
  if (types.some((b) => middleStirrups(b))) {
    pen.text({ x: x + 2, y: y - 1 }, 2.4, "Stirrups written a/b: a in the two end quarters of the span, b in its middle half.", "الكانات المكتوبة أ/ب: (أ) في ربعي البحر عند الركيزتين، و(ب) في نصفه الأوسط.", "TEXT", { align: "l", arRight: x + w - 2 });
    y -= 6;
  }

  // typical longitudinal sections
  const diagram = (top: number, continuous: boolean) => {
    const title = continuous ? { en: "TYPICAL CONTINUOUS BEAM", ar: "قطاع تسليح كمرة مستمرة" } : { en: "TYPICAL SIMPLE BEAM", ar: "قطاع تسليح كمرة بسيطة" };
    pen.text({ x: x + w / 2, y: top - 5 }, 3.6, title.en, title.ar, "TEXT", { bold: true });
    const bx0 = x + 6, bx1 = x + w - 6, h = 12, by = top - 30; // beam bottom line
    const spans = continuous ? 2 : 1;
    const sup = 5;
    const span = (bx1 - bx0 - (spans + 1) * sup) / spans;
    // supports (columns) and beam
    for (let i = 0; i <= spans; i++) {
      const sx = bx0 + i * (span + sup);
      pen.rect(sx, by - 8, sup, h + 16, "COLUMN", { fill: true });
      pen.solidRect(sx, by - 8, sup, h + 16);
    }
    pen.solidRect(bx0, by, bx1 - bx0, h);
    pen.line({ x: bx0, y: by }, { x: bx1, y: by }, "BEAM");
    pen.line({ x: bx0, y: by + h }, { x: bx1, y: by + h }, "BEAM");
    // bottom bars per span, anchored into the supports
    for (let i = 0; i < spans; i++) {
      const s0 = bx0 + i * (span + sup) + sup * 0.4, s1 = s0 + span + sup * 1.2;
      pen.line({ x: s0, y: by + 2 }, { x: s1, y: by + 2 }, "STEEL");
      pen.line({ x: s0, y: by + 2 }, { x: s0, y: by + 5 }, "STEEL");
      pen.line({ x: s1, y: by + 2 }, { x: s1, y: by + 5 }, "STEEL");
    }
    // hangers full length
    pen.line({ x: bx0 + sup * 0.4, y: by + h - 2 }, { x: bx1 - sup * 0.4, y: by + h - 2 }, "STEEL");
    pen.line({ x: bx0 + sup * 0.4, y: by + h - 2 }, { x: bx0 + sup * 0.4, y: by + h - 5 }, "STEEL");
    pen.line({ x: bx1 - sup * 0.4, y: by + h - 2 }, { x: bx1 - sup * 0.4, y: by + h - 5 }, "STEEL");
    // extra top bars over the supports: L/4 each side (inner) / L/5 at the ends
    for (let i = 0; i <= spans; i++) {
      const sx = bx0 + i * (span + sup) + sup / 2;
      const inner = i > 0 && i < spans;
      const left = i === 0 ? sup * 0.1 : (inner ? span / 4 : span / 5) + sup / 2;
      const right = i === spans ? sup * 0.1 : (inner ? span / 4 : span / 5) + sup / 2;
      if (!continuous && (i === 0 || i === spans)) continue;
      pen.line({ x: sx - left, y: by + h - 3.5 }, { x: sx + right, y: by + h - 3.5 }, "SLAB-TOP");
    }
    // stirrups ticks
    for (let i = 0; i < spans; i++) {
      const s0 = bx0 + i * (span + sup) + sup;
      for (let k = 1; k < 14; k++) {
        const tx = s0 + (span * k) / 14;
        pen.line({ x: tx, y: by + 1 }, { x: tx, y: by + h - 1 }, "STEEL");
      }
    }
    // labels
    pen.text({ x: bx0 + sup + span / 2, y: by - 4 }, 2.6, "(a) Bottom bars (see schedule)", "(أ) تسليح سفلي (حسب الجدول)", "TEXT");
    pen.text({ x: bx0 + sup + span / 2, y: by + h + 2 }, 2.6, `(b) Hangers ${BEAM_HANGERS.label}`, `(ب) علاقات ${BEAM_HANGERS.label}`, "TEXT");
    if (continuous) {
      pen.text({ x: bx0 + span + sup * 1.5, y: by + h + 7 }, 2.6, "(c) Top bars over support (see schedule): L/4 each side", "(ج) تسليح علوي فوق الركيزة (حسب الجدول): ربع البحر من كل جانب", "SLAB-TOP");
    }
    pen.text({ x: bx0 + sup + span / 2, y: by - 9 }, 2.4, "Stirrups (see schedule): where two are given (a/b), the first in the end quarters of the span, the second in its middle half", "كانات (حسب الجدول): عند ذكر تقسيطين (أ/ب) فالأول في ربعي البحر عند الركيزتين، والثاني في نصفه الأوسط", "TEXT");
    return top - 52;
  };
  y = diagram(y - 6, true);
  if (design.system === "hourdi" || design.slabs.some((s) => s.kind === "ribbed")) {
    y = ribDetail(pen, design, x, y - 4, w);
    y = insideColumns(pen, design, x, y, w);
  } else if (design.system === "flat") {
    y = punchingTable(pen, design, x, y - 4, w);
  } else {
    y = diagram(y - 2, false);
  }
  pen.text({ x: x + 2, y: y - 4 }, 2.4, "SIDE: side bars of beams deeper than 70 cm, 2Φ10 every 30 cm of depth (in the schedule and in the bar schedule).", "جانبي: برندات الكمرات التي يزيد عمقها عن 70 سم، 2Φ10 كل 30 سم من العمق (في الجدول وفي حصر الحديد).", "TEXT", { align: "l", arRight: x + w - 2 });
  return y - 8;
}

type Note = { en: string; ar: string };

/**
 * A titled list of numbered notes, wrapped to the width, as the engineers write
 * them on every sheet. Returns the y under the last line.
 */
function notesBlock(pen: Pen, x: number, yTop: number, w: number, title: Note, notes: Note[], size = 2.2): number {
  pen.text({ x: x + w / 2, y: yTop - 4 }, 3.2, title.en, title.ar, "TEXT", { bold: true });
  return wrapNotes(pen, x, yTop - 9, w, notes, size, { dash: true }) - 2;
}

const gradeOf = (inputs: DesignInputs) => (inputs.fy >= 400 ? "40/60" : inputs.fy >= 360 ? "36/52" : "24/35");

/** The notes the engineers put on the slab sheets. */
function slabNotes(inputs: DesignInputs, design: DesignResult): Note[] {
  const lap = lapDiameters(inputs);
  const t = design.slabThickness / 10;
  const out: Note[] = [
    { en: "Check axes and dimensions against the architectural drawings before work starts.", ar: "تُراجع المحاور والأبعاد مع الرسومات المعمارية قبل البدء في التنفيذ." },
    design.system === "auto"
      ? { en: `Mixed floor: solid slabs ${(design.thinSlabThickness ?? design.slabThickness) / 10} cm on dropped beams; hourdi / deep slabs ${t} cm with hidden beams; each panel's thickness in its diamond.`, ar: `سقف مختلط: البلاطات المصمتة ${(design.thinSlabThickness ?? design.slabThickness) / 10} سم بكمرات ساقطة، والهوردي والمصمتة المدفونة ${t} سم بكمرات مدفونة، وسُمك كل بلاطة مكتوب في المعيّن الخاص بها.` }
      : design.system === "flat"
      ? { en: `Flat slab ${t} cm thick unless noted otherwise.`, ar: `سمك الفلات سلاب ${t} سم ما لم يُذكر خلاف ذلك.` }
      : design.system === "hourdi"
        ? { en: `Hollow-block slab ${t} cm thick unless noted otherwise.`, ar: `سمك بلاطات الهوردي ${t} سم ما لم يُذكر خلاف ذلك.` }
        : { en: `Solid slabs ${t} cm thick unless noted otherwise.`, ar: `سمك البلاطات المصمتة ${t} سم ما لم يُذكر خلاف ذلك.` },
    { en: "Bathrooms and kitchens: solid slab. A hatched panel is lowered 10 cm whole; in the others only the room drops, within its own walls, the bars bent at the step as the engineer details.", ar: "الحمامات والمطابخ: بلاطة مصمتة. الباكية المهشّرة تهبط كلها 10 سم؛ وفي غيرها تهبط الغرفة وحدها داخل حوائطها، ويُكسح الحديد عند الدرجة بتفصيلة المهندس." },
    ...materialNotes(inputs, gradeOf(inputs)),
    { en: "Clear cover to slab bars 20 mm.", ar: "الغطاء الخرساني لتسليح البلاطات 20 مم." },
    { en: "Bottom bars run into the supporting beams at least to the beam axis.", ar: "يدخل التسليح السفلي في الكمرات الحاملة حتى محور الكمرة على الأقل." },
    { en: "Extra top bars over the beams run the lengths shown (a quarter of the larger span each side) and end in 90° hooks.", ar: "التسليح العلوي الإضافي فوق الكمرات بالأطوال المبينة (ربع البحر الأكبر من كل جانب) وينتهي بجنش 90°." },
    { en: `Laps not less than ${lap}Φ, staggered; no bottom lap at mid-span and no top lap over a support.`, ar: `الوصلات لا تقل عن ${lap} مرة قطر السيخ وبالتبادل؛ ولا توصل الشبكة السفلية في منتصف البحر ولا العلوية فوق الركائز.` },
    { en: "Top bars along every outer edge of the solid slabs as shown (half the bottom steel across the edge, a fifth of the span into the slab, hooked into the beam); the same along the outer sides of irregular panels.", ar: "تسليح علوي بطول كل حافة خارجية للبلاطات المصمتة كما هو مبين (نصف التسليح السفلي العمودي على الحافة، ويمتد خُمس البحر داخل البلاطة، بجنش داخل الكمرة)؛ وكذلك بطول الأضلاع الخارجية للبلاطات غير المنتظمة." },
    { en: "Balconies: the main bars are the TOP bars; they run back into the floor slab the length shown and are held up on chairs — never trodden down during casting.", ar: "البلكونات: التسليح الرئيسي هو العلوي، ويمتد داخل بلاطة الدور بالطول المبين ويُحمل على كراسي — ويُمنع دهسه أثناء الصب." },
    { en: `Slabs designed for a live load of ${inputs.liveLoad} kN/m² and finishes of ${inputs.floorCover} kN/m²; partitions of masonry not heavier than ${inputs.wallUnitWeight} kN/m³.`, ar: `صُمِّمت البلاطات على حمل حي ${inputs.liveLoad} كن/م² وتشطيبات ${inputs.floorCover} كن/م²، ومبانٍ لا يزيد وزنها عن ${inputs.wallUnitWeight} كن/م³.` },
    { en: "Slab levels: see the level table on sheet S-01.", ar: "مناسيب الأسقف: انظر جدول المناسيب في لوحة S-01." },
    { en: "Trimmer bars around every opening as shown, top and bottom, 50 cm past the corners.", ar: "فواتير حول جميع الفتحات كما هو مبين، سفلي وعلوي، وتمتد 50 سم بعد الأركان." },
    { en: "Chairs under the top bars about every 1 m both ways, so the top steel keeps its level during casting.", ar: "تُعمل كراسي تحت التسليح العلوي كل حوالي 1 م في الاتجاهين بحيث يحافظ على منسوبه أثناء الصب." },
    { en: "Formwork stays at least 14 days under slabs and 21 days under cantilevers.", ar: "لا تُفك الشدة قبل 14 يوماً للبلاطات و21 يوماً للكوابيل." },
    { en: "Cure the concrete with water for at least 7 days.", ar: "تُعالج الخرسانة بالرش بالماء لمدة لا تقل عن 7 أيام." },
  ];
  return out;
}

/** "How the slab bars are laid", step by step, as on Egyptian slab sheets. */
function slabLayingSteps(design: DesignResult): Note[] {
  const steps: Note[] = [
    { en: "Lay the bottom bars of the short direction first, on spacers the cover thick, starting half a spacing from the beam face.", ar: "يُرصّ التسليح السفلي الرئيسي (الاتجاه القصير) أولاً على مباعدات بسُمك الغطاء، ويبدأ أول سيخ على نصف مسافة من وجه الكمرة." },
    { en: "Lay the bottom bars of the long direction over them.", ar: "يتم رص حديد الغطاء السفلي (الاتجاه الطويل) فوقه." },
    { en: "Lay the trimmer bars around the openings.", ar: "يتم رص الفواتير حول الفتحات." },
    { en: "Fix the chairs that carry the top steel.", ar: "تُركَّب الكراسي الحاملة للتسليح العلوي." },
  ];
  if (design.system === "flat")
    steps.push(
      { en: "Lay the top mesh: the short direction first, then the long direction.", ar: "يتم رص الشبكة العلوية: الفرش ثم الغطاء." },
      { en: "Add the extra top bars of the column strips over the columns with the lengths shown.", ar: "يتم رص التسليح العلوي الإضافي لشرائح الأعمدة فوق الأعمدة بالأطوال المبينة." },
    );
  else steps.push({ en: "Lay the extra top bars over the beams with the lengths shown, hooks down.", ar: "يتم رص التسليح العلوي الإضافي فوق الكمرات بالأطوال المبينة والجنشات إلى الأسفل." });
  steps.push(
    { en: "Tie every crossing with binding wire.", ar: "يتم ربط كل التقاطعات بسلك رباط." },
    { en: "Check the cover, the spacings and the top steel level before casting.", ar: "يتم مراجعة الغطاء والمسافات ومنسوب التسليح العلوي قبل الصب." },
  );
  return steps;
}

/** The notes on the axes and columns sheet. */
function columnNotes(inputs: DesignInputs): Note[] {
  const lap = lapDiameters(inputs);
  return [
    { en: "Check axes and dimensions against the architectural drawings before work starts.", ar: "تُراجع المحاور والأبعاد مع الرسومات المعمارية قبل البدء في التنفيذ." },
    ...materialNotes(inputs, gradeOf(inputs)),
    { en: `Clear cover to column ties ${BEAM_COVER} mm.`, ar: `الغطاء الخرساني لكانات الأعمدة ${BEAM_COVER} مم.` },
    { en: `Starter bars and laps not less than ${lap}Φ, staggered.`, ar: `قضبان انتظار الأعمدة والوصلات لا تقل عن ${lap} مرة قطر السيخ، وبالتبادل.` },
    { en: `Tie spacing not more than ${tieSpacingRule().en} nor 20 cm; ties continue through beams and slabs.`, ar: `المسافة بين الكانات لا تزيد عن ${tieSpacingRule().ar} ولا عن 20 سم، وتستمر الكانات داخل الكمرات والبلاطات.` },
    { en: "Every main bar is held by a tie corner or a cross tie.", ar: "يُربط كل سيخ رئيسي بركن كانة أو برباط عرضي." },
    { en: "Columns are set out from the axes with the dimensions under each (cm): X a+b — its two faces from its axis, measured along the numbered direction of the sheet's width; Y a+b — its lower and upper faces from the other axis.", ar: "يتم توقيع الأعمدة من المحاور بالأبعاد المكتوبة تحت كل عمود (سم): X أ+ب — بُعد وجهيه عن محوره في اتجاه عرض اللوحة؛ Y أ+ب — بُعد وجهه السفلي ثم العلوي عن المحور الآخر." },
    { en: "Where a column's section reduces in the upper floors it reduces equally about its axes (its centre stays). If a face must stay fixed — a column on the façade — the engineer fixes that face before construction and checks the column for the offset.", ar: "حيث يصغر قطاع العمود في الأدوار العليا يصغر بالتساوي حول محاوره (مركزه ثابت). وإذا لزم ثبات وجه — عمود على الواجهة — يحدد المهندس الوجه الثابت قبل التنفيذ ويراجع العمود على الترحيل." },
    { en: `Designed for ${inputs.floors} floor slab${inputs.floors === 1 ? "" : "s"} only: no storey is to be added without a new structural review.`, ar: `التصميم لعدد ${inputs.floors} سقف فقط: المبنى غير قابل للتعلية دون مراجعة إنشائية جديدة.` },
    { en: "Ties with their hooks alternating round the corners; the ties continue through the depth of the beams.", ar: "تُبدَّل أماكن قفل الكانات على الأركان، وتستمر الكانات داخل عمق الكمرات." },
    { en: `Masonry not heavier than ${inputs.wallUnitWeight} kN/m³.`, ar: `يجب ألا يزيد وزن الطوب المستخدم عن ${inputs.wallUnitWeight} كن/م³.` },
  ];
}

/** The extra notes on the foundation sheet. */
function foundationNotes(inputs?: DesignInputs): Note[] {
  return [
    ...(inputs ? [
      { en: `Foundations designed to carry ${inputs.floors} floor slab${inputs.floors === 1 ? "" : "s"} only.`, ar: `صُمِّمت الأساسات لتحمل ${inputs.floors} سقف فقط.` },
      { en: `Allowable net soil pressure taken as ${inputs.soilBearing} kN/m² (${(inputs.soilBearing / 100).toFixed(2)} kg/cm²): the contractor confirms it at the founding level before casting.`, ar: `جهد التربة الصافي المسموح مأخوذ ${inputs.soilBearing} كن/م² (${(inputs.soilBearing / 100).toFixed(2)} كجم/سم²): يتأكد المقاول منه عند منسوب التأسيس قبل الصب.` },
      { en: "Reinforced concrete with at least 350 kg of cement per m³.", ar: "الخرسانة المسلحة بمحتوى أسمنت لا يقل عن 350 كجم/م³." },
      inputs.site ? { en: "Levels are from the street (0.00), as on the architect's plans.", ar: "المناسيب من الشارع (0.00) كما في لوحات المعماري." } : { en: "The top of the reinforced footings is the datum 0.00 of the level table on sheet S-01.", ar: "ظهر القواعد المسلحة هو المنسوب 0.00 في جدول المناسيب بلوحة S-01." },
      { en: "Ground water, if met, is lowered so that the soil under the founding level is not disturbed and nearby buildings are not affected.", ar: "إذا ظهرت مياه جوفية يتم نزحها بطريقة لا تخلخل التربة أسفل منسوب التأسيس ولا تؤثر على المنشآت المجاورة." },
    ] : []),
    { en: "Excavate to the founding level of the soil report and compact the bottom well.", ar: "يتم الحفر حتى منسوب التأسيس المحدد في تقرير التربة، ودمك القاع جيداً." },
    { en: `Clear cover to footing bars ${FOOTING_COVER} mm.`, ar: `الغطاء الخرساني لتسليح القواعد ${FOOTING_COVER} مم.` },
    { en: "Plain concrete with at least 250 kg of cement per m³.", ar: "الخرسانة العادية بمحتوى أسمنت لا يقل عن 250 كجم/م³." },
    { en: "Sulphate-resisting cement where the soil report asks for it.", ar: "يُستخدم أسمنت مقاوم للكبريتات إذا أوصى تقرير التربة بذلك." },
    { en: "Footings, tie beams and column necks are insulated with two coats of bitumen up to the ground floor level.", ar: "تُعزل القواعد والميدات وأعناق الأعمدة بوجهين بيتومين حتى منسوب الدور الأرضي." },
    { en: "Backfill in layers not over 25 cm, watered and compacted.", ar: "الردم حول الأساسات على طبقات لا تزيد عن 25 سم مع الرش بالماء والدمك." },
  ];
}

/**
 * Special elements: the dome's section with its ring beam, the minaret's
 * elevation and its section, the truss's elevation with its member sections —
 * each beside a small table, as they would sit on an engineer's detail sheet.
 */
function specialSheet(meta: SheetMeta, design: DesignResult, no: string): DrawingSheet {
  const pen = new Pen();
  const title = { en: "SPECIAL ELEMENTS: DOME, MINARET, TRUSS", ar: "العناصر الخاصة: القبة، المئذنة، الجمالون" };
  frame(pen, meta, no, title, "—");
  const sp = design.special!;
  const parts = [sp.dome && "dome", sp.minaret && "minaret", sp.truss && "truss"].filter(Boolean) as string[];
  const W = (AREA.x1 - AREA.x0) / parts.length;
  const v = (en: string, ar: string) => ({ en, ar });
  parts.forEach((part, k) => {
    const x0 = AREA.x0 + k * W + 6, w = W - 12, top = AREA.y1 - 10;
    if (part === "dome") {
      const d = sp.dome!.design;
      const span = 2 * Math.sqrt(Math.max(0, d.R * d.R - (d.R * Math.cos((d.phi0 * Math.PI) / 180)) ** 2));
      const s = Math.min((w - 20) / span, 120 / Math.max(1, d.R - d.R * Math.cos((d.phi0 * Math.PI) / 180)));
      const cx = x0 + w / 2, base = top - 30 - (d.R - d.R * Math.cos((d.phi0 * Math.PI) / 180)) * s;
      pen.text({ x: cx, y: top - 4 }, 3.6, "DOME SECTION", "قطاع في القبة", "TEXT", { bold: true });
      // the shell: an arc of the sphere, inner and outer faces
      for (const off of [0, d.t]) {
        let prev: Pt | null = null;
        for (let a = -d.phi0; a <= d.phi0 + 1e-6; a += d.phi0 / 30) {
          const rr = (d.R + off) * s, ang = (a * Math.PI) / 180;
          const p = { x: cx + rr * Math.sin(ang), y: base - d.R * Math.cos((d.phi0 * Math.PI) / 180) * s + rr * Math.cos(ang) };
          if (prev) pen.line(prev, p, "BEAM");
          prev = p;
        }
      }
      // ring beams at both ends
      const rb = (d.ring.b * s), rh = (d.ring.h * s);
      for (const sx of [-1, 1]) pen.rect(cx + sx * (span / 2) * s - rb / 2, base - rh, rb, rh, "COLUMN", { fill: true });
      pen.line({ x: cx - (span / 2) * s, y: base - rh - 4 }, { x: cx + (span / 2) * s, y: base - rh - 4 }, "DIM");
      pen.text({ x: cx, y: base - rh - 8 }, 2.4, `D = ${(span / 1000).toFixed(2)} m`, `القطر = ${(span / 1000).toFixed(2)} م`, "DIM");
      let y = base - rh - 14;
      y -= pen.table(x0, y, [w * 0.55, w * 0.45], [v("ITEM", "البند"), v("VALUE", "القيمة")], [
        [v("Shell thickness", "سمك القشرة"), `${d.t / 10} cm`],
        [v("Mesh both ways", "شبكة في الاتجاهين"), `${d.mesh} mm²/m`],
        [v("Hoop steel near the base", "حديد حلقي عند القاعدة"), `${d.hoopSteel} mm²/m`],
        [v("Ring beam", "الكمرة الحلقية"), `${d.ring.b / 10}×${d.ring.h / 10} cm — ${d.ring.bars}`],
        [v("Ring tension", "شد الحلقة"), `${d.ring.T} kN`],
        [v("Load per column", "الحمل على العمود"), `${sp.dome!.perColumn} kN × ${sp.dome!.columns.length}`],
      ], v("DOME", "القبة"));
      void y;
    } else if (part === "minaret") {
      const m = sp.minaret!;
      pen.text({ x: x0 + w / 2, y: top - 4 }, 3.6, "MINARET", "المئذنة", "TEXT", { bold: true });
      // elevation (scaled to fit) and the base section
      const H = 140, Dm = Math.max(8, Math.min(30, (H * 3) / 30));
      const ex = x0 + w * 0.25, ey = top - 20 - H;
      pen.rect(ex - Dm / 2, ey, Dm, H, "BEAM");
      pen.line({ x: ex - Dm / 2 - 3, y: ey + H }, { x: ex, y: ey + H + 8 }, "BEAM");
      pen.line({ x: ex + Dm / 2 + 3, y: ey + H }, { x: ex, y: ey + H + 8 }, "BEAM");
      pen.rect(ex - Dm, ey - 6, Dm * 2, 6, "FOOTING", { fill: true });
      pen.text({ x: ex, y: ey - 12 }, 2.4, `raft ${m.foundation.B}×${m.foundation.B} m`, `لبشة ${m.foundation.B}×${m.foundation.B} م`, "TEXT");
      const sx = x0 + w * 0.7, sy = top - 60, R = 22;
      pen.circle({ x: sx, y: sy }, R, "BEAM");
      pen.circle({ x: sx, y: sy }, R * 0.78, "BEAM");
      // the wall's concrete (the bars must lie inside it)
      pen.solid(Array.from({ length: 48 }, (_, q) => ({ x: sx + R * Math.cos((q / 48) * 2 * Math.PI), y: sy + R * Math.sin((q / 48) * 2 * Math.PI) })));
      for (let a = 0; a < 24; a++) {
        const ang = (a / 24) * 2 * Math.PI;
        for (const rr of [R - 2, R * 0.78 + 2]) pen.circle({ x: sx + rr * Math.cos(ang), y: sy + rr * Math.sin(ang) }, 0.6, "STEEL", true);
      }
      pen.text({ x: sx, y: sy - R - 6 }, 2.4, `SECTION — ${m.bars}`, `قطاع — ${m.bars}`, "STEEL", { bold: true });
      pen.table(x0, sy - R - 14, [w * 0.55, w * 0.45], [v("ITEM", "البند"), v("VALUE", "القيمة")], [
        [v("Design moment", "العزم التصميمي"), `${m.mu} kN·m`],
        [v("Vertical steel", "حديد رأسي"), `${m.bars} (${m.ratio}%)`],
        [v("Hoops", "حلقات"), m.hoop],
        [v("Base stress", "إجهاد القاعدة"), `${m.stress} N/mm²`],
        [v("Raft", "اللبشة"), `${m.foundation.B}×${m.foundation.B}×${m.foundation.t / 1000} m — ${m.foundation.bars}`],
      ], v("MINARET", "المئذنة"));
    } else {
      const tr = sp.truss!;
      pen.text({ x: x0 + w / 2, y: top - 4 }, 3.6, "STEEL TRUSS ELEVATION", "واجهة الجمالون", "TEXT", { bold: true });
      const n = tr.panels, pw = (w - 10) / n, h = Math.min(30, pw * 1.2), by = top - 40, tx0 = x0 + 5;
      pen.line({ x: tx0, y: by }, { x: tx0 + n * pw, y: by }, "BEAM");
      pen.line({ x: tx0, y: by + h }, { x: tx0 + n * pw, y: by + h }, "BEAM");
      // steel sections, not rebar: drawn as members
      for (let i = 0; i <= n; i++) pen.line({ x: tx0 + i * pw, y: by }, { x: tx0 + i * pw, y: by + h }, "BEAM");
      for (let i = 0; i < n; i++) {
        if (i < n / 2) pen.line({ x: tx0 + i * pw, y: by + h }, { x: tx0 + (i + 1) * pw, y: by }, "BEAM");
        else pen.line({ x: tx0 + i * pw, y: by }, { x: tx0 + (i + 1) * pw, y: by + h }, "BEAM");
      }
      pen.text({ x: tx0 + (n * pw) / 2, y: by - 6 }, 2.4, `${n} × ${tr.panel} m`, `${n} × ${tr.panel} م`, "DIM");
      const ar: Record<string, string> = { top: "الوتر العلوي", bottom: "الوتر السفلي", vertical: "القوائم", diagonal: "الموربات" };
      pen.table(x0, by - 12, [w * 0.35, w * 0.4, w * 0.25], [v("MEMBER", "العضو"), v("SECTION", "القطاع"), v("USE", "الاستغلال")],
        tr.groups.map((g) => [v(g.group, ar[g.group]), g.section, `${Math.round(g.ratio * 100)}%`]), v("TRUSS MEMBERS (S275)", "أعضاء الجمالون (S275)"));
    }
  });
  pen.text({ x: AREA.x0 + 4, y: AREA.y0 + 6 }, 2.4, "Preliminary design of each element alone; an engineer ties it to the building and checks wind uplift, bracing and connections.", "تصميم مبدئي لكل عنصر لوحده؛ المهندس يربطه بالمبنى ويراجع رفع الرياح والتربيط والوصلات.", "TEXT", { align: "l", arRight: AREA.x1 - 4 });
  return { no, title, scale: 0, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** Typical rib section of the hourdi slab: blocks, ribs with their bars, topping and top mesh. */
function ribDetail(pen: Pen, design: DesignResult, x: number, top: number, w: number): number {
  const s = design.slabs.find((q) => q.rib);
  if (!s?.rib) return top;
  const rib = s.rib;
  pen.text({ x: x + w / 2, y: top - 5 }, 3.6, "TYPICAL RIB SECTION 1:10", "قطاع نموذجي في الأعصاب 1:10", "TEXT", { bold: true });
  const k = 10; // 1:10
  const t = s.thickness / k, hb = rib.blockH / k, bw = (rib.spacing - rib.width) / k, rw = rib.width / k;
  const y0 = top - 16 - t; // underside of the ribs
  const n = 3; // blocks
  const totalW = n * bw + (n + 1) * rw;
  const x0 = x + (w - totalW) / 2;
  pen.begin(10, { x: x0, y: y0 });
  pen.line({ x: x0 - 4, y: y0 + t }, { x: x0 + totalW + 4, y: y0 + t }, "BEAM"); // top of topping
  pen.line({ x: x0 - 4, y: y0 + hb }, { x: x0 + totalW + 4, y: y0 + hb }, "BEAM"); // underside of topping
  for (let i = 0; i < n; i++) {
    const bx = x0 + rw + i * (bw + rw);
    pen.rect(bx, y0, bw, hb, "PC"); // hollow block
    pen.line({ x: bx, y: y0 }, { x: bx + bw, y: y0 + hb }, "PC");
    pen.line({ x: bx, y: y0 + hb }, { x: bx + bw, y: y0 }, "PC");
  }
  pen.solidRect(x0 - 4, y0 + hb, totalW + 8, t - hb); // the topping
  for (let i = 0; i <= n; i++) {
    const rx = x0 + i * (bw + rw);
    pen.solidRect(rx, y0, rw, hb); // the rib between two blocks
    pen.line({ x: rx, y: y0 }, { x: rx + rw, y: y0 }, "BEAM");
    pen.circle({ x: rx + rw / 2, y: y0 + 2.5 }, 0.8, "STEEL", true); // straight bar
    pen.circle({ x: rx + rw / 2, y: y0 + 4.5 }, 0.8, "STEEL", true); // bent bar
  }
  pen.line({ x: x0, y: y0 + t - 1.5 }, { x: x0 + totalW, y: y0 + t - 1.5 }, "SLAB-TOP"); // top mesh
  pen.label({ x: x0 + totalW / 2, y: y0 + t + 2 }, 2.4, `top mesh ${s.top.label}`, "SLAB-TOP");
  pen.label({ x: x0 + totalW / 2, y: y0 - 4 }, 2.4, rib.bars, "STEEL");
  pen.text({ x: x0 + rw + bw / 2, y: y0 + hb / 2 - 1 }, 2.2, `block ${rib.blockH / 10}×40`, `بلوك ${rib.blockH / 10}×40`, "TEXT");
  pen.text({ x: x0 + totalW + 6, y: y0 + t / 2 }, 2.2, `${s.thickness / 10} cm`, `${s.thickness / 10} سم`, "DIM", { align: "l" });
  pen.text({ x: x0 + rw / 2, y: y0 - 8 }, 2.2, "rib 10", "عصب 10", "DIM");
  pen.end();
  pen.text({ x: x + 2, y: y0 - 14 }, 2.4, "Ribs 10 cm @ 50 cm; 5 cm topping; blocks stop at least 30 cm from the beams' axes and 10 cm past their faces, hidden beams too (solid zone).", "أعصاب 10 سم كل 50 سم، وبلاطة علوية 5 سم، ويتوقف البلوك على 30 سم على الأقل من محاور الكمرات و10 سم من أوجهها، والمدفونة كذلك (منطقة مصمتة).", "TEXT", { align: "l", arRight: x + w - 2 });
  const topRibs = [...new Set(design.slabs.map((q) => q.rib?.top).filter((v): v is string => !!v))];
  if (topRibs.length) {
    pen.text({ x: x + 2, y: y0 - 18 }, 2.4, `Over the beams: the bent bar + extra top bars in every rib (${topRibs.join(", ")} — see the plan), 0.3 of the span each side.`, `فوق الكمرات: السيخ المثني + تسليح علوي إضافي في كل عصب (${topRibs.map(arLabel).join("، ")} — انظر المسقط)، بطول 0.3 من البحر من كل جانب.`, "TEXT", { align: "l", arRight: x + w - 2 });
    return y0 - 22;
  }
  return y0 - 18;
}

/** Flat slab: the stirrups that carry punching, column by column, and the section along a cage. */
function stirrupDetail(pen: Pen, all: NonNullable<DesignResult["punching"]>, x: number, top: number, w: number): number {
  const rows = all.flatMap((p) => (p.stirrups ? [{ p, s: p.stirrups }] : []));
  if (!rows.length) return top;
  const span = (v: number[]) => [...new Set(v)].sort((a, b) => a - b).join("/");
  const h = pen.table(
    x, top,
    [w * 0.18, w * 0.2, w * 0.14, w * 0.14, w * 0.16, w * 0.18],
    [{ en: "COLUMN", ar: "العمود" }, { en: "STIRRUPS", ar: "الكانات" }, { en: "LEGS", ar: "الأفرع" }, { en: "ROWS", ar: "الصفوف" }, { en: "SIDES", ar: "الجهات" }, { en: "REACH m", ar: "الامتداد م" }],
    rows.map(({ p, s }) => [p.id, `Φ${s.dia}@${s.s}`, span(s.arms.map((a) => a.legs)), span(s.arms.map((a) => a.rows)), `${s.arms.length}`, span(s.arms.map((a) => a.reach / 1000)).split("/").map((v) => Number(v).toFixed(2)).join("/")]),
    { en: "PUNCHING STIRRUPS (ECP 203-2025, Eq. 4-47)", ar: "كانات مقاومة القص الثاقب (معادلة 4-47)" },
  );
  let y = top - h;
  pen.text({ x: x + 2, y: y - 4 }, 2.2, "Closed stirrups in cages out from the column's faces; the first row half a spacing from the face. Reach from the column's middle to the last row.", "كانات مقفولة على شكل أقفاص تمتد من أوجه العمود؛ الصف الأول على بعد نصف المسافة من الوجه. والامتداد من منتصف العمود حتى آخر صف.", "TEXT", { align: "l", arRight: x + w - 2 });
  y -= 8;
  // the section along a cage, not to scale: column, slab (and drop), rows, corner bars
  const { p, s } = rows[0], a = s.arms.reduce((u, v) => (v.rows > u.rows ? v : u));
  pen.text({ x: x + w / 2, y: y - 4 }, 3.2, `SECTION ALONG A CAGE — ${p.id} (N.T.S.)`, `قطاع بطول القفص — ${p.id.replace(/^C(?=\d)/, "ع")} (بدون مقياس)`, "TEXT", { bold: true });
  const W = Math.min(w - 40, 110), x0 = x + (w - W) / 2, ts = 12, yt = y - 11, cw = W * 0.14, xe = x0 + W, n = a.rows, gap = (W - cw - 14) / n, xr = (k: number) => x0 + cw + gap / 2 + k * gap;
  pen.solidRect(x0, yt - ts, W, ts);
  pen.line({ x: x0, y: yt }, { x: xe, y: yt }, "BEAM");
  pen.line({ x: x0 + cw, y: yt - ts }, { x: xe, y: yt - ts }, "BEAM");
  for (const px of [x0, x0 + cw]) pen.line({ x: px, y: yt - ts }, { x: px, y: yt - ts - 8 }, "COLUMN");
  for (const yy of [yt - 1.5, yt - ts + 1.5]) pen.line({ x: x0 + 1.5, y: yy }, { x: xr(n - 1) + Math.min(3, gap / 2), y: yy }, "STEEL");
  for (let k = 0; k < n; k++) pen.line({ x: xr(k), y: yt - 1.5 }, { x: xr(k), y: yt - ts + 1.5 }, "STEEL");
  const words = stirrupWords(s);
  pen.text({ x: x + w / 2, y: yt - ts - 12 }, 2.3, `${words.en}; stirrup height ${s.h} mm, Φ${HANGER} bar at every corner`, `${words.ar}؛ ارتفاع الكانة ${s.h} مم، وسيخ Φ${HANGER} في كل ركن`, "STEEL");
  return yt - ts - 17;
}

/** Hollow-block floor: the punching round the columns that stand inside a panel, and the stirrups where they are needed. */
function insideColumns(pen: Pen, design: DesignResult, x: number, top: number, w: number): number {
  const all = (design.punching ?? []).filter((p) => p.ribs).sort((a, b) => b.ratio - a.ratio), rows = all.slice(0, 12);
  if (!rows.length) return top;
  const m = (mm: number) => (mm / 1000).toFixed(2);
  const h = pen.table(
    x, top - 4,
    [w * 0.16, w * 0.12, w * 0.19, w * 0.27, w * 0.12, w * 0.14],
    [{ en: "COLUMN", ar: "العمود" }, { en: "LOAD kN", ar: "الحمل كن" }, { en: "SOLID PART m", ar: "الجزء المصمت م" }, { en: "TOP STEEL X / Y", ar: "الحديد العلوي س / ص" }, { en: "RATIO", ar: "نسبة الإجهاد" }, { en: "CHECK", ar: "التحقق" }],
    rows.map((p) => { const q = p.ribs!.head, s = p.ribs!.top, both = s ? `${s.x.bars.label} / ${s.y.bars.label}` : "—"; return [`${p.id} (${p.ribs!.panel})`, `${p.v}`, `${m(q.x1 - q.x0)}×${m(q.y1 - q.y0)}`, { en: both, ar: arLabel(both) }, p.ratio.toFixed(2), p.ok ? { en: "OK", ar: "آمن" } : { en: "NOT SAFE", ar: "غير آمن" }]; }),
    { en: `PUNCHING ROUND COLUMNS INSIDE HOLLOW-BLOCK PANELS, AND TOP STEEL OVER THEM (${codeNames().concrete})`, ar: "القص الثاقب حول الأعمدة الواقفة داخل بواكي الهوردي، والحديد العلوي فوقها" },
  );
  return stirrupDetail(pen, all, x, top - 4 - h - 4, w);
}

/** Flat slab: punching shear at the columns, the worst first, and the section of a drop panel. */
function punchingTable(pen: Pen, design: DesignResult, x: number, top: number, w: number): number {
  const all = [...(design.punching ?? [])].sort((a, b) => b.ratio - a.ratio), rows = all.slice(0, 12);
  if (!rows.length) return top;
  const typeOf = new Map(design.columns.map((c) => [c.id, c.type]));
  const h = pen.table(
    x, top,
    [w * 0.24, w * 0.16, w * 0.16, w * 0.28, w * 0.16],
    [{ en: "COLUMN", ar: "العمود" }, { en: "LOAD kN", ar: "الحمل كن" }, { en: "RATIO", ar: "نسبة الإجهاد" }, { en: "DROP PANEL m", ar: "السقوط م" }, { en: "CHECK", ar: "التحقق" }],
    rows.map((p) => [
      `${p.id} (${typeOf.get(p.id) ?? "-"})`, `${p.v}`, p.ratio.toFixed(2),
      p.panel ? `${((p.panel.max.x - p.panel.min.x) / 1000).toFixed(2)}×${((p.panel.max.y - p.panel.min.y) / 1000).toFixed(2)} +${(p.panel.extra / 1000).toFixed(2)}` : { en: "no", ar: "لا" },
      p.ok ? { en: "OK", ar: "آمن" } : { en: "ENLARGE", ar: "يُكبَّر" },
    ]),
    { en: `PUNCHING SHEAR (${codeNames().concrete})`, ar: "التحقق من القص الثاقب" },
  );
  let y = top - h;
  const drops = all.filter((p) => p.panel).length;
  pen.text({ x: x + 2, y: y - 4 }, 2.2, `${rows.length} of ${all.length} columns shown, the highest ratio first; ${drops} with a drop panel. With a drop: the larger of the ratio at the column and outside the drop's edge.`, `يعرض الجدول ${rows.length} من ${all.length} عمود، الأعلى نسبة أولاً؛ منها ${drops} بسقوط. مع السقوط: الأكبر من النسبة عند العمود وخارج حافة السقوط.`, "TEXT", { align: "l", arRight: x + w - 2 });
  y = stirrupDetail(pen, all, x, y - 7, w);
  const q = all.find((p) => p.panel)?.panel;
  if (!q) return y;
  // the section, not to scale along the slab: slab, drop, column, the drop's mesh bent up into the slab
  pen.text({ x: x + w / 2, y: y - 4 }, 3.2, "SECTION IN A DROP PANEL (N.T.S.)", "قطاع في السقوط (بدون مقياس)", "TEXT", { bold: true });
  const W = Math.min(w - 40, 110), x0 = x + (w - W) / 2, ts = 8, te = 4, yt = y - 11, dw = W * 0.5, xd = x0 + (W - dw) / 2, cw = W * 0.12, xc = x0 + (W - cw) / 2;
  pen.solidRect(x0, yt - ts, W, ts); // the slab, and the drop under it
  pen.solidRect(xd, yt - ts - te, dw, te);
  pen.line({ x: x0, y: yt }, { x: x0 + W, y: yt }, "BEAM");
  pen.line({ x: x0, y: yt - ts }, { x: xd, y: yt - ts }, "BEAM");
  pen.line({ x: xd + dw, y: yt - ts }, { x: x0 + W, y: yt - ts }, "BEAM");
  for (const px of [xd, xd + dw]) pen.line({ x: px, y: yt - ts }, { x: px, y: yt - ts - te }, "BEAM");
  pen.line({ x: xd, y: yt - ts - te }, { x: xc, y: yt - ts - te }, "BEAM");
  pen.line({ x: xc + cw, y: yt - ts - te }, { x: xd + dw, y: yt - ts - te }, "BEAM");
  for (const px of [xc, xc + cw]) pen.line({ x: px, y: yt - ts - te }, { x: px, y: yt - ts - te - 10 }, "COLUMN");
  pen.line({ x: x0 + 2, y: yt - 1.2 }, { x: x0 + W - 2, y: yt - 1.2 }, "SLAB-TOP");
  pen.line({ x: x0 + 2, y: yt - ts + 1.2 }, { x: x0 + W - 2, y: yt - ts + 1.2 }, "SLAB-BOT");
  pen.line({ x: xd + 1.2, y: yt - ts - te + 1.2 }, { x: xd + dw - 1.2, y: yt - ts - te + 1.2 }, "STEEL");
  for (const px of [xd + 1.2, xd + dw - 1.2]) pen.line({ x: px, y: yt - ts - te + 1.2 }, { x: px, y: yt - 2 }, "STEEL");
  const tag = (yy: number, v: number) => pen.text({ x: x0 + W + 2, y: yy }, 2.2, `${v / 10} cm`, `${v / 10} سم`, "DIM", { align: "l" });
  tag(yt - ts / 2 - 0.8, design.slabThickness);
  tag(yt - ts - te + 0.4, q.extra);
  pen.text({ x: x + w / 2, y: yt - ts - te - 14 }, 2.3, `Drop bottom mesh ${q.mesh.label} both ways, bent up into the slab; the slab's own steel goes on through the drop`, `شبكة سفلية للسقوط ${arLabel(q.mesh.label)} في الاتجاهين تُثنى داخل البلاطة، ويستمر تسليح البلاطة داخل السقوط`, "STEEL");
  return yt - ts - te - 18;
}

function beamSheet(meta: SheetMeta, design: DesignResult, inputs: DesignInputs, no: string, part: number, types: ReturnType<typeof beamSchedule>, floor?: { en: string; ar: string }, layout?: Layout, walls: Wall[] = []): DrawingSheet {
  const pen = new Pen();
  /** does the type's longest member run on past its start, and past its end? (false, false with no layout) */
  const contOf = (t: ReturnType<typeof beamSchedule>[number]): [boolean, boolean] => {
    const member = design.beams.find((x) => x.type === t.type && x.length === t.maxLength);
    const lb = member ? layout?.beams.find((x) => x.id === member.id) : undefined;
    return [!!lb?.contStart, !!lb?.contEnd];
  };
  /** the column under each end of it: its width along the beam, and how much of it is past the axis, in the span, mm (300, half of it, where none is read) */
  const supportsOf = (t: ReturnType<typeof beamSchedule>[number]) => {
    const member = design.beams.find((x) => x.type === t.type && x.length === t.maxLength), lb = member && layout?.beams.find((x) => x.id === member.id);
    const ends = lb ? endSupports(layout!, (id) => design.columns.find((q) => q.id === id), lb, walls) : [null, null];
    return ends.map((e) => e ?? { width: 300, into: 150 });
  };
  const title = { en: `BEAMS DETAILS${floor ? ` — ${floor.en.toUpperCase()}` : ""}${part > 1 ? ` (${part})` : ""}`, ar: `تفاصيل الكمرات${floor ? ` — ${floor.ar}` : ""}${part > 1 ? ` (${part})` : ""}` };
  frame(pen, meta, no, title, "AS SHOWN");
  const W = AREA.x1 - AREA.x0;
  // schedule on top
  let y = AREA.y1 - 4;
  y -= pen.table(
    AREA.x0, y,
    ...withMarks([W * 0.08, W * 0.07, W * 0.12, W * 0.09, W * 0.17, W * 0.1, W * 0.17, W * 0.1, W * 0.1],
    [
      { en: "TYPE", ar: "النوع" }, { en: "No.", ar: "العدد" }, { en: "b×h (cm)", ar: "القطاع (سم)" },
      { en: "SPAN (m)", ar: "البحر (م)" }, { en: "BOTTOM", ar: "تسليح سفلي" }, { en: "HANGERS", ar: "علاقات" }, { en: "TOP (at supports)", ar: "تسليح علوي (عند الركائز)" },
      { en: "SIDE", ar: "جانبي" }, { en: "STIRRUPS", ar: "الكانات" },
    ],
    types.map((b) =>
      b.ok
        ? [b.type, String(b.count), `${b.b / 10}×${b.h / 10}`, (b.maxLength / 1000).toFixed(2), b.bottom.label, BEAM_HANGERS.label, b.top.label, sideBarsOf(b.h, b.side)?.label ?? "—", stirrupsShown(b)]
        : [`${b.type} ⚠`, String(b.count), `${b.b / 10}×${b.h / 10}`, (b.maxLength / 1000).toFixed(2), { en: "SPAN TOO LONG", ar: "البحر كبير جداً" }, "—", { en: "add a column", ar: "يلزم عمود وسطي" }, "—", "—"],
    ),
    types.map((b) => floorBarMarks("beam", b.type))),
    { en: "BEAMS SCHEDULE", ar: "جدول الكمرات" },
  );
  // one beam type a row: a large elevation with the bar curtailment, and two
  // sections (A at the support, B at mid-span) on the right
  const lap = lapDiameters(inputs);
  /** the scales of the elevations on this sheet: the sheet is laid out in the CAD file at the largest, so no detail grows over its neighbour */
  const scalesUsed: number[] = [25];
  const overs = layout ? beamsOverSupports(layout, design.beams, design.columns) : [];
  const secW = 70;
  const rowH = (y - 6 - AREA.y0) / Math.max(1, Math.min(types.length, 4));
  const elevW = W - secW * 2 - 12;
  types.slice(0, 4).forEach((b, i) => {
    const top = y - 6 - i * rowH;
    if (i > 0) pen.line({ x: AREA.x0, y: top + 2 }, { x: AREA.x1, y: top + 2 }, "TABLE");
    if (!b.ok) {
      pen.rect(AREA.x0 + 8, top - rowH + 10, W - 16, rowH - 16, "STEEL", { dash: true });
      pen.text({ x: AREA.x0 + W / 2, y: top - rowH / 2 + 2 }, 4, `${b.type} (${b.b / 10}×${b.h / 10}) — SPAN ${(b.maxLength / 1000).toFixed(2)} m TOO LONG`, `${arLabel(b.type)} (${b.b / 10}×${b.h / 10}) — البحر ${(b.maxLength / 1000).toFixed(2)} م كبير جداً`, "STEEL", { bold: true });
      pen.text({ x: AREA.x0 + W / 2, y: top - rowH / 2 - 6 }, 3, "Add an intermediate column or redesign as a deep/post-tensioned beam", "أضف عموداً وسطياً أو أعد التصميم ككمرة عميقة / سابقة الإجهاد", "STEEL");
      return;
    }
    // the columns as they stand under its two ends: L is from axis to axis, the beam is seen between their faces
    const [endS, endE] = supportsOf(b), clear = Math.max(b.maxLength - endS.into - endE.into, 1);
    const ds = [15, 20, 25, 30, 40, 50, 75].find((s) => (clear + endS.width + endE.width) / s <= elevW - 20 && b.h / s <= rowH - 40) ?? 75;
    const len = clear / ds, hh = b.h / ds, swS = endS.width / ds, swE = endE.width / ds;
    // centred in the row: the title above, labels and dimensions below
    const ex = AREA.x0 + 10 + (elevW - 20 - (len + swS + swE)) / 2, ey = top - Math.max(14, (rowH - hh) / 2 - 4); // top of the beam
    scalesUsed.push(ds);
    pen.begin(ds, { x: ex, y: ey });
    // supports (columns cut above and below) and the beam with the slab on top
    pen.rect(ex, ey - hh - 8, swS, hh + 16, "COLUMN", { fill: true });
    pen.rect(ex + swS + len, ey - hh - 8, swE, hh + 16, "COLUMN", { fill: true });
    pen.rect(ex + swS, ey - hh, len, hh, "BEAM");
    pen.solidRect(ex, ey - hh - 8, swS, hh + 16);
    pen.solidRect(ex + swS + len, ey - hh - 8, swE, hh + 16);
    pen.solidRect(ex + swS, ey - hh, len, hh);
    const cov = 40 / ds;
    const yb = ey - hh + cov, yt = ey - cov;
    const xa = ex + swS * 0.35, xz = ex + swS + len + swE * 0.65; // bar ends inside the supports
    // bottom bars: full length, hooked up at both ends
    pen.line({ x: xa, y: yb + 3 }, { x: xa, y: yb }, "STEEL");
    pen.line({ x: xa, y: yb }, { x: xz, y: yb }, "STEEL");
    pen.line({ x: xz, y: yb }, { x: xz, y: yb + 3 }, "STEEL");
    // hangers 2Φ12 full length; extra top bars over each support, L/4 into the span
    pen.line({ x: xa, y: yt }, { x: xz, y: yt }, "STEEL");
    // the member drawn is this type's longest, with its ends as they are in the building: at an end where the beam
    // runs on, the top bars reach a quarter of the span and carry on over the support into the next span; at an
    // outer end they reach a fifth and are hooked down into the column (the bar schedule cuts them the same)
    const [cs0, ce0] = contOf(b);
    // (one bar over an inner support, from the one span into the other: supportTops.ts, as the schedule cuts it)
    const drawn = design.beams.find((t) => t.type === b.type && t.length === b.maxLength), atStart = overs.find((o) => o.next === drawn?.id), atEnd = overs.find((o) => o.prev === drawn?.id);
    const own = (cont: boolean) => ({ bars: b.top, ...endTop(b.maxLength, cont, b.top.dia, lap) }), topS = atStart ?? own(cs0), topE = atEnd ?? own(ce0);
    const qs = Math.min(len, topS.reach / ds), qe = Math.min(len, topE.reach / ds), q = Math.min(qs, qe);
    pen.line({ x: cs0 ? ex + 0.4 : xa, y: yt - 1.2 }, { x: ex + swS + qs, y: yt - 1.2 }, "STEEL");
    pen.line({ x: ex + swS + len - qe, y: yt - 1.2 }, { x: ce0 ? ex + swS + len + swE - 0.4 : xz, y: yt - 1.2 }, "STEEL");
    if (!cs0) pen.line({ x: xa, y: yt - 1.2 }, { x: xa, y: yt - 4 }, "STEEL");
    if (!ce0) pen.line({ x: xz, y: yt - 1.2 }, { x: xz, y: yt - 4 }, "STEEL");
    // stirrups: designed for the largest shear; in the middle half of the span at their own spacing where the type
    // has one (stirrupZones.ts), else one spacing along the whole span
    const n = Number(/^(\d+)/.exec(b.stirrups)?.[1] ?? 5), midSt = middleStirrups(b), nMid = midSt ? parseStirrups(midSt)!.perM : n;
    const z0 = ex + swS + len * END_ZONE, z1 = ex + swS + len * (1 - END_ZONE);
    for (let k = ex + swS + 1000 / n / ds / 2; k < ex + swS + len; k += 1000 / (k >= z0 && k < z1 ? nMid : n) / ds) pen.line({ x: k, y: ey - hh + cov * 0.6 }, { x: k, y: ey - cov * 0.6 }, "STEEL");
    if (midSt) {
      // the two zones, under the beam: where each spacing begins and ends
      const yz = ey - hh - 1.2, zone = (x0: number, x1: number, st: string) => { pen.line({ x: x0, y: yz }, { x: x1, y: yz }, "DIM"); pen.label({ x: (x0 + x1) / 2, y: yz - 2.2 }, 1.7, st, "DIM"); };
      for (const x of [ex + swS, z0, z1, ex + swS + len]) pen.line({ x, y: yz - 0.8 }, { x, y: yz + 0.8 }, "DIM");
      zone(ex + swS, z0, b.stirrups); zone(z0, z1, midSt); zone(z1, ex + swS + len, b.stirrups);
    }
    // curtailment dimensions
    const cutTxt = (cont: boolean, t: { reach: number }) => `${cont ? "L/4" : "L/5"} = ${(t.reach / 1000).toFixed(2)}`;
    pen.line({ x: ex + swS, y: ey + 3 }, { x: ex + swS + qs, y: ey + 3 }, "DIM");
    pen.line({ x: ex + swS + len - qe, y: ey + 3 }, { x: ex + swS + len, y: ey + 3 }, "DIM");
    pen.text({ x: ex + swS + qs / 2, y: ey + 4.5 }, 2.2, cutTxt(cs0, topS), cutTxt(cs0, topS), "DIM", { ltr: true });
    pen.text({ x: ex + swS + len - qe / 2, y: ey + 4.5 }, 2.2, cutTxt(ce0, topE), cutTxt(ce0, topE), "DIM", { ltr: true });
    // where the bars may be lapped: the bottom bars at the supports, the hangers in the middle of the span
    pen.text({ x: ex + swS + len / 2, y: yt - 6.4 }, 1.9, `hangers lapped here, ${lap}Φ`, `وصلة العلاقات هنا ${lap}Φ`, "DIM");
    pen.text({ x: ex + swS + Math.max(qs, 10) * 0.5, y: yb + 4 }, 1.9, cs0 ? `bottom bars lapped over the support, ${lap}Φ` : "bottom bars hooked into the column", cs0 ? `وصلة السفلي فوق الركيزة ${lap}Φ` : "السفلي بجنش داخل العمود", "DIM");
    pen.text({ x: ex + swS / 2, y: ey + 10.5 }, 1.9, cs0 ? "beam runs on" : "outer end", cs0 ? "الكمرة مستمرة" : "طرف خارجي", "DIM");
    pen.text({ x: ex + swS + len + swE / 2, y: ey + 10.5 }, 1.9, ce0 ? "beam runs on" : "outer end", ce0 ? "الكمرة مستمرة" : "طرف خارجي", "DIM");
    pen.line({ x: ex + swS - endS.into / ds, y: ey - hh - 4 }, { x: ex + swS + len + endE.into / ds, y: ey - hh - 4 }, "DIM");
    for (const x of [ex + swS - endS.into / ds, ex + swS, ex + swS + len, ex + swS + len + endE.into / ds]) pen.line({ x, y: ey - hh - 4.8 }, { x, y: ey - hh - 3.2 }, "DIM");
    pen.text({ x: ex + swS + len / 2, y: ey - hh - 7.5 }, 2.4, `L = ${(b.maxLength / 1000).toFixed(2)} m between axes, ${(clear / 1000).toFixed(2)} m clear`, `البحر ${(b.maxLength / 1000).toFixed(2)} م بين المحاور، والصافي ${(clear / 1000).toFixed(2)} م`, "DIM");
    // bar labels, each with its number in the bar schedule
    // (a type has a row for every length of it: the numbers are those of the beam drawn, its longest)
    const no = (bar: string) => floorBarTag("beam", b.type, bar, (r) => !!r.run && Math.round(r.run.L * 20) === Math.round(b.maxLength / 50) && r.run.cs === cs0 && r.run.ce === ce0), noBot = no("bottom"), noUp = floorBarTag("beam", b.type, "top", (r) => !!r.run && Math.round(r.run.L * 20) === Math.round(b.maxLength / 50) && r.run.cs === cs0 && r.run.ce === ce0 && r.dia === b.top.dia && r.perMember === b.top.count), noHang = no("hanger"), noSide = no("side"), noSt = no("stirrup");
    pen.label({ x: ex + swS + len / 2, y: yb + 1 }, 2.4, `${b.bottom.label}${noBot}`, "STEEL", { bold: true });
    // the top bars at each end with their whole length and their number: the schedule's own row
    const endLabel = (t: typeof topS, o: typeof atStart) => `${t.bars.label} L=${(t.length / 1000).toFixed(2)}${barTag((r) => r.element === "beam" && r.bar === "top" && (o ? r.mark === floorPrefix() + design.beams.find((t) => t.id === o.prev)?.type && !!r.over?.some(([p, n]) => p === o.prev && n === o.next) : !r.over && r.mark === floorPrefix() + b.type && Math.round((r.run?.L ?? 0) * 20) === Math.round(b.maxLength / 50) && r.run?.cs === cs0 && r.run.ce === ce0 && Math.abs(r.length * 1000 - t.length) < 6))}`;
    pen.label({ x: ex + swS + qs / 2, y: yt - 4.5 }, 2.2, endLabel(topS, atStart), "STEEL");
    pen.label({ x: ex + swS + len - qe / 2, y: yt - 4.5 }, 2.2, endLabel(topE, atEnd), "STEEL");
    pen.label({ x: ex + swS + len / 2, y: yt - 3.2 }, 2.2, `${BEAM_HANGERS.label}${noHang}`, "STEEL");
    pen.text({ x: ex + swS + len / 2, y: ey - hh - 12 }, 2.2, `stirrups ${midSt ? `${b.stirrups} in the end quarters of the span, ${midSt} in its middle half` : `${b.stirrups}, the same spacing along the span`}${sideBarsOf(b.h, b.side) ? ` — side bars ${sideBarsOf(b.h, b.side)!.label}` : ""} — laps ${lap}Φ`, `كانات ${midSt ? `${arLabel(b.stirrups)} في ربعي البحر عند الركيزتين، و${arLabel(midSt)} في نصفه الأوسط` : `${arLabel(b.stirrups)} بتقسيط واحد على طول البحر`}${sideBarsOf(b.h, b.side) ? ` — برندات ${sideBarsOf(b.h, b.side)!.label}` : ""} — وصلات ${lap}Φ`, "TEXT");
    pen.tag((noSt && `stirrups${noSt}`) + (noSide && `, side bars${noSide}`), (noSt && `كانات${noSt}`) + (noSide && `، برندات${noSide}`));
    // section marks on the elevation
    const mark = (x: number, t: string) => {
      pen.line({ x, y: ey + 7 }, { x, y: ey - hh - 2 }, "DIM", true);
      pen.text({ x, y: ey + 8.5 }, 2.6, t, t, "TEXT", { bold: true });
    };
    mark(ex + swS + Math.min(q / 2, 8), "A");
    mark(ex + swS + len / 2 + 6, "B");
    pen.text({ x: ex + swS + len / 2, y: ey + 14 }, 3.4, `${b.type}  ${b.b / 10}×${b.h / 10} cm  (${b.count})  1:${ds}`, `${arLabel(b.type)}  ${b.b / 10}×${b.h / 10} سم  (عدد ${b.count})  1:${ds}`, "TEXT", { bold: true });
    pen.end();
    // the two sections
    const cs = [10, 15, 20, 25].find((v) => b.h / v <= rowH - 26 && b.b / v <= secW - 16) ?? 25;
    const bw = b.b / cs, bh = b.h / cs;
    const section = (sx: number, which: "A" | "B") => {
      const sy = top - Math.max(10, (rowH - bh) / 2 - 4);
      const slabT = Math.min(design.slabThickness, b.h) / cs;
      pen.begin(cs, { x: sx, y: sy });
      pen.rect(sx - 10, sy - slabT, bw + 20, slabT, "BEAM");
      pen.rect(sx, sy - bh, bw, bh, "BEAM");
      pen.solidRect(sx - 10, sy - slabT, bw + 20, slabT);
      pen.solidRect(sx, sy - bh, bw, bh);
      const c2 = (BEAM_COVER + 5) / cs;
      pen.rect(sx + c2, sy - bh + c2, bw - 2 * c2, bh - 2 * c2, "STEEL");
      // more than two legs: the inner stirrups, evenly across the width
      const legs = parseStirrups(b.stirrups)?.legs ?? 2, gap = (bw - 2 * c2) / Math.max(1, legs - 1);
      for (let q = 1; q < legs - 2; q += 2) pen.rect(sx + c2 + q * gap, sy - bh + c2, gap, bh - 2 * c2, "STEEL");
      const dot = (cnt: number, yy: number, dia: number) => {
        const r = Math.max(0.6, dia / 2 / cs);
        for (let k = 0; k < cnt; k++) {
          const xx = cnt === 1 ? sx + bw / 2 : sx + c2 + r + ((bw - 2 * c2 - 2 * r) * k) / (cnt - 1);
          pen.circle({ x: xx, y: yy }, r, "STEEL", true);
        }
      };
      const perLayer = Math.min(b.bottom.count, Math.max(2, Math.floor((b.b - 2 * (BEAM_COVER + TIE_DIA)) / (b.bottom.dia + 25)) + 1));
      dot(perLayer, sy - bh + c2 + 1.2, b.bottom.dia);
      if (b.bottom.count > perLayer) dot(b.bottom.count - perLayer, sy - bh + c2 + 4, b.bottom.dia);
      // top: the hangers everywhere, plus the extra bars at the support
      // at the support: the two hangers and every top bar the design asks for, in as many layers as they need
      if (which === "A") {
        const all = BEAM_HANGERS.count + b.top.count;
        const perTop = Math.max(2, Math.floor((b.b - 2 * (BEAM_COVER + TIE_DIA)) / (b.top.dia + 25)) + 1);
        dot(Math.min(all, perTop), sy - c2 - 1.2, b.top.dia);
        if (all > perTop) dot(Math.min(all - perTop, perTop), sy - c2 - 4, b.top.dia);
      } else dot(BEAM_HANGERS.count, sy - c2 - 1.2, BEAM_HANGERS.dia);
      // side bars of a deep beam: a pair at every level
      const side = sideBarsOf(b.h, b.side);
      if (side) {
        const pairs = side.count / 2, rr = Math.max(0.5, side.dia / 2 / cs);
        for (let k = 1; k <= pairs; k++) {
          const yy = sy - bh + c2 + ((bh - 2 * c2) * k) / (pairs + 1);
          pen.circle({ x: sx + c2 + rr, y: yy }, rr, "STEEL", true);
          pen.circle({ x: sx + bw - c2 - rr, y: yy }, rr, "STEEL", true);
        }
      }
      pen.text({ x: sx + bw / 2, y: sy - bh - 4 }, 2.8, `${which}-${which}  1:${cs}`, `${which}-${which}  1:${cs}`, "TEXT", { bold: true, ltr: true });
      pen.text({ x: sx + bw / 2, y: sy - bh - 8 }, 2.1, which === "A" ? `top ${b.top.label}${noUp} + ${BEAM_HANGERS.label}${noHang}` : `top ${BEAM_HANGERS.label}${noHang}`, which === "A" ? `علوي ${arLabel(b.top.label)}${noUp} + ${BEAM_HANGERS.label}${noHang}` : `علوي ${BEAM_HANGERS.label}${noHang}`, "TEXT");
      pen.text({ x: sx + bw / 2, y: sy - bh - 11.5 }, 2.1, `bottom ${b.bottom.label}${noBot}`, `سفلي ${arLabel(b.bottom.label)}${noBot}`, "TEXT");
      if (which === "B") pen.text({ x: sx + bw / 2, y: sy - bh - 15 }, 1.8, `${BAR_TAG_NOTE.en}, for the longest beam of the type`, `${BAR_TAG_NOTE.ar} لأطول كمرة من النوع`, "DIM");
      pen.end();
    };
    section(AREA.x1 - 2 * secW + (secW - bw) / 2, "A");
    section(AREA.x1 - secW + (secW - bw) / 2, "B");
  });
  return { no, title, scale: Math.max(...scalesUsed), items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** concrete and steel notes in the terms of the code in force */
function materialNotes(inputs: DesignInputs, grade: string): { en: string; ar: string }[] {
  if (family === "EC") {
    const cube: Record<number, number> = { 20: 25, 25: 30, 28: 35, 30: 37, 32: 40, 35: 45, 40: 50, 45: 55, 50: 60 };
    const cls = `C${inputs.fcu}/${cube[inputs.fcu] ?? Math.round(inputs.fcu * 1.25)}`;
    return [
      { en: `Reinforced concrete: ${cls}, characteristic cylinder strength fck = ${inputs.fcu} N/mm² at 28 days (BS EN 206 / BS 8500).`, ar: `الخرسانة المسلحة: ${cls}، المقاومة المميزة للأسطوانات fck = ${inputs.fcu} ن/مم² بعد 28 يوماً (BS EN 206 / BS 8500).` },
      { en: `Reinforcement: B500 (fyk = ${inputs.fy} N/mm²) to BS 4449, links B500 too.`, ar: `حديد التسليح: B500 (fyk = ${inputs.fy} ن/مم²) حسب BS 4449، والكانات B500 كذلك.` },
    ];
  }
  if (family === "ACI")
    return [
      { en: `Reinforced concrete: specified cylinder strength fc' = ${inputs.fcu} MPa at 28 days.`, ar: `الخرسانة المسلحة: مقاومة الأسطوانات المحددة fc' = ${inputs.fcu} ميجاباسكال بعد 28 يوماً.` },
      { en: `Reinforcement: deformed bars Grade ${inputs.fy} (fy = ${inputs.fy} MPa); ties Grade 420.`, ar: `حديد التسليح: أسياخ ذات نتوءات رتبة ${inputs.fy} (fy = ${inputs.fy} ميجاباسكال)، والكانات رتبة 420.` },
    ];
  return [
    { en: `Reinforced concrete: characteristic cube strength fcu = ${inputs.fcu} N/mm² (${inputs.fcu * 10} kg/cm²) at 28 days.`, ar: `الخرسانة المسلحة: جهد الكسر المميز للمكعبات fcu = ${inputs.fcu} ن/مم² (${inputs.fcu * 10} كجم/سم²) بعد 28 يوماً.` },
    { en: `Main steel: high tensile steel ${grade} (fy = ${inputs.fy} N/mm²); stirrups mild steel 24/35.`, ar: `حديد التسليح الرئيسي: فولاذ عالي المقاومة ${grade} (fy = ${inputs.fy} ن/مم²)، والكانات فولاذ طري 24/35.` },
  ];
}

function notesSheet(meta: SheetMeta, design: DesignResult, inputs: DesignInputs, no: string): DrawingSheet {
  const pen = new Pen();
  const title = { en: "GENERAL NOTES", ar: "الملاحظات العامة" };
  frame(pen, meta, no, title, "—");
  const lap = lapDiameters(inputs);
  const grade = inputs.fy >= 400 ? "40/60" : inputs.fy >= 360 ? "36/52" : "24/35";
  const tall = storeyHeights(inputs).map((h) => (h / 1000).toFixed(2)), even = tall.every((h) => h === tall[0]);
  const floorsOf = even
    ? { en: `${inputs.floors} floors of ${tall[0]} m`, ar: `عدد ${inputs.floors} دور بارتفاع ${tall[0]} م` }
    : { en: `${inputs.floors} floors, from the bottom: ${tall.join(", ")} m`, ar: `عدد ${inputs.floors} دور بارتفاعات من أسفل: ${tall.join("، ")} م` };
  const notes: { en: string; ar: string }[] = [
    ...materialNotes(inputs, grade),
    { en: `Clear cover: slabs 20 mm, beams ${BEAM_COVER} mm, columns ${BEAM_COVER} mm, footings ${FOOTING_COVER} mm.`, ar: `الغطاء الخرساني: البلاطات 20 مم، الكمرات ${BEAM_COVER} مم، الأعمدة ${BEAM_COVER} مم، القواعد ${FOOTING_COVER} مم.` },
    { en: `Development and lap lengths not less than ${lap}Φ; laps staggered.`, ar: `أطوال التماسك والوصلات لا تقل عن ${lap} مرة قطر السيخ، وتكون الوصلات بالتبادل.` },
    // the Egyptian code's conditions of a lap, and the one lap its length above does not cover (ECP 203-2025 §4-2-5-4-1: P-287)
    ...(family === "ECP" ? [{
      en: `Laps: no more than half the bars lapped at one section, their centres at least 1.3 lap lengths apart, and away from the largest moments. A top bar with more than 30 cm of concrete under it, lapped where it is in tension: ${topLapDiameters(inputs.fcu, inputs.fy)}Φ.`,
      ar: `الوصلات: لا يوصل في القطاع الواحد أكثر من نصف الأسياخ، ولا تقل المسافة بين محاور الوصلات عن 1.3 طول الوصلة، وتُبعد عن مناطق العزوم القصوى. والسيخ العلوي الذي تحته أكثر من 30 سم خرسانة إذا وُصل في منطقة شد: ${topLapDiameters(inputs.fcu, inputs.fy)} مرة القطر.`,
    }] : []),
    design.system === "auto" || design.slabs.some((s) => s.kind === "ribbed")
      ? { en: "Slab thickness: as written in each panel's diamond on the slab sheets.", ar: "سمك كل بلاطة كما هو مكتوب في المعيّن الخاص بها على لوحات البلاطات." }
      : { en: `Solid slab thickness ${design.slabThickness / 10} cm unless noted otherwise.`, ar: `سمك جميع البلاطات المصمتة ${design.slabThickness / 10} سم ما لم يُذكر خلاف ذلك.` },
    { en: "Top steel over supports extends L/4 of the larger adjacent span on each side.", ar: "يمتد التسليح العلوي فوق الركائز مسافة ربع البحر الأكبر المجاور من كل جانب." },
    { en: "Column ties continue through beams, slabs and footings.", ar: "تستمر كانات الأعمدة خلال تقاطعها مع الكمرات والبلاطات والقواعد." },
    { en: "Beams deeper than 70 cm: side bars 2Φ10 every 30 cm.", ar: "الكمرات التي يزيد عمقها عن 70 سم: تسليح جانبي 2Φ10 كل 30 سم." },
    { en: `Loads used: live ${inputs.liveLoad} kN/m², finishes ${inputs.floorCover} kN/m², masonry ${inputs.wallUnitWeight} kN/m³, ${floorsOf.en}.`, ar: `الأحمال المستخدمة: حمل حي ${inputs.liveLoad} كن/م²، تشطيبات ${inputs.floorCover} كن/م²، مباني ${inputs.wallUnitWeight} كن/م³، ${floorsOf.ar}.` },
    family === "EC"
      ? { en: `Design to ${codeNames().concrete} with the UK National Annex (limit states, γc = 1.5, γs = 1.15) for gravity loads; lateral loads per EN 1998-1 / EN 1991-1-4 where shown.`, ar: `التصميم وفق ${codeNames().concrete} مع الملحق البريطاني (حالات الحدود، γc = 1.5، γs = 1.15) للأحمال الرأسية، والأحمال الأفقية حسب EN 1998-1 / EN 1991-1-4 حيث مبيّن.` }
      : family === "ACI"
      ? { en: `Design to ${codeNames().concrete} (strength design, φ factors) for gravity loads; lateral loads per ${codeNames().loads} where shown.`, ar: `التصميم وفق ${codeNames().concrete} (طريقة المقاومة بمعاملات φ) للأحمال الرأسية، والأحمال الأفقية حسب ${codeNames().loads} حيث مبيّن.` }
      : design.lateral
      ? { en: "Design to ECP 203 (limit states); earthquake and wind to ECP 201 by the equivalent static method — see the lateral loads sheet for what it covers.", ar: "التصميم وفق الكود المصري ECP 203 (حالات الحدود)، والزلازل والرياح وفق ECP 201 بطريقة القوى الاستاتيكية المكافئة — راجع لوحة الأحمال الأفقية لما يشمله الحساب." }
      : { en: "Design to ECP 203 (limit states) for gravity loads only. Lateral loads (seismic ECP 201, wind) are NOT checked.", ar: "التصميم وفق الكود المصري ECP 203 (حالات الحدود) للأحمال الرأسية فقط. لم تُراجَع الأحمال الأفقية (الزلازل ECP 201 والرياح)." },
    ...mixedCodeLines(inputs.profile),
    { en: "Check axes, dimensions and levels against the architectural drawings before construction.", ar: "تُراجع المحاور والأبعاد والمناسيب مع اللوحات المعمارية قبل البدء في التنفيذ." },
    { en: "Cure concrete with water for at least 7 days after casting.", ar: "تُعالج الخرسانة بالرش بالماء لمدة لا تقل عن 7 أيام بعد الصب." },
  ];
  // the chosen system, soil and seismic zone
  if (design.system === "hourdi" || design.slabs.some((s) => s.kind === "ribbed")) {
    const rib = design.slabs.find((s) => s.rib)?.rib;
    notes.push(
      { en: `Hollow-block ribbed slabs ${design.slabThickness / 10} cm (${(rib?.blockH ?? 200) / 10} cm blocks 40 cm wide + 5 cm topping); ribs 10 cm @ 50 cm.`, ar: `بلاطات هوردي سمك ${design.slabThickness / 10} سم (بلوك ${(rib?.blockH ?? 200) / 10} سم بعرض 40 سم + بلاطة علوية 5 سم)، وأعصاب 10 سم كل 50 سم.` },
      { en: "Rib bars: one straight + one bent bar per rib, extra top bars over the beams where shown, and a top mesh in the topping. Hidden beams have the slab depth.", ar: "تسليح الأعصاب: سيخ مستقيم + سيخ مثني لكل عصب، وتسليح علوي إضافي فوق الكمرات حيث مبيّن، مع شبكة علوية في البلاطة، والكمرات المخفية بنفس سمك البلاطة." },
      { en: "Bathrooms and kitchens: solid slabs lowered 10 cm below the floor slab; where the panel holds other rooms, only the wet room is lowered.", ar: "الحمامات والمطابخ بلاطات مصمتة منخفضة 10 سم عن منسوب البلاطة؛ وإن ضمت الباكية غرفًا أخرى فتنخفض الغرفة المبللة وحدها." },
    );
    const crossed = design.slabs.filter((s) => s.rib?.cross).map((s) => s.id);
    if (crossed.length)
      notes.push({
        en: `Cross ribs (ECP 203 §6-2-2-2) in ${crossed.join(", ")}: one at mid-span (three where the span exceeds 7 m), the same section and bottom steel as the main rib, top steel half of it.`,
        ar: `أعصاب عرضية (الكود المصري بند 6-2-2-2) في ${crossed.join("، ")}: عصب في منتصف البحر (وثلاثة إذا زاد البحر على 7 م)، بقطاع العصب الرئيسي وتسليحه السفلي نفسيهما، وتسليحه العلوي نصف السفلي.`,
      });
  } else if (design.system === "flat") {
    notes.push({ en: `Flat slab ${design.slabThickness / 10} cm; drop panels where marked; punching shear checked at every column.`, ar: `فلات سلاب سمك ${design.slabThickness / 10} سم، مع ألواح ساقطة حول الأعمدة المحددة، وتم التحقق من القص الثاقب عند كل عمود.` });
  }
  if (inputs.soilSource && inputs.soilSource !== "report") {
    notes.push({ en: `Soil pressure ${(inputs.soilBearing / 100).toFixed(1)} kg/cm² is a usual value, not from a soil report — a soil investigation is required.`, ar: `جهد التربة ${(inputs.soilBearing / 100).toFixed(1)} كجم/سم² قيمة معتادة وليس من تقرير تربة — يلزم عمل جسات وتقرير تربة.` });
  }
  const L = design.lateral;
  if (L?.ec8) {
    const e = L.ec8;
    notes.push(
      e.veryLow
        ? {
            en: `Earthquake: EN 1998-1, agR = ${e.agR}g, ground ${e.ground}: ag·S ≤ 0.05g (very low seismicity), seismic provisions not required; wind EN 1991-1-4, vb,0 = ${inputs.windSpeed} m/s.`,
            ar: `الزلازل: EN 1998-1، agR = ${e.agR}g، تربة ${e.ground}: ag·S ≤ 0.05g (زلزالية ضعيفة جداً)، فلا يُطلب تصميم زلزالي؛ الرياح EN 1991-1-4، vb,0 = ${inputs.windSpeed} م/ث.`,
          }
        : {
            en: `Earthquake: EN 1998-1, agR = ${e.agR}g, γI = ${L.importance}, ground ${e.ground} (S = ${e.S}), ${e.ductility} q = ${e.q}, T1 = ${L.period} s, Sd = ${L.sd}g; wind EN 1991-1-4, vb,0 = ${inputs.windSpeed} m/s (10-min mean).`,
            ar: `الزلازل: EN 1998-1، agR = ${e.agR}g، γI = ${L.importance}، تربة ${e.ground} (S = ${e.S})، ${e.ductility} q = ${e.q}، T1 = ${L.period} ث، Sd = ${L.sd}g؛ الرياح EN 1991-1-4، vb,0 = ${inputs.windSpeed} م/ث (متوسط 10 دقائق).`,
          },
    );
  } else if (L?.sbc) {
    notes.push({
      en: `Earthquake: ${codeNames().loads}, SDS = ${L.sbc.sds}g, SD1 = ${L.sbc.sd1}g, category ${L.sbc.sdc}, ${L.sbc.system} (R = ${L.R}, Cd = ${L.sbc.Cd}), Cs = ${L.sbc.cs}; wind ${inputs.windSpeed} m/s (3-s gust).`,
      ar: `الزلازل: ${codeNames().loads}، SDS = ${L.sbc.sds}g، SD1 = ${L.sbc.sd1}g، الفئة ${L.sbc.sdc}، R = ${L.R}، Cd = ${L.sbc.Cd}، Cs = ${L.sbc.cs}؛ الرياح ${inputs.windSpeed} م/ث (هبة 3 ث).`,
    });
  } else if (L) {
    notes.push({
      en: `Earthquake: ECP 201 zone ${L.zone} (ag = ${L.ag}g), soil class ${L.soil}, equivalent static method, R = ${L.R}; wind ${inputs.windSpeed ?? 33} m/s, exposure zone ${inputs.windTerrain ?? "B"}. Lateral loads carried by the ${L.walls.length ? "core shear walls" : "frames of columns and beams"} — see the lateral loads sheet.`,
      ar: `الزلازل: الكود المصري ECP 201 منطقة ${ZONE_AR(L.zone)} (ag = ${L.ag}g)، تربة ${L.soil}، طريقة القوى الاستاتيكية المكافئة، R = ${L.R}؛ الرياح ${inputs.windSpeed ?? 33} م/ث، منطقة تعرض ${inputs.windTerrain ?? "B"}. ${L.walls.length ? "الحوائط الخرسانية تتحمل" : "إطارات الأعمدة والكمرات تتحمل"} الأحمال الأفقية — راجع لوحة الأحمال الأفقية.`,
    });
    notes.push(L.columnCases ? {
      en: "Columns are designed for the forces of the elastic 3-D analysis (each direction with 30 % of the other). The results are to be reviewed by the structural engineer.",
      ar: "صُمّمت الأعمدة على قوى التحليل المرن ثلاثي الأبعاد (كل اتجاه مع 30% من الآخر). تخضع النتائج لمراجعة المهندس الإنشائي.",
    } : {
      en: "Column moments from frame action and full 3-D lateral analysis are the structural engineer's responsibility.",
      ar: "عزوم الأعمدة من عمل الإطارات والتحليل الأفقي ثلاثي الأبعاد الكامل مسؤولية المهندس الإنشائي.",
    });
  }
  // what the design rests on: code status and assumptions, stated openly
  const status = verificationSummary(inputs.profile ?? "EG");
  notes.push({
    en: `Code values: ${codeNames().concrete} / ${codeNames().loads} (${codeNames().basis.en}) (editions to be confirmed). ${status.draft} rules are still DRAFT — not yet checked against the printed code.`,
    ar: `قيم الكود: ${codeNames().concrete} / ${codeNames().loads} (${codeNames().basis.ar}) (الإصدارات قيد التأكيد). ${status.draft} قاعدة ما زالت مسودة — لم تُراجَع على نص الكود المطبوع.`,
  });
  const assumed = checkDesignInputs(inputs).assumptions;
  if (assumed.length) {
    const en: Record<string, string> = { windSpeed: "wind speed", windTerrain: "wind exposure zone", soilClass: "soil class", soilBearingTypical: "soil pressure (no report)", floorCover: "finishes", wallUnitWeight: "masonry", liveLoad: "live load" };
    const ar: Record<string, string> = { windSpeed: "سرعة الرياح", windTerrain: "منطقة التعرض للرياح", soilClass: "تصنيف التربة", soilBearingTypical: "جهد التربة (من غير تقرير)", floorCover: "التشطيبات", wallUnitWeight: "الطوب", liveLoad: "الحمل الحي" };
    notes.push({
      en: `Assumptions to confirm: ${assumed.map((a) => `${en[a.key]} ${a.value}`).join("; ")}.`,
      ar: `افتراضات يجب تأكيدها: ${assumed.map((a) => `${ar[a.key]} ${a.value}`).join("؛ ")}.`,
    });
  }
  pen.text({ x: (AREA.x0 + AREA.x1) / 2, y: AREA.y1 - 10 }, 7, title.en, title.ar, "TEXT", { bold: true });
  const gap = Math.min(12, (AREA.y1 - AREA.y0 - 40) / Math.max(1, notes.length));
  notes.forEach((n, i) => pen.text({ x: AREA.x0 + 20, y: AREA.y1 - 30 - i * gap }, 4, `${i + 1}. ${n.en}`, `${i + 1}. ${n.ar}`, "TEXT", { align: "l", arRight: AREA.x1 - 20 }));
  return { no, title, scale: 1, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

const ZONE_AR = (z: string | number) => String(z).replace("A", " أ").replace("B", " ب");

/** Earthquake + wind (ECP 201) and the core shear walls. */
function lateralSheet(meta: SheetMeta, layout: Layout, design: DesignResult, walls: Wall[], no: string, founded = false): DrawingSheet {
  const pen = new Pen();
  const L = design.lateral!;
  const lc = codeNames().loads;
  const title = L.walls.length ? { en: `LATERAL LOADS (${lc}) & SHEAR WALLS`, ar: `أحمال الزلازل والرياح (${lc}) والحوائط الخرسانية` } : { en: `LATERAL LOADS (${lc}) ON THE FRAMES`, ar: `أحمال الزلازل والرياح (${lc}) على الإطارات` };
  // left: tables; right: plan of the core walls
  const panelW = (AREA.x1 - AREA.x0) * 0.46;
  const planArea = { ...AREA, x0: AREA.x0 + panelW + 8 };
  const m = planMapping(layout, planArea);
  frame(pen, meta, no, title, `1:${m.scale}`);
  drawGrid(pen, layout, m);
  drawColumns(pen, layout, design, walls, m, false);
  pen.text({ x: (planArea.x0 + planArea.x1) / 2, y: planArea.y0 + 2 }, 5, L.walls.length ? `CORE SHEAR WALLS  1:${m.scale}` : `COLUMNS OF THE FRAMES  1:${m.scale}`, L.walls.length ? `الحوائط الخرسانية (القلب)  1:${m.scale}` : `أعمدة الإطارات المقاومة للأحمال الأفقية  1:${m.scale}`, "TEXT", { bold: true });

  const x = AREA.x0 + 4;
  let y = AREA.y1 - 4;
  const w = (en: string, ar: string) => ({ en, ar });
  y -= pen.table(x, y, [panelW * 0.55, panelW * 0.45], [w("ITEM", "البند"), w("VALUE", "القيمة")], [
    [w("Seismic zone", "منطقة الزلازل"), w(String(L.zone), ZONE_AR(L.zone))],
    [w("Design ground acceleration ag", "عجلة التصميم الأرضية ag"), `${L.ag}g`],
    [w("Soil class", "تصنيف التربة"), L.soil],
    [w("Importance factor γI", "معامل الأهمية γI"), String(L.importance)],
    [w("Response modification factor R", "معامل تعديل الاستجابة R"), String(L.R)],
    [w("Building height H", "ارتفاع المبنى H"), `${L.height} m`],
    [w("Fundamental period T1", "الزمن الدوري الأساسي T1"), `${L.period} s`],
    [w("Design spectrum Sd(T1)", "طيف التصميم Sd(T1)"), `${L.sd}g`],
    [w("Seismic weight W", "الوزن الزلزالي W"), `${L.weight} kN`],
    [w("Seismic base shear Fb", "قص القاعدة الزلزالي Fb"), `${L.baseShearSeismic} kN`],
    [w("Wind base shear X / Y", "قص القاعدة من الرياح X / Y"), `${L.baseShearWind.x} / ${L.baseShearWind.y} kN`],
    [w("Governs X / Y", "الحاكم X / Y"), w(`${L.governs.x} / ${L.governs.y}`, `${L.governs.x === "seismic" ? "زلازل" : "رياح"} / ${L.governs.y === "seismic" ? "زلازل" : "رياح"}`)],
    [w("Drift X / Y (limit)", "الإزاحة النسبية X / Y (الحد)"), `${L.drift.x} / ${L.drift.y} (${L.drift.limit})`],
    [w("Eccentricity X / Y", "اللامركزية X / Y"), L.walls.length || L.torsion ? `${L.eccentricity.x} / ${L.eccentricity.y}` : w("not calculated", "غير محسوبة")],
    ...(L.torsion ? [[w("Twist: most loaded column", "اللَّيّ: أكثر الأعمدة تأثراً"), L.torsion.worst.id ? w(`${L.torsion!.worst.id} (${columnName(layout, L.torsion!.worst.id).en})  ×${L.torsion.worst.factor}`, `${arLabel(L.torsion!.worst.id)} (${columnName(layout, L.torsion!.worst.id).ar})  ×${L.torsion.worst.factor}`) : "×1.00"] as [{ en: string; ar: string }, { en: string; ar: string } | string]] : []),
    [L.analysed ? w("Frames' share of the ground shear X / Y", "نصيب الإطارات من القص عند الأرض X / Y") : w("Frames' share of stiffness X / Y", "نصيب الإطارات من الجساءة X / Y"), `${Math.round(L.frameShare.x * 100)}% / ${Math.round(L.frameShare.y * 100)}%`],
    [w("Max column moment (frame action)", "أقصى عزم عمود من الإطارات"), `${L.columnMoment} kN.m`],
  ], w("SEISMIC & WIND DATA", "بيانات الزلازل والرياح"));

  // storey forces (top floors first, at most 12 rows)
  const rows = [...L.storeys].reverse().slice(0, 12).map((s) => [String(s.level), s.z.toFixed(1), String(s.w), String(s.fx), `${s.wx} / ${s.wy}`]);
  y -= pen.table(x, y, [panelW * 0.12, panelW * 0.16, panelW * 0.22, panelW * 0.22, panelW * 0.28],
    [w("FLOOR", "الدور"), w("z (m)", "z (م)"), w("W (kN)", "W (ك.ن)"), w("Fx (kN)", "F زلازل"), w("WIND X/Y", "رياح X/Y")], rows,
    w("STOREY FORCES", "القوى عند الأدوار"));

  if (L.walls.length) {
    y -= pen.table(x, y, ...withMarks([panelW * 0.1, panelW * 0.2, panelW * 0.14, panelW * 0.14, panelW * 0.2, panelW * 0.22],
      [w("WALL", "الحائط"), w("SIZE (cm)", "القطاع (سم)"), w("Vu kN", "Vu"), w("Mu kN.m", "Mu"), w("WEB EACH FACE", "أفقي/رأسي كل وجه"), w("EACH END", "كل طرف")],
      L.walls.map((wl) => [wl.id, `${wl.thickness / 10}×${wl.length / 10}`, String(wl.vu), String(wl.mu), wl.web, `${wl.ends}${wl.ok ? "" : " !"}`]),
      L.walls.map((wl) => barMarks((r) => r.element === "core-wall" && r.mark === wl.id))),
      w("SHEAR WALL SCHEDULE", "جدول الحوائط الخرسانية"));
  }

  const notes: { en: string; ar: string }[] = L.walls.length ? [
    L.analysed
      ? w("Equivalent static method; the forces of the walls, columns and beams are from the 3-D analysis of the building with the walls in it, and the columns take at least 25 % of the earthquake. Columns must be designed for axial load + the moments shown.", "طريقة القوى الاستاتيكية المكافئة؛ قوى الحوائط والأعمدة والكمرات مأخوذة من التحليل ثلاثي الأبعاد للمبنى والحوائط ضمنه، وتتحمل الأعمدة 25% من الزلزال على الأقل. يجب تصميم الأعمدة على الضغط + العزوم الموضحة.")
      : w("Equivalent static method; walls and frames share the lateral load by stiffness, frames take at least 25 %. Columns must be designed for axial load + the moments shown.", "طريقة القوى الاستاتيكية المكافئة؛ تتقاسم الحوائط والإطارات الحمل الأفقي بحسب الجساءة، وتتحمل الإطارات 25% على الأقل. يجب تصميم الأعمدة على الضغط + العزوم الموضحة."),
    ...(L.cores?.length ? [w("Walls joined at their corners are designed as one section: axial load with the moments of both directions together.", "الحوائط المتصلة عند الأركان مصممة كقطاع واحد: الضغط مع عزمي الاتجاهين معاً.")] : []),
    w("Wall end bars over 0.15 L each end, closed ties Φ8@100.", "أسياخ الأطراف على طول 0.15 من طول الحائط في كل طرف، بكانات مقفولة Φ8@100."),
    founded && L.walls.length === heldCores(layout).reduce((s, c) => s + c.legs.length, 0)
      ? w("The walls stand on the foundation shown on the foundation plan.", "ترتكز الحوائط على الأساس المبين في لوحة الأساسات.")
      : founded && heldCores(layout).length
        ? w("The walls read from the drawing stand on the foundation shown on the foundation plan. Those taken from a shaft's opening alone have none: the engineer designs it.", "الحوائط المقروءة من الرسم ترتكز على الأساس المبين في لوحة الأساسات. أما المفترضة حول فتحة البئر وحدها فلا أساس لها هنا: يصممه المهندس.")
        : w("The foundations of the walls are not designed by the platform: the engineer designs them.", "أساسات الحوائط الخرسانية لا تصممها المنصة: يصممها المهندس."),
  ] : [
    w("Equivalent static method; the frames of columns and beams carry the whole lateral load. The columns' moments include the building's twist about its centre of stiffness (the real eccentricity ± 5 % of the side), and the footings are checked under them (foundation sheet).", "طريقة القوى الاستاتيكية المكافئة؛ تتحمل إطارات الأعمدة والكمرات الحمل الأفقي كله. تشمل عزوم الأعمدة لَيّ المبنى حول مركز جساءته (اللامركزية الفعلية ± 5% من البعد)، ورُوجعت القواعد تحتها (لوحة الأساسات)."),
  ];
  if (L.needsDynamic) {
    notes.unshift(w("NOT FOR CONSTRUCTION: this building needs a full dynamic analysis (ETABS / SAP) — see reasons in the review notes.", "غير صالح للتنفيذ: هذا المبنى يحتاج إلى تحليل ديناميكي كامل (ETABS / SAP) — انظر الأسباب في ملاحظات المراجعة."));
  }
  wrapNotes(pen, x, y - 2, panelW, notes, 2.6, { boldFirst: L.needsDynamic });
  return { no, title, scale: m.scale, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** Beams passing over the lifts' and stairs' concrete walls: where, and the top bars they are given there. */
function coreBeamSheet(meta: SheetMeta, layout: Layout, building: DesignResult, design: DesignResult, walls: Wall[], no: string, rows: BeamOnWall[], part: number, total: number, floor: { en: string; ar: string }): DrawingSheet {
  const pen = new Pen(), pages = total > 1 ? ` (${part}/${total})` : "", w = (en: string, ar: string) => ({ en, ar });
  const title = w(`BEAMS OVER CONCRETE WALLS — ${floor.en.toUpperCase()}${pages}`, `الكمرات فوق الحوائط الخرسانية — ${floor.ar}${pages}`);
  const panelW = (AREA.x1 - AREA.x0) * 0.5, planArea = { ...AREA, x0: AREA.x0 + panelW + 8 }, m = planMapping(layout, planArea);
  frame(pen, meta, no, title, `1:${m.scale}`);
  drawGrid(pen, layout, m);
  drawColumns(pen, layout, building, walls, m, false);
  drawShearWalls(pen, building, m, false);
  drawBeams(pen, layout, design, m, true);
  rows.forEach((r, i) => { const q = m.P(r.at); pen.circle(q, 1.1, "SLAB-TOP"); pen.label({ x: q.x + 1.6, y: q.y + 1.4 }, 2.2, `T${(part - 1) * 22 + i + 1}`, "SLAB-TOP", { align: "l", bold: true }); });
  pen.text({ x: (planArea.x0 + planArea.x1) / 2, y: planArea.y0 + 2 }, 5, `KEY PLAN  1:${m.scale}`, `مسقط مفتاحي  1:${m.scale}`, "TEXT", { bold: true });
  const x = AREA.x0 + 4;
  let y = AREA.y1 - 4;
  y -= pen.table(x, y, ...withMarks([panelW * 0.08, panelW * 0.2, panelW * 0.12, panelW * 0.14, panelW * 0.18, panelW * 0.28],
    [w("PLACE", "الموضع"), w("BEAM", "الكمرة"), w("Mu kN.m", "Mu"), w("TOP BARS", "علوي"), w("EACH SIDE m", "كل جهة م"), w("STIRRUPS THERE", "الكانات عندها")],
    rows.map((r, i) => [`T${(part - 1) * 22 + i + 1}`, `${r.beam} (${r.type})`, String(r.m), `${r.top.label}${r.ok ? "" : " !"}`, `${(r.back / 1000).toFixed(2)} / ${(r.fore / 1000).toFixed(2)}`, r.stirrups]),
    rows.map((r) => floorBarMarks("beam", `${r.type}-${r.beam}@${r.core}`))),
    w("TOP BARS OVER THE CONCRETE WALLS", "الحديد العلوي فوق الحوائط الخرسانية"));
  wrapNotes(pen, x, y - 3, panelW, [
    w("The wall holds the beam up, so the beam hogs over it. These top bars run each side of the wall's middle by the lengths given, beside the beam's own steel, which stays as designed without the wall.", "الحائط يسند الكمرة فينشأ فوقه عزم سالب. يمتد هذا الحديد العلوي من منتصف الحائط بالطولين المبينين في الجهتين، مع حديد الكمرة نفسه الذي يبقى كما صُمم دون الحائط."),
    w("! : the section is not enough over the wall: the engineer enlarges the beam or ends it at the wall.", "! : القطاع لا يكفي فوق الحائط: يكبّر المهندس الكمرة أو ينهيها عند الحائط."),
  ], 2.6);
  return { no, title, scale: m.scale, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** The transfer beams of a slab: schedule, elevation with the column that starts on each, and its section. */
function transferSheet(meta: SheetMeta, layout: Layout, design: DesignResult, walls: Wall[], inputs: DesignInputs, no: string, beams: Transfers, part: number, total: number, floor: { en: string; ar: string }): DrawingSheet {
  const pen = new Pen(), w = (en: string, ar: string) => ({ en, ar }), pages = total > 1 ? ` (${part}/${total})` : "", lap = lapDiameters(inputs);
  const title = w(`TRANSFER BEAMS DETAILS — ${floor.en.toUpperCase()}${pages}`, `تفاصيل كمرات التحويل — ${floor.ar}${pages}`);
  frame(pen, meta, no, title, "AS SHOWN");
  const W = AREA.x1 - AREA.x0, scales = [25];
  let y = AREA.y1 - 4;
  y -= pen.table(AREA.x0, y, ...withMarks([0.08, 0.1, 0.14, 0.1, 0.08, 0.1, 0.12, 0.12, 0.16].map((k) => k * W),
    [w("BEAM", "الكمرة"), w("CARRIES", "تحمل العمود"), w("RESTS ON", "الارتكاز"), w("b×h (cm)", "القطاع (سم)"), w("SPAN (m)", "البحر (م)"), w("LOAD (kN)", "الحمل (ك.ن)"), w("BOTTOM", "سفلي"), w("TOP", "علوي"), w("STIRRUPS", "الكانات")],
    beams.map((t) => [t.id, t.column, t.supports.filter(Boolean).join(" / "), `${t.b0 / 10}×${t.h / 10}`, (t.span / 1000).toFixed(2), String(t.P), t.bottom.label, t.top.label, t.stirrups]),
    beams.map((t) => barMarks((r) => r.element === "beam" && r.mark === t.id))),
    w("TRANSFER BEAMS SCHEDULE", "جدول كمرات التحويل"));
  y = wrapNotes(pen, AREA.x0, y - 2, W, [
    w("PRELIMINARY: sized for bending and shear by statics and for no less than the 3-D analysis finds. Its deflection under the column, its supports and its behaviour in an earthquake are to be checked by the engineer before it is built.", "تصميم مبدئي: القطاع محسوب للعزم والقص بالاستاتيكا وبما لا يقل عن نتائج التحليل ثلاثي الأبعاد. يراجع المهندس الترخيم تحت العمود ومناطق الارتكاز والسلوك في الزلازل قبل التنفيذ."),
    w(`Top and bottom bars run the whole length with no lap in the span, anchored ${lap}Φ into the columns. The bars of the column that starts on the beam go down to its bottom bars and are bent there. The beam stays propped until the floors above it are built and have hardened.`, `يمتد الحديد العلوي والسفلي بطول الكمرة كله دون وصلات في البحر، ويُثبَّت داخل الأعمدة بطول ${lap}Φ. تنزل أشاير العمود المزروع حتى الحديد السفلي للكمرة وتُثنى عنده. تبقى الكمرة على الشدة حتى تُصب الأدوار التي فوقها وتتصلد.`),
  ], 2.4, { boldFirst: true });
  const levels = columnLevels(layout, design, inputs), base = inputs.basement ? 1 : 0;
  const secW = 80, elevW = W - secW - 8, rowH = (y - 4 - AREA.y0) / 2, orient = (id: string | null, along: "X" | "Y", storey: number) => {
    // a column's width along the beam, mm, in the storey it is drawn in (the lowest storey's was drawn for every one: P-266)
    const c = layout.columns.find((q) => q.id === id), cd = design.columns.find((q) => q.id === id);
    if (!c || !cd) return 300;
    const l = sectionInStorey(levels, cd.type, storey) ?? cd;
    const r = columnRect(c, l.b, l.t, columnOrientation(c, walls));
    return along === "X" ? r.maxX - r.minX : r.maxY - r.minY;
  };
  beams.forEach((t, i) => {
    const top = y - 4 - i * rowH, first = t.supports[0] !== null, last = t.supports[1] !== null;
    if (i > 0) pen.line({ x: AREA.x0, y: top + 2 }, { x: AREA.x1, y: top + 2 }, "TABLE");
    const at = Math.max(1, t.below - base), sup = [orient(t.supports[0], t.axis, at), orient(t.supports[1], t.axis, at)], col = orient(t.column, t.axis, at + 1);
    // the free end of a cantilever is the planted column's outer face; behind its column the beam is drawn cut
    const back = t.cantilever ? transferAnchor(t, t.top.dia, lap, "top") + 200 : 0;
    const lo = first ? (t.cantilever ? -back : -sup[0] / 2) : -col / 2, hi = last ? t.span + (t.cantilever ? back : sup[1] / 2) : t.span + col / 2;
    const ds = [20, 25, 30, 40, 50, 75, 100].find((s) => (hi - lo) / s <= elevW - 24 && t.h / s <= rowH - 62) ?? 100;
    scales.push(ds);
    const x0 = AREA.x0 + 12 + (elevW - 24 - (hi - lo) / ds) / 2, X = (v: number) => x0 + (v - lo) / ds, hh = t.h / ds, ey = top - 30, eb = ey - hh, cov = (BEAM_COVER + 5) / ds;
    pen.begin(ds, { x: x0, y: ey });
    pen.rect(X(lo), eb, (hi - lo) / ds, hh, "BEAM");
    pen.solidRect(X(lo), eb, (hi - lo) / ds, hh);
    [first, last].forEach((on, k) => { if (on) { const c = (k ? t.span : 0) - sup[k] / 2; pen.rect(X(c), eb - 10, sup[k] / ds, 10, "COLUMN", { fill: true }); pen.solidRect(X(c), eb - 10, sup[k] / ds, 10); pen.rect(X(c), ey, sup[k] / ds, 12, "COLUMN", { fill: true }); pen.label({ x: X(c + sup[k] / 2), y: eb - 14 }, 2.4, t.supports[k]!, "TEXT", { bold: true }); } });
    // the column that starts on it, and its bars down to the beam's bottom bars
    const cx = X(t.at), cw = col / ds;
    pen.rect(cx - cw / 2, ey, cw, 12, "COLUMN", { fill: true });
    pen.solidRect(cx - cw / 2, ey, cw, 12);
    pen.text({ x: cx, y: ey + 14 }, 2.6, `column ${t.column} starts here — ${t.P} kN`, `يبدأ العمود ${arLabel(t.column)} من هنا — ${t.P} ك.ن`, "TEXT", { bold: true });
    for (const side of [-1, 1]) {
      const bx = cx + side * Math.max(0.6, cw / 2 - cov), foot = side * Math.min(4, Math.max(0, (side < 0 ? bx - X(lo) : X(hi) - bx) - cov));
      pen.line({ x: bx, y: ey + 11.5 }, { x: bx, y: eb + cov + 1.4 }, "STEEL");
      if (foot) pen.line({ x: bx, y: eb + cov + 1.4 }, { x: bx + foot, y: eb + cov + 1.4 }, "STEEL");
    }
    // long bars, bent at the ends
    const xa = X(lo) + cov, xz = X(hi) - cov, yb = eb + cov, yt = ey - cov, hook = Math.min(5, hh / 3);
    for (const [yy, up] of [[yb, 1], [yt, -1]] as const) {
      pen.line({ x: xa, y: yy }, { x: xz, y: yy }, "STEEL");
      for (const x of [xa, xz]) pen.line({ x, y: yy }, { x, y: yy + up * hook }, "STEEL");
    }
    // stirrups, one spacing between the supports' faces
    const st = parseStirrups(t.stirrups), step = 1000 / (st?.perM ?? 5), from = first ? sup[0] / 2 : -col / 2 + 50, to = last ? t.span - sup[1] / 2 : t.span + col / 2 - 50;
    for (let v = from + 50; v < to; v += step) pen.line({ x: X(v), y: yb }, { x: X(v), y: yt }, "STEEL");
    // dimensions: the span, and the column's distance from the supports
    pen.line({ x: X(0), y: eb - 19 }, { x: X(t.span), y: eb - 19 }, "DIM");
    pen.text({ x: X(t.span / 2), y: eb - 23 }, 2.4, `L = ${(t.span / 1000).toFixed(2)} m`, `البحر ${(t.span / 1000).toFixed(2)} م`, "DIM");
    if (!t.cantilever) for (const [a, b] of [[0, t.at], [t.at, t.span]]) pen.text({ x: X((a + b) / 2), y: eb - 17.5 }, 2.2, ((b - a) / 1000).toFixed(2), ((b - a) / 1000).toFixed(2), "DIM", { ltr: true });
    for (const v of [0, t.at, t.span]) pen.line({ x: X(v), y: eb - 20 }, { x: X(v), y: eb - 18 }, "DIM");
    const lx = X(t.at > t.span / 2 ? t.span * 0.25 : t.span * 0.75);
    pen.label({ x: lx, y: yt + cov + 1.2 }, 2.4, t.top.label, "STEEL", { bold: true });
    pen.label({ x: lx, y: eb - 4 }, 2.4, t.bottom.label, "STEEL", { bold: true });
    pen.text({ x: x0 + (hi - lo) / ds / 2, y: eb - 28 }, 2.3, `stirrups ${t.stirrups} between the supports`, `كانات ${arLabel(t.stirrups)} بين الركائز`, "TEXT");
    if (t.cantilever) pen.text({ x: x0 + (hi - lo) / ds / 2, y: eb - 32 }, 2.3, `CANTILEVER: the top bars run back ${(transferAnchor(t, t.top.dia, lap, "top") / 1000).toFixed(2)} m past the column; what holds it there is for the engineer to check`, `كابولي: يمتد العلوي ${(transferAnchor(t, t.top.dia, lap, "top") / 1000).toFixed(2)} م خلف العمود، ويراجع المهندس ما يثبّته هناك`, "STEEL", { bold: true });
    if (t.deep) pen.text({ x: x0 + (hi - lo) / ds / 2, y: eb - 36 }, 2.6, "DEEP BEAM (span under 4 depths): NOT TO BE BUILT from this detail — design it by strut and tie", "كمرة عميقة (البحر أقل من 4 أمثال العمق): لا تُنفَّذ من هذا التفصيل — تُصمَّم بطريقة الضاغط والشداد", "STEEL", { bold: true });
    pen.text({ x: x0 + (hi - lo) / ds / 2, y: top - 8 }, 3.6, `${t.id}  ${t.b0 / 10}×${t.h / 10} cm  1:${ds}`, `${arLabel(t.id)}  ${t.b0 / 10}×${t.h / 10} سم  1:${ds}`, "TEXT", { bold: true });
    pen.end();
    // the section
    const cs = [10, 15, 20, 25, 30, 40].find((v) => t.h / v <= rowH - 36 && t.b0 / v <= secW - 24) ?? 50, bw = t.b0 / cs, bh = t.h / cs, sx = AREA.x1 - secW + (secW - bw) / 2, sy = top - 14, c2 = (BEAM_COVER + 5) / cs;
    scales.push(cs);
    pen.begin(cs, { x: sx, y: sy });
    pen.rect(sx, sy - bh, bw, bh, "BEAM");
    pen.solidRect(sx, sy - bh, bw, bh);
    pen.rect(sx + c2, sy - bh + c2, bw - 2 * c2, bh - 2 * c2, "STEEL");
    const legs = st?.legs ?? 2, gap = (bw - 2 * c2) / Math.max(1, legs - 1);
    for (let q = 1; q < legs - 2; q += 2) pen.rect(sx + c2 + q * gap, sy - bh + c2, gap, bh - 2 * c2, "STEEL");
    // every bar, in as many layers as the width asks for
    for (const [set, from, dir] of [[t.bottom, sy - bh + c2, 1], [t.top, sy - c2, -1]] as const) {
      const r = Math.max(0.6, set.dia / 2 / cs), per = Math.max(2, Math.floor((t.b0 - 2 * (BEAM_COVER + TIE_DIA)) / (set.dia + 25)) + 1);
      for (let done = 0, layer = 0; done < set.count; done += per, layer++) {
        const n = Math.min(per, set.count - done);
        for (let k = 0; k < n; k++) pen.circle({ x: n === 1 ? sx + bw / 2 : sx + c2 + r + ((bw - 2 * c2 - 2 * r) * k) / (n - 1), y: from + dir * (r + layer * Math.max(2 * r + 0.6, (set.dia + 25) / cs)) }, r, "STEEL", true);
      }
    }
    const side = sideBarsOf(t.h);
    if (side) for (let k = 1; k <= side.count / 2; k++) for (const x of [sx + c2 + 0.6, sx + bw - c2 - 0.6]) pen.circle({ x, y: sy - bh + c2 + ((bh - 2 * c2) * k) / (side.count / 2 + 1) }, 0.5, "STEEL", true);
    pen.text({ x: sx + bw / 2, y: sy - bh - 5 }, 2.8, `${t.id}  1:${cs}`, `${arLabel(t.id)}  1:${cs}`, "TEXT", { bold: true, ltr: true });
    pen.text({ x: sx + bw / 2, y: sy - bh - 9 }, 2.2, `top ${t.top.label} — bottom ${t.bottom.label}`, `علوي ${arLabel(t.top.label)} — سفلي ${arLabel(t.bottom.label)}`, "TEXT");
    pen.text({ x: sx + bw / 2, y: sy - bh - 12.5 }, 2.2, `stirrups ${t.stirrups}${side ? ` — side ${side.label}` : ""}`, `كانات ${arLabel(t.stirrups)}${side ? ` — جانبي ${side.label}` : ""}`, "TEXT");
    pen.end();
  });
  return { no, title, scale: Math.max(...scales), items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) };
}

/** Beams under sloped walls: where they lie on the plan, and their schedule. */
function slopedBeamSheet(meta: SheetMeta, layout: Layout, design: DesignResult, walls: Wall[], no: string, beams: NonNullable<DesignResult["slopedBeams"]>, part: number, total: number, floor?: { en: string; ar: string }): DrawingSheet {
  const pen = new Pen();
  const pages = total > 1 ? ` (${part}/${total})` : "";
  // (the beams round a stair's well and at an entrance are listed here too)
  const off = (design.slopedBeams ?? []).some((b) => b.supports.some((s) => s.kind === "beam"));
  const title = { en: `BEAMS UNDER SLOPED WALLS${off ? " AND OFF THE AXES" : ""}${floor ? ` — ${floor.en.toUpperCase()}` : ""}${pages}`, ar: `كمرات الحوائط المائلة${off ? " وخارج المحاور" : ""}${floor ? ` — ${floor.ar}` : ""}${pages}` };
  // left: the schedule; right: the key plan
  const panelW = (AREA.x1 - AREA.x0) * 0.5;
  const planArea = { ...AREA, x0: AREA.x0 + panelW + 8 };
  const m = planMapping(layout, planArea);
  frame(pen, meta, no, title, `1:${m.scale}`);
  drawGrid(pen, layout, m);
  drawColumns(pen, layout, design, walls, m, false);
  for (const b of design.slopedBeams ?? []) {
    // drawn to its width, like the grid's beams; the ones on this sheet's schedule are named
    const len = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) || 1;
    const nx = (-(b.b.y - b.a.y) / len) * (b.b0 / 2), ny = ((b.b.x - b.a.x) / len) * (b.b0 / 2);
    pen.line(m.P({ x: b.a.x + nx, y: b.a.y + ny }), m.P({ x: b.b.x + nx, y: b.b.y + ny }), "BEAM", true);
    pen.line(m.P({ x: b.a.x - nx, y: b.a.y - ny }), m.P({ x: b.b.x - nx, y: b.b.y - ny }), "BEAM", true);
    if (!beams.includes(b)) continue;
    const mid = m.P({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 });
    pen.label({ x: mid.x, y: mid.y + 2.2 }, 2.4, b.id, "BEAM", { bold: true });
    // a support with nothing under it: the column to add
    for (const s of b.supports) if (s.kind === "new") { const q = m.P(s.at); pen.rect(q.x - 1.2, q.y - 1.2, 2.4, 2.4, "COLUMN", { dash: true }); }
  }
  pen.text({ x: (planArea.x0 + planArea.x1) / 2, y: planArea.y0 + 2 }, 5, `KEY PLAN  1:${m.scale}`, `مسقط مفتاحي  1:${m.scale}`, "TEXT", { bold: true });

  const x = AREA.x0 + 4;
  let y = AREA.y1 - 4;
  const w = (en: string, ar: string) => ({ en, ar });
  const rest = (b: (typeof beams)[number]) => {
    const en: string[] = [], ar: string[] = [];
    for (const s of b.supports) {
      const ref = s.ref ?? "", name = s.kind === "beam" ? beamName(layout, design, ref) : w(ref, arLabel(ref));
      const t = s.kind === "column" ? columnName(layout, ref)
        : s.kind === "beam" || s.kind === "sloped" ? w(`${name.en} (${s.reaction} kN${s.hangers ? `, hangers ${s.hangers.label}` : ""})`, `${name.ar} (${s.reaction} ك.ن${s.hangers ? `، تعليق ${s.hangers.label}` : ""})`)
        : s.kind === "shared" ? w(`=${ref}`, `=${arLabel(ref)}`)
        : w(`NEW COL. (${s.reaction} kN)`, `عمود جديد (${s.reaction} ك.ن)`);
      en.push(t.en); ar.push(t.ar);
    }
    return { en: en.join(", "), ar: ar.join("، ") };
  };
  y -= pen.table(x, y, ...withMarks([panelW * 0.08, panelW * 0.1, panelW * 0.1, panelW * 0.1, panelW * 0.1, panelW * 0.08, panelW * 0.1, panelW * 0.34],
    [w("BEAM", "الكمرة"), w("LENGTH m", "الطول م"), w("SIZE cm", "القطاع سم"), w("BOTTOM", "سفلي"), w("TOP", "علوي"), w("SIDE", "جانبي"), w("STIRRUPS", "كانات"), w("RESTS ON", "الارتكاز")],
    beams.map((b) => [`${b.id}${b.ok ? "" : " !"}`, b.spans > 1 ? `${(b.length / 1000).toFixed(2)} / ${b.spans}` : (b.length / 1000).toFixed(2), `${b.b0 / 10}×${b.h / 10}`,
      // (a section that carries its moments with no bars at all has none to show: what stands in the design is a place holder)
      ...(undesigned(b) ? [w("NOT ADEQUATE", "غير كافية"), "—", "—"] : [b.bottom.label, b.top.label, sideBarsOf(b.h)?.label ?? "—"]), b.stirrups, rest(b)]),
    beams.map((b) => floorBarMarks("beam", b.id, (m) => m.startsWith(`${b.id}→`)))),
    w("SCHEDULE OF BEAMS UNDER SLOPED WALLS", "جدول كمرات الحوائط المائلة"));
  const notes = [
    w("Each beam carries the wall on it and its own weight; top and bottom bars run its whole length. Length / number of spans.", "كل كمرة تحمل الحائط الذي فوقها ووزنها الذاتي، والتسليح العلوي والسفلي بطولها كله. الطول / عدد البحور."),
    w("Where a beam rests on another beam, the point load (kN, ultimate, one floor) is given, and the HANGERS: closed two-leg stirrups that hang the whole of it up into the carrying beam, placed at the crossing within the resting beam's width and half the carrying beam's depth each side, in addition to the carrying beam's own stirrups.", "حيث ترتكز الكمرة على كمرة أخرى ذُكر الحمل المركز (ك.ن، أقصى، لدور واحد) وكانات التعليق: كانات مقفولة بفرعين ترفع الحمل كله إلى الكمرة الحاملة، وتوضع عند التقاطع في عرض الكمرة المرتكزة ونصف عمق الكمرة الحاملة من كل جانب، زيادةً على كانات الكمرة الحاملة."),
    w(`Bars are anchored into the support with a standard hook; a bar longer than 12 m is lapped once. Top bars lap at mid-span, bottom bars at the supports.`, `تُثبَّت الأسياخ داخل الركيزة بجنش قياسي؛ والسيخ الأطول من 12 م يوصل مرة واحدة: العلوي عند منتصف البحر، والسفلي عند الركائز.`),
    w("NEW COL.: no column or beam under this support — a column and its footing are to be added by the engineer (dashed square on the plan).", "عمود جديد: لا يوجد عمود ولا كمرة تحت هذه الركيزة — يضيف المهندس عموداً وقاعدته (المربع المتقطع على المسقط)."),
  ];
  y = wrapNotes(pen, x, y - 3, panelW, notes, 2.6);
  offAxisSections(pen, x, Number.isFinite(y) ? y : AREA.y0, panelW, beams.filter((b) => !undesigned(b)));
  return markWeak({ no, title, scale: m.scale, items: pen.items, concrete: pen.concrete, ...(pen.dims.length ? { dims: pen.dims } : {}) }, beams.filter((b) => !b.ok).map((b) => ({ en: b.id, ar: arLabel(b.id) })));
}

/** The section of every different beam of the schedule with its bars, 1:20, under it: as many rows as the sheet has room for (P-276). */
function offAxisSections(pen: Pen, x: number, top: number, w: number, beams: NonNullable<DesignResult["slopedBeams"]>) {
  const k = 1 / 20, kinds = new Map<string, typeof beams>();
  for (const b of beams) { const key = [b.b0, b.h, b.bottom.label, b.top.label, b.stirrups].join("|"); kinds.set(key, [...(kinds.get(key) ?? []), b]); }
  const list = [...kinds.values()], each = 46, a = Math.max(1, Math.floor(w / each));
  let y = top - 14, left = 0;
  for (let r = 0; r * a < list.length; r++) {
    const row = list.slice(r * a, (r + 1) * a), deep = Math.max(...row.map((q) => q[0].h)) * k;
    if (y - deep - 18 < AREA.y0) { left = list.length - r * a; break; }
    row.forEach((q, i) => {
      const b = q[0], bw = b.b0 * k, h = b.h * k, x0 = x + i * each + (each - bw) / 2, y0 = y - h, c = BEAM_COVER * k + 0.4, side = sideBarsOf(b.h);
      // (at its own scale in the CAD file too: true size, P-283)
      pen.begin(20, { x: x0, y: y0 });
      pen.rect(x0, y0, bw, h, "BEAM");
      pen.rect(x0 + c, y0 + c, bw - 2 * c, h - 2 * c, "STEEL");
      for (const [s, at] of [[b.bottom, y0 + c + 0.9], [b.top, y0 + h - c - 0.9]] as const) for (let n = 0; n < s.count; n++) pen.circle({ x: x0 + c + 0.9 + ((bw - 2 * c - 1.8) * n) / Math.max(1, s.count - 1), y: at }, Math.max(0.45, (s.dia * k) / 2), "STEEL", true);
      if (side) { const rows = Math.max(1, Math.round(side.count / 2)); for (let n = 1; n <= rows; n++) for (const sx of [x0 + c + 0.9, x0 + bw - c - 0.9]) pen.circle({ x: sx, y: y0 + c + ((h - 2 * c) * n) / (rows + 1) }, 0.45, "STEEL", true); }
      const mid = x0 + bw / 2;
      pen.label({ x: mid, y: y + 2.2 }, 2.3, b.top.label, "STEEL");
      if (side) pen.label({ x: x0 + bw + 1.5, y: y0 + h / 2 }, 2.1, side.label, "STEEL", { align: "l" });
      pen.label({ x: mid, y: y0 - 3.6 }, 2.3, b.bottom.label, "STEEL");
      pen.label({ x: mid, y: y0 - 7 }, 2.3, b.stirrups, "STEEL");
      pen.label({ x: mid, y: y0 - 11.4 }, 2.7, `${q.map((v) => v.id).join(", ")}  ${b.b0}×${b.h}`, "TEXT", { bold: true });
      pen.end();
    });
    y -= deep + 26;
  }
  pen.text({ x: x + w / 2, y: top - 6 }, 3.4, `BEAM SECTIONS  1:20${left ? ` (${left} more: see the schedule)` : ""}`, `قطاعات الكمرات  1:20${left ? ` (${left} غيرها في الجدول)` : ""}`, "TEXT", { bold: true });
}

/**
 * Every sheet carries a boxed status in its title block. Until a registered
 * structural engineer approves the design (not possible on the platform yet),
 * the status is always DRAFT — NOT FOR CONSTRUCTION; when the preliminary
 * method is not enough it also says a full lateral analysis is required.
 */
function stampStatus(sheet: DrawingSheet, dynamic: boolean, checks: CheckStatus) {
  const pen = new Pen();
  const x0 = FRAME.x1 - TB_W + 6, w = TB_W - 12, top = FRAME.y0 + 110;
  pen.rect(x0, top - 44, w, 44, "TEXT");
  pen.rect(x0 + 1.5, top - 42.5, w - 3, 41, "TEXT");
  const cx = x0 + w / 2;
  pen.text({ x: cx, y: top - 10 }, 5, "DRAFT FOR REVIEW", "مسودة للمراجعة", "TEXT", { bold: true });
  pen.text({ x: cx, y: top - 19 }, 5.5, "NOT FOR CONSTRUCTION", "غير صالحة للتنفيذ", "TEXT", { bold: true });
  if (dynamic) {
    pen.text({ x: cx, y: top - 29 }, 3.2, "FULL LATERAL ANALYSIS REQUIRED", "يلزم تحليل أفقي كامل", "TEXT", { bold: true });
    pen.text({ x: cx, y: top - 36 }, 3.2, "(ETABS / SAP)", "(ETABS / SAP)", "TEXT");
  } else {
    pen.text({ x: cx, y: top - 29 }, 3, "UNTIL REVIEWED AND APPROVED BY", "لحين مراجعتها واعتمادها من", "TEXT");
    pen.text({ x: cx, y: top - 36 }, 3, "A REGISTERED STRUCTURAL ENGINEER", "مهندس إنشائي مقيد بالنقابة", "TEXT");
  }
  // the state of the platform's own checks (geometry before the analysis, validation after it): on every sheet,
  // so a sheet of a design with a failed check cannot be taken for a sheet of a sound one — and never as an approval
  const t2 = top - 48, none = checks.notMade.length;
  pen.rect(x0, t2 - 40, w, 40, "TEXT");
  if (checks.status === "fail") pen.rect(x0 + 1.5, t2 - 38.5, w - 3, 37, "TEXT");
  pen.text({ x: cx, y: t2 - 9 }, checks.status === "fail" ? 4.6 : 4, checks.line.en, checks.line.ar, "TEXT", { bold: true });
  pen.text({ x: cx, y: t2 - 18 }, 3, checks.note.en, checks.note.ar, "TEXT", { bold: checks.status === "fail" });
  pen.text({ x: cx, y: t2 - 26 }, 2.6, `PASS ${checks.counts.pass} · REVIEW ${checks.counts.review} · FAIL ${checks.counts.fail}${none ? ` · NOT MADE ${none}` : ""}`, `سليم ${checks.counts.pass} · للمراجعة ${checks.counts.review} · غير سليم ${checks.counts.fail}${none ? ` · لم يُجرَ ${none}` : ""}`, "TEXT");
  pen.text({ x: cx, y: t2 - 34 }, 3, checks.notApproval.en, checks.notApproval.ar, "TEXT", { bold: true });
  sheet.items = [...sheet.items.slice(0, sheet.stampFrom ?? sheet.items.length), ...pen.items];
  sheet.stampFrom = sheet.items.length - pen.items.length;
}

/**
 * The sheets stamped with what is now known of the design's checks: again when more is known (the reading of the plan and
 * the search for faults come after the sheets). Only the stamp of each sheet changes, in place.
 */
export function restamp(set: Pick<DrawingSet, "sheets">, design: DesignResult): void {
  const checks = checkStatus(design);
  set.sheets.forEach((s) => stampStatus(s, !!design.lateral?.needsDynamic, checks));
}

// ---------------------------------------------------------------- set

export interface DrawingSet {
  sheets: DrawingSheet[];
  levels: ColumnTypeLevels[];
  footings: FootingDesign[];
  raft: RaftDesign | null;
  /** tie beams between the footings (none under a raft) */
  ties: TieBeamDesign[];
  warnings: string[];
  /** pile foundations (then `footings` are the pile caps) */
  piles: PileFoundation | null;
  /** the foundation system on the sheets */
  foundation: "isolated" | "raft" | "piles";
  /** the drawing's walls: they turn the columns, and say where a beam's concrete ends */
  walls: Wall[];
  /** concrete, formwork, blocks and steel of the whole building (quantities.ts) */
  quantities: BuildingQuantities;
}

export { otherFloorAsDesign } from "./floorSet";
export { barsOutsideConcrete } from "./sheetBars";

export function buildDrawingSet(layout: Layout, design: DesignResult, walls: Wall[], inputs: DesignInputs, meta: SheetMeta) : DrawingSet {
  return withCode(inputs.profile, () => buildDrawingSetImpl(layout, design, walls, inputs, meta));
}

function buildDrawingSetImpl(layout: Layout, design: DesignResult, walls: Wall[], inputs: DesignInputs, meta: SheetMeta): DrawingSet {
  const levels = columnLevels(layout, design, inputs);
  const isolated = designFootings(layout, design, inputs, (c) => columnOrientation(c, walls), { keepIsolated: inputs.foundation === "isolated" });
  const warnings = [...isolated.warnings];
  // The foundation system, as an engineer decides it: isolated footings; a raft
  // when they would cover half the building (or the engineer asks for one);
  // piles when even the raft's pressure is above what the soil allows (or the
  // engineer asks for them). Piles need the pile's diameter and safe load from
  // the soil report: without them the platform says so and designs none.
  const want = inputs.foundation ?? "auto";
  let raft = want !== "piles" && (want === "raft" || warnings.includes("raft-recommended")) ? designRaft(layout, design, inputs, (c) => columnOrientation(c, walls)) : null;
  // piles when the soil cannot carry the building at all (average pressure); a raft that fails
  // only at its heavier edge is to be centred under the loads first (the sheet says so)
  const raftFails = !!raft && raft.qAverage > inputs.soilBearing;
  if (raft && !raftFails && raft.qWork > inputs.soilBearing) warnings.push(`raft-eccentric:${Math.round(raft.qWork)}/${Math.round(inputs.soilBearing)}`);
  if (raft && !raftFails && (raft.crack?.w ?? 0) > CRACK_LIMIT) warnings.push(`raft-crack:${raft.crack!.w}/${CRACK_LIMIT}`);
  if (raft && !raftFails && raft.qWork <= inputs.soilBearing && (raft.qQuake ?? 0) > TEMPORARY_SOIL * inputs.soilBearing) warnings.push(`raft-quake:${Math.round(raft.qQuake!)}/${Math.round(TEMPORARY_SOIL * inputs.soilBearing)}`);
  // the isolated footings' own notes about the earthquake do not concern a raft
  if (raft) warnings.splice(0, warnings.length, ...warnings.filter((w) => !w.startsWith("footings-quake")));
  let piles: PileFoundation | null = null;
  if (want === "piles" || raftFails) {
    const pile = inputs.pile && inputs.pile.diameter > 0 && inputs.pile.capacity > 0 ? inputs.pile : null;
    if (pile) {
      const low = onGround(layout, design);
      piles = designPiles(low.layout, low.design, inputs, pile, (c) => columnOrientation(c, walls));
      raft = null;
      // the building stands on piles: the note about a raft no longer applies
      warnings.splice(0, warnings.length, ...warnings.filter((w) => w !== "raft-recommended"));
      warnings.push(`piles-designed:${piles.total}`, ...piles.warnings);
      warnings.splice(0, warnings.length, ...warnings.filter((w) => !w.startsWith("footings-quake")));
      if (design.lateral) warnings.push("piles-quake"); // their share of the overturning and of the shear is not designed
    } else {
      // no pile data: the raft (if any) stays on the sheet, marked as not enough
      warnings.push(raftFails && raft ? `piles-needed:${Math.round(raft.qAverage)}/${Math.round(inputs.soilBearing)}` : "pile-data-missing");
    }
  }
  const footings = piles ? capsAsFootings(piles) : isolated.footings;
  if (piles && heldCores(layout).length) warnings.push("piles-core"); // no cap is designed under the lifts' and stairs' walls
  // no tie beam between two columns standing on the same combined footing
  const gxs = layout.grid.x.map((g) => g.pos), gys = layout.grid.y.map((g) => g.pos);
  const footingAt = (x: number, y: number) =>
    footings.find((f) => (f.parts ?? [{ dx: 0, dy: 0 }]).some((q) => Math.abs(f.at.x + q.dx - x) < 1 && Math.abs(f.at.y + q.dy - y) < 1));
  const ties = raft
    ? []
    : designTieBeams(onGround(layout, design).layout, design, inputs).filter((t) => {
        const a = t.axis === "X" ? footingAt(gxs[t.from], gys[t.line]) : footingAt(gxs[t.line], gys[t.from]);
        const b = t.axis === "X" ? footingAt(gxs[t.to], gys[t.line]) : footingAt(gxs[t.line], gys[t.to]);
        return !(a?.parts && a === b);
      });
  // the bar schedule first: the tables of the sheets give each element's numbers in it (barMarks.ts)
  const bbs = barSchedule(layout, design, inputs, levels, { footings: raft ? [] : footings, ties, raft });
  return withBarSchedule(bbs.rows, () => {
  const sheets: DrawingSheet[] = [
    axesColumnsSheet(meta, layout, design, walls, levels, inputs),
    foundationSheet(meta, layout, design, walls, footings, raft, warnings, inputs, ties, piles),
  ];
  const next = () => `S-${String(sheets.length + 1).padStart(2, "0")}`;
  if (raft) sheets.push(raftDetailSheet(meta, design, inputs, raft, next()));
  if (!raft && footings.length) {
    // every footing type has its detail: six a sheet
    const fPages = Math.max(1, Math.ceil(new Set(footings.map((f) => f.type)).size / FOOTINGS_PER_SHEET));
    for (let p = 0; p < fPages; p++) sheets.push(footingDetailSheet(meta, design, inputs, footings, ties, next(), piles, p, fPages));
  }
  // column details, six types a sheet
  const colPages = Math.ceil(levels.length / 6);
  for (let p = 0; p < colPages; p++) sheets.push(columnDetailSheet(meta, levels.slice(p * 6, p * 6 + 6), inputs, next(), p + 1, colPages));
  // the storeys above, where the columns change or some of them end
  const plans = columnPlans(layout, design, inputs, levels);
  plans.slice(1).forEach((p, i) => sheets.push(upperColumnsSheet(meta, layout, design, walls, p, plans[i], next(), inputs)));
  // every floor the building really has, bottom to top: its slab, its beams' details, its beams under sloped walls
  const floors = realFloors(layout, design, inputs, levels);
  { // beams at the lifts' and stairs' walls that need the engineer: too small over a wall, or running through a shaft
    const weak = [...new Set(floors.flatMap((f) => beamsOnWalls(f.layout, f.design.beams, inputs)).filter((b) => !b.ok).map((b) => b.beam))], through = [...new Set(floors.flatMap((f) => beamsThroughShafts(f.layout)))];
    if (weak.length) warnings.push(`core-beam-weak:${weak.join("، ")}`);
    if (through.length) warnings.push(`core-beam-through:${through.join("، ")}`); }
  for (const f of floors) { const at = sheets.length; sheets.push(...onFloor(f.kind === "roof" && !design.roof ? "" : floorMark(f), () => floorSheets(meta, f, design, walls, inputs, (made) => `S-${String(at + made + 1).padStart(2, "0")}`, floors, layout))); }
  if (!floors.length) {
    sheets.push(slabSheet(meta, layout, design, walls, { no: next(), inputs }));
    sheets.push(beamSheet(meta, design, inputs, next(), 1, beamSchedule(design).slice(0, 4), undefined, layout, walls));
  }
  // (the stairs only other floors have, after the design floor's)
  const climbing = design.floorStairs?.length ? { ...design, stairs: [...(design.stairs ?? []), ...design.floorStairs.map((q) => q.design)] } : design;
  if (climbing.stairs?.length) {
    // a section for every stair type: two a sheet
    const sPages = Math.max(1, Math.ceil(stairTypes(climbing).length / STAIRS_PER_SHEET));
    for (let p = 0; p < sPages; p++) sheets.push(stairSheet(meta, layout, climbing, inputs, next(), p, sPages, groundRise(layout, inputs)));
  }
  if (design.basement) sheets.push(basementWallSheet(meta, design, next()));
  if (design.site && (inputs.site || inputs.pool)) {
    // the columns that hold the pool, as the schedule has them in the storey under the roof
    const stubs = Object.keys(design.site.pool?.perColumn ?? {}).flatMap((id) => {
      const type = design.columns.find((c) => c.id === id)?.type, rows = levels.find((q) => q.type === type)?.levels ?? [], top = [...rows].sort((a, b) => b.toFloor - a.toFloor)[0];
      return top ? [{ id, b: top.b, t: top.t, bars: top.bars.label, ties: top.ties }] : [];
    });
    if (inputs.site) sheets.push(...siteSheets(meta, layout, inputs.site, design.site, raft?.h ?? 600, inputs, sheets.length + 1, stubs));
    else sheets.push(poolAloneSheet(meta, layout, inputs.pool!, design.site, next(), stubs));
  }
  // a section through the structure, and the quantities of the whole building
  const section = sectionSheet(meta, layout, design, walls, inputs, levels, footings, raft, ties, next());
  if (section) sheets.push(section);
  const quantities = buildingQuantities(layout, design, inputs, { levels, footings, raft, ties, piles, walls }, bbs);
  sheets.push(quantitiesSheet(meta, quantities, next()));
  if (design.special && (design.special.dome || design.special.minaret || design.special.truss)) sheets.push(markWeak(specialSheet(meta, design, `S-${String(sheets.length + 1).padStart(2, "0")}`), [
    ...(design.special.dome && !design.special.dome.design.ok ? [{ en: "DOME", ar: "القبة" }] : []),
    ...(design.special.minaret && !design.special.minaret.ok ? [{ en: "MINARET", ar: "المئذنة" }] : []),
    ...(design.special.truss && !design.special.truss.ok ? [{ en: "TRUSS", ar: "الجمالون" }] : []),
  ]));
  if (design.lateral) sheets.push(lateralSheet(meta, layout, design, walls, `S-${String(sheets.length + 1).padStart(2, "0")}`, !piles));
  { const at = sheets.length; sheets.push(...wallDetailSheets(meta, design, inputs, (made) => `S-${String(at + made + 1).padStart(2, "0")}`)); }
  sheets.push(notesSheet(meta, design, inputs, `S-${String(sheets.length + 1).padStart(2, "0")}`));
  const set: DrawingSet = { sheets, levels, footings, raft, ties, warnings, piles, foundation: piles ? "piles" : raft ? "raft" : "isolated", quantities, walls };
  // the foundations, the steel and the sheets are checked here, on what was just made: the stamp must know of them
  noteChecks(design, designChecks({ layout, design, inputs, set, bbs }));
  restamp(set, design);
  return set;
  });
}
