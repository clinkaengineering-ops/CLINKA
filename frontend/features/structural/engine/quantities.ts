// Quantities of the whole building, element by element: concrete (m³), formwork (m²), hollow blocks, and the
// steel of the bar schedule by diameter.
//
// How each is measured — said on the sheet, because a quantity is only as good as its rule:
//  · slabs by their real area × thickness (a ribbed slab: the topping and its ribs), every floor counted;
//  · beams by what hangs BELOW the slab (a hidden beam in a ribbed slab: the solid band less the ribs it replaces);
//  · columns by their section × the storey height, through the slab (the joint is counted in the column);
//  · foundations by their plan × depth; the plain concrete by its own plan × thickness;
//  · formwork: slab soffits, the two sides and the soffit of dropped beams, the four faces of columns, the sides of
//    footings and tie beams;
//  · openings in slabs are NOT deducted, and nothing is added for waste.
// These are measured quantities of the design as it stands, for a first estimate — not a contractor's bill.
import type { BarSchedule } from "./bbs";
import type { ColumnTypeLevels } from "./levels";
import type { FootingDesign, RaftDesign } from "./footings";
import { PC_PROJECTION, PC_THICKNESS } from "./footings";
import type { TieBeamDesign } from "./tieBeams";
import type { BeamDesign, DesignInputs, DesignResult, Layout, SlabDesign } from "./types";
import { storeyHeights } from "./storeys";

