// What the architect called a symbol: the name of its block in the CAD file (DOOR90, WIN1500, باب, شباك).
//
// The reader takes a block apart into its lines and arcs, and its name — the architect's own word for what it is — was
// thrown away. It is kept here for doors, windows and columns, with the place of each copy. A name says WHAT a symbol
// is; where it stands and how large it is still come from its lines.
import type { ParsedDrawing, Pt, PlanSymbol } from "./types";

/** by a word anywhere in the name, or by a letter and a size as offices name them: D90, W120 — never D1 or W2, which are tags */
const DOOR = /door|باب|ابواب|أبواب|^d[-_ ]?\d{2,4}(\D|$)/i, WINDOW = /window|(^|[-_ ])win(\d|[-_ .]|$)|شباك|شبابيك|^w[-_ ]?\d{2,4}(\D|$)/i, COLUMN = /(^|[-_ .])(col|column)s?(\d|[-_ .]|$)|عمود/i;

export function symbolKind(name: string): PlanSymbol["kind"] | null {
  if (name.startsWith("*")) return null; // a name the CAD program made up
  const kinds = [DOOR.test(name) && "door", WINDOW.test(name) && "window", COLUMN.test(name) && "column"].filter(Boolean) as PlanSymbol["kind"][];
  return kinds.length === 1 ? kinds[0] : null; // "door and window": a schedule, not a symbol
}

/** a window's long side, mm: less is a tag or a detail, more a whole façade saved as one block */
const WINDOW_SIDE = [400, 8000];

/** The windows the architect named, one for each place. */
export function namedWindows(d: ParsedDrawing): PlanSymbol[] {
  const out: PlanSymbol[] = [];
  for (const s of d.symbols ?? []) {
    const side = Math.max(s.max.x - s.min.x, s.max.y - s.min.y);
    if (s.kind !== "window" || side < WINDOW_SIDE[0] || side > WINDOW_SIDE[1]) continue;
    if (!out.some((o) => Math.hypot(o.min.x - s.min.x, o.min.y - s.min.y) < 100 && Math.hypot(o.max.x - s.max.x, o.max.y - s.max.y) < 100)) out.push(s);
  }
  return out;
}

/** The symbols with their corners taken somewhere else (a shift, a turn, a unit). */
export const moveSymbols = (list: PlanSymbol[], f: (p: Pt) => Pt): PlanSymbol[] =>
  list.map((s) => {
    const c = [s.min, s.max, { x: s.min.x, y: s.max.y }, { x: s.max.x, y: s.min.y }].map(f), xs = c.map((p) => p.x), ys = c.map((p) => p.y);
    return { ...s, min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
  });

export const symbolAt = (s: PlanSymbol): Pt => ({ x: (s.min.x + s.max.x) / 2, y: (s.min.y + s.max.y) / 2 });