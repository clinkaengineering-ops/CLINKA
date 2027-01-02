// Quantities of the whole building, element by element: concrete (m³), formwork (m²), hollow blocks, and the
// steel of the bar schedule by diameter.
//
// How each is measured — said on the sheet, because a quantity is only as good as its rule:
//  · slabs by their real area × thickness (a ribbed slab: the topping and its ribs), every floor counted;
//  · beams by what hangs BELOW the slab, between the faces of their columns (a hidden beam in a ribbed slab: the solid band less the ribs it replaces);
//  · columns by their section × the storey height, through the slab (the joint is counted in the column);
//  · foundations by their plan × depth; the plain concrete by its own plan × thickness;
//  · formwork: slab soffits, the two sides and the soffit of dropped beams, the four faces of columns, the sides of
//    footings and tie beams;
//  · openings in slabs are NOT deducted, and nothing is added for waste.
// These are measured quantities of the design as it stands, for a first estimate — not a contractor's bill.
import { siteConcrete } from "./siteWorks";
import type { BarSchedule } from "./bbs";
import type { ColumnTypeLevels } from "./levels";
import type { FootingDesign, RaftDesign } from "./footings";
import { PC_THICKNESS, plainUnder } from "./footings";
import { endSupports } from "./clearSpan";
import { sectionInStorey } from "./levels";
import type { PileFoundation } from "./piles";
import type { TieBeamDesign } from "./tieBeams";
import type { BeamDesign, DesignInputs, DesignResult, Layout, SlabDesign, Wall } from "./types";
import { storeyHeights } from "./storeys";
import { columnsStanding, realFloors } from "./floorSet";
import { ribbedConcrete } from "./hourdi";
import { builtTransfers } from "./transferBeams";
import { dropQuantities } from "./punching";

