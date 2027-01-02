// Arabic in AutoCAD. AutoCAD 2024 shapes a single Arabic word correctly in a
// TrueType (Arial) TEXT, but its ordering of mixed lines is unreliable:
// numbers inside Arabic get split ("15" → "1 5"), dashes and slashes land on
// the wrong side and brackets are not mirrored. So we do the ordering
// ourselves: every Arabic word, every number, every Latin word and every
// punctuation mark becomes its own TEXT, placed by us — right to left for
// Arabic sentences, left to right for engineering labels ("ك٢ (٢٥×٧٠)",
// "٥Φ١٠/م"), the way Egyptian structural drawings write them.

export type Measure = (text: string, capHeight: number) => number;

/** Arial cap height is 0.716 em. */
export const EM_PER_CAP = 1 / 0.716;

// Arial advance widths (em), measured in a browser.
const ARIAL: Record<string, number> = {
  " ": 0.278, ".": 0.278, ",": 0.278, ":": 0.278, ";": 0.278, "/": 0.278, "'": 0.191, "@": 1.015, "=": 0.584,
  "+": 0.584, "-": 0.333, "–": 0.556, "—": 1, "(": 0.333, ")": 0.333, "×": 0.584, "Φ": 0.798, "%": 0.889,
  "²": 0.333, "³": 0.333, "<": 0.584, ">": 0.584, "≥": 0.549, "≤": 0.549, "٫": 0.3, f: 0.278, i: 0.222, j: 0.222,
  l: 0.222, m: 0.833, r: 0.333, t: 0.278, w: 0.722, I: 0.278, M: 0.833, W: 0.944, C: 0.722, D: 0.722, G: 0.778,
  H: 0.722, N: 0.722, O: 0.778, Q: 0.778, R: 0.722, U: 0.722, F: 0.611, T: 0.611, Z: 0.611, J: 0.5, L: 0.556,
};

/** Width estimate from Arial advance widths when no canvas is available. */
export const estimateWidth: Measure = (text, h) => {
  const em = h * EM_PER_CAP;
  let w = 0;
  for (const c of text) {
    if (ARIAL[c] !== undefined) w += ARIAL[c];
    else if (/[0-9\u0660-\u0669]/.test(c)) w += 0.556;
    else if (/[\u0600-\u06FF]/.test(c)) w += 0.42; // joined Arabic letters average (a little generous: no overlaps)
    else if (/[A-Z]/.test(c)) w += 0.667;
    else if (/[a-z]/.test(c)) w += 0.53;
    else w += 0.5;
  }
  return w * em;
};

/** Measures with the browser's own Arial (same font file AutoCAD uses on Windows). */
export function canvasMeasure(): Measure | undefined {
  if (typeof document === "undefined") return undefined;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return undefined;
  ctx.font = "100px Arial";
  return (text, h) => (ctx.measureText(text).width / 100) * h * EM_PER_CAP;
}

/** Western digits → Arabic-Indic (٠١٢…), decimal point → ٫. Digits glued to Latin letters (B1, S-01, ECP) stay. */
export function arabicDigits(s: string): string {
  return s.replace(/(?<![A-Za-z\d.])(?<![A-Za-z]-)\d+(?:\.\d+)?(?![A-Za-z\d])/g, (m) =>
    m.replace(/\./g, "٫").replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d))),
  );
}

type Kind = "ar" | "num" | "lat" | "space" | "neutral";

