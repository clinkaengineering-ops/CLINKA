// More than one project in one CAD file.
//
// Offices keep a client's projects — his house, his apartment building, the
// mosque he is giving — in one file, their sheets laid out in separate groups.
// The platform read them as one building: the house's floors and the mosque's
// were "floors" of the same design.
//
// A title block names its project, and the name is the same on every sheet of
// that project. A project's name starts with what the project is — "منزل السيد
// …", "مسجد …", "VILLA …" — stands once on a sheet, and is on two sheets or
// more. A file is taken to hold several projects ONLY when two such names
// differ: on the offices' files anything looser (the largest shared text, a
// shared note, a room's name, the office's own name) split 41 single-project
// files out of 51. The same name spelled two ways (عمارة / عماره) is one name,
// and an Arabic name beside its own English one is one project. Sheets that share a name are one project. A sheet with no
// such text joins the project of the sheet nearest to it — offices lay a
// project's sheets side by side — unless none is near.
//
// The engineer is asked which project to design; nothing is dropped silently.
import type { ParsedDrawing, Pt } from "./types";
import type { Sheet } from "./sheets";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";

export interface SheetProject {
  /** the name in its title blocks ("" when its sheets carry none) */
  name: string;
  /** indices of its sheets in the file */
  sheets: number[];
}

const SHEET_WORDS = /مسقط|(?<![\u0600-\u06FF])(?:ال|لل|بال)?دور(?![\u0600-\u06FF])|واجه|قطاع|جدول|تسليح|اساسات|أساسات|قواعد|اعمدة|أعمدة|كمرات|سقف|ملاحظات|plan|floor|elevation|section|schedule|detail|foundation|scale|مقياس/i;
const PLACE = /^(?:شارع|جار|حد |طريق|street|road|neighbou?r)/i;
/** a room's name: "غرفة إمام المسجد" names a room, not the mosque */
const ROOM = /^(?:غرفة|غرفه|صالة|صاله|حمام|مطبخ|مخزن|مدخل|سلم|مكتب|دورة|دوره|مصلى|مصلي|bed ?room|room|hall|kitchen|bath|store|office|lobby|stair)/i;
/** what a project is called by: its kind first ("منزل السيد …", "مسجد …", "VILLA …") */
const KIND = /^(?:مشروع\s+)?(?:عمارة|عماره|منزل|مسجد|جامع|فيلا|فيلة|برج|مبنى|مبني|مدرسة|مدرسه|مستشفى|مصنع|مجمع|مركز|قصر|استراحة|استراحه|project|villa|building|mosque|tower|house|residence|school|hospital|factory|complex|centre|center)/i;
const PERSON = /^(?:مهندس|م\.|م\/|المهندس|eng\b|engineer|arch\b|architect|designed|drawn|checked|رسم|تصميم|مراجعة|اعتماد)/i;
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** the same name however it is spelled: ة/ه, أ/إ/آ/ا, ى/ي, and the tatweel */
const same = (s: string) => s.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ـ/g, "").toLowerCase();
const arabic = (s: string) => /[\u0600-\u06FF]/.test(s);

/** The projects the file's sheets belong to; one group (or none) when the file is one project. */
export function sheetProjects(d: ParsedDrawing, sheets: Sheet[]): SheetProject[] {
  if (sheets.length < 4) return [];
  const kc = fileUsesKeyCodedArabic(d.texts);
  const inside = (p: Pt, s: Sheet) => p.x >= s.min.x && p.x <= s.max.x && p.y >= s.min.y && p.y <= s.max.y;
  // every sheet's candidate names: texts that could name a project
  const per = sheets.map((s) => {
    const best = new Map<string, number>(), times = new Map<string, number>();
    for (const t of d.texts) {
      if (!inside(t.at, s)) continue;
      const text = norm(decodeArabic(t.text, kc));
      if (text.length < 10 || text.length > 160 || text.split(" ").length < 2 || !/[\u0600-\u06FFA-Za-z]{3}/.test(text)) continue;
      if (!KIND.test(text)) continue; // a project's name starts with what the project is
      if (SHEET_WORDS.test(text) || PERSON.test(text) || PLACE.test(text) || ROOM.test(text) || text.includes("+") || /\d{3}/.test(text)) continue;
      best.set(text, Math.max(best.get(text) ?? 0, t.height));
      times.set(text, (times.get(text) ?? 0) + 1);
    }
    for (const [k, n] of times) if (n > 1) best.delete(k); // repeated on the sheet: a room, a heading — not the title block's name
    return best;
  });
  // a project's name is on several of its sheets — and not on every sheet of the file (that is the office's own name)
  const seen = new Map<string, number>();
  per.forEach((m) => { for (const k of m.keys()) seen.set(k, (seen.get(k) ?? 0) + 1); });
  const shared = (k: string) => (seen.get(k) ?? 0) >= 2;
  // names in the script most of them are written in (an English name beside the Arabic one is the same project's)
  const all = [...seen.keys()].filter(shared);
  const useArabic = all.filter(arabic).length >= all.filter((k) => !arabic(k)).length;
  const key = new Map(all.filter((k) => arabic(k) === useArabic).map((k) => [k, same(k)]));
  if (new Set(key.values()).size < 2) return []; // one project (or none named): nothing to separate
  // each sheet's name: the largest of them on it; one spelling stands for all its spellings
  const first = new Map<string, string>();
  for (const [k, v] of key) if (!first.has(v)) first.set(v, k);
  const label = per.map((m) => { const k = [...m.entries()].filter(([x]) => key.has(x)).sort((p, q) => q[1] - p[1])[0]?.[0]; return k ? first.get(key.get(k)!)! : ""; });
  const names = [...new Set(label.filter(Boolean))];
  if (names.length < 2) return [];
  // a sheet with no name: the project of the named sheet beside it — the gap between the two frames under a
  // quarter of the sheet's size (a project's sheets are laid side by side); a sheet standing apart stays unnamed
  const size = (s: Sheet) => Math.max(s.max.x - s.min.x, s.max.y - s.min.y);
  const gap = (a: Sheet, b: Sheet) => Math.hypot(Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x), Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y));
  const owner = [...label];
  for (let grew = true; grew; ) {
    grew = false;
    sheets.forEach((s, i) => {
      if (owner[i]) return;
      let best = "", bd = Infinity;
      sheets.forEach((o, j) => {
        if (!owner[j]) return;
        const g = gap(s, o);
        if (g < bd && g <= 0.25 * Math.max(size(s), size(o))) { bd = g; best = owner[j]; }
      });
      if (best) { owner[i] = best; grew = true; }
    });
  }
  const groups: SheetProject[] = names.map((name) => ({ name, sheets: owner.map((o, i) => (o === name ? i : -1)).filter((i) => i >= 0) }));
  // the sheets left: those laid side by side are one unnamed project each (not all thrown together)
  const loose = owner.map((o, i) => (o ? -1 : i)).filter((i) => i >= 0);
  const done = new Set<number>();
  for (const i of loose) {
    if (done.has(i)) continue;
    const group = [i];
    done.add(i);
    for (let k = 0; k < group.length; k++) for (const j of loose) if (!done.has(j) && gap(sheets[group[k]], sheets[j]) <= 0.6 * Math.max(size(sheets[group[k]]), size(sheets[j]))) { group.push(j); done.add(j); }
    groups.push({ name: "", sheets: group.sort((a, b) => a - b) });
  }
  return groups.sort((p, q) => Math.min(...p.sheets) - Math.min(...q.sheets));
}
