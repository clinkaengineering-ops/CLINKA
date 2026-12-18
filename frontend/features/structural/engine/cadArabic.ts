// Arabic in AutoCAD. AutoCAD 2024 shapes a single Arabic word correctly in a
// TrueType (Arial) TEXT, but its ordering of mixed lines is unreliable:
// numbers inside Arabic get split ("15" → "1 5"), dashes and slashes land on
// the wrong side and brackets are not mirrored. So we do the right-to-left
// ordering ourselves: every Arabic word, every punctuation mark and every
// left-to-right stretch (numbers, Latin, "5Φ10/m'") becomes its own TEXT,
// placed from the right like a real Arabic line.

export type Measure = (text: string, capHeight: number) => number;

/** Arial cap height is 0.716 em. */
export const EM_PER_CAP = 1 / 0.716;

// Arial advance widths (em), measured in a browser.
const ARIAL: Record<string, number> = {
  " ": 0.278, ".": 0.278, ",": 0.278, ":": 0.278, ";": 0.278, "/": 0.278, "'": 0.191, "@": 1.015, "=": 0.584,
  "+": 0.584, "-": 0.333, "–": 0.556, "—": 1, "(": 0.333, ")": 0.333, "×": 0.584, "Φ": 0.798, "%": 0.889,
  "²": 0.333, "³": 0.333, "<": 0.584, ">": 0.584, "≥": 0.549, "≤": 0.549, f: 0.278, i: 0.222, j: 0.222, l: 0.222,
  m: 0.833, r: 0.333, t: 0.278, w: 0.722, I: 0.278, M: 0.833, W: 0.944, C: 0.722, D: 0.722, G: 0.778, H: 0.722,
  N: 0.722, O: 0.778, Q: 0.778, R: 0.722, U: 0.722, F: 0.611, T: 0.611, Z: 0.611, J: 0.5, L: 0.556,
};

/** Width estimate from Arial advance widths when no canvas is available. */
export const estimateWidth: Measure = (text, h) => {
  const em = h * EM_PER_CAP;
  let w = 0;
  for (const c of text) {
    if (ARIAL[c] !== undefined) w += ARIAL[c];
    else if (/[؀-ۿ]/.test(c)) w += 0.42; // joined Arabic letters average (a little generous: no overlaps)
    else if (/[0-9]/.test(c)) w += 0.556;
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
  ctx.direction = "rtl";
  return (text, h) => (ctx.measureText(text).width / 100) * h * EM_PER_CAP;
}

type Kind = "ar" | "ltr" | "space" | "neutral";

const TOKEN = /[؀-ۿ]+|[0-9A-Za-zΦ×%²³'][0-9A-Za-zΦ×%²³'.:,/@=+\-–]*|\s+|[^\s]/g;

export function tokenize(s: string): { text: string; kind: Kind }[] {
  return (s.match(TOKEN) ?? []).map((text) => ({
    text,
    kind: /[؀-ۿ]/.test(text) ? "ar" : /^[0-9A-Za-zΦ×%²³']/.test(text) ? "ltr" : /^\s+$/.test(text) ? "space" : "neutral",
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
 * Lays a line out right to left (Arabic paragraph). Neutrals and spaces
 * between two left-to-right tokens join them ("fcu = 25"); everything else
 * follows the Arabic direction.
 */
export function layoutRtl(s: string, h: number, measure: Measure = estimateWidth): { runs: PlacedRun[]; width: number } {
  const toks = tokenize(s.trim());
  const strongAt = (i: number, dir: 1 | -1) => {
    for (let k = i + dir; k >= 0 && k < toks.length; k += dir) if (toks[k].kind === "ar" || toks[k].kind === "ltr") return toks[k].kind;
    return null;
  };
  // resolve every token to a level: ltr or rtl
  const lv = toks.map((t, i) => (t.kind === "ltr" ? "ltr" : t.kind === "ar" ? "rtl" : strongAt(i, -1) === "ltr" && strongAt(i, 1) === "ltr" ? "ltr" : "rtl"));
  // group: each rtl token alone, consecutive ltr tokens as one stretch
  const pieces: { text: string; draw: boolean }[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (lv[i] === "ltr") {
      let j = i, text = "";
      while (j < toks.length && lv[j] === "ltr") text += toks[j++].text;
      pieces.push({ text, draw: true });
      i = j - 1;
    } else if (toks[i].kind === "space") {
      pieces.push({ text: " ", draw: false });
    } else {
      pieces.push({ text: toks[i].kind === "neutral" ? (MIRROR[toks[i].text] ?? toks[i].text) : toks[i].text, draw: true });
    }
  }
  let x = 0;
  const runs: PlacedRun[] = [];
  for (const p of pieces) {
    const w = measure(p.text, h);
    if (p.draw) runs.push({ text: p.text, rightOffset: x, width: w });
    x += w;
  }
  return { runs, width: x };
}

/** AutoCAD \U+XXXX escapes for everything outside printable ASCII. */
export const cadEscape = (s: string) =>
  [...s].map((c) => (c.charCodeAt(0) > 126 || c.charCodeAt(0) < 32 ? `\\U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}` : c)).join("");
