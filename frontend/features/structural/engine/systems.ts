// Structural systems other than solid slabs on dropped beams, preliminary
// design to ECP 203:
//  - hourdi (هوردي): hollow-block ribbed slab, ribs 10 cm @ 50 cm, 5 cm
//    topping, hidden wide beams in the slab depth and dropped beams on the
//    façades; wet rooms get a solid slab lowered 10 cm — the way Egyptian
//    offices build it (see the Al-Mir tower drawings).
//  - flat slab: no interior beams, edge beams on the outline, column and
//    middle strips, punching shear at every column with drop panels if needed.
import { besideEntrance } from "./entrances";
import { carriedWall } from "./beamWall";
import type { Beam, BarSet, BeamDesign, DesignInputs, DesignResult, FloorQuantities, Layout, SlabDesign, SlabPanel } from "./types";
import { analyzeGravityFrames } from "./frameAnalysis";
import { FrameError } from "./frame2d";
import { afterWallsLimit, beamDeflection } from "./deflection";
import {
  type FloorOptions,
  designBeams,
  designByFrames,
  designColumns,
  designGravity,
  designSlab,
  flexureSteel,
  partitionLoad,
  STEEL_DENSITY,
  floorQuantities,
  slabBars,
  standardizeBeams,
  standardizeColumns,
} from "./design";
import { CONCRETE_UNIT, LIVE_FACTOR, SPAN_DEPTH, family, factoredSum, gravityUltimate, ribShearQcu, slabMinSteel } from "./codes/active";
import { PRACTICE_MIN_COLUMN_LENGTH, PRACTICE_MIN_RIB_BAR } from "./codes/assumptions";
import { RIB_SPACING, RIB_W, SOLID_FROM_AXIS, TOPPING, hollowWeight, ribbedConcrete, ribbedWeight, ribDir, ribEnds, ribGoesOn, solidShare, type RibHead, type Runs, type Side } from "./hourdi";
import { balconyRib, designCantilever, panelsBehind } from "./cantilevers";
import { moreOf, ribChecks, ribGridOf, ribNeeds, solveRibs } from "./grillage";
import { dropQuantities, dropWeight, floorPunching, frameShares, type PunchingCheck } from "./punching";

const area = (d: number) => (Math.PI * d * d) / 4;
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

/** Is this beam on the building outline (slab on one side only)? */
export function isPerimeterBeam(layout: Layout, bm: Beam): boolean {
  const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j];
  for (let k = bm.from; k < bm.to; k++) {
    const a = bm.axis === "X" ? cellIn(k, bm.line - 1) : cellIn(bm.line - 1, k);
    const b = bm.axis === "X" ? cellIn(k, bm.line) : cellIn(bm.line, k);
    if (a !== b) return true;
  }
  return false;
}

const spans = (p: SlabPanel) => {
  const wx = p.max.x - p.min.x, wy = p.max.y - p.min.y;
  return { wx, wy, la: Math.min(wx, wy), lb: Math.max(wx, wy), shortIsX: wx <= wy };
};
const div = (a: boolean, b: boolean) => (a && b ? 12 : a || b ? 10 : 8);

// ---------------------------------------------------------------- hourdi

/**
 * Two bars per rib: one straight, one bent up over the supports. Never below
 * Φ12 (practice: an Egyptian office 1Φ16 + 1Φ16, a Saudi office 2Φ12–2Φ16 per
 * rib; Φ10 was enough by calculation on short ribs but no office uses it).
 */
function ribBars(as: number): BarSet | null {
  for (const dia of [PRACTICE_MIN_RIB_BAR, 14, 16, 18, 20]) {
    if (2 * area(dia) >= as) return { count: 2, dia, label: `1Φ${dia} straight + 1Φ${dia} bent /rib`, area: 2 * area(dia) };
  }
  return null;
}

/**
 * Top bars of a rib over a continuous support: the bent bar (`bentDia`) is
 * already on top there; extra straight bars make up the rest (at least one,
 * so the rib top is never a single bar). `area` is the total top area.
 */
export function ribTopBars(as: number, bentDia: number): BarSet {
  const bent = area(bentDia);
  for (const dia of [10, 12, 14, 16, 18, 20])
    for (const n of [1, 2]) if (bent + n * area(dia) >= as) return { count: n, dia, label: `+${n}Φ${dia} top /rib`, area: bent + n * area(dia) };
  return { count: 2, dia: 20, label: "+2Φ20 top /rib", area: bent + 2 * area(20) };
}

/** how far from the beam's axis the blocks stop at each side of a panel, mm */
type Zones = Record<Side, number>;
const LEAST: Zones = { left: SOLID_FROM_AXIS, right: SOLID_FROM_AXIS, bottom: SOLID_FROM_AXIS, top: SOLID_FROM_AXIS };
const SIDES = Object.keys(LEAST) as Side[];

/** how much of a rib's strength its floor's analysis may use here: the beams and the columns can still grow after it (the 3-D check, the types), and the ribs' forces move with them */
const RIB_USE = 0.9;

