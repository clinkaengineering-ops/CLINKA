// A part of a floor the architect drew at another level: a strip of the garage's roof at 0.00 beside the ground floor at
// +0.90. The floor is designed at one level; a step in it needs a beam that holds both slabs, and that is the engineer's
// to place. Here it is found and said, with the panel's name and the level written in it (P-267).
import type { Layout, Pt } from "./types";

/** a smaller step is a finish or a wet room's fall, m */
const STEP = 0.25;

/** the panels whose own marks all say one level that is not the floor's (the one its marks repeat) */
export function panelsAtOtherLevels(layout: Pick<Layout, "slabs">, marks: { at: Pt; level: number }[]): { id: string; level: number; floor: number }[] {
  const inside = marks.flatMap((m) => { const p = layout.slabs.find((s) => m.at.x > s.min.x && m.at.x < s.max.x && m.at.y > s.min.y && m.at.y < s.max.y); return p ? [{ ...m, id: p.id }] : []; });
  const count = new Map<number, number>();
  for (const m of inside) count.set(m.level, (count.get(m.level) ?? 0) + 1);
  const [first, second] = [...count].sort((a, b) => b[1] - a[1]);
  if (!first || (second && second[1] === first[1])) return []; // no level that is the floor's own
  return layout.slabs.flatMap((s) => {
    const own = inside.filter((m) => m.id === s.id);
    return own.length && own.every((m) => m.level === own[0].level) && Math.abs(own[0].level - first[0]) >= STEP ? [{ id: s.id, level: own[0].level, floor: first[0] }] : [];
  });
}

export const sayPanelLevels = <L extends Layout>(layout: L, marks: { at: Pt; level: number }[]): L => {
  const found = panelsAtOtherLevels(layout, marks), sign = (v: number) => `${v < 0 ? "-" : v > 0 ? "+" : "±"}${Math.abs(v).toFixed(2)}`;
  return found.length ? { ...layout, warnings: [...layout.warnings, `panel-level:${found.map((f) => `${f.id} ${sign(f.level)}`).join("، ")}`] } : layout;
};
