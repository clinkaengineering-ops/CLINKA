// Turning the design of the site works on and off. The building's storeys change with it: a lowest storey standing in an
// open yard is a storey like the others (not a buried basement), and rooms on the roof are one more. What the project
// had before is kept with the site, so that turning it off gives it back as it was.
import type { SiteInputs } from "./siteWorks";
import type { DesignInputs } from "./types";

/** the ground floor over the street when the plans give no better, and the rooms on a roof, mm */
const GROUND = 900, ROOF_ROOM = 3000;

/**
 * `levels`: the slabs' levels written on the sections, m, the ground floor's first (buildingFloors.ts withoutRoofRooms). The
 * storeys are then the drawing's: a count that took the rooms on the roof for a storey once gave the building one too many.
 */
export function withSite(s: DesignInputs, site: SiteInputs, roofRooms: boolean, levels?: { levels: number[]; heights: number[]; roofRooms?: number } | null): DesignInputs {
  if (s.site) return s;
  const { site: _none, ...was } = s;
  void _none;
  const mm = (v: number) => Math.round(v * 1000), first = levels?.heights.length ? mm(levels.levels[0]) : 0, drawn = first >= 100 && first <= 1500 ? levels! : null;
  const by = drawn ? first : (s.basement?.height ?? 0) - site.yard, ground = by >= 100 && by <= 1500 ? by : GROUND;
  const heights = drawn ? drawn.heights.map(mm) : Array.from({ length: s.floors }, (_, i) => s.storeyHeights?.[i] ?? s.floorHeight);
  const storeys = [...(s.basement ? [site.yard + ground] : []), ...heights, ...(roofRooms ? [drawn?.roofRooms !== undefined ? mm(drawn.roofRooms - drawn.levels[drawn.levels.length - 1]) : ROOF_ROOM] : [])];
  // (a pool the building already had is the site's from here on: one pool, in one place)
  return { ...s, floors: storeys.length, storeyHeights: storeys, basement: undefined, foundation: "raft", pool: undefined, site: { ...site, ...(site.pool ?? s.pool ? { pool: site.pool ?? s.pool } : {}), ground, ...(roofRooms ? { rooms: true } : {}), was: { floors: was.floors, storeyHeights: was.storeyHeights, basement: was.basement, foundation: was.foundation } } };
}

export function withoutSite(s: DesignInputs): DesignInputs {
  if (!s.site) return s;
  const { site, ...rest } = s;
  // the pool is on the roof with the site's works or without them (P-315)
  return { ...rest, ...(site.was ?? {}), ...(site.pool ? { pool: site.pool } : {}) };
}