export function designHourdi(layout: Layout, inputs: DesignInputs, floors: FloorOptions = {}): DesignResult {
  const warnings: string[] = [];
  const dry = layout.slabs.filter((p) => !p.wet);
  // where a rib really goes on: into ribs running the same way or a solid slab, not into ribs across it or a lowered slab
  const around = floors.around ?? layout.slabs;
  const runs: Runs = (q) => (q.wet ? "none" : floors.around && q.system !== "hourdi" ? "all" : ribDir(q));
  const ends = (p: SlabPanel, dir: "X" | "Y"): [boolean, boolean] => [ribGoesOn(p, dir, 0, around.filter((q) => q.id !== p.id), runs), ribGoesOn(p, dir, 1, around.filter((q) => q.id !== p.id), runs)];
  // block height from the longest rib span: t ≥ L/20 simply supported, L/25 continuous
  // 25 cm (20 cm block + 5 cm topping) is the usual minimum in Egypt
  const need = Math.max(
    250,
    ...dry.map((p) => {
      const s = spans(p);
      const oneWay = s.lb / s.la > 1.5;
      const L = oneWay ? s.la : s.la; // ribs carry the short span
      const [c1, c2] = ends(p, s.shortIsX ? "X" : "Y");
      // ACI 318 / SBC 304 Table 9.3.1.1: one-way joists are beams — L/16 simple,
      // L/18.5 one end continuous, L/21 both, times (0.4 + fy/700) for fy ≠ 420
      // (the Saudi office's 30–35 cm hourdi). Egyptian practice: L/20, L/25.
      if (family === "ACI") {
        const k = c1 && c2 ? SPAN_DEPTH.bothEnds : c1 || c2 ? SPAN_DEPTH.oneEnd : SPAN_DEPTH.simple;
        return (L / k) * (0.4 + inputs.fy / 700);
      }
      return L / (c1 || c2 ? 25 : 20);
    }),
  );
  let blockH = inputs.blockHeight ?? [150, 200, 250, 300].find((b) => b + TOPPING >= need) ?? 300;
  if (blockH + TOPPING < need) warnings.push("thick-slab");

  // brick walls standing inside a panel (not on its beams): their weight over the panel
  const partitionOf = (p: SlabPanel) => (p.wallLoad ? p.wallLoad / (((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000)) : 0);
  // The balconies behind which this panel stands: their moment comes back in its ribs. Ribs that run along the façade
  // cannot take it: ribs are added across, one every 50 cm along the balcony, from its beam to the next one.
  const balconies = (p: SlabPanel, tt: number) => {
    const sides: Partial<Record<Side, number>> = {}, at: number[] = [];
    for (const c of layout.cantilevers ?? []) for (const b of panelsBehind(c, [p])) {
      const across = b.side === "left" || b.side === "right" ? "X" : "Y", span = across === "X" ? p.max.x - p.min.x : p.max.y - p.min.y;
      const rib = balconyRib(designCantilever(c, tt, inputs).mu, tt, span, inputs);
      sides[b.side] = Math.max(sides[b.side] ?? 0, rib?.solid ?? SOLID_FROM_AXIS);
      const dir = ribDir(p);
      if (dir !== "both" && dir !== across) {
        const n = Math.max(1, Math.ceil((b.hi - b.lo) / RIB_SPACING));
        for (let k = 0; k <= n; k++) at.push(Math.round(b.lo + ((b.hi - b.lo) * k) / n));
      }
    }
    return { sides, at: [...new Set(at)].sort((a, b) => a - b) };
  };
  // cross ribs of a one-way hourdi (ECP 203-2025 §6-2-2-2): one at mid-span for a span
  // over 5 m (live ≤ 3 kN/m²) or from 4 to 7 m (heavier live load), three beyond 7 m;
  // same section and bottom steel as the main rib, top steel half of it
  const crossOf = (p: SlabPanel) => { const la = spans(p).la; return ribDir(p) === "both" ? 0 : la > 7000 ? 3 : inputs.liveLoad <= 3 ? (la > 5000 ? 1 : 0) : la >= 4000 ? 1 : 0; };
  /** the panel's solid share and its own weight per m², with its blocks stopping as far from each beam's axis as `zones` says (mm) */
  const weightOf = (p: SlabPanel, bh: number, zones: Zones = LEAST, heads?: RibHead[]) => {
    const both = ribDir(p) === "both", back = balconies(p, bh + TOPPING), la = spans(p).la;
    let share = solidShare(p, SOLID_FROM_AXIS, { left: Math.max(zones.left, back.sides.left ?? 0), right: Math.max(zones.right, back.sides.right ?? 0), bottom: Math.max(zones.bottom, back.sides.bottom ?? 0), top: Math.max(zones.top, back.sides.top ?? 0) }, heads);
    // the cross ribs are solid 20 cm wide, those behind a balcony 10 cm
    share = Math.min(1, share + (1 - share) * Math.min(1, (crossOf(p) * 200 + back.at.length * RIB_W) / la));
    return { share, self: (1 - share) * hollowWeight(bh, both) + (share * CONCRETE_UNIT * (bh + TOPPING)) / 1000 };
  };

  // Deflection of the ribs (T-sections, cracked, long term): the span/depth
  // ratios above hold only where no brittle partition rests on the slab
  // (ACI 318 9.3.1.1). Under brick walls the part after the walls are built
  // must stay within L/480 (ACI 318 Table 24.2.2) — the reason the Saudi
  // office builds 30–35 cm hourdi. A rib that fails takes the next block.
  const ribFails = (bh: number) =>
    layout.slabs.filter((p) => {
      if (p.wet) return false;
      const s = spans(p);
      const tt = bh + TOPPING, dd = tt - 30;
      const r = s.lb / s.la, twoWay = r <= 1.5, alpha = twoWay ? r ** 4 / (1 + r ** 4) : 1;
      const [a1, a2] = ends(p, s.shortIsX ? "X" : "Y");
      const sp = RIB_SPACING / 1000, own = weightOf(p, bh).self;
      const wd = alpha * (own + inputs.floorCover + partitionOf(p)) * sp, wl = alpha * inputs.liveLoad * sp;
      const L = s.la / 1000;
      const mu = (gravityUltimate(own + inputs.floorCover + partitionOf(p), inputs.liveLoad) * alpha * sp * L * L) / div(a1, a2);
      const as = flexureSteel(mu, RIB_SPACING, dd, inputs.fcu, inputs.fy);
      if (as === null) return true;
      const mEnd = ((wd + wl) * L * L) / 10;
      const df = beamDeflection({ b: RIB_W, h: tt, d: dd, as: Math.max(as, slabMinSteel(inputs.fy, RIB_W, dd, undefined, inputs.fcu)), L: s.la, wd, wl, m1: a1 ? mEnd : 0, m2: a2 ? mEnd : 0, fcu: inputs.fcu, flange: { bf: RIB_SPACING, hf: TOPPING } });
      return !df.ok || (partitionOf(p) > 0 && df.afterWalls > s.la / afterWallsLimit());
    });
  if (!inputs.blockHeight) {
    while (ribFails(blockH).length && blockH < 300) blockH += 50;
    const still = ribFails(blockH);
    if (still.length) warnings.push(`rib-deflection:${still.map((p) => p.id).join(",")}`);
  }
  const t = blockH + TOPPING;

  const d = t - 30;
  const qcu = ribShearQcu(inputs.fcu, d); // ribs: 10 % more than beams

  // the solid zone the shear or the hogging moment asks for weighs more itself: designed again with it
  // (`needs`: what the floor's own analysis asks of a panel's ribs, found below)
  const needs = new Map(Object.entries(inputs.ribNeeds ?? {}));
  const slabsNow = (): SlabDesign[] => layout.slabs.map((p) => {
    let one = panel(p, LEAST);
    for (let k = 0; k < 4 && one.rib?.zones; k++) {
      const was = one.rib.zones, again = panel(p, was), settled = SIDES.every((q) => again.rib!.zones![q] === was[q]);
      one = again;
      if (settled) break;
    }
    return one;
  });

  function panel(p: SlabPanel, given: Zones): SlabDesign {
    const s = spans(p);
    if (p.wet) {
      // bathrooms and kitchens: solid slab, lowered 10 cm for the floor drains
      const tw = Math.max(120, up(s.la / 35, 10));
      const sd = designSlab(p, tw, { ...inputs, floorCover: inputs.floorCover + 1 });
      return { ...sd, kind: "solid", notes: [...sd.notes, "wet-lowered"] };
    }
    const r = s.lb / s.la;
    const twoWay = r <= 1.5;
    const heads = needs.get(p.id)?.heads, { share, self } = weightOf(p, blockH, given, heads);
    const wuP = gravityUltimate(self + inputs.floorCover + partitionOf(p), inputs.liveLoad);
    const wRib = (wuP * RIB_SPACING) / 1000; // kN/m per rib
    // the span's moment by where the ribs really go on; the top steel over every beam with a slab behind it
    const along = s.shortIsX ? "X" : "Y", other = s.shortIsX ? "Y" : "X";
    const slabAt = (dir: "X" | "Y") => (dir === "X" ? p.cont.left || p.cont.right : p.cont.bottom || p.cont.top);
    const [g1, g2] = ends(p, along), overBeam = slabAt(along), overLong = twoWay && slabAt(other);
    const alpha = twoWay ? r ** 4 / (1 + r ** 4) : 1;
    const La = s.la / 1000, Lb = s.lb / 1000;
    const mShort = (alpha * wRib * La * La) / div(g1, g2);
    const mLong = twoWay ? ((1 - alpha) * wRib * Lb * Lb) / div(...ends(p, other)) : 0;
    const asked = needs.get(p.id), notes: string[] = [];
    let ok = true;
    const steel = (m: number) => {
      const as = flexureSteel(m, RIB_SPACING, d, inputs.fcu, inputs.fy); // T-section: 50 cm flange
      const bars = as === null ? null : ribBars(Math.max(as, slabMinSteel(inputs.fy, RIB_W, d, undefined, inputs.fcu)));
      if (!bars) {
        ok = false;
        notes.push("rib-too-weak");
        return ribBars(2 * area(20))!;
      }
      return bars;
    };
    // ribs both ways take the same bars, written once on the sheet: the worse of the two directions
    const short = steel(Math.max(mShort, mLong, asked?.pos ?? 0));
    const long = twoWay ? short : { count: 1, dia: 10, label: "1Φ10 distribution /rib", area: area(10) };
    // shear in the rib web
    const v = (alpha * wRib * La) / 2 * (overBeam ? 1.15 : 1);
    // where the 10 cm web cannot take the shear, the blocks stop further from the
    // beam: a solid zone out to where the shear drops to the web's capacity
    // — at the two sides those ribs end on; the ribs the other way have their own shear and their own two sides (P-306)
    const zones: Zones = { ...LEAST }, widen = (dir: "X" | "Y", to: number) => { for (const k of ribEnds(dir)) zones[k] = Math.max(zones[k], to); };
    const vc = (qcu * RIB_W * d) / 1000; // kN
    const vLong = twoWay ? (((1 - alpha) * wRib * Lb) / 2) * (overLong ? 1.15 : 1) : 0;
    if (v > vc) widen(along, Math.ceil(((v - vc) / Math.max(1e-6, alpha * wRib)) * 10) * 100);
    if (vLong > vc) widen(other, Math.ceil(((vLong - vc) / Math.max(1e-6, (1 - alpha) * wRib)) * 10) * 100);
    if (asked) for (const k of twoWay ? SIDES : ribEnds(along)) { const to = asked.sides ? asked.sides[k] ?? 0 : asked.strip; if (to > zones[k]) zones[k] = up(to, 50); }
    if (SIDES.some((k) => zones[k] > SOLID_FROM_AXIS)) notes.push("rib-shear-solid-strip");
    // Negative moment over the (hidden) beams: top steel in the rib, compression
    // in the 10 cm web — or a solid strip at the support when the web is too
    // small. The bent bar gives one bar on top; what is missing are extra top
    // bars (a Saudi office benchmark put 2Φ12 on top of every rib; the bent bar
    // alone was ~30 % short on a 4 m continuous rib).
    let top: BarSet | undefined;
    if (overBeam || overLong) {
      const negShort = overBeam ? (alpha * wRib * La * La) / 10 : 0, negLong = overLong ? ((1 - alpha) * wRib * Lb * Lb) / 10 : 0;
      const mNeg = Math.max(negShort, negLong, asked?.neg ?? 0), tooMuch = (m: number) => flexureSteel(m, RIB_W, d, inputs.fcu, inputs.fy) === null;
      let asTop = flexureSteel(mNeg, RIB_W, d, inputs.fcu, inputs.fy);
      if (asTop === null) {
        // the hogging moment needs the full width in compression: solid out to
        // about 0.15 L, where it falls to a third of its value
        notes.push("solid-strip-at-supports");
        asTop = flexureSteel(mNeg, RIB_SPACING, d, inputs.fcu, inputs.fy) ?? 2 * area(16);
        // (each way by its own ribs; what the floor's analysis found is not said to be of the one or of the other)
        const either = tooMuch(asked?.neg ?? 0);
        if (either || tooMuch(negShort)) widen(along, Math.ceil((0.15 * s.la) / 100) * 100);
        if (twoWay && (either || tooMuch(negLong))) widen(other, Math.ceil((0.15 * s.lb) / 100) * 100);
      }
      top = ribTopBars(asTop, short.dia);
    }
    const cross = crossOf(p), back = balconies(p, t);
    if (cross) notes.push(`cross-ribs-${cross}`);
    return {
      id: p.id,
      la: s.la,
      lb: s.lb,
      ...(p.area !== undefined ? { area: p.area } : {}),
      type: twoWay ? "two-way" : "one-way",
      thickness: t,
      wu: wuP,
      bottomShort: short,
      bottomLong: long,
      top: slabBars(slabMinSteel(inputs.fy, 1000, TOPPING - 15, TOPPING, inputs.fcu)), // top mesh in the topping
      ok,
      notes,
      kind: "ribbed",
      rib: { dir: twoWay ? "both" : s.shortIsX ? "X" : "Y", bars: short.label, blockH, spacing: RIB_SPACING, width: RIB_W, ...(top ? { top: top.label, topBar: top } : {}), ...(cross ? { cross } : {}), solidStrip: Math.max(...SIDES.map((k) => zones[k])), zones, solidShare: Math.round(share * 1000) / 1000, ...(heads?.length ? { heads } : {}), ...(Object.keys(back.sides).length ? { solidSides: back.sides } : {}), ...(back.at.length ? { crossAt: back.at } : {}) },
    };
  }

  let slabs = slabsNow();
  // beams: dropped on the façades, hidden (slab depth) inside
  const hidden = (bm: Beam) => !isPerimeterBeam(layout, bm) && !besideEntrance(layout, bm);
  const framedOn = () => {
  // Each panel loads its beams with its own weight and walls; the columns take the floor's average, which keeps the
  // total. (1.4 D is looked at on the beam's and the column's whole load.)
  const byId = new Map(slabs.map((s) => [s.id, s]));
  const ownOf = (p: SlabPanel) => { const s = byId.get(p.id)!; return s.rib ? ribbedWeight(s) : (s.thickness / 1000) * CONCRETE_UNIT; };
  const panelWu = (p: SlabPanel) => factoredSum(ownOf(p) + inputs.floorCover + (p.wet ? 1 : 0) + partitionLoad(p), inputs.liveLoad);
  const areaOf = (p: SlabPanel) => p.area ?? ((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000);
  const floorArea = layout.slabs.reduce((a, p) => a + areaOf(p), 0);
  const wu = floorArea > 0 ? layout.slabs.reduce((a, p) => a + areaOf(p) * panelWu(p), 0) / floorArea : factoredSum(hollowWeight(blockH, false) + inputs.floorCover, inputs.liveLoad);
  const framed = designByFrames(layout, t, inputs, { wuSlab: wu, panelWu, panelSelf: ownOf, hidden }, wu, floors);
  const { beams, columns } = framed;
  standardizeColumns(columns);
  const dropped = beams.filter((b) => !b.hidden), inside = beams.filter((b) => b.hidden);
  standardizeBeams(dropped, 6, 1);
  standardizeBeams(inside, 8, new Set(dropped.map((b) => b.type)).size + 1);
  return framed;
  };
  let framed = framedOn();
  // The ribs and the beams solved together (grillage.ts): the shares of the two directions above take the beams as
  // unbending. A panel whose ribs take more there than they were given is designed again for it — more bars, or the
  // blocks stopping further out — and the floor framed again with its weight. Nothing is made less.
  for (let k = 0; k < 4; k++) {
    const grid = ribGridOf(layout, framed, slabs, inputs, { t, panelWu: (p) => (slabs.find((s) => s.id === p.id)?.wu ?? 0), wallHeight: floors.wallHeight });
    const floor = solveRibs(grid);
    if ("why" in floor) break;
    let more = false;
    const worst = new Map<string, number>();
    for (const c of ribChecks(floor, slabs, inputs)) worst.set(c.panel, Math.max(worst.get(c.panel) ?? 0, c.bottom, c.top, c.web));
    for (const [id, n] of ribNeeds(floor, slabs, inputs, RIB_USE)) {
      if ((worst.get(id) ?? 0) <= RIB_USE) continue;
      const was = needs.get(id), p = layout.slabs.find((q) => q.id === id)!;
      const now = moreOf(was, n, p);
      if (!was || now.pos > was.pos * 1.005 || now.neg > was.neg * 1.005 || SIDES.some((k) => now.sides![k]! > (was.sides ? was.sides[k] ?? 0 : was.strip) + 25)) { more = true; needs.set(id, now); }
    }
    if (!more) break;
    slabs = slabsNow();
    framed = framedOn();
  }
  const { beams, columns } = framed;
  warnings.push(...framed.warnings);
  if (slabs.some((s) => !s.ok)) warnings.push("slab-failed");
  if (beams.some((b) => !b.ok)) warnings.push("beam-failed");
  if (slabs.some((s) => s.notes.includes("rib-shear-solid-strip"))) warnings.push("rib-shear");

  return {
    slabThickness: t,
    slabs,
    beams,
    columns,
    quantities: floorQuantities(slabs, beams, columns, inputs, (s) => (s.rib ? ribbedConcrete(s) : s.thickness / 1000)),
    warnings,
    system: "hourdi",
    analysis: framed.analysis,
  };
}

// ---------------------------------------------------------------- flat slab

/** the thickest flat slab the platform goes to for a strip's moment, mm: past it the panel fails and says why */
export const FLAT_MAX_THICKNESS = 400;
/** `dropDead`: the drop panels' own weight spread over the floor, kN/m² (found by the first pass) */
export function designFlatSlab(layout: Layout, inputs: DesignInputs, floors: FloorOptions = {}, dropDead = 0): DesignResult {
  const warnings: string[] = [];
  // interior beams are not built: only edge beams on the outline
  const edgeBeams = layout.beams.filter((bm) => isPerimeterBeam(layout, bm));
  const flat: Layout = { ...layout, beams: edgeBeams };

  // the span that matters is between neighbouring columns on a grid line
  let longest = 4000;
  for (const c of layout.columns) {
    const nextX = layout.columns.filter((o) => o.yi === c.yi && o.xi > c.xi).sort((a, b) => a.xi - b.xi)[0];
    const nextY = layout.columns.filter((o) => o.xi === c.xi && o.yi > c.yi).sort((a, b) => a.yi - b.yi)[0];
    if (nextX) longest = Math.max(longest, nextX.at.x - c.at.x);
    if (nextY) longest = Math.max(longest, nextY.at.y - c.at.y);
  }
  longest = Math.min(longest, 12000);
  const t = Math.max(160, up(longest / 32, 10), inputs.flatNeeds?.t ?? 0);
  if (longest > 8000) warnings.push("flat-span-long");
  // No interior beams: the walls they would have carried stand on the slab.
  // Spread their weight over the floor as an equivalent partition load (found by
  // the independent load-balance check: the columns were missing ~20 % of the load).
  const area = layout.slabs.reduce((s, p) => s + ((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000), 0);
  const wallsOnSlab = layout.beams
    .filter((bm) => carriedWall(bm) && !isPerimeterBeam(layout, bm))
    .reduce((s, bm) => s + (carriedWall(bm) / 1000) * Math.max(0, inputs.floorHeight / 1000 - t / 1000) * (bm.length / 1000) * inputs.wallUnitWeight, 0);
  const partitions = area > 0 ? wallsOnSlab / area : 0; // kN/m²
  const wu = gravityUltimate((t / 1000) * CONCRETE_UNIT + inputs.floorCover + partitions + dropDead, inputs.liveLoad);
  const wuSum = factoredSum((t / 1000) * CONCRETE_UNIT + inputs.floorCover + partitions + dropDead, inputs.liveLoad); // the beams and columns look at 1.4 D on their whole load
  const d = t - 30;

  const fits = (m: number) => flexureSteel(m, 1000, d, inputs.fcu, inputs.fy) !== null;
  const strip = (m: number, more = 0) => slabBars(Math.max(more, flexureSteel(m, 1000, d, inputs.fcu, inputs.fy) ?? slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu) * 3, slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu)));

  // Equivalent frames: the slab strip on every column line (half the panels
  // either side wide) with the columns above and below, solved like the beam
  // lines of the other systems. Edge beams carry their own loads (designed apart).
  const beams0 = designBeams(flat, t, inputs, { wuSlab: wuSum, wallHeight: floors.wallHeight });
  let columns = designColumns(flat, beams0, t, inputs, wuSum, undefined, floors);
  const { stripLayout, stripDesigns } = slabStrips(layout, t, wu, inputs);
  let analysis: ReturnType<typeof analyzeGravityFrames> | null = null;
  try {
    for (let pass = 0; pass < 2; pass++) {
      analysis = analyzeGravityFrames(stripLayout, stripDesigns, columns, t, inputs, { equivalentColumns: true });
      columns = designColumns(flat, beams0, t, inputs, wuSum, analysis.columns, floors);
    }
  } catch (e) {
    if (!(e instanceof FrameError)) throw e;
    warnings.push("frame-analysis-failed");
    analysis = null;
  }
  // moments per metre of width along a panel edge, from the strips on that column line
  const stripMoments = (p: SlabPanel, dir: "X" | "Y") => {
    if (!analysis) return null;
    const lines = dir === "X" ? [p.yi, p.yi2] : [p.xi, p.xi2];
    const [lo, hi] = dir === "X" ? [p.xi, p.xi2] : [p.yi, p.yi2];
    let neg = 0, pos = 0, found = false;
    for (const sb of stripLayout.beams) {
      if (sb.axis !== dir || !lines.includes(sb.line) || sb.to <= lo || sb.from >= hi) continue;
      const f = analysis.beams.get(sb.id), w = stripWidth.get(sb.id);
      if (!f || !w) continue;
      found = true;
      neg = Math.max(neg, Math.max(f.mNegStart, f.mNegEnd) / w);
      pos = Math.max(pos, f.mPos / w);
    }
    return found ? { neg, pos } : null;
  };
  const stripWidth = new Map(stripDesigns.map((s) => [s.id, s.b / 1000]));

  const slabs: SlabDesign[] = layout.slabs.map((p) => {
    const s = spans(p);
    // each direction: total negative and positive moment across the panel,
    // split to the column strip (half the short span wide) and the middle strip
    let cs = { top: 0, bot: 0 }, ms = { top: 0, bot: 0 };
    for (const [L1, L2, dir] of [[s.wx, s.wy, "X"], [s.wy, s.wx, "Y"]] as const) {
      const m0 = (wu * (L2 / 1000) * (L1 / 1000) ** 2) / 8;
      const fm = stripMoments(p, dir);
      // from the equivalent frame, else the direct design coefficients (0.65 / 0.35 of M0)
      const negT = fm ? fm.neg * (L2 / 1000) : 0.65 * m0;
      const posT = fm ? fm.pos * (L2 / 1000) : 0.35 * m0;
      const csW = Math.min(L1, L2) / 2000, msW = Math.max(0.1, L2 / 1000 - csW);
      cs = { top: Math.max(cs.top, (0.75 * negT) / csW), bot: Math.max(cs.bot, (0.6 * posT) / csW) };
      ms = { top: Math.max(ms.top, (0.25 * negT) / msW), bot: Math.max(ms.bot, (0.4 * posT) / msW) };
    }
    const more = inputs.flatNeeds?.strips[p.id];
    const strips = { csTop: strip(cs.top, more?.csTop), csBot: strip(cs.bot, more?.csBot), msTop: strip(ms.top, more?.msTop), msBot: strip(ms.bot, more?.msBot) };
    return {
      id: p.id, la: s.la, lb: s.lb, ...(p.area !== undefined ? { area: p.area } : {}), type: "two-way", thickness: t, wu,
      bottomShort: strips.csBot, bottomLong: strips.msBot, top: strips.csTop,
      // (a strip whose moment the depth cannot take says so: its bars above are then no design — P-288)
      ok: [cs.top, cs.bot, ms.top, ms.bot].every(fits), notes: [cs.top, cs.bot, ms.top, ms.bot].every(fits) ? [] : ["flat-moment"], kind: "flat", strips, ...(partitions > 0 ? { walls: partitions } : {}),
    };
  });
  // A strip's moment too large for the depth: a thicker slab, as a beam that fails is made deeper. (The span rule
  // alone, L/32, gave 16 cm on 5 m bays: every panel failed with no reason said, its steel a stand-in — P-288.)
  if (slabs.some((s) => !s.ok) && t < FLAT_MAX_THICKNESS)
    return designFlatSlab(layout, { ...inputs, flatNeeds: { strips: {}, shares: {}, ...inputs.flatNeeds, t: t + 10 } }, floors, dropDead);

  const beams = beams0;
  standardizeColumns(columns);
  standardizeBeams(beams, 6);

  // punching shear at each column, and the drop panels it asks for (punching.ts)
  const shares = frameShares(layout, stripLayout.beams, stripDesigns, analysis);
  for (const [id, s] of Object.entries(inputs.flatNeeds?.shares ?? {})) shares.set(id, Math.max(shares.get(id) ?? 1, s));
  const punching = floorPunching(layout, columns, shares, t, wu, inputs);
  // the drops' own weight is on the floor too: the floor designed again with it, until no more drops are
  // asked for (the weight only grows, and every column can have one drop).
  // The columns get shorter going up (levels.ts) and more of them then need a drop: the weight is that of the drops
  // round the shortest section each could have.
  {
    const steps = inputs.floors > 1 && Math.round(inputs.floorsPerGroup || inputs.floors) < inputs.floors, at = new Map(layout.columns.map((c) => [c.id, c]));
    const least = steps ? columns.map((c) => { const a = at.get(c.id)?.arch; return { ...c, t: Math.min(c.t, Math.max(c.b, a ? up(Math.max(a.w, a.h), 50) : PRACTICE_MIN_COLUMN_LENGTH)) }; }) : columns;
    const heavy = dropWeight(floorPunching(layout, least, shares, t, wu, inputs), area);
    if (heavy > dropDead + 0.01) return designFlatSlab(layout, inputs, floors, heavy);
  }
  if (punching.some((p) => p.drop)) warnings.push("flat-drop-panels");
  if (punching.some((p) => p.stirrups)) warnings.push("flat-punching-stirrups");
  if (punching.some((p) => !p.ok)) warnings.push("flat-punching-failed");

  return {
    slabThickness: t,
    slabs,
    beams,
    columns,
    quantities: withDrops(floorQuantities(slabs, beams, columns, inputs, (s) => s.thickness / 1000), punching),
    warnings,
    system: "flat",
    punching,
    analysis: analysis ? { frames: analysis.frames, solves: analysis.solves } : undefined,
  };
}

/** one floor's quantities with its drop panels */
function withDrops(q: FloorQuantities, punching: PunchingCheck[]) {
  const d = dropQuantities(punching);
  return d.concrete > 0 || d.steel > 0 ? { ...q, concrete: Math.round((q.concrete + d.concrete) * 10) / 10, steel: Math.round((q.steel + d.steel * STEEL_DENSITY) * 100) / 100 } : q;
}

/**
 * Slab strips of the equivalent frames: one per pair of neighbouring columns
 * on a grid line (the slab between, up to 12 m), as wide as half the panels
 * on either side, loaded with the slab load over that width.
 */
export function slabStrips(layout: Layout, t: number, wu: number, inputs: DesignInputs) {
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j];
  const live = LIVE_FACTOR * inputs.liveLoad;
  const strips: Beam[] = [];
  const designs: BeamDesign[] = [];
  for (const dir of ["X", "Y"] as const) {
    const byLine = new Map<number, Layout["columns"]>();
    for (const c of layout.columns) {
      const line = dir === "X" ? c.yi : c.xi;
      if (!byLine.has(line)) byLine.set(line, []);
      byLine.get(line)!.push(c);
    }
    for (const [line, cs] of byLine) {
      const sorted = [...cs].sort((a, b) => (dir === "X" ? a.xi - b.xi : a.yi - b.yi));
      for (let k = 0; k + 1 < sorted.length; k++) {
        const a = sorted[k], b = sorted[k + 1];
        const from = dir === "X" ? a.xi : a.yi, to = dir === "X" ? b.xi : b.yi;
        const length = dir === "X" ? b.at.x - a.at.x : b.at.y - a.at.y;
        if (length > 12000) continue;
        // half the panel on each side, length-weighted along the span; no slab, no strip
        let widthSum = 0, ok = true;
        for (let s = from; s < to; s++) {
          const seg = dir === "X" ? xs[s + 1] - xs[s] : ys[s + 1] - ys[s];
          const before = dir === "X" ? cellIn(s, line - 1) : cellIn(line - 1, s);
          const after = dir === "X" ? cellIn(s, line) : cellIn(line, s);
          if (!before && !after) ok = false;
          const pitch = dir === "X" ? ys : xs;
          const wB = before ? (pitch[line] - pitch[line - 1]) / 2 : 0;
          const wA = after ? (pitch[line + 1] - pitch[line]) / 2 : 0;
          widthSum += (wB + wA) * seg;
        }
        if (!ok) continue;
        const width = widthSum / length; // mm
        const id = `S${dir}${line}-${from}`;
        strips.push({
          id, a: a.at, b: b.at, axis: dir, line, from, to, length,
          carriesWall: false, wallThickness: 0, contStart: k > 0, contEnd: k + 2 < sorted.length,
        });
        const bar = { count: 0, dia: 0, label: "", area: 0 };
        designs.push({
          id, type: "", b: Math.round(width), h: t, length, wu: (wu * width) / 1000, wl: (live * width) / 1000,
          mPos: 0, mNeg: 0, vu: 0, bottom: bar, top: bar, stirrups: "", ok: true, notes: [], hidden: true,
        });
      }
    }
  }
  return { stripLayout: { ...layout, beams: strips } as Layout, stripDesigns: designs };
}

