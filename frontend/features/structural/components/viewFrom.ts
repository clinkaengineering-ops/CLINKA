// Where the concrete building is looked at from (ConcreteView3D.tsx), and the colours that tell its parts apart.
import type { Solid, SolidKind } from "../engine/solids";

export type View = "iso" | "top" | "bottom" | "front" | "back" | "right" | "left";
type P3 = [number, number, number];

/** concrete greys, a little different per element so the eye tells them apart; the ribs well darker than the topping over them (P-304) */
export const COLOR: Record<SolidKind, number> = { column: 0x9a968e, beam: 0xaaa69d, slab: 0xcfcbc1, rib: 0x8d816c, footing: 0x8a867f, stair: 0xb8a98c, balcony: 0xd0cbbd, core: 0x8f8b84, site: 0x7f8a8c };

/**
 * The eye and the point it looks at, metres, three's axes (level → Y, plan y → −Z) about the building's middle.
 * One floor shown by itself is looked at by itself: from the whole building's distance it was a quarter of the
 * picture, and its ribs could not be made out (P-304).
 */
export function viewFrom(v: View, solids: Solid[], only: number | null): { at: P3; to: P3 } {
  const own = only === null ? [] : solids.filter((s) => s.storey === only), of = own.length ? own : solids;
  const least = (f: (s: Solid) => number) => of.reduce((m, s) => Math.min(m, f(s)), Infinity), most = (f: (s: Solid) => number) => of.reduce((m, s) => Math.max(m, f(s)), -Infinity);
  const r = (s: Solid) => Math.max(s.sx, s.sy) / 2, wide = Math.max(most((s) => s.cx + r(s)) - least((s) => s.cx - r(s)), most((s) => s.cy + r(s)) - least((s) => s.cy - r(s)));
  const hi = Math.max(own.length ? -Infinity : 0, most((s) => s.cz + s.sz / 2)), lo = Math.min(own.length ? Infinity : 0, least((s) => s.cz - s.sz / 2));
  const d = 1.1 * (own.length ? 1.1 * wide : Math.max(wide, hi)), mid = own.length ? (hi + lo) / 2 : hi / 2;
  const at: Record<View, P3> = {
    iso: own.length ? [d * 0.6, mid + d * 0.6, d * 0.7] : [d * 0.85, hi * 0.6 + d * 0.55, d * 0.95],
    top: [0, hi + d * 1.2, 0.001],
    bottom: [0, lo - d * 1.2, 0.001],
    front: [0, mid, d * 1.25],
    back: [0, mid, -d * 1.25],
    right: [d * 1.25, mid, 0],
    left: [-d * 1.25, mid, 0],
  };
  return { at: at[v], to: [0, mid, 0] };
}
