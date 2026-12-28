// Turning the design of the site works on and off. The building's storeys change with it: a lowest storey standing in an
// open yard is a storey like the others (not a buried basement), and rooms on the roof are one more. What the project
// had before is kept with the site, so that turning it off gives it back as it was.
import type { SiteInputs } from "./siteWorks";
import type { DesignInputs } from "./types";

/** the ground floor over the street when the plans give no better, and the rooms on a roof, mm */
const GROUND = 900, ROOF_ROOM = 3000;

export function withSite(s: DesignInputs, site: SiteInputs, roofRooms: boolean): DesignInputs {
  if (s.site) return s;
  const { site: _none, ...was } = s;
  void _none;
  const by = (s.basement?.height ?? 0) - site.yard, ground = by >= 100 && by <= 1500 ? by : GROUND;
  const heights = Array.from({ length: s.floors }, (_, i) => s.storeyHeights?.[i] ?? s.floorHeight);
  const storeys = [...(s.basement ? [site.yard + ground] : []), ...heights, ...(roofRooms ? [ROOF_ROOM] : [])];
  return { ...s, floors: storeys.length, storeyHeights: storeys, basement: undefined, foundation: "raft", site: { ...site, ground, ...(roofRooms ? { rooms: true } : {}), was: { floors: was.floors, storeyHeights: was.storeyHeights, basement: was.basement, foundation: was.foundation } } };
}

export function withoutSite(s: DesignInputs): DesignInputs {
  if (!s.site) return s;
  const { site, ...rest } = s;
  return { ...rest, ...(site.was ?? {}) };
}
