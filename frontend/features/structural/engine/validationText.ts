// The detail line of each independent check is written once, in English, by
// validation.ts (numbers with a few words between them). An Arabic reader gets
// the same line with the words in Arabic — the numbers are untouched.
const WORDS: [RegExp, string][] = [
  [/\(checked by calculation\)/g, "(تُحقق بالحساب)"],
  [/highest demand\/capacity/g, "أعلى نسبة حمل/مقاومة"],
  [/unusual steel ratio/g, "نسبة تسليح غير معتادة"],
  [/beyond span\/depth/g, "تتجاوز نسبة البحر/العمق"],
  [/deflection over/g, "ترخيم أكبر من"],
  [/reactions \/ loads/g, "ردود الأفعال / الأحمال"],
  [/before the check: lowest design\/3-D/g, "قبل الفحص: أدنى نسبة تصميم/ثلاثي الأبعاد"],
  [/raised by the check:/g, "رُفع بالفحص:"],
  [/after:/g, "بعده:"],
  [/all ≥/g, "كلها ≥"],
  [/except/g, "عدا"],
  [/none/g, "لا شيء"],
  [/analysed beams/g, "كمرة محلَّلة"],
  [/storey forces/g, "قوى الأدوار"],
  [/at the limit/g, "عند الحد"],
  [/\(expected/g, "(المتوقع"],
  [/\(usual/g, "(المعتاد"],
  [/thickness/g, "السُمك"],
  [/concrete/g, "خرسانة"],
  [/columns/g, "عمود"],
  [/failing/g, "فاشل"],
  [/slender/g, "نحيف"],
  [/panels/g, "باكية"],
  [/lowest/g, "أدنى"],
  [/below/g, "أقل من"],
  [/beams/g, "كمرة"],
  [/slabs/g, "البلاطات"],
  [/floor/g, "الدور"],
  [/steel/g, "حديد"],
  [/\bDOF\b/g, "درجة حرية"],
  [/\bvs\b/g, "مقابل"],
  [/\bkN\b/g, "كن"],
  [/\bmm\b/g, "مم"],
  [/kg\/m³/g, "كجم/م³"],
  [/m³\/m²/g, "م³/م²"],
];

/** the detail line of a validation item, in the reader's language */
export function validationDetail(detail: string, lang: string): string {
  if (lang !== "ar") return detail;
  return WORDS.reduce((s, [re, ar]) => s.replace(re, ar), detail);
}

/** engineering units in the reader's language (the values are written once, with SI symbols) */
export function unitsText(s: string, lang: string): string {
  if (lang !== "ar") return s;
  return s
    .replace(/kg\/cm²/g, "كجم/سم²")
    .replace(/kN\/m²/g, "كن/م²")
    .replace(/kN\/m³/g, "كن/م³")
    .replace(/N\/mm²/g, "ن/مم²")
    .replace(/\bm\/s\b/g, "م/ث")
    .replace(/\bmm\b/g, "مم");
}

/** a code edition as shown to the reader: "(unconfirmed)" says the edition is still to be checked against the official text */
export function editionLabel(edition: string, lang: string): string {
  // "2012 (unconfirmed)" → "2012 — to be confirmed…": no brackets inside the brackets the caller adds
  const flat = edition.replace(/\s*\(unconfirmed\)/g, " — unconfirmed").replace(/^unconfirmed$/, "edition unconfirmed");
  if (lang !== "ar") return flat.replace(/unconfirmed/g, "to be confirmed from the official text");
  return flat
    .replace(/edition unconfirmed/g, "الإصدار يُؤكَّد من النسخة الرسمية")
    .replace(/unconfirmed/g, "يُؤكَّد من النسخة الرسمية")
    .replace(/recommended values/g, "القيم الموصى بها")
    .replace(/ultimate wind speed maps/g, "خرائط سرعة الرياح القصوى")
    .replace(/agR from the authority map/g, "agR من خريطة الجهة المختصة")
    .replace(/type SDS, SD1/g, "أدخل SDS و SD1")
    .replace(/7-10 tables from SS, S1/g, "جداول 7-10 من SS و S1");
}