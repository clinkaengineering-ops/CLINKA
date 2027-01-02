// What stands on the roof of an Egyptian apartment building: the stair (and
// lift) room — brick walls and a small slab over the stair core — and the
// water tanks, usually set on that room's slab. All of it reaches the columns
// around the stair core, which carry it down with the roof load.
import type { DesignInputs, Layout, Pt } from "./types";
import { LIVE_FACTOR, ROOF_ROOM } from "./codes/active";

export interface RoofRoomInputs {
  /** a stair / lift room built over the core */
  stairRoom: boolean;
  /** total water-tank capacity on the roof, m³ (0: none) */
  tanks: number;
}

export interface RoofRoomLoads {
  /** plan rectangle of the core the room covers, mm */
  min: Pt;
  max: Pt;
  /** where it came from: the stairs found on the plan, a lift shaft, or the middle of the building */
  source: "stairs" | "shaft" | "centre";
  /** ultimate loads, kN */
  room: number;
  tanks: number;
  /** what stands there all the time, unfactored: the room, the tanks and their water, kN */
  mass: number;
  /** each carrying column's extra ultimate load, kN */
  perColumn: Record<string, number>;
}

/**
 * Loads of the roof room and tanks, shared equally by the columns at the
 * corners of the core (the columns within 1.5 m of it; at least the nearest
 * four). Ultimate: 1.4 dead + 1.6 live; the water in the tanks is taken at
 * 1.6 as well (its depth is known, but tanks are filled to the top).
 */
export function roofRoomLoads(layout: Layout, inputs: DesignInputs): RoofRoomLoads | null {
  const r = inputs.roofRoom;
  if (!r || (!r.stairRoom && r.tanks <= 0) || !layout.columns.length) return null;
  // the core: the stairs, else a lift shaft, else 4 × 4 m in the middle
  let min: Pt, max: Pt, source: RoofRoomLoads["source"];
  const stairs = layout.stairs ?? [];
  const shafts = (layout.openings ?? []).filter((o) => o.kind !== "well" || o.marked); // an elevator, not a light well
  if (stairs.length) {
    min = { x: Math.min(...stairs.map((s) => s.min.x)), y: Math.min(...stairs.map((s) => s.min.y)) };
    max = { x: Math.max(...stairs.map((s) => s.max.x)), y: Math.max(...stairs.map((s) => s.max.y)) };
    source = "stairs";
    // a lift shaft right next to the stair is in the same room
    for (const o of shafts) {
      const a = { x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 }, b = { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 };
      const near = a.x < max.x + 1500 && b.x > min.x - 1500 && a.y < max.y + 1500 && b.y > min.y - 1500;
      if (near) {
        min = { x: Math.min(min.x, a.x), y: Math.min(min.y, a.y) };
        max = { x: Math.max(max.x, b.x), y: Math.max(max.y, b.y) };
      }
    }
  } else if (shafts.length) {
    const o = shafts[0];
    min = { x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 };
    max = { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 };
    source = "shaft";
  } else {
    const xs = layout.columns.map((c) => c.at.x), ys = layout.columns.map((c) => c.at.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    min = { x: cx - 2000, y: cy - 2000 };
    max = { x: cx + 2000, y: cy + 2000 };
    source = "centre";
  }
  const lx = (max.x - min.x) / 1000, ly = (max.y - min.y) / 1000;
  const area = lx * ly;
  const D = 1.4, L = Math.max(1.6, LIVE_FACTOR); // (1.7 in the Saudi loads code)
  let room = 0, mass = r.tanks > 0 ? r.tanks * (10 + ROOF_ROOM.tankSelf) : 0;
  if (r.stairRoom) {
    const walls = 2 * (lx + ly) * ROOF_ROOM.height * (inputs.wallUnitWeight * ROOF_ROOM.wallThickness + ROOF_ROOM.plaster);
    const slab = area * (ROOF_ROOM.slabThickness * 25 + ROOF_ROOM.finishes);
    mass += walls + slab;
    room = D * (walls + slab) + L * area * ROOF_ROOM.live;
  }
  const tanks = r.tanks > 0 ? L * r.tanks * 10 + D * r.tanks * ROOF_ROOM.tankSelf : 0;
  // the columns at the core
  const pad = 1500;
  let carry = layout.columns.filter((c) => c.at.x >= min.x - pad && c.at.x <= max.x + pad && c.at.y >= min.y - pad && c.at.y <= max.y + pad);
  if (carry.length < 4) {
    const cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2;
    carry = [...layout.columns].sort((a, b) => Math.hypot(a.at.x - cx, a.at.y - cy) - Math.hypot(b.at.x - cx, b.at.y - cy)).slice(0, Math.min(4, layout.columns.length));
  }
  const share = (room + tanks) / carry.length;
  const round = (v: number) => Math.round(v * 10) / 10;
  return { min, max, source, room: round(room), tanks: round(tanks), mass: round(mass), perColumn: Object.fromEntries(carry.map((c) => [c.id, round(share)])) };
}