export interface QuantityRow {
  key: "slabs" | "beams" | "columns" | "stairs" | "balconies" | "footings" | "raft" | "tie-beams" | "plain";
  concrete: number; // m³
  formwork: number; // m²
}
export interface BuildingQuantities {
  rows: QuantityRow[];
  /** reinforced and plain concrete, m³; formwork, m² */
  rc: number;
  pc: number;
  formwork: number;
  /** hollow blocks of the ribbed slabs, pieces (0 with none) */
  blocks: number;
  /** steel of the bar schedule: kg by diameter, the total, and kg per m³ of reinforced concrete */
  steel: { byDiameter: { dia: number; kg: number }[]; totalKg: number; perM3: number } | null;
  /** floor slabs counted */
  floors: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const areaOf = (s: SlabDesign) => s.area ?? (s.la / 1000) * (s.lb / 1000);
/** concrete in one square metre of a slab, m³ */
export function slabConcretePerM2(s: SlabDesign): number {
  if (s.kind !== "ribbed" || !s.rib) return s.thickness / 1000;
  const topping = Math.max(0, s.thickness - s.rib.blockH) / 1000, hb = s.rib.blockH / 1000;
  const share = s.rib.width / s.rib.spacing; // the ribs' share of the width
  // ribs both ways: all but the blocks' own squares
  return topping + hb * (s.rib.dir === "both" ? 1 - (1 - share) ** 2 : share);
}
/** hollow blocks in one square metre of a ribbed slab: blocks 20 cm long in rows (one-way) or square (two-way) */
const blocksPerM2 = (s: SlabDesign) => (s.kind === "ribbed" && s.rib ? (s.rib.dir === "both" ? 1 / (s.rib.spacing / 1000) ** 2 : 1 / (s.rib.spacing / 1000) / 0.2) : 0);
/** share of a ribbed panel that carries blocks (the rest is solid next to the beams) */
const BLOCK_SHARE = 0.85;

function floor(slabs: SlabDesign[], beams: BeamDesign[]) {
  let slabC = 0, slabF = 0, beamC = 0, beamF = 0, blocks = 0;
  const avgT = slabs.length ? slabs.reduce((s, x) => s + x.thickness, 0) / slabs.length : 0;
  const ribbed = slabs.find((s) => s.kind === "ribbed");
  for (const s of slabs) {
    const a = areaOf(s);
    slabC += a * slabConcretePerM2(s);
    slabF += a;
    blocks += a * blocksPerM2(s) * BLOCK_SHARE;
  }
  for (const b of beams) {
    const L = b.length / 1000, w = b.b / 1000;
    if (b.hidden) {
      // a solid band in the slab's depth: what it adds over the ribbed slab it replaces (nothing in a solid slab)
      if (ribbed) beamC += w * L * Math.max(0, b.h / 1000 - slabConcretePerM2(ribbed));
      continue;
    }
    const below = Math.max(0, b.h - avgT) / 1000;
    beamC += w * below * L;
    beamF += (2 * below + w) * L;
  }
  return { slabC, slabF, beamC, beamF, blocks };
}

export function buildingQuantities(
  layout: Layout, design: DesignResult, inputs: DesignInputs,
  parts: { levels: ColumnTypeLevels[]; footings: FootingDesign[]; raft: RaftDesign | null; ties: TieBeamDesign[] },
  bbs?: BarSchedule,
): BuildingQuantities {
  const n = Math.max(1, inputs.floors);
  // which plan each floor slab has: the roof, the floors that differ, and the design floor for the rest
  const others = design.otherFloors ?? [];
  const nOther = others.reduce((s, o) => s + o.count, 0), nRoof = design.roof ? 1 : 0;
  const nTypical = Math.max(0, n - nOther - nRoof);
  const sum = { slabC: 0, slabF: 0, beamC: 0, beamF: 0, blocks: 0 };
  const addFloor = (slabs: SlabDesign[], beams: BeamDesign[], times: number) => {
    if (times <= 0) return;
    const f = floor(slabs, beams);
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += f[k] * times;
  };
  addFloor(design.slabs, design.beams, nTypical);
  if (design.roof) addFloor(design.roof.slabs, design.roof.beams, 1);
  for (const o of others) addFloor(o.slabs, o.beams, o.count);
  // beams off the grid, every floor
  const offGrid = (list: NonNullable<DesignResult["slopedBeams"]>, slab: number, times: number) => {
    for (const sb of list) {
      const below = Math.max(0, sb.h - slab) / 1000, L = sb.length / 1000, w = sb.b0 / 1000;
      sum.beamC += w * below * L * times;
      sum.beamF += (2 * below + w) * L * times;
    }
  };
  // a different floor has its own sloped walls and its own beams under them
  offGrid(design.slopedBeams ?? [], design.slabThickness, Math.max(0, n - nOther));
  for (const o of others) offGrid(o.slopedBeams ?? [], o.slabThickness, o.count);

  // columns: each type's section at each group of floors × the storeys' heights
  const hs = storeyHeights(inputs);
  let colC = 0, colF = 0;
  for (const t of parts.levels) for (const l of t.levels) {
    const H = hs.slice(l.fromFloor - 1, l.toFloor).reduce((s, h) => s + h, 0) / 1000;
    colC += t.count * (l.b / 1000) * (l.t / 1000) * H;
    colF += t.count * 2 * ((l.b + l.t) / 1000) * H;
  }

  // stairs: the waist on its slope and the steps, one stair a storey
  let stairC = 0, stairF = 0;
  for (const s of design.stairs ?? []) {
    const run = s.span / 1000, w = s.width / 1000, slope = Math.hypot(1, s.riser / s.going);
    stairC += (run * slope * (s.t / 1000) + (s.risers * (s.going / 1000) * (s.riser / 1000)) / 2) * w * n;
    stairF += run * slope * w * n;
  }
  // balconies
  let balC = 0, balF = 0;
  for (const c of design.cantilevers ?? []) {
    const a = (c.projection / 1000) * (c.length / 1000);
    balC += a * (c.t / 1000) * n;
    balF += a * n;
  }

  // foundations
  let footC = 0, footF = 0, pc = 0, raftC = 0;
  if (parts.raft) {
    raftC = parts.raft.area * (parts.raft.h / 1000);
    pc += parts.raft.area * (PC_THICKNESS / 1000);
  } else
    for (const f of parts.footings) {
      const L = f.L / 1000, B = f.B / 1000, p = PC_PROJECTION / 1000;
      footC += L * B * (f.h / 1000);
      footF += 2 * (L + B) * (f.h / 1000);
      pc += (L + 2 * p) * (B + 2 * p) * (PC_THICKNESS / 1000);
    }
  let tieC = 0, tieF = 0;
  for (const t of parts.ties) {
    const L = t.length / 1000;
    tieC += (t.b / 1000) * (t.h / 1000) * L;
    tieF += 2 * (t.h / 1000) * L;
  }

  const rows: QuantityRow[] = ([
    ["slabs", sum.slabC, sum.slabF], ["beams", sum.beamC, sum.beamF], ["columns", colC, colF], ["stairs", stairC, stairF],
    ["balconies", balC, balF], ["footings", footC, footF], ["raft", raftC, 0], ["tie-beams", tieC, tieF], ["plain", pc, 0],
  ] as [QuantityRow["key"], number, number][]).filter(([, c]) => c > 0).map(([key, c, f]) => ({ key, concrete: r1(c), formwork: r1(f) }));
  const rc = r1(rows.filter((r) => r.key !== "plain").reduce((s, r) => s + r.concrete, 0));
  const steel = bbs ? { byDiameter: bbs.byDiameter, totalKg: Math.round(bbs.totalKg), perM3: rc > 0 ? Math.round(bbs.totalKg / rc) : 0 } : null;
  void layout;
  return { rows, rc, pc: r1(pc), formwork: r1(rows.reduce((s, r) => s + r.formwork, 0)), blocks: Math.round(sum.blocks), steel, floors: n };
}
