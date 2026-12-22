// Reinforcement marks on a sheet: "5Φ16", "7 T12", "Φ8@200", "6%%c12/m'".
//
// A structural sheet (a slab's reinforcement, beam details, a column schedule)
// has double lines everywhere, so it "has walls" like a floor plan — and with
// no title it was taken for one. No architect's plan carries bar marks: eight
// of them say the sheet is structural.
import type { ParsedDrawing } from "./types";

const PHI = "(?:%%c|ø|Ø|Φ|φ|⌀|\\\\U\\+00D8|\\\\U\\+03A6)";
const MARK = new RegExp(`\\d+\\s*(?:${PHI}|[TY#])\\s*\\d{1,2}(?!\\d)|${PHI}\\s*\\d{1,2}\\s*(?:@|/)`, "i");

/** how many texts of the sheet are reinforcement marks */
export function rebarMarks(d: ParsedDrawing): number {
  let n = 0;
  for (const t of d.texts) if (MARK.test(t.text)) n++;
  return n;
}

/** this many marks: a structural sheet */
export const STRUCTURAL_MARKS = 8;
