// Arabic in older AutoCAD drawings is often typed through Arabic SHX fonts that
// store the English-keyboard key codes: "lsr' HtrD" is "مسقط افقي". This maps
// those codes back to Arabic letters so sheet titles and room names read right.

const MAP: Record<string, string> = {
  H: "ا", h: "ا", g: "ل", o: "خ", v: "ر", s: "س", k: "ن", m: "ة", l: "م", p: "ح", r: "ق", "'": "ط",
  t: "ف", D: "ي", d: "ي", "]": "د", ",": "و", ":": "ك", ";": "ك", j: "ت", f: "ب", e: "ث", q: "ض",
  B: "لأ", G: "ل", u: "ع", i: "ه", a: "ش", w: "ص", y: "غ", "[": "ج", "{": "ج", n: "ى", c: "ؤ",
  x: "ء", z: "ئ", b: "لا", ".": "ز", ">": "ز", "/": "ظ", L: "م", K: "ن", M: "ة", S: "س", E: "ث",
  P: "ح", F: "ب", O: "خ", U: "ع", J: "ت", A: "ذ", W: "ص", Y: "إ", T: "لإ", N: "آ",
  // seen in the dataset: "[}<G klh~{" = جدول نماذج, "Hg[<IVD" = الجوهري
  "}": "د", "<": "و", "~": "ذ", V: "ر", I: "ه", R: "ق", Q: "ض", X: "أ", "`": "ذ",
};

/** Looks like key-coded Arabic: "ال" (Hg) or Arabic-only key codes inside a word. */
export function looksKeyCoded(s: string): boolean {
  if (/[؀-ۿ]/.test(s)) return false;
  if (!/[A-Za-z]/.test(s)) return false;
  if (/\bHg/.test(s)) return true;
  // letters glued to ] , ' : ; [ { } < ~ which are Arabic letters in these fonts
  return /[A-Za-z][\],':;[{}<~]|[\],':;[{}<~][A-Za-z]/.test(s) && !/\b(the|and|of|to|for|with)\b/i.test(s);
}

// Fonts that store most letters as Arabic but a few as Latin key codes.
const RESIDUAL: Record<string, string> = {
  X: "أ", Q: "ض", V: "ر", "`": "ذ", R: "ق", J: "ت", I: "ه", T: "ف", "%%229": "ي",
};

/**
 * @param fileIsKeyCoded the drawing as a whole uses these fonts, so short
 *   Latin-only words (room names like "plhL" = حمام) are decoded too.
 */
export function decodeArabic(s: string, fileIsKeyCoded = false): string {
  // runs of \\\ or ___ are letter-spacing tricks in these fonts ("p\\\l\\\HL" = حمام)
  const arabicLetters = /[؀-ۿ]/.test(s);
  const clean = s
    .replace(/\\{2,}|_{2,}/g, "")
    .replace(/%%[cC]|è/g, "Φ")
    .replace(/%%229/g, "ي")
    // "ا%%146فقي" = الأفقي
    .replace(/%%146/g, arabicLetters ? "لأ" : "B")
    // %%230 / %%231 are key codes too: in key-coded text as their key letters (T = لإ,
    // z = ئ); inside Arabic text %%230 is ف ("سق%%230" = سقف, seen in the dataset)
    .replace(/%%230/g, arabicLetters ? "ف" : "T")
    .replace(/%%231/g, arabicLetters ? "ئ" : "z");
  if (/[؀-ۿ]/.test(clean)) {
    // Latin capitals glued to Arabic letters are stray key codes.
    return clean.replace(/(?<=[؀-ۿ])[XQVRJIT`]|[XQVRJIT`](?=[؀-ۿ])/g, (c) => RESIDUAL[c] ?? c);
  }
  // a lone backslash between key-coded letters is the same spacing trick as a run of them ("js\gdP")
  const bare = clean.replace(/\\/g, "");
  const wordy = /^[A-Za-z\],':;[{}<~>./ ]+$/.test(bare.trim()) && /[a-z]{2}/.test(bare);
  if (!looksKeyCoded(bare) && !(fileIsKeyCoded && wordy)) return clean;
  // "T" is the key of the ligature لإ ("hTkahzdm" = الإنشائية), but at the END of a word these fonts draw the
  // final ف with it ("srT" = سقف, read on an office's own sheets as "سقلإ"): no Arabic word ends in لإ
  const KEY = /[A-Za-z\],':;[{}<~]/;
  const out = [...bare].map((c, i, all) => (c === "T" && i > 0 && KEY.test(all[i - 1]) && !(i + 1 < all.length && KEY.test(all[i + 1])) ? "ف" : MAP[c] ?? c));
  return out.join("");
}

/** Does this drawing write its Arabic with key-coded fonts? */
export function fileUsesKeyCodedArabic(texts: { text: string }[]): boolean {
  return texts.filter((t) => looksKeyCoded(t.text)).length >= 3;
}
