// Reinforcement marks on a sheet: "5Φ16", "7 T12", "Φ8@200", "6%%c12/m'".
//
// A structural sheet (a slab's reinforcement, beam details, a column schedule)
// has double lines everywhere, so it "has walls" like a floor plan — and with
// no title it was taken for one. No architect's plan carries bar marks: eight
// of them say the sheet is structural.
//
// The marks are read after the file's Arabic font is decoded. In the old
// key-coded Arabic fonts the diameter sign is typed as "è" ("6   è    16" is
// 6Φ16): read raw, 80 of 175 real reinforcement files showed not one mark, and
// four marks in five were missed over a thousand drawings.
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import type { ParsedDrawing } from "./types";

const PHI = "(?:%%c|ø|Ø|Φ|φ|⌀|\\\\U\\+00D8|\\\\U\\+03A6|\\\\U\\+00F8|\\\\U\\+2205)";
const MARK = new RegExp(`\\d+\\s*(?:${PHI}|[TY#])\\s*\\d{1,2}(?!\\d)|${PHI}\\s*\\d{1,2}\\s*(?:@|/)`, "i");

/** a text (already decoded) that is a reinforcement mark */
export const isBarMark = (text: string): boolean => MARK.test(text);

/** how many of these texts (already decoded) are reinforcement marks */
export function barMarksIn(texts: readonly string[]): number {
  let n = 0;
  for (const t of texts) if (MARK.test(t)) n++;
  return n;
}

/** how many texts of the sheet are reinforcement marks */
export function rebarMarks(d: ParsedDrawing): number {
  const kc = fileUsesKeyCodedArabic(d.texts);
  let n = 0;
  for (const t of d.texts) if (MARK.test(t.text) || (kc && MARK.test(decodeArabic(t.text, kc)))) n++;
  return n;
}

/** this many marks: a structural sheet */
export const STRUCTURAL_MARKS = 8;
