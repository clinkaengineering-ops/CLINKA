// The details of the concrete walls round the lifts and the stairs: a horizontal section and an elevation of every
// different wall, from the figures the bar schedule is made of (bbs.ts, "core-wall"). They had a table only, and a wall
// cannot be built from a table (DL-04).
import { BEAM_COVER } from "./codes/active";
import { barMarks, barTag } from "./barMarks";
import { AREA, Pen, arLabel, frame, lapDiameters, markWeak, wrapNotes, type DrawingSheet, type SheetMeta } from "./drawings";
import { storeyHeights } from "./storeys";
import type { WallDesign } from "./lateral";
import type { DesignInputs, DesignResult, Pt } from "./types";

const v = (en: string, ar: string) => ({ en, ar });
const PER_SHEET = 3;
/** the closed ties of a wall's ends, as the schedule has them */
const TIE = { dia: 8, s: 100 };

/** the bars of a wall read from its design; null where it has none to show */
export function wallBars(w: WallDesign) {
  const end = /(\d+)Φ(\d+)/.exec(w.ends), web = /Φ(\d+)@(\d+)/.exec(w.web);
  return end && web ? { n: +end[1], d: +end[2], dw: +web[1], sw: +web[2] } : null;
}

/** where the vertical bars stand in the section, mm from the wall's left lower corner: n at each end, the web's on both faces between them */
export function wallBarPlaces(w: WallDesign): { at: Pt; dia: number; end: boolean }[] {
  const b = wallBars(w);
  if (!b) return [];
  const out: { at: Pt; dia: number; end: boolean }[] = [], t = w.thickness, in0 = BEAM_COVER + TIE.dia + b.d / 2;
  for (const right of [false, true]) {
    const faces = [Math.ceil(b.n / 2), Math.floor(b.n / 2)];
    faces.forEach((count, f) => {
      for (let i = 0; i < count; i++) {
        const along = in0 + (count > 1 ? (i * (w.endLength - 2 * in0)) / (count - 1) : 0);
        out.push({ at: { x: right ? w.length - along : along, y: f ? t - in0 : in0 }, dia: b.d, end: true });
      }
    });
  }
  const between = Math.max(0, w.length - 2 * w.endLength), each = Math.max(0, Math.ceil(between / b.sw) - 1), edge = BEAM_COVER + b.dw + b.dw / 2;
  for (let i = 1; i <= each; i++) for (const y of [edge, t - edge]) out.push({ at: { x: w.endLength + (i * between) / (each + 1), y }, dia: b.dw, end: false });
  return out;
}

function detail(pen: Pen, w: WallDesign, ids: string[], H: number, lap: number, top: number, room: number): number {
  const b = wallBars(w)!, x0 = AREA.x0 + 10, half = (AREA.x1 - AREA.x0) * 0.52, name = ids.join(", ");
  const tag = (bar: string) => barTag((r) => r.element === "core-wall" && r.mark === ids[0] && r.bar === bar);
  // ---- the horizontal section
  const sc = [10, 20, 25, 50, 75, 100].find((s) => w.length / s <= half - 30) ?? 150, k = 1 / sc;
  const L = w.length * k, t = w.thickness * k, e = w.endLength * k, c = BEAM_COVER * k, y0 = top - 66 - t;
  pen.text({ x: x0 + L / 2, y: top - 8 }, 4, `WALL ${name} — ${w.thickness / 10}×${w.length / 10} cm — SECTION 1:${sc}`, `الحائط ${arLabel(name)} — ${w.thickness / 10}×${w.length / 10} سم — قطاع أفقي 1:${sc}`, "TEXT", { bold: true });
  pen.begin(sc, { x: x0, y: y0 });
  pen.rect(x0, y0, L, t, "COLUMN");
  pen.solidRect(x0, y0, L, t);
  for (const x of [x0 + c, x0 + L - e + c]) pen.rect(x, y0 + c, e - 2 * c, t - 2 * c, "STEEL");
  for (const y of [y0 + c, y0 + t - c]) pen.line({ x: x0 + c, y }, { x: x0 + L - c, y }, "STEEL");
  for (const p of wallBarPlaces(w)) pen.circle({ x: x0 + p.at.x * k, y: y0 + p.at.y * k }, (p.dia * k) / 2, "STEEL", true);
  pen.line({ x: x0, y: y0 - 6 }, { x: x0 + L, y: y0 - 6 }, "DIM");
  for (const x of [x0, x0 + e, x0 + L - e, x0 + L]) pen.line({ x, y: y0 - 7.5 }, { x, y: y0 - 4.5 }, "DIM");
  pen.end();
  const m2 = (mm: number) => (mm / 1000).toFixed(2);
  for (const [x, mm] of [[x0 + e / 2, w.endLength], [x0 + L / 2, w.length], [x0 + L - e / 2, w.endLength]] as const) pen.text({ x, y: y0 - 12 }, 3.2, m2(mm), m2(mm), "DIM", { ltr: true });
  let y = y0 + t + 42;
  const say = (en: string, ar: string, no: string) => { pen.text({ x: x0, y }, 3.6, en + no, ar + no, "STEEL", { align: "l", arRight: x0 + Math.max(L, 130), bold: true }); y -= 8.5; };
  say(`Each end, over ${m2(w.endLength)} m: ${b.n}Φ${b.d}`, `كل طرف على طول ${m2(w.endLength)} م: ${b.n}Φ${b.d}`, tag("end-vertical"));
  say(`Closed ties round each end: Φ${TIE.dia}@${TIE.s}`, `كانات مقفولة حول كل طرف: Φ${TIE.dia}@${TIE.s}`, tag("tie"));
  say(`Vertical between the ends, each face: Φ${b.dw}@${b.sw}`, `رأسي بين الطرفين لكل وجه: Φ${b.dw}@${b.sw}`, tag("vertical"));
  say(`Horizontal, each face: Φ${b.dw}@${b.sw}`, `أفقي لكل وجه: Φ${b.dw}@${b.sw}`, tag("horizontal"));
  // ---- the elevation of one storey, with the laps over the next floor
  const over = lap * b.d + 150, xe = x0 + half + 10, wide = AREA.x1 - xe - 14, high = room - 34;
  const se = [25, 30, 40, 50, 75, 100].find((s) => w.length / s <= wide && (H + over) / s <= high) ?? 150, q = 1 / se, h = H * q, Le = w.length * q, yb = top - 16 - (H + over) * q;
  pen.text({ x: xe + Le / 2, y: top - 8 }, 4, `ELEVATION OF A STOREY 1:${se}`, `واجهة دور 1:${se}`, "TEXT", { bold: true });
  pen.begin(se, { x: xe, y: yb });
  pen.rect(xe, yb, Le, (H + over) * q, "COLUMN");
  pen.solidRect(xe, yb, Le, (H + over) * q);
  pen.line({ x: xe - 4, y: yb + h }, { x: xe + Le + 4, y: yb + h }, "BEAM", true);
  const xs = new Map<number, number>(); // one line for the bars that stand one behind the other
  for (const p of wallBarPlaces(w)) xs.set(Math.round(p.at.x), p.dia);
  for (const [x, dia] of xs) pen.line({ x: xe + x * q, y: yb }, { x: xe + x * q, y: yb + (H + lap * dia) * q }, "STEEL");
  for (let z = b.sw / 2; z < H; z += b.sw) pen.line({ x: xe + BEAM_COVER * q, y: yb + z * q }, { x: xe + Le - BEAM_COVER * q, y: yb + z * q }, "STEEL");
  for (let z = TIE.s / 2; z < H; z += TIE.s) for (const x of [xe, xe + (w.length - w.endLength) * q]) pen.line({ x: x + BEAM_COVER * q, y: yb + z * q }, { x: x + (w.endLength - BEAM_COVER) * q, y: yb + z * q }, "STEEL");
  pen.end();
  const note = `H = ${m2(H)} m, lap ${m2(lap * b.d)} / ${m2(lap * b.dw)} m`;
  pen.text({ x: xe + Le / 2, y: yb - 6 }, 3.2, note, `الارتفاع = ${m2(H)} م، والوصلة ${m2(lap * b.d)} / ${m2(lap * b.dw)} م`, "DIM");
  return Math.max(sc, se);
}

