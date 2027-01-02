// The bent concrete walls of a plan (coreShapes.ts) in place of what they were read as before: a box through the slab with
// four walls round it, or a solid column as large as a lift.
import { columnLayers, findArchColumns, findShafts, type ArchColumn } from "./archColumns";
import { findCores, type CoreShape } from "./coreShapes";
import type { ParsedDrawing, Pt } from "./types";

type Opening = ReturnType<typeof findShafts>[number];

export interface CoreReading {
  cores: CoreShape[];
  openings: Opening[];
  archColumns: ArchColumn[];
}

/** `stairs`: the stairs found, whose room is a stair's well already, not a lift's shaft */
export function readCores(d: ParsedDrawing, stairs: { min: Pt; max: Pt }[], archColumns: ArchColumn[] = findArchColumns(d), asBefore = false): CoreReading {
  const shafts = findShafts(d, asBefore), cores = findCores(d, columnLayers(d), archColumns);
  if (!cores.length) return { cores, openings: shafts, archColumns };
  const holds = (o: { at: Pt; w: number; h: number }, p: Pt, by = 0) => Math.abs(p.x - o.at.x) <= o.w / 2 + by && Math.abs(p.y - o.at.y) <= o.h / 2 + by;
  const over = (o: { at: Pt; w: number; h: number }, c: CoreShape) => o.at.x - o.w / 2 < c.max.x && o.at.x + o.w / 2 > c.min.x && o.at.y - o.h / 2 < c.max.y && o.at.y + o.h / 2 > c.min.y;
  const voids = cores.flatMap((c) => c.voids);
  const forStair = (v: { at: Pt; w: number; h: number }) => stairs.some((s) => holds(v, { x: (s.min.x + s.max.x) / 2, y: (s.min.y + s.max.y) / 2 }));
  const lifts = voids.filter((v) => !forStair(v));
  // a box that was only the outline of these walls goes; so does a cabin's cross inside a shaft that is open already
  const openings = shafts.filter((o) => {
    if (o.kind === "shaft" && cores.some((c) => over(o, c) && c.legs.every((l) => holds(o, { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }, 250)))) return false;
    return !lifts.some((v) => holds(v, o.at));
  });
  return {
    cores,
    openings: [...openings, ...lifts.map((v) => ({ at: v.at, w: Math.round(v.w), h: Math.round(v.h), kind: "shaft" as const }))],
    // the whole shape taken for one solid column
    archColumns: archColumns.filter((k) => !cores.some((c) => Math.abs(k.w - (c.max.x - c.min.x)) < 100 && Math.abs(k.h - (c.max.y - c.min.y)) < 100 && Math.hypot(k.at.x - (c.min.x + c.max.x) / 2, k.at.y - (c.min.y + c.max.y) / 2) < 100)),
  };
}
