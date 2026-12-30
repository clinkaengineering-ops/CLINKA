// The hollow-block (hourdi) floor: its sizes, its own weight, where its blocks stop, and where its ribs go on.
// One place for all of them: the design, the 3-D model, the quantities and the sheets read them from here.
//
// The weight: blocks lie only between the solid zones beside the beams. A beam inside the floor's depth (hidden) or
// the top of a dropped one is solid concrete, not the hollow floor it replaces: that difference is the beam's own
// (BeamDesign.fill). Ribs both ways hold more concrete than ribs one way.
import type { BeamDesign, SlabDesign, SlabPanel } from "./types";
import { CONCRETE_UNIT } from "./codes/active";

export const BLOCK_UNIT = 8; // kN/m³, hollow cement/clay blocks
export const RIB_W = 100; // mm
export const RIB_SPACING = 500; // mm centre to centre (40 cm block + 10 cm rib)
export const TOPPING = 50; // mm
/** least solid zone from a beam's axis, mm */
export const SOLID_FROM_AXIS = 300;
/** the blocks stop at least this far past the beam's face, mm (a rule of this platform, not a code clause) */
export const PAST_FACE = 100;
/** a zone narrower than this has no blocks, mm */
export const LEAST_BLOCKS = 600;

export type RibDir = "X" | "Y" | "both";
export type Side = "left" | "right" | "bottom" | "top";

/** which way a panel's ribs run: both ways up to a ratio of 1.5, else along the short span */
export function ribDir(p: SlabPanel): RibDir {
  const wx = p.max.x - p.min.x, wy = p.max.y - p.min.y;
  return Math.max(wx, wy) / Math.min(wx, wy) <= 1.5 ? "both" : wx <= wy ? "X" : "Y";
}

/** concrete in one square metre between the solid zones, m³ */
export const hollowConcrete = (blockH: number, both: boolean): number => {
  const share = RIB_W / RIB_SPACING;
  return TOPPING / 1000 + (blockH / 1000) * (both ? 1 - (1 - share) ** 2 : share);
};
/** own weight of one square metre between the solid zones, kN/m² */
export const hollowWeight = (blockH: number, both: boolean): number =>
  CONCRETE_UNIT * hollowConcrete(blockH, both) + BLOCK_UNIT * ((blockH + TOPPING) / 1000 - hollowConcrete(blockH, both));

/** how far from the panel's side (the beam's axis) the blocks start, mm; `half`: half the beam's width there */
export const blocksFrom = (solidStrip: number, half: number): number => Math.max(SOLID_FROM_AXIS, solidStrip, half > 0 ? half + PAST_FACE : 0);

/** the two sides on which the ribs that run this way end */
export const ribEnds = (dir: "X" | "Y"): [Side, Side] => (dir === "X" ? ["left", "right"] : ["bottom", "top"]);
/**
 * How far the design keeps the blocks from the beam's axis at one side, mm. The solid part is for the ribs' shear and
 * hogging at their supports (ECP 203-2025 6-2-2-4): along a beam the ribs run beside it has nothing to do, and one end
 * can ask for more than the other (P-306: all four sides took the widest).
 */
export const solidFrom = (rib: NonNullable<SlabDesign["rib"]>, side: Side): number => {
  const widest = rib.solidStrip ?? 0;
  return Math.max(SOLID_FROM_AXIS, Math.min(widest, rib.zones?.[side] ?? widest), rib.solidSides?.[side] ?? 0);
};

/** the solid part round a column that stands inside a hollow-block panel, on the plan, mm (ribPunching.ts) */
export interface RibHead { id: string; x0: number; y0: number; x1: number; y1: number }
/** how much of the heads lies where a panel's blocks would be (`from`: how far the blocks keep from each side's axis), mm² */
export function headsInBlocks(p: SlabPanel, heads: RibHead[] | undefined, from: (s: Side) => number): number {
  const x0 = p.min.x + from("left"), x1 = p.max.x - from("right"), y0 = p.min.y + from("bottom"), y1 = p.max.y - from("top");
  if (x1 - x0 < LEAST_BLOCKS || y1 - y0 < LEAST_BLOCKS) return 0;
  return (heads ?? []).reduce((s, h) => s + Math.max(0, Math.min(x1, h.x1) - Math.max(x0, h.x0)) * Math.max(0, Math.min(y1, h.y1) - Math.max(y0, h.y0)), 0);
}