// ---------------------------------------------------------------- wet rooms

const WET = /حمام|مطبخ|تواليت|توليت|دورة مياه|مطبخ|غسيل|غسالة|wc|bath|toilet|kitchen|laundry/i;

/** Marks panels that contain a bathroom or kitchen label from the architect's plan. */
export function markWetPanels(layout: Layout, rooms: { at: { x: number; y: number }; text: string }[]): Layout {
  const wetAt = rooms.filter((r) => WET.test(r.text));
  // No room name could be read (a PDF whose lettering is drawn as lines): the
  // bathrooms and kitchens of an Egyptian block open on its light wells, so a
  // small panel (≤ 15 m²) beside a light well is taken as wet — flagged as a
  // guess for the engineer to confirm.
  const readable = rooms.some((r) => WET.test(r.text) || ROOM.test(r.text));
  // (the eye between two flights is not a light well)
  const inStair = (o: { at: { x: number; y: number } }) => (layout.stairs ?? []).some((s) => o.at.x > s.min.x && o.at.x < s.max.x && o.at.y > s.min.y && o.at.y < s.max.y);
  const wells = readable ? [] : (layout.openings ?? []).filter((o) => o.kind === "well" && !o.lift && !o.duct && !inStair(o));
  const besideWell = (p: Layout["slabs"][number]) => {
    const area = ((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000);
    if (area > 15) return false;
    return wells.some((o) => {
      const x0 = o.at.x - o.w / 2, x1 = o.at.x + o.w / 2, y0 = o.at.y - o.h / 2, y1 = o.at.y + o.h / 2;
      const inside = o.at.x > p.min.x && o.at.x < p.max.x && o.at.y > p.min.y && o.at.y < p.max.y;
      const near = x1 > p.min.x - 400 && x0 < p.max.x + 400 && y1 > p.min.y - 400 && y0 < p.max.y + 400;
      return near && !inside;
    });
  };
  let guessed = 0;
  const slabs = layout.slabs.map((p) => {
    const named = wetAt.some((r) => r.at.x > p.min.x && r.at.x < p.max.x && r.at.y > p.min.y && r.at.y < p.max.y);
    const guess = !named && besideWell(p);
    if (guess) guessed++;
    // the bay holds other rooms too, or is larger than a bathroom ever is: the drop is the room's, not the bay's
    const inP = (r: { at: { x: number; y: number } }) => r.at.x > p.min.x && r.at.x < p.max.x && r.at.y > p.min.y && r.at.y < p.max.y;
    const part = named && (((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6 > WET_BAY || rooms.some((r) => inP(r) && !WET.test(r.text) && ROOM.test(r.text)));
    return { ...p, wet: named || guess, ...(part ? { wetPart: true } : {}) };
  });
  return { ...layout, slabs, warnings: guessed ? [...(layout.warnings ?? []).filter((w) => !w.startsWith("wet-guessed")), `wet-guessed:${guessed}`] : layout.warnings };
}

/** a panel larger than this is not one wet room, m² */
const WET_BAY = 15;
const ROOM = /نوم|صالة|صاله|ريسبشن|استقبال|معيشة|موزع|طرقة|بلكونة|bed|living|hall|corridor|balcony|room/i;

// ---------------------------------------------------------------- mixed floors

/**
 * A floor whose panels have their own systems (see systemChoice): the solid
 * panels at the thin floor's thickness on dropped beams, the hourdi and the
 * "hidden" (deep solid) panels at one deeper thickness with their beams hidden
 * in it. Each panel loads its beams with its own weight; a beam between two
 * deep panels is hidden, every other one dropped. A hall's grid bays are solid
 * panels on the grid beams.
 */
export function designMixed(layout: Layout, inputs: DesignInputs, floors: FloorOptions = {}): DesignResult {
  const warnings: string[] = [];
  const sysOf = (p: SlabPanel) => p.system ?? (inputs.system === "hidden" ? "hidden" : "solid");
  const only = (s: string) => ({ ...layout, slabs: layout.slabs.filter((p) => sysOf(p) === s) });
  const solidPart = only("solid"), hourdiPart = only("hourdi"), hiddenPart = only("hidden");

  // each part designed alone first, for its own thickness and panel designs
  const solidD = solidPart.slabs.length ? designGravity(solidPart, { ...inputs, system: "solid" }, floors) : null;
  const hourdiD = hourdiPart.slabs.length ? designHourdi(hourdiPart, { ...inputs, system: "hourdi" }, { ...floors, around: layout.slabs.map((p) => ({ ...p, system: sysOf(p) })) }) : null;
  const hiddenD = hiddenPart.slabs.length ? designGravity(hiddenPart, { ...inputs, system: "solid" }, floors) : null;
  // the deep zone: the hourdi's depth, or a deep solid slab (≥ 20 cm); hidden solid
  // panels share the hourdi's depth so the beams hidden between them are one depth
  const tDeep = Math.max(hourdiD?.slabThickness ?? 0, hiddenD ? Math.max(200, hiddenD.slabThickness) : 0);
  const tThin = solidD?.slabThickness ?? tDeep;
  for (const d of [solidD, hourdiD, hiddenD]) if (d) warnings.push(...d.warnings.filter((w) => /deflection|thick-slab|rib-|slab-failed/.test(w)));

  const byId = new Map<string, SlabDesign>();
  for (const s of solidD?.slabs ?? []) byId.set(s.id, s);
  for (const s of hourdiD?.slabs ?? []) byId.set(s.id, s);
  for (const p of hiddenPart.slabs) {
    const sd = designSlab(p, tDeep, p.wet ? { ...inputs, floorCover: inputs.floorCover + 1 } : inputs);
    byId.set(p.id, { ...sd, kind: "solid", notes: [...sd.notes, "hidden-beams", ...(p.wet ? ["wet-lowered"] : [])] });
  }
  const slabs = layout.slabs.map((p) => byId.get(p.id)!).filter(Boolean);

  // each panel's ultimate load (its own slab, finishes, walls, live)
  const ownOf = (p: SlabPanel) => { const sd = byId.get(p.id)!; return sd.rib ? ribbedWeight(sd) : (sd.thickness / 1000) * CONCRETE_UNIT; };
  const slabSelf = (p: SlabPanel, sd: SlabDesign) => ownOf(p) + (!sd.rib && p.wet ? 1 : 0);
  const wuOf = new Map(layout.slabs.map((p) => {
    const sd = byId.get(p.id)!;
    return [p.id, factoredSum(slabSelf(p, sd) + inputs.floorCover + partitionLoad(p), inputs.liveLoad)]; // (1.4 D: looked at on the beam's and the column's whole load)
  }));
  const area = (p: SlabPanel) => ((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000);
  const total = layout.slabs.reduce((s, p) => s + area(p), 0);
  const wuAvg = total > 0 ? layout.slabs.reduce((s, p) => s + (wuOf.get(p.id) ?? 0) * area(p), 0) / total : 0;

  // a beam is hidden when every panel beside it is a deep one, and it is not on the outline
  const panelAt = new Map<string, SlabPanel>();
  for (const s of layout.slabs) for (let i = s.xi; i < s.xi2; i++) for (let j = s.yi; j < s.yi2; j++) if (layout.inside[i]?.[j]) panelAt.set(`${i},${j}`, s);
  const deep = (p: SlabPanel | undefined) => !!p && sysOf(p) !== "solid";
  const hidden = (bm: Beam) => {
    if (bm.grid || isPerimeterBeam(layout, bm) || besideEntrance(layout, bm)) return false;
    for (let k = bm.from; k < bm.to; k++) {
      const sides = bm.axis === "X" ? [panelAt.get(`${k},${bm.line - 1}`), panelAt.get(`${k},${bm.line}`)] : [panelAt.get(`${bm.line - 1},${k}`), panelAt.get(`${bm.line},${k}`)];
      if (!sides.every(deep)) return false;
    }
    return true;
  };
  const framed = designByFrames(layout, tDeep || tThin, inputs, { hidden, panelWu: (p) => wuOf.get(p.id) ?? wuAvg, panelSelf: ownOf }, wuAvg, floors);
  const { beams, columns } = framed;
  warnings.push(...framed.warnings);
  standardizeColumns(columns);
  const dropped = beams.filter((b) => !b.hidden), inside = beams.filter((b) => b.hidden);
  standardizeBeams(dropped, 8, 1);
  if (inside.length) standardizeBeams(inside, 8, new Set(dropped.map((b) => b.type)).size + 1);
  if (slabs.some((s) => !s.ok) && !warnings.includes("slab-failed")) warnings.push("slab-failed");
  if (beams.some((b) => !b.ok)) warnings.push("beam-failed");
  const grid = layout.beams.filter((b) => b.grid).length;
  if (grid) warnings.push(`hall-grid-beams:${grid}`);

  const thick = (s: SlabDesign) => (s.rib ? ribbedConcrete(s) : s.thickness / 1000);
  return {
    slabThickness: tDeep || tThin,
    slabs,
    beams,
    columns,
    quantities: floorQuantities(slabs, beams, columns, inputs, thick),
    warnings: [...new Set(warnings)],
    system: inputs.system === "hidden" ? "hidden" : "auto",
    analysis: framed.analysis,
    thinSlabThickness: tThin,
  };
}