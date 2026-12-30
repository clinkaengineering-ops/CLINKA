// A line drawn outside a floor's edge (edgeLines.ts): is it a slab standing out, or a cornice, or another floor seen on
// this plan? The drawing does not say, so the engineer is asked, and what he says is kept as an edit of that floor
// (freeElements.ts: `stands`). A slab is then carried from the façade beam behind it, and designed, scheduled and drawn
// as any cantilever (cantilevers.ts). Nothing is added before he answers.
import type { Cantilever } from "./cantilevers";
import { CANTILEVER } from "./codes/active";
import type { LayoutEdits } from "./edits";
import { edgeLineList, type EdgeLine } from "./edgeLines";
import type { SiteInputs } from "./siteWorks";
import type { Layout, ParsedDrawing, Wall } from "./types";

/** the engineer's word on one line outside the edge: where it is (y of a line on N and S, x on E and W) and its two ends, mm */
export interface Stand { side: EdgeLine["side"]; at: number; lo: number; hi: number; slab: boolean }
export type Strip = Omit<Stand, "slab"> & { /** from the slab's edge, mm */ gap: number; /** drawn as hidden: as a rule the outline of the floor above */ hidden: boolean };

/** less than this standing out is the wall's own thickness and its finish, mm */
const MIN_OUT = 300;
/** a line read again a little off its place is still that line, mm */
const SAME = 200;
/** a strip shorter than this along its beam carries nothing worth a slab, mm */
const SHORT = 1000;
const HIDDEN = /^hid|hidden|dash|above|overhead|متقطع|مخفي/i;

const same = (a: Omit<Stand, "slab">, b: Omit<Stand, "slab">) => a.side === b.side && Math.abs(a.at - b.at) <= SAME && Math.abs(a.lo - b.lo) <= 2 * SAME && Math.abs(a.hi - b.hi) <= 2 * SAME;
export const standFor = (s: Omit<Stand, "slab">, said: Stand[] | undefined): Stand | undefined => said?.find((q) => same(q, s));

/** The outer beams of a floor and the side the outside is on. */
function facade(layout: Pick<Layout, "beams" | "inside">) {
  const cell = (i: number, j: number) => !!layout.inside[i]?.[j];
  return layout.beams.flatMap((b) => {
    const X = b.axis === "X";
    let before = false, after = false;
    for (let k = b.from; k < b.to; k++) { before ||= X ? cell(k, b.line - 1) : cell(b.line - 1, k); after ||= X ? cell(k, b.line) : cell(b.line, k); }
    return before === after ? [] : [{ b, X, sign: after ? -1 : 1 }];
  });
}

/** The slabs the engineer said stand out, each carried from the beams behind it, less what `known` balconies already cover. */
export function standSlabs(layout: Pick<Layout, "beams" | "inside">, said: Stand[] | undefined, known: Cantilever[] = []): Cantilever[] {
  const out: Cantilever[] = [];
  for (const s of (said ?? []).filter((q) => q.slab)) for (const { b, X, sign } of facade(layout)) {
    if ((X ? (sign > 0 ? "N" : "S") : sign > 0 ? "E" : "W") !== s.side) continue;
    const line = X ? b.a.y : b.a.x, off = (s.at - line) * sign;
    if (off < MIN_OUT || off > CANTILEVER.maxProjection) continue;
    const along = (p: { x: number; y: number }) => (X ? p.x : p.y), ends = [along(b.a), along(b.b)];
    const side: Cantilever["side"] = X ? (sign > 0 ? "+Y" : "-Y") : sign > 0 ? "+X" : "-X";
    let parts: [number, number][] = [[Math.max(s.lo, Math.min(...ends)), Math.min(s.hi, Math.max(...ends))]];
    for (const c of [...known, ...out]) if (c.beamId === b.id && c.side === side)
      parts = parts.flatMap(([p, q]): [number, number][] => [[p, Math.min(q, along(c.min))], [Math.max(p, along(c.max)), q]]);
    const l = Math.min(line, s.at), h = Math.max(line, s.at);
    for (const [p, q] of parts) if (q - p >= SHORT) out.push({
      id: "", beamId: b.id, side, projection: Math.round(off), length: Math.round(q - p),
      min: X ? { x: p, y: l } : { x: l, y: p }, max: X ? { x: q, y: h } : { x: h, y: q },
    });
  }
  return out;
}

/** The strips to ask about on one floor: its long lines outside the edge that nobody has answered for. Of lines one behind the other, the farthest. */
export function stripsToAsk(layout: Layout, d: ParsedDrawing, said: Stand[] | undefined, site?: Pick<SiteInputs, "outer" | "inner">, fence: Wall[] = []): Strip[] {
  const out: Strip[] = [];
  for (const l of edgeLineList(layout, d, site, fence).sort((a, b) => b.gap - a.gap)) {
    const s: Strip = { side: l.side, at: l.at, lo: l.lo, hi: l.hi, gap: l.gap, hidden: HIDDEN.test(l.layer) };
    const behind = out.some((q) => q.side === s.side && Math.min(q.hi, s.hi) - Math.max(q.lo, s.lo) > 0.5 * (s.hi - s.lo));
    if (!behind && !standFor(s, said)) out.push(s);
  }
  return out.sort((a, b) => b.hi - b.lo - (a.hi - a.lo));
}

/** is there a façade beam behind the strip that could carry it? */
export const canStand = (layout: Pick<Layout, "beams" | "inside">, s: Omit<Stand, "slab">): boolean => standSlabs(layout, [{ ...s, slab: true }]).length > 0;

/** The engineer's word on a strip, on the slabs that have that plan (null: the building's own plan); `slab` undefined takes it back. */
export function setStand(e: LayoutEdits, floors: number[] | null, s: Omit<Stand, "slab">, slab: boolean | undefined): LayoutEdits {
  const put = (x: LayoutEdits): LayoutEdits => {
    const rest = (x.free?.stands ?? []).filter((q) => !same(q, s));
    return { ...x, free: { ...x.free, stands: slab === undefined ? rest : [...rest, { side: s.side, at: s.at, lo: s.lo, hi: s.hi, slab }] } };
  };
  if (!floors) return put(e);
  return { ...e, floors: { ...e.floors, ...Object.fromEntries(floors.map((k) => [String(k), put(e.floors?.[k] ?? { columns: {} })])) } };
}

/** the plan's own balconies with the slabs the engineer said stand out, numbered together */
export function withStands(layout: Pick<Layout, "beams" | "inside">, balconies: Cantilever[], said: Stand[] | undefined): Cantilever[] {
  const more = standSlabs(layout, said, balconies);
  return more.length ? [...balconies, ...more].map((c, k) => ({ ...c, id: `K${k + 1}` })) : balconies;
}