const TOKEN = /[0-9\u0660-\u0669]+(?:[.٫,][0-9\u0660-\u0669]+)*|[\u0621-\u064A\u0671-\u06D3\u064B-\u065F\u0640]+|[A-Za-zΦ%'²³]+|\s+|[^\s]/g;

export function tokenize(s: string): { text: string; kind: Kind }[] {
  return (s.match(TOKEN) ?? []).map((text) => ({
    text,
    kind: /^[0-9\u0660-\u0669]/.test(text)
      ? "num"
      : /^[\u0621-\u06D3]/.test(text)
        ? "ar"
        : /^[A-Za-zΦ%'²³]/.test(text)
          ? "lat"
          : /^\s+$/.test(text)
            ? "space"
            : "neutral",
  }));
}

/** Brackets at right-to-left level are drawn mirrored. */
const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "<": ">", ">": "<", "«": "»", "»": "«" };

export interface PlacedRun {
  text: string;
  /** right end of the piece, measured from the line's right end */
  rightOffset: number;
  width: number;
}

/**
 * Lays a line out. `rtl` (Arabic sentence): Arabic words and punctuation go
 * right to left; stretches of numbers/Latin keep their own left-to-right
 * order. `ltr` (engineering label): everything left to right.
 */
export function layoutLine(s: string, h: number, dir: "rtl" | "ltr", measure: Measure = estimateWidth): { runs: PlacedRun[]; width: number } {
  const toks = tokenize(s.trim());
  const w = toks.map((t) => measure(t.text, h));
  const width = w.reduce((a, b) => a + b, 0);
  const runs: PlacedRun[] = [];
  const emit = (i: number, rightOffset: number, mirror: boolean) => {
    if (toks[i].kind === "space") return;
    const text = mirror && toks[i].kind === "neutral" ? (MIRROR[toks[i].text] ?? toks[i].text) : toks[i].text;
    runs.push({ text, rightOffset, width: w[i] });
  };
  if (dir === "ltr") {
    let x = 0; // from the left end
    toks.forEach((_, i) => {
      emit(i, width - x - w[i], false);
      x += w[i];
    });
    return { runs, width };
  }
  // the number of a mark belongs to its letter (ك١): it does not join the numbers after it
  const stuck = toks.map((t, i) => t.kind === "num" && i > 0 && toks[i - 1].kind === "ar");
  // a bracket round Arabic words, and a wide space, part what stands on their two sides
  const parts = (i: number) => {
    const c = toks[i].text;
    if (toks[i].kind === "space") return c.length > 1;
    const step = c === "(" || c === "[" ? 1 : c === ")" || c === "]" ? -1 : 0;
    for (let k = i + step; step && k >= 0 && k < toks.length && !/[()[\]]/.test(toks[k].text); k += step) if (toks[k].kind === "ar") return true;
    return false;
  };
  const strong = (i: number, step: 1 | -1) => {
    for (let k = i + step; k >= 0 && k < toks.length; k += step) {
      const kd = toks[k].kind;
      if (kd === "ar" || stuck[k]) return "r";
      if (kd === "num" || kd === "lat") return "l";
    }
    return null;
  };
  const level = toks.map((t, i) =>
    t.kind === "ar" || stuck[i] || parts(i) ? "r" : t.kind === "num" || t.kind === "lat" ? "l" : strong(i, -1) === "l" && strong(i, 1) === "l" ? "l" : "r",
  );
  let x = 0; // from the right end
  for (let i = 0; i < toks.length; i++) {
    if (level[i] === "r") {
      emit(i, x, true);
      x += w[i];
      continue;
    }
    // a left-to-right stretch: placed as a block, its tokens left to right inside
    let j = i, bw = 0;
    while (j < toks.length && level[j] === "l") bw += w[j++];
    let inner = 0;
    for (let k = i; k < j; k++) {
      emit(k, x + bw - inner - w[k], false);
      inner += w[k];
    }
    x += bw;
    i = j - 1;
  }
  return { runs, width };
}

/** Back-compat: an Arabic sentence. */
export const layoutRtl = (s: string, h: number, measure: Measure = estimateWidth) => layoutLine(s, h, "rtl", measure);

/** AutoCAD \U+XXXX escapes for everything outside printable ASCII. */
export const cadEscape = (s: string) =>
  [...s].map((c) => (c.charCodeAt(0) > 126 || c.charCodeAt(0) < 32 ? `\\U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}` : c)).join("");