/** the sheets of the walls' details: three different walls a sheet; none in a building without such walls */
export function wallDetailSheets(meta: SheetMeta, design: DesignResult, inputs: DesignInputs, no: (made: number) => string): DrawingSheet[] {
  const kinds = new Map<string, WallDesign[]>();
  for (const w of design.lateral?.walls ?? []) if (wallBars(w)) { const key = [w.thickness, w.length, w.ends, w.web, w.ok].join("|"); kinds.set(key, [...(kinds.get(key) ?? []), w]); }
  const all = [...kinds.values()], lap = lapDiameters(inputs), H = storeyHeights(inputs)[0], pages = Math.ceil(all.length / PER_SHEET);
  return Array.from({ length: pages }, (_, p) => {
    const pen = new Pen(), part = pages > 1 ? ` (${p + 1}/${pages})` : "", title = v(`CONCRETE WALLS DETAILS${part}`, `تفاصيل الحوائط الخرسانية${part}`), here = all.slice(p * PER_SHEET, (p + 1) * PER_SHEET), name = no(p);
    frame(pen, meta, name, title, "AS SHOWN");
    const foot = 34, room = (AREA.y1 - AREA.y0 - foot) / PER_SHEET;
    // (the CAD file gives a sheet of several scales the largest of them)
    const scale = Math.max(...here.map((ws, i) => detail(pen, ws[0], ws.map((w) => w.id), H, lap, AREA.y1 - i * room, room)));
    const nos = barMarks((r) => r.element === "core-wall" && here.some((ws) => ws.some((w) => w.id === r.mark)));
    wrapNotes(pen, AREA.x0 + 4, AREA.y0 + foot - 4, AREA.x1 - AREA.x0 - 8, [
      v("The ends' bars stand in two rows, half on each face, inside the closed ties; the horizontal bars run the whole wall and end in hooks round the end bars.", "أسياخ الطرفين في صفين، نصفها عند كل وجه داخل الكانات المقفولة، والأسياخ الأفقية بطول الحائط كله وتنتهي بجنش حول أسياخ الطرفين."),
      v("Vertical bars are lapped over every floor by the lengths given (ends / web). Where two walls meet, the horizontal bars of each turn into the other by a lap.", "توصل الأسياخ الرأسية فوق كل دور بالطولين المبينين (الأطراف / الوسط). وعند تقابل حائطين تدخل الأسياخ الأفقية لكل منهما في الآخر بطول وصلة."),
      ...(nos ? [v(`Numbers in the bar bending schedule: ${nos}.`, `الأرقام في جدول تفريد الحديد: ${nos}.`)] : []),
    ], 3.2);
    return markWeak({ no: name, title, scale, items: pen.items, concrete: pen.concrete }, here.filter((ws) => !ws[0].ok).flatMap((ws) => ws.map((w) => v(w.id, arLabel(w.id)))));
  });
}
