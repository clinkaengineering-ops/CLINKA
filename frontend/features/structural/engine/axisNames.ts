// What the architect calls his axes, carried to every structural sheet. The grid named itself A, B, C and 1, 2, 3 from the
// left and from below, so where the architect numbered his axes the other way "column B-3" of the structural sheet was
// another column on his plan: a setting-out mistake waiting on site (RD-14).
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import type { ParsedDrawing } from "./types";

/** an axis known by name, mm */
export interface NamedAxis { pos: number; name: string }
export interface AxisNames { x: NamedAxis[]; y: NamedAxis[] }

const AR_AXES = ["أ", "ب", "ج", "د", "هـ", "و", "ز", "ح", "ط", "ي", "ك", "ل", "م", "ن", "س", "ع", "ف", "ص", "ق", "ر", "ش", "ت", "ث", "خ", "ذ", "ض", "ظ", "غ"];

/** A, B … Z, AA … */
export const letters = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letters(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/** An axis' name in Arabic: A, B … → أ، ب …, AA … → أأ …; a number, and what follows the letters, stay as they are */
export const arAxis = (id: string) => {
  const m = /^([A-Z]+)(.*)$/.exec(id);
  if (!m) return id;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  n -= 1;
  return (n < AR_AXES.length ? AR_AXES[n] : AR_AXES[Math.floor(n / AR_AXES.length) - 1] + AR_AXES[n % AR_AXES.length]) + m[2];
};

/** the name as the sheets keep it: Latin letters, a number, or both; an Arabic letter by the Latin one arAxis() turns into it */
function nameOf(text: string): string | null {
  const s = text.trim().replace(/’/g, "'").toUpperCase();
  if (/^(?=.)[A-Z]{0,2}\d{0,3}'?$/.test(s) && /^[A-Z\d]/.test(s)) return s;
  const m = /^([\u0621-\u064a]ـ?)('?)$/.exec(s), i = m ? AR_AXES.indexOf(m[1] === "ا" ? "أ" : m[1] === "ه" ? "هـ" : m[1]) : -1;
  return i >= 0 ? letters(i) + m![2] : null;
}

/** The axes whose names are written in a circle at the end of their line, two at least in a row; null when there are none. */
export function readAxisNames(d: ParsedDrawing): AxisNames | null {
  const coded = fileUsesKeyCodedArabic(d.texts), out: AxisNames = { x: [], y: [] };
  const rings = d.arcs.filter((a) => Math.abs(a.end - a.start) >= 359 && a.r >= 80 && a.r <= 1500).flatMap((a) => {
    const inside = d.texts.filter((t) => Math.abs(t.at.x - a.c.x) <= 1.1 * a.r && Math.abs(t.at.y - a.c.y) <= 1.1 * a.r);
    const name = inside.length === 1 ? nameOf(decodeArabic(inside[0].text, coded)) : null;
    return name ? [{ ...a, name }] : [];
  });
  if (rings.length < 4) return null;
  for (const k of ["x", "y"] as const) {
    const o = k === "x" ? "y" : "x";
    // a line along the axis that ends on the ring and points at its centre
    const on = rings.filter((c) => d.segments.some((s) => Math.abs(s.a[k] - s.b[k]) <= 5 && Math.abs(s.a[o] - s.b[o]) >= c.r && Math.abs(s.a[k] - c.c[k]) <= 0.1 * c.r + 5
      && [s.a, s.b].some((p) => Math.abs(Math.abs(p[o] - c.c[o]) - c.r) <= 0.1 * c.r + 5)));
    const row = on.filter((c) => on.some((q) => q !== c && q.name !== c.name && Math.abs(q.c[o] - c.c[o]) <= 3 * c.r));
    const found: NamedAxis[] = [];
    let clash = false;
    for (const c of row) {
      const same = found.find((f) => Math.abs(f.pos - c.c[k]) <= 50);
      if (same ? same.name !== c.name : found.some((f) => f.name === c.name)) clash = true;
      else if (!same) found.push({ pos: c.c[k], name: c.name });
    }
    if (!clash && found.length >= 2) out[k] = found.sort((p, q) => p.pos - q.pos);
  }
  return out.x.length || out.y.length ? out : null;
}

/** a line of the grid this near the architect's axis is that axis: a column set to one side of it still stands on it, mm */
const SAME_AXIS = 300;

/** the names of one direction's lines; null when fewer than two of them are the architect's */
function along(pos: number[], known: NamedAxis[]): string[] | null {
  const id: (string | null)[] = pos.map(() => null);
  for (const a of known) {
    const i = pos.reduce((b, p, k) => (Math.abs(p - a.pos) < Math.abs(pos[b] - a.pos) ? k : b), 0);
    // the nearest axis keeps the line, where two are near one
    if (Math.abs(pos[i] - a.pos) <= SAME_AXIS && (id[i] === null || Math.abs(pos[i] - a.pos) < Math.abs(pos[i] - known.find((q) => q.name === id[i])!.pos))) id[i] = a.name;
  }
  if (id.filter(Boolean).length < 2) return null;
  // a line he has no axis for: the one before it with a mark, as added axes are written (A', 3''); before the first, 0
  const first = id.findIndex(Boolean), zero = /^\d/.test(id[first]!) ? "" : id[first]!.replace(/\d.*$/, "");
  const out = id.slice();
  for (let i = first - 1, n = 1; i >= 0; i--, n++) out[i] = zero + "0".repeat(n);
  for (let i = first + 1; i < pos.length; i++) if (!out[i]) out[i] = out[i - 1] + "'";
  const all = out as string[];
  // (never one of his own names, on the grid or off it)
  return new Set(all).size === all.length && all.every((n, i) => id[i] !== null || !known.some((a) => a.name === n)) ? all : null;
}

/** The names of the grid's lines: the architect's where he gave them, else A, B, C from the left and 1, 2, 3 from below. */
export function gridNames(xs: number[], ys: number[], names?: AxisNames | null): { x: string[]; y: string[]; named: boolean } {
  let x = names?.x.length && xs.length ? along(xs, names.x) : null, y = names?.y.length && ys.length ? along(ys, names.y) : null;
  // one name for two axes would say nothing
  if (x && y && x.some((n) => y!.includes(n))) x = y = null;
  const named = !!(x || y), digits = (n: number[]) => n.map((_, i) => String(i + 1)), abc = (n: number[]) => n.map((_, i) => letters(i));
  const other = (said: string[] | null, pos: number[], usual: (n: number[]) => string[]) => (!said ? usual(pos) : said.some((n) => /^[A-Z]/.test(n)) ? digits(pos) : abc(pos));
  return { x: x ?? other(y, xs, abc), y: y ?? other(x, ys, digits), named };
}