export interface QuantityRow {
  key: "slabs" | "beams" | "columns" | "stairs" | "balconies" | "footings" | "raft" | "tie-beams" | "basement-walls" | "core-walls" | "site" | "plain";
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
  /** slabs counted: the floors, the roof, and the slab over a basement */
  floors: number;
  /** each floor of the building on its own: concrete of its slabs and beams (balconies with them), for all its slabs together */
  byFloor: { key: string; title: { en: string; ar: string }; times: number; slabs: number; beams: number; formwork: number }[];
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const areaOf = (s: SlabDesign) => s.area ?? (s.la / 1000) * (s.lb / 1000);
/** concrete in one square metre of a slab, m³ */
export function slabConcretePerM2(s: SlabDesign): number {
  if (s.kind !== "ribbed" || !s.rib) return s.thickness / 1000;
  return ribbedConcrete(s); // its ribs, topping and solid zones (hourdi.ts)
}
/** hollow blocks in one square metre of a ribbed slab: blocks 20 cm long in rows (one-way) or square (two-way) */
const blocksPerM2 = (s: SlabDesign) => (s.kind === "ribbed" && s.rib ? (s.rib.dir === "both" ? 1 / (s.rib.spacing / 1000) ** 2 : 1 / (s.rib.spacing / 1000) / 0.2) : 0);
/** share of a ribbed panel that carries blocks (the rest is solid next to the beams) */
const BLOCK_SHARE = 0.85;

/** `inColumns`: how much of a beam's length is in the columns at its ends, mm — their concrete already (DL-21) */
function floor(slabs: SlabDesign[], beams: BeamDesign[], inColumns: (id: string) => number) {
  let slabC = 0, slabF = 0, beamC = 0, beamF = 0, blocks = 0;
  const avgT = slabs.length ? slabs.reduce((s, x) => s + x.thickness, 0) / slabs.length : 0;
  const ribbed = slabs.find((s) => s.kind === "ribbed");
  for (const s of slabs) {
    const a = areaOf(s);
    slabC += a * slabConcretePerM2(s);
    slabF += a;
    blocks += a * blocksPerM2(s) * (s.rib?.solidShare !== undefined ? 1 - s.rib.solidShare : BLOCK_SHARE);
  }
  // no blocks in the beams' own width
  if (ribbed?.rib?.solidShare !== undefined && slabF > 0) blocks *= Math.max(0, 1 - beams.reduce((s, b) => s + (b.fill ? (b.b / 1000) * (b.length / 1000) * (b.hidden ? 1 : 0.5) : 0), 0) / slabF);
  for (const b of beams) {
    const L = Math.max(0, b.length - inColumns(b.id)) / 1000, w = b.b / 1000;
    if (b.hidden) {
      // a solid band in the slab's depth: what it adds over the ribbed slab it replaces (nothing in a solid slab)
      if (ribbed) beamC += w * L * Math.max(0, b.h / 1000 - slabConcretePerM2(ribbed));
      continue;
    }
    const below = Math.max(0, b.h - (b.bare ? 0 : avgT)) / 1000;
    beamC += w * below * L;
    if (ribbed && b.fill) beamC += w * L * Math.max(0, ribbed.thickness / 1000 - slabConcretePerM2(ribbed)); // its top is solid in a hollow floor
    beamF += (2 * below + w) * L;
  }
  return { slabC, slabF, beamC, beamF, blocks };
}

export function buildingQuantities(
  layout: Layout, design: DesignResult, inputs: DesignInputs,
  parts: { levels: ColumnTypeLevels[]; footings: FootingDesign[]; raft: RaftDesign | null; ties: TieBeamDesign[]; piles?: PileFoundation | null; walls?: Wall[] },
  bbs?: BarSchedule,
): BuildingQuantities {
  const n = Math.max(1, inputs.floors);
  const sum = { slabC: 0, slabF: 0, beamC: 0, beamF: 0, blocks: 0 };
  let balC = 0, balF = 0;
  // every floor of the building with its own plan (floorSet.ts): slabs, beams, the beams off the grid, the balconies
  const byFloor: BuildingQuantities["byFloor"] = [], colType = new Map(design.columns.map((c) => [c.id, c.type]));
  for (const fl of realFloors(layout, design, inputs, parts.levels)) {
    const times = fl.slabs.length, d = fl.design;
    // (the columns under each of its slabs, by their section in that storey)
    const within = new Map(fl.layout.beams.map((b) => [b.id, fl.slabs.reduce((s, at) => s + endSupports(fl.layout, (id) => sectionInStorey(parts.levels, colType.get(id) ?? "", Math.max(1, at)), b, parts.walls ?? []).reduce((q, e) => q + (e?.into ?? 0), 0), 0) / times]));
    const f = floor(d.slabs, d.beams, (id) => within.get(id) ?? 0);
    const drops = dropQuantities(d.punching); // the drop panels under a flat slab
    f.slabC += drops.concrete; f.slabF += drops.sides;
    for (const sb of d.slopedBeams ?? []) {
      const below = Math.max(0, sb.h - d.slabThickness) / 1000, L = sb.length / 1000, w = sb.b0 / 1000;
      f.beamC += w * below * L;
      f.beamF += (2 * below + w) * L;
    }
    // a transfer beam is in one slab of the building only
    if (fl.kind !== "roof") for (const t of builtTransfers(design)) if (fl.slabs.includes(t.below)) {
      const below = Math.max(0, t.h - d.slabThickness) / 1000, L = t.span / 1000, w = t.b0 / 1000;
      f.beamC += (w * below * L) / times;
      f.beamF += ((2 * below + w) * L) / times;
    }
    let bc = 0, bf = 0;
    for (const c of d.cantilevers ?? []) { const a = (c.projection / 1000) * (c.length / 1000); bc += a * (c.t / 1000); bf += a; }
    balC += bc * times; balF += bf * times;
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += f[k] * times;
    byFloor.push({ key: fl.key, title: fl.title, times, slabs: r1((f.slabC + bc) * times), beams: r1(f.beamC * times), formwork: r1((f.slabF + f.beamF + bf) * times) });
  }

  // columns: each type's section in each storey × the storey's height, for the columns that stand there
  const hs = storeyHeights(inputs), standing = columnsStanding(layout, design, inputs);
  const typeOf = new Map(design.columns.map((c) => [c.id, c.type]));
  let colC = 0, colF = 0;
  const colsOf = (type: string, ids: Set<string>, b: number, t: number, H: number) => {
    const count = [...ids].filter((id) => typeOf.get(id) === type).length;
    colC += count * (b / 1000) * (t / 1000) * H;
    colF += count * 2 * ((b + t) / 1000) * H;
  };
  for (const t of parts.levels) {
    for (const l of t.levels) for (let s = l.fromFloor; s <= l.toFloor; s++) colsOf(t.type, standing[s - 1] ?? standing[0], l.b, l.t, (hs[s - 1] ?? inputs.floorHeight) / 1000);
    // the basement storey: the lowest storey's sections
    if (inputs.basement && t.levels[0]) colsOf(t.type, standing[0], t.levels[0].b, t.levels[0].t, inputs.basement.height / 1000);
  }
  // the basement's retaining walls, all round
  let wallC = 0, wallF = 0;
  if (design.basement) { const w = design.basement.wall; wallC = w.perimeter * (w.H / 1000) * (w.t / 1000); wallF = 2 * w.perimeter * (w.H / 1000); }

  // the concrete walls round the lifts and stairs, from the foundation to the roof
  let coreC = 0, coreF = 0;
  { const H = (hs.reduce((s, v) => s + v, 0) + (inputs.basement?.height ?? 0)) / 1000; for (const w of design.lateral?.walls ?? []) { coreC += (w.length / 1000) * (w.thickness / 1000) * H; coreF += 2 * (w.length / 1000) * H; } }

  // stairs: the waist on its slope and the steps, one stair a storey
  let stairC = 0, stairF = 0;
  for (const { s, n: times } of [...(design.stairs ?? []).map((q) => ({ s: q, n: n - (inputs.site?.rooms ? 1 : 0) })), ...(design.floorStairs ?? []).map((q) => ({ s: q.design, n: q.count }))]) {
    const run = s.span / 1000, w = s.width / 1000, slope = Math.hypot(1, s.riser / s.going);
    stairC += (run * slope * (s.t / 1000) + (s.risers * (s.going / 1000) * (s.riser / 1000)) / 2) * w * times;
    stairF += run * slope * w * times;
  }
  // foundations
  let footC = 0, footF = 0, pc = 0, raftC = 0;
  if (parts.raft) {
    raftC = parts.raft.area * (parts.raft.h / 1000);
    pc += (parts.raft.pcArea ?? parts.raft.area) * (PC_THICKNESS / 1000); // to its own outline, as the foundation plan draws it
  } else
    for (const f of parts.footings) {
      const L = f.L / 1000, B = f.B / 1000, under = plainUnder(!!parts.piles), p = under.out / 1000;
      footC += L * B * (f.h / 1000);
      footF += 2 * (L + B) * (f.h / 1000);
      pc += (L + 2 * p) * (B + 2 * p) * (under.t / 1000);
    }
  let tieC = 0, tieF = 0;
  for (const t of parts.ties) {
    const L = t.length / 1000;
    tieC += (t.b / 1000) * (t.h / 1000) * L;
    tieF += 2 * (t.h / 1000) * L;
  }

  const rows: QuantityRow[] = ([
    ["slabs", sum.slabC, sum.slabF], ["beams", sum.beamC, sum.beamF], ["columns", colC, colF], ["stairs", stairC, stairF],
    ["balconies", balC, balF], ["footings", footC, footF], ["raft", raftC, 0], ["tie-beams", tieC, tieF], ["basement-walls", wallC, wallF], ["core-walls", coreC, coreF], ["site", ...siteConcrete(design.site)], ["plain", pc, 0],
  ] as [QuantityRow["key"], number, number][]).filter(([, c]) => c > 0).map(([key, c, f]) => ({ key, concrete: r1(c), formwork: r1(f) }));
  const rc = r1(rows.filter((r) => r.key !== "plain").reduce((s, r) => s + r.concrete, 0));
  const steel = bbs ? { byDiameter: bbs.byDiameter, totalKg: Math.round(bbs.totalKg), perM3: rc > 0 ? Math.round(bbs.totalKg / rc) : 0 } : null;
  return { rows, rc, pc: r1(pc), formwork: r1(rows.reduce((s, r) => s + r.formwork, 0)), blocks: Math.round(sum.blocks), steel, floors: byFloor.reduce((s, f) => s + f.times, 0) || n, byFloor };
}
