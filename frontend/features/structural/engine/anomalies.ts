// Sanity limits on a finished design. A design can pass every code check and
// still be nonsense when the plan was misread: two columns read where the
// architect drew eight, a hall taken for a room, a wall taken for a beam line.
// The results then show it — a 110 × 180 column in a two-storey villa, a 12 m
// slab — and the platform stops there and asks the engineer to look, instead
// of handing over drawings that look normal.
//
// The limits are an experienced engineer's "this cannot be right" for the
// buildings the platform designs (houses, blocks of flats, offices up to about
// 15 storeys), not code limits: a design beyond them may be correct, but it
// must not leave without a human looking at it.

import type { DesignInputs, DesignResult, Layout } from "./types";

export type AnomalyKind =
  | "long-span" // a slab or beam span the platform's systems are not meant for (mosques, halls)
  | "few-columns" // far more floor per column than any building of this kind
  | "many-columns" // far more columns than the floor needs: several buildings read as one, a wrong scale, lines taken for walls
  | "column-trib" // one column carrying a huge area
  | "floor-bare" // a large part of the floor inside the walls has no slab: a part of the building missed, or a yard taken for floor
  | "column-huge" // a column far bigger than the building's height explains
  | "beam-huge"; // a beam deeper or wider than ordinary floors ever need

export interface Anomaly {
  kind: AnomalyKind;
  /** the elements concerned (panel, column or beam names) */
  ids: string[];
  /** the number that tripped it, for the message */
  value: number;
}

/** The limits, in one place. */
export const ANOMALY = {
  /** slab short span beyond which the floor is a hall, m */
  maxSlabSpan: 8,
  /** beam span beyond which the floor is a hall, m */
  maxBeamSpan: 10,
  /** a hall grid beam (the platform's long-span system): longest span, m, and depth, mm */
  maxGridSpan: 20,
  maxGridDepth: 1400,
  /** floor area per column above this: columns missing, m² */
  maxAreaPerColumn: 45,
  /** floor area per column below this (bays under about 2.5 m both ways): the plan was misread, m² */
  minAreaPerColumn: 6,
  /** more columns than any single building the platform designs has */
  maxColumns: 400,
  /**
   * share of the floor inside the walls under no slab. On Drawing 2, below this it is mostly porches, steps and
   * parapets; above it a wing or a curved hall left out — or a garden's wall, which only the engineer can tell.
   */
  maxBareFloor: 0.2,
  /** one column's floor area, m² per floor */
  maxTribArea: 55,
  /** column section per storey it carries, m² (a 12-storey tower: ~0.04) */
  maxColumnAreaPerFloor: 0.15,
  /** largest column side, mm */
  maxColumnSide: 1500,
  /** beam depth (dropped beams), mm, and any beam's width, mm */
  maxBeamDepth: 1100,
  maxBeamWidth: 900,
} as const;

/** the share of the floor inside the walls under no slab (geometryCheck.ts), 0 when it could not be measured */
export const bareFloor = (design: Pick<DesignResult, "geometry">): number => design.geometry?.items.find((i) => i.id === "slab-gaps")?.share ?? 0;

export function findAnomalies(layout: Layout, design: DesignResult, inputs: DesignInputs): Anomaly[] {
  const out: Anomaly[] = [];
  // a one- or two-storey building is judged as a three-storey one: its columns
  // keep a practical minimum size whatever they carry (a 40 × 40 mosque column is normal)
  const floors = Math.max(3, inputs.floors);
  // spans: the slab panels' short sides and the beams' lengths
  const longSlabs = layout.slabs.filter((p) => Math.min(p.max.x - p.min.x, p.max.y - p.min.y) / 1000 > ANOMALY.maxSlabSpan);
  const longBeams = layout.beams.filter((b) => b.length / 1000 > (b.grid ? ANOMALY.maxGridSpan : ANOMALY.maxBeamSpan));
  if (longSlabs.length || longBeams.length) {
    const span = Math.max(0, ...longSlabs.map((p) => Math.min(p.max.x - p.min.x, p.max.y - p.min.y) / 1000), ...longBeams.map((b) => b.length / 1000));
    out.push({ kind: "long-span", ids: [...longSlabs.map((p) => p.id), ...longBeams.map((b) => b.id)].slice(0, 12), value: Math.round(span * 10) / 10 });
  }
  // columns: how much floor each one carries
  const area = layout.slabs.reduce((s, p) => s + ((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000), 0);
  if (design.columns.length && area / design.columns.length > ANOMALY.maxAreaPerColumn)
    out.push({ kind: "few-columns", ids: [], value: Math.round(area / design.columns.length) });
  // a forest of columns: not a building an engineer would draw
  // (columns the architect drew that close — Saudi villas have one at every wall corner — are their choice)
  const archShare = layout.columns.length ? layout.columns.filter((c) => c.arch).length / layout.columns.length : 0;
  if (design.columns.length > ANOMALY.maxColumns || (archShare < 0.5 && design.columns.length >= 12 && area > 0 && area / design.columns.length < ANOMALY.minAreaPerColumn))
    out.push({ kind: "many-columns", ids: [], value: design.columns.length });
  const bare = bareFloor(design);
  if (bare > ANOMALY.maxBareFloor) out.push({ kind: "floor-bare", ids: [], value: Math.round(bare * 100) });
  const bigTrib = design.columns.filter((c) => c.tribArea > ANOMALY.maxTribArea);
  if (bigTrib.length) out.push({ kind: "column-trib", ids: bigTrib.map((c) => c.id).slice(0, 12), value: Math.round(Math.max(...bigTrib.map((c) => c.tribArea))) });
  // a column the architect drew that big (a wall-column, 50 × 200) is the architect's
  // choice, not a misreading: only a column grown well past its drawing counts
  const drawn = new Map(layout.columns.filter((c) => c.arch).map((c) => [c.id, c.arch!]));
  const ownSize = (c: (typeof design.columns)[number]) => {
    const a = drawn.get(c.id);
    if (!a) return false;
    // its length is the architect's; the design may widen it (25 → 50 cm is ordinary)
    return Math.max(c.b, c.t) <= Math.max(a.w, a.h) + 100 && Math.min(c.b, c.t) <= Math.max(400, Math.min(a.w, a.h) + 300);
  };
  const huge = design.columns.filter((c) => !ownSize(c) && ((c.b * c.t) / 1e6 / floors > ANOMALY.maxColumnAreaPerFloor || Math.max(c.b, c.t) > ANOMALY.maxColumnSide));
  if (huge.length) {
    const worst = huge.reduce((a, c) => (c.b * c.t > a.b * a.t ? c : a));
    out.push({ kind: "column-huge", ids: huge.map((c) => c.id).slice(0, 12), value: Math.round(worst.b / 10) * 1000 + Math.round(worst.t / 10) });
  }
  const gridIds = new Set(layout.beams.filter((b) => b.grid).map((b) => b.id));
  const bigBeams = design.beams.filter((b) => !b.hidden && (b.h > (gridIds.has(b.id) ? ANOMALY.maxGridDepth : ANOMALY.maxBeamDepth) || b.b > ANOMALY.maxBeamWidth));
  if (bigBeams.length) out.push({ kind: "beam-huge", ids: bigBeams.map((b) => b.id).slice(0, 12), value: Math.max(...bigBeams.map((b) => b.h / 10)) });
  return out;
}

/** "110×180" from the packed value of a column-huge anomaly. */
export function columnSizeOf(value: number): string {
  return `${Math.floor(value / 1000)}×${value % 1000}`;
}