/**
 * The share of a panel, outside its beams, that is solid. The beams are not sized yet when the slab is: an inner one
 * is taken 40 cm wide (the least hidden beam), an outer one 25 cm. A wider one takes the zone's place and brings its
 * own weight.
 */
export function solidShare(p: SlabPanel, solidStrip: number, sides: Partial<Record<Side, number>> = {}, heads?: RibHead[]): number {
  const half = (s: Side) => (p.cont[s] ? 200 : 125);
  const from = (s: Side) => blocksFrom(Math.max(solidStrip, sides[s] ?? 0), half(s));
  const wx = p.max.x - p.min.x, wy = p.max.y - p.min.y;
  const bx = wx - from("left") - from("right"), by = wy - from("bottom") - from("top");
  if (bx < LEAST_BLOCKS || by < LEAST_BLOCKS) return 1;
  return Math.min(1, Math.max(0, 1 - Math.max(0, bx * by - headsInBlocks(p, heads, from)) / Math.max(1, (wx - half("left") - half("right")) * (wy - half("bottom") - half("top")))));
}

/** concrete in one square metre of a designed ribbed panel outside its beams, m³ */
export function ribbedConcrete(s: SlabDesign): number {
  const r = s.rib!, share = r.solidShare ?? 0;
  return (1 - share) * hollowConcrete(r.blockH, r.dir === "both") + (share * s.thickness) / 1000;
}
/** its own weight, kN/m² */
export function ribbedWeight(s: SlabDesign): number {
  const r = s.rib!, share = r.solidShare ?? 0;
  return (1 - share) * hollowWeight(r.blockH, r.dir === "both") + (share * s.thickness * CONCRETE_UNIT) / 1000;
}

/** the hollow blocks of a floor, kN: what fills its ribbed panels between the concrete, less the beams' solid widths */
export function blocksWeight(slabs: SlabDesign[], beams: BeamDesign[]): number {
  const ribbed = slabs.find((s) => s.rib);
  if (!ribbed) return 0;
  const empty = (s: SlabDesign) => Math.max(0, s.thickness / 1000 - ribbedConcrete(s));
  const inPanels = slabs.reduce((a, s) => a + (s.rib ? (s.area ?? (s.la / 1000) * (s.lb / 1000)) * empty(s) : 0), 0);
  const inBeams = beams.reduce((a, b) => a + (b.fill ? (b.b / 1000) * (b.length / 1000) * empty(ribbed) : 0), 0);
  return BLOCK_UNIT * Math.max(0, inPanels - inBeams);
}

/** which way the floor goes on in a panel: its ribs' direction, "all" for a solid slab, "none" for a lowered one */
export type Runs = (q: SlabPanel) => RibDir | "all" | "none";

/**
 * Does a rib along `dir` go on past this end of the panel (0: the left / bottom end)? Only where a slab beside it
 * carries on the same way over most of the side: ribs across it, or a slab lowered 10 cm, do not hold its end.
 */
export function ribGoesOn(p: SlabPanel, dir: "X" | "Y", end: 0 | 1, panels: SlabPanel[], runs: Runs): boolean {
  const side: Side = dir === "X" ? (end ? "right" : "left") : end ? "top" : "bottom";
  if (!p.cont[side]) return false;
  const OUT = 400;
  let on = 0;
  for (const f of [0.2, 0.5, 0.8]) {
    const at = dir === "X"
      ? { x: end ? p.max.x + OUT : p.min.x - OUT, y: p.min.y + f * (p.max.y - p.min.y) }
      : { x: p.min.x + f * (p.max.x - p.min.x), y: end ? p.max.y + OUT : p.min.y - OUT };
    const q = panels.find((z) => z !== p && at.x > z.min.x && at.x < z.max.x && at.y > z.min.y && at.y < z.max.y);
    const r = q ? runs(q) : "none";
    if (r === "all" || r === "both" || r === dir) on++;
  }
  return on >= 2;
}

/** the way each panel of a designed floor goes on, from its own slabs */
export function runsOf(slabs: SlabDesign[], panels: SlabPanel[]): Runs {
  const by = new Map(slabs.map((s) => [s.id, s]));
  const wet = new Set(panels.filter((p) => p.wet).map((p) => p.id));
  return (q) => (wet.has(q.id) ? "none" : by.get(q.id)?.rib?.dir ?? "all");
}
