// Stirrups in zones along a beam (the owner's decision of 29-12-2026).
//
// A beam's stirrups are designed for the largest shear, at its supports (stirrups.ts). In the middle half of the span
// — from a quarter of the span to three quarters — the shear is smaller, and the stirrups there may be further apart.
// How much smaller is the engineering of this file:
//
//  · the slabs load a beam as a triangle or a trapezium, not evenly, so the shear falls slowly beside the support; and
//    a continuous beam's shear at its inner support is larger than half its load. At worst (a triangle of load on a
//    continuous span) the shear at the quarter span is 0.78 of the largest: the middle half is designed for 0.80 of it
//    (MID_SHEAR). Half of it — the evenly loaded simple beam of the textbooks — is not safe here;
//  · the earthquake and the wind shear a beam by the same force all along it: that shear is taken whole in the middle,
//    never reduced;
//  · a beam that carries a point load (another beam, a planted column, a stair's flight), a beam held by a concrete
//    wall in its span, a beam of a hall's grid, and a beam a balcony twists keep one spacing all along: the rule above
//    is for loads spread along the span.
//
// The middle stirrups are of the same diameter and legs as the end ones — one stirrup to cut and bend, two spacings to
// lay — and never less than the code's least stirrups nor further apart than its largest spacing: the same function
// that designs the end ones designs them. One type, one drawing: a type is zoned only when every beam of it may be,
// and for the largest middle shear among them.
import { shearDepth, stirrupLabel, stirrupsOfSize, parseStirrups } from "./stirrups";
import type { Beam, BeamDesign } from "./types";

/** the share of the largest shear the middle half of a span is designed for */
export const MID_SHEAR = 0.8;
/** the middle zone: from this share of the span to one less it, measured from each support */
export const END_ZONE = 0.25;

/** what the 3-D analysis found in a beam (buildingModel.ts) */
export interface BeamShearFound {
  /** the largest end shear of all combinations, kN */
  model: number;
  /** the largest end shear of the combinations with the earthquake or the wind, kN (none: the walls take them) */
  lateral?: number;
  /** something frames into it between its ends: it is more than one member of the model */
  split?: boolean;
}

/** the shear the middle half of a beam is designed for, kN; null: this beam keeps one spacing all along */
export function midShear(b: BeamDesign, lb: Beam | undefined, found: BeamShearFound | undefined, pointLoaded: boolean): number | null {
  if (!b.ok || b.twist || !lb || !found || found.split || pointLoaded) return null;
  if (lb.grid || lb.onSloped?.a === "holds" || lb.onSloped?.b === "holds" || lb.corner?.a === "holds" || lb.corner?.b === "holds") return null;
  return Math.max(MID_SHEAR * Math.max(b.vu, found.model), found.lateral ?? 0);
}

/**
 * The beams with the stirrups of their middle half (`stirrupsMid`) where a type may have them and they are fewer than
 * its end ones; no beam is changed otherwise, and none keeps a middle spacing from an earlier design.
 */
export function zoneStirrups(beams: BeamDesign[], layoutBeams: Beam[], found: Map<string, BeamShearFound>, pointLoaded: Set<string>, fcu: number): BeamDesign[] {
  const lay = new Map(layoutBeams.map((b) => [b.id, b]));
  const types = new Map<string, BeamDesign[]>();
  for (const b of beams) types.set(b.type, [...(types.get(b.type) ?? []), b]);
  const mid = new Map<string, string>(), shear = new Map<string, number>();
  for (const [type, members] of types) {
    const end = parseStirrups(members[0].stirrups);
    if (!end) continue;
    let perM = 0;
    for (const b of members) {
      const v = midShear(b, lay.get(b.id), found.get(b.id), pointLoaded.has(b.id)), dv = shearDepth(b.h);
      const set = v === null ? null : stirrupsOfSize((v * 1000) / (b.b * dv), b.b, dv, fcu, end.dia, end.legs);
      if (!set) { perM = Infinity; break; }
      perM = Math.max(perM, set.perM);
      shear.set(b.id, Math.round(v! * 100) / 100);
    }
    if (perM > 0 && perM < end.perM) mid.set(type, stirrupLabel({ ...end, perM }));
  }
  return beams.map((b) => {
    const rest: BeamDesign = { ...b };
    delete rest.stirrupsMid; delete rest.vMid;
    return mid.has(b.type) ? { ...rest, stirrupsMid: mid.get(b.type)!, vMid: shear.get(b.id)! } : rest;
  });
}

/** the stirrups a beam's middle half has, when they differ from its end ones (a label that is stale or no lighter: none) */
export function middleStirrups(b: Pick<BeamDesign, "stirrups" | "stirrupsMid">): string | null {
  const end = parseStirrups(b.stirrups), mid = b.stirrupsMid ? parseStirrups(b.stirrupsMid) : null;
  return end && mid && mid.dia === end.dia && mid.legs === end.legs && mid.perM < end.perM ? b.stirrupsMid! : null;
}

/** stirrups along a span of L metres: the two end quarters at the end spacing, the middle half at its own */
export function stirrupCount(b: Pick<BeamDesign, "stirrups" | "stirrupsMid">, L: number): number {
  const end = parseStirrups(b.stirrups)?.perM ?? 5, m = middleStirrups(b), mid = m ? parseStirrups(m)!.perM : end;
  return Math.ceil(end * L * 2 * END_ZONE) + Math.ceil(mid * L * (1 - 2 * END_ZONE)) + 1;
}

/** as the tables write them: "8Φ8/m'" all along, or "8/5Φ8/m'" — ends / middle */
export function stirrupsShown(b: Pick<BeamDesign, "stirrups" | "stirrupsMid">): string {
  const m = middleStirrups(b);
  return m ? b.stirrups.replace(/^(\d+)/, `$1/${parseStirrups(m)!.perM}`) : b.stirrups;
}
