// Bar bending schedule (جدول تكسيح الحديد): every bar of the design with its
// diameter, shape, cut length, number and weight, and the steel to order per
// diameter. Detailing follows the drawings of the platform:
//   beams    bottom bars over the span + a lap beyond each support centre
//            (continuous through the supports), 2Φ12 hangers the same, top
//            bars over every support a quarter span each side (a fifth at the
//            ends) + anchorage, closed stirrups along the clear span
//   columns  vertical bars per group of floors + one lap, ties at their spacing
//   slabs    bottom bars both ways over the panel + a lap, top bars over the
//            continuous edges a quarter of the span into the panel + anchorage;
//            hourdi: two bars per rib
// The cut lengths are for ordering and checking quantities; the engineer
// adjusts them on the final shop drawings.
import { statusLines, type CheckStatus } from "./checkStatus";
import { BEAM_HANGERS, sideBarsOf } from "./beamDetailing";
import { edgeTops, flatStrips, openingTrimmers } from "./slabDetailing";
import { barsAcross, starterBars } from "./foundationDetailing";
import { crossTies, extraBars, tieZones } from "./columnDetailing";
import { columnBarLayout } from "./drawings";
import type { PileFoundation } from "./piles";
import { undesigned } from "./slopedBeams";
import { panelRuns } from "./panelRuns";
import { beamsOverSupports, endTop, slabsOverSupports } from "./supportTops";
import { storeyHeights } from "./storeys";
import type { BarSet, DesignInputs, DesignResult, Layout } from "./types";
import { BEAM_COVER, withCode } from "./codes/active";
import { parseStirrups } from "./stirrups";
import { stirrupPieces } from "./punchingStirrups";
import { headBarCut } from "./ribPunching";
import { stirrupCount } from "./stirrupZones";
import { builtTransfers, transferAnchor } from "./transferBeams";
import { columnsStanding, roofPlan } from "./floorSet";
import type { ColumnTypeLevels } from "./levels";
import type { FootingDesign, RaftDesign } from "./footings";
import { beamsOnWalls } from "./coreSupport";
import type { TieBeamDesign } from "./tieBeams";
import { lapDiameters } from "./drawings";

export type BarShape = "straight" | "hooked" | "stirrup" | "bent";

export interface BbsRow {
  /** the bar mark: this row's number in the schedule, to tag the bundles on site */
  no?: number;
  /** a stirrup or a tie: its two outer sides, mm ("a×b") */
  dims?: string;
  element: "beam" | "column" | "slab" | "rib" | "stair" | "cantilever" | "wall" | "core-wall" | "footing" | "tie-beam";
  /** type or panel, e.g. B3, C2 (floors 1–4), S7 */
  mark: string;
  /** a beam's rows: which members of its type they are for — length (m), and does the beam run on past each end */
  run?: { L: number; cs: boolean; ce: boolean };
  /** top bars over the support at the end of `mark`, that run on into the next beam: the two beams' ids, of every such support */
  over?: [string, string][];
  /** a solid slab's top bars: the panel they run on into over the beam, or the outer side they stand along */
  slabTop?: string;
  /** what the bar is, e.g. "bottom", "top over supports", "ties" */
  bar: "bottom" | "top" | "hanger" | "stirrup" | "vertical" | "tie" | "bottom-x" | "bottom-y" | "top-x" | "top-y" | "chair" | "top-edges" | "top-outer" | "rib" | "side" | "starter" | "cross-tie" | "hanger-stirrup" | "strip-top" | "strip-bottom" | "trimmer" | "end-vertical" | "horizontal" | "punching-stirrup" | "punching-inner" | "punching-bar";
  dia: number;
  shape: BarShape;
  /** bars of this row in one member, members of this mark */
  perMember: number;
  members: number;
  /** cut length of one bar, m */
  length: number;
  /** kg for the whole row (one floor) */
  weight: number;
  /** floors this row is built on (typical floors, every storey, or once) */
  times?: number;
}

export interface BarSchedule {
  rows: BbsRow[];
  /** kg per diameter for the whole building (typical floor × floors + columns) */
  byDiameter: { dia: number; kg: number }[];
  totalKg: number;
  /** kg of one typical floor (slabs + beams), and of all the columns */
  floorKg: number;
  columnsKg: number;
}

/** Weight of a bar, kg per metre: Φ² / 162. */
export const kgPerM = (dia: number) => (dia * dia) / 162;
const HOOK = 10; // hook legs, in diameters
/** the longest bar the mills supply, m */
export const MAX_BAR = 12;
/**
 * A run of steel as bars that can be supplied: a run longer than 12 m is made of several bars lapped, so its cut
 * length grows by one lap for every splice. Returns the number of bars in the run and the length of each (equal).
 */
export function supplied(run: number, lap: number): { pieces: number; each: number } {
  if (run <= MAX_BAR) return { pieces: 1, each: run };
  // n bars cover the run with n − 1 laps: n·12 − (n − 1)·lap ≥ run
  const n = Math.max(2, Math.ceil((run - lap) / (MAX_BAR - lap)));
  return { pieces: n, each: (run + (n - 1) * lap) / n };
}
const round2 = (v: number) => Math.round(v * 100) / 100;

const stirrupOf = (label: string) => {
  return parseStirrups(label) ?? { perM: 5, dia: 8, legs: 2 };
};
/** width of each inner stirrup of a beam with more than two legs, mm: the space between two neighbouring legs, evenly spread */
export const innerStirrup = (b: number, legs: number) => Math.round((b - 2 * BEAM_COVER) / (legs - 1) / 10) * 10;
const tieOf = (label: string) => {
  const m = /Φ(\d+)\s*@\s*(\d+)/.exec(label);
  return m ? { dia: Number(m[1]), s: Number(m[2]) } : { dia: 8, s: 200 };
};

export function barSchedule(
  layout: Layout, design: DesignResult, inputs: DesignInputs, levels: ColumnTypeLevels[],
  foundation?: { footings: FootingDesign[]; ties: TieBeamDesign[]; raft?: RaftDesign | null },
) : BarSchedule {
  return withCode(inputs.profile, () => barScheduleImpl(layout, design, inputs, levels, foundation));
}

function barScheduleImpl(
  layout: Layout, design: DesignResult, inputs: DesignInputs, levels: ColumnTypeLevels[],
  foundation?: { footings: FootingDesign[]; ties: TieBeamDesign[]; raft?: RaftDesign | null },
): BarSchedule {
  const rows: BbsRow[] = [];
  const lap = lapDiameters(inputs); // in diameters
  const floors = Math.max(1, inputs.floors);
  const add = (r: Omit<BbsRow, "weight" | "length"> & { length: number }) => {
    if (r.perMember <= 0 || r.members <= 0 || r.length <= 0) return;
    rows.push({ ...r, length: round2(r.length), weight: r.perMember * r.members * r.length * kgPerM(r.dia) });
  };
  const layoutBeam = new Map(layout.beams.map((b) => [b.id, b]));

  // ---- beams: one row set per member (spans differ), grouped by type and span
  const beamGroups = new Map<string, { mark: string; n: number; L: number; b: (typeof design.beams)[number]; cs: boolean; ce: boolean; ids: string[] }>();
  // one bar over each support, listed with the beam before it (supportTops.ts: the sheets draw the same one)
  const overs = beamsOverSupports(layout, design.beams, design.columns), overEnd = new Map(overs.map((o) => [o.prev, o])), overStart = new Set(overs.map((o) => o.next));
  for (const b of design.beams) {
    const lb = layoutBeam.get(b.id);
    const cs = !!lb?.contStart, ce = !!lb?.contEnd;
    const key = `${b.type}|${Math.round(b.length / 50)}|${cs}|${ce}`;
    const g = beamGroups.get(key);
    if (g) { g.n++; g.ids.push(b.id); }
    else beamGroups.set(key, { mark: b.type, n: 1, L: b.length / 1000, b, cs, ce, ids: [b.id] });
  }
  // the rows of a type together, B1 before B2 before B10: the sheets give a type its rows as one range of numbers
  const byType = [...beamGroups.values()].sort((p, q) => p.mark.localeCompare(q.mark, "en", { numeric: true }));
  for (const { mark, n, L, b, cs, ce, ids } of byType) {
    const bars = (s: BarSet) => s.count;
    const anchor = (dia: number) => (lap * dia) / 1000; // m
    // a bar longer than 12 m cannot be supplied: such a run is several bars, lapped
    const run = (dia: number) => supplied(L + anchor(dia) + (2 * HOOK * dia) / 1000, anchor(dia));
    // bottom: continuous through the supports, half a lap each side of the centre line
    const bot = run(b.bottom.dia);
    add({ element: "beam", mark, run: { L, cs, ce }, bar: "bottom", dia: b.bottom.dia, shape: "hooked", perMember: bars(b.bottom) * bot.pieces, members: n, length: bot.each });
    // hangers, full length (beamDetailing.ts: the same two bars the sheets show)
    const hang = run(BEAM_HANGERS.dia);
    add({ element: "beam", mark, run: { L, cs, ce }, bar: "hanger", dia: BEAM_HANGERS.dia, shape: "hooked", perMember: BEAM_HANGERS.count * hang.pieces, members: n, length: hang.each });
    // side bars of a deep beam, full length (the SIDE column of the beam schedule)
    const side = sideBarsOf(b.h, b.side);
    if (side && (b.side || !b.hidden)) { const s = supplied(L + anchor(side.dia), anchor(side.dia)); add({ element: "beam", mark, run: { L, cs, ce }, bar: "side", dia: side.dia, shape: "straight", perMember: side.count * s.pieces, members: n, length: s.each }); }
    // top bars: at the ends where the beam stops (L/5 into it, hooked in the column), and over the support at its end where it runs on
    if (!b.hidden || b.top.area > 0) {
      for (const [cont, alone] of [[cs, ids.filter((id) => !overStart.has(id)).length], [ce, ids.filter((id) => !overEnd.has(id)).length]] as const)
        if (alone) add({ element: "beam", mark, run: { L, cs, ce }, bar: "top", dia: b.top.dia, shape: "hooked", perMember: bars(b.top), members: alone, length: endTop(L * 1000, cont, b.top.dia, lap).length / 1000 });
      const kinds = new Map<string, { o: (typeof overs)[number]; over: [string, string][] }>();
      for (const id of ids) { const o = overEnd.get(id); if (!o) continue; const k = `${o.bars.label}|${o.length}`, was = kinds.get(k); if (was) was.over.push([o.prev, o.next]); else kinds.set(k, { o, over: [[o.prev, o.next]] }); }
      for (const { o, over } of kinds.values()) add({ element: "beam", mark, run: { L, cs, ce }, over, bar: "top", dia: o.bars.dia, shape: "straight", perMember: o.bars.count, members: over.length, length: o.length / 1000 });
    }
    // closed stirrups along the span
    const st = stirrupOf(b.stirrups);
    const perim = (2 * (b.b + b.h) - 8 * BEAM_COVER) / 1000 + (2 * HOOK * st.dia) / 1000;
    // (the end quarters at the end spacing, the middle half at its own where the type has one: stirrupZones.ts)
    const sets = stirrupCount(b, L);
    add({ element: "beam", mark, run: { L, cs, ce }, bar: "stirrup", dia: st.dia, shape: "stirrup", perMember: sets, members: n, length: perim, dims: `${b.b - 2 * BEAM_COVER}×${b.h - 2 * BEAM_COVER}` });
    if (st.legs > 2) {
      const inner = innerStirrup(b.b, st.legs);
      add({ element: "beam", mark, run: { L, cs, ce }, bar: "stirrup", dia: st.dia, shape: "stirrup", perMember: (st.legs / 2 - 1) * sets, members: n, length: (2 * (inner + b.h - 2 * BEAM_COVER)) / 1000 + (2 * HOOK * st.dia) / 1000, dims: `${inner}×${b.h - 2 * BEAM_COVER}` });
    }
  }

  // ---- where a beam passes over a lift's or a stair's concrete wall: its top bars there, and the closer stirrups beside it
  for (const w of beamsOnWalls(layout, design.beams, inputs)) {
    const b = design.beams.find((q) => q.id === w.beam)!, mark = `${w.type}-${w.beam}@${w.core}`, reach = (w.back + w.fore) / 1000;
    add({ element: "beam", mark, bar: "top", dia: w.top.dia, shape: "straight", perMember: w.top.count, members: 1, length: reach });
    const st = stirrupOf(w.stirrups), old = stirrupOf(b.stirrups);
    if (w.ok && w.stirrups !== b.stirrups) add({ element: "beam", mark, bar: "stirrup", dia: st.dia, shape: "stirrup", perMember: st.dia === old.dia && st.legs === old.legs ? Math.ceil((st.perM - old.perM) * reach) : Math.ceil(st.perM * reach), members: 1, length: (2 * (b.b + b.h) - 8 * BEAM_COVER) / 1000 + (2 * HOOK * st.dia) / 1000, dims: `${b.b - 2 * BEAM_COVER}×${b.h - 2 * BEAM_COVER}` });
  }

  // ---- beams under sloped walls: bottom and top bars run the whole beam, stirrups along it
  for (const sb of design.slopedBeams ?? []) {
    if (undesigned(sb)) continue; // no bars were found for it: its sheet says so, and nothing is ordered
    const L = sb.length / 1000;
    const anchor = (dia: number) => (lap * dia) / 1000;
    // a run longer than a bar that can be bought is made of several, lapped (as the beams of the axes)
    const run = (dia: number, hooks: number) => { const s = supplied(L + anchor(dia) + (hooks * HOOK * dia) / 1000, anchor(dia)); return { members: s.pieces, length: s.each }; };
    add({ element: "beam", mark: sb.id, bar: "bottom", dia: sb.bottom.dia, shape: "hooked", perMember: sb.bottom.count, ...run(sb.bottom.dia, 2) });
    add({ element: "beam", mark: sb.id, bar: "top", dia: sb.top.dia, shape: "hooked", perMember: sb.top.count, ...run(sb.top.dia, 2) });
    const side = sideBarsOf(sb.h);
    if (side) add({ element: "beam", mark: sb.id, bar: "side", dia: side.dia, shape: "straight", perMember: side.count, ...run(side.dia, 0) });
    const st = stirrupOf(sb.stirrups);
    add({ element: "beam", mark: sb.id, bar: "stirrup", dia: st.dia, shape: "stirrup", perMember: Math.ceil(st.perM * L) + 1, members: 1, length: (2 * (sb.b0 + sb.h) - 8 * BEAM_COVER) / 1000 + (2 * HOOK * st.dia) / 1000 });
  }

  // ---- columns: per type and group of floors (the schedule on the drawings)
  let columnsKg = 0;
  const standing = columnsStanding(layout, design, inputs);
  const typeOfCol = new Map(design.columns.map((c) => [c.id, c.type]));
  const countIn = (type: string, storey: number) => [...(standing[storey - 1] ?? standing[0] ?? [])].filter((id) => typeOfCol.get(id) === type).length;
  const heightsAll = storeyHeights(inputs);
  for (const t of levels) {
    // storeys of the same section, height and number of columns together; the basement storey first, with the lowest storey's section
    const runs: { l: (typeof t.levels)[number]; from: number; to: number; h: number; members: number }[] = [];
    if (inputs.basement && t.levels[0]) runs.push({ l: t.levels[0], from: 0, to: 0, h: inputs.basement.height, members: countIn(t.type, 1) });
    for (const l of t.levels) for (let s = l.fromFloor; s <= l.toFloor; s++) {
      const h = heightsAll[s - 1] ?? inputs.floorHeight, members = countIn(t.type, s), last = runs[runs.length - 1];
      if (last && last.l === l && last.from > 0 && last.h === h && last.members === members) last.to = s;
      else runs.push({ l, from: s, to: s, h, members });
    }
    for (const [ri, { l, from, to, h: storeyH, members }] of runs.entries()) {
      // the bars this storey has more than the one below: longer, from a lap length below the floor
      const more = ri > 0 && runs[ri - 1].l !== l ? extraBars(l.bars, runs[ri - 1].l.bars) : 0;
      const storeys = to - from + 1;
      const mark = from === 0 ? `${t.type} (B)` : `${t.type} (${from}–${to})`;
      const before = rows.length;
      // the column's bars are spliced above every floor: one bar a storey, a storey high plus its lap — a bar
      // through several storeys would be longer than the 12 m that is supplied, and could not be stood up
      add({ element: "column", mark, bar: "vertical", dia: l.bars.dia, shape: "straight", perMember: l.bars.count * storeys - more, members, length: storeyH / 1000 + (lap * l.bars.dia) / 1000 });
      if (more) add({ element: "column", mark, bar: "vertical", dia: l.bars.dia, shape: "straight", perMember: more, members, length: storeyH / 1000 + (2 * lap * l.bars.dia) / 1000 });
      const tie = tieOf(l.ties);
      // tie sets of every storey of the group (columnDetailing.ts): closer over Lo at both ends, as on the detail sheet
      const sets = storeys * tieZones(storeyH, Math.max(l.b, l.t), tie.s).total;
      const perim = (2 * (l.b + l.t) - 8 * BEAM_COVER) / 1000 + (2 * HOOK * tie.dia) / 1000;
      add({ element: "column", mark, bar: "tie", dia: tie.dia, shape: "stirrup", perMember: sets, members, length: perim, dims: `${l.b - 2 * BEAM_COVER}×${l.t - 2 * BEAM_COVER}` });
      // cross-ties: in every tie set, across the short side (bars of the long faces) and across the long side
      const bb = Math.min(l.b, l.t), tt = Math.max(l.b, l.t);
      const lay = columnBarLayout(l.bars.count, bb, tt), ct = crossTies(lay.along, lay.across, { long: tt, short: bb, dia: l.bars.dia });
      const ctLen = (side: number) => (side - 2 * BEAM_COVER) / 1000 + (2 * HOOK * tie.dia) / 1000;
      if (ct.long) add({ element: "column", mark, bar: "cross-tie", dia: tie.dia, shape: "hooked", perMember: ct.long * sets, members, length: ctLen(bb) });
      if (ct.short) add({ element: "column", mark, bar: "cross-tie", dia: tie.dia, shape: "hooked", perMember: ct.short * sets, members, length: ctLen(tt) });
      for (const r of rows.slice(before)) columnsKg += r.weight;
    }
  }

  const slabTops = slabsOverSupports(layout.slabs, design.slabs);
  // ---- slabs: per panel (bars per metre × panel width)
  for (const s of design.slabs) {
    const panel = layout.slabs.find((p) => p.id === s.id);
    if (!panel) continue;
    const wx = (panel.max.x - panel.min.x) / 1000, wy = (panel.max.y - panel.min.y) / 1000;
    const shortIsX = wx <= wy;
    const [shortL, longL] = shortIsX ? [wx, wy] : [wy, wx];
    /** the bars along X or Y, `whole` of them of the full length in a rectangle; in a panel with an outline of its own cut to it */
    const runs = (along: "x" | "y", perM: number, whole: number) => (panel.poly ? panelRuns(panel.poly, along, 1000 / perM).map((r) => ({ n: r.count, run: r.run / 1000 })) : [{ n: whole, run: along === "x" ? wx : wy }]);
    if (s.kind === "ribbed" && s.rib) {
      // two bars per rib along the rib direction(s), ribs every 0.5 m
      const dirs = s.rib.dir === "both" ? ["X", "Y"] : [s.rib.dir];
      const bar = s.bottomShort;
      for (const d of dirs) {
        const across = d === "X" ? wy : wx;
        for (const r of runs(d === "X" ? "x" : "y", 1000 / s.rib.spacing, Math.max(1, Math.floor(across / (s.rib.spacing / 1000)))))
          add({ element: "rib", mark: s.id, bar: "rib", dia: bar.dia, shape: "bent", perMember: 2 * r.n, members: 1, length: r.run + (lap * bar.dia) / 1000 });
      }
      // extra top bars over the continuous supports: every rib, 0.3 of the span each side
      if (s.rib.topBar) {
        const tb = s.rib.topBar;
        for (const d0 of dirs) {
          const across = d0 === "X" ? wy : wx;
          for (const r of runs(d0 === "X" ? "x" : "y", 1000 / s.rib.spacing, Math.max(1, Math.floor(across / (s.rib.spacing / 1000)))))
            add({ element: "rib", mark: s.id, bar: "top", dia: tb.dia, shape: "straight", perMember: tb.count * r.n, members: 1, length: 0.6 * r.run + (lap * tb.dia) / 1000 });
        }
      }
      // cross ribs: the main rib's bottom bars, half of them on top; behind a balcony the top bars are the balcony's own
      const long = s.rib.dir === "X" ? wy : wx, own = s.rib.dir === "both" ? 0 : s.rib.cross ?? 0;
      if (own) add({ element: "rib", mark: s.id, bar: "rib", dia: bar.dia, shape: "straight", perMember: 3 * own, members: 1, length: long + (lap * bar.dia) / 1000 });
      if (s.rib.crossAt?.length) add({ element: "rib", mark: s.id, bar: "rib", dia: bar.dia, shape: "straight", perMember: 2 * s.rib.crossAt.length, members: 1, length: long + (lap * bar.dia) / 1000 });
      // mesh in the topping over the blocks, both ways
      const m = s.top;
      for (const [d, across] of [["x", wy], ["y", wx]] as const) for (const r of runs(d, m.count, Math.ceil(m.count * across) + 1))
        add({ element: "rib", mark: s.id, bar: "top-edges", dia: m.dia, shape: "straight", perMember: r.n, members: 1, length: r.run + (lap * m.dia) / 1000 });
      continue;
    }
    const perWidth = (set: BarSet, width: number) => Math.ceil(set.count * width) + 1;
    if (s.kind === "flat" && s.strips) {
      // the four steels the sheet writes, both ways: a mesh at the bottom and one on top over the whole panel, and the
      // column strips' own bars added to them — at the bottom from line to line, on top over the columns (P-216)
      const st = flatStrips(panel, layout.slabs), over = (lap * 1) / 1000;
      for (const [d, run, across] of [["x", wx, wy], ["y", wy, wx]] as const) {
        for (const [bar, m] of [[`bottom-${d}`, s.strips.msBot], [`top-${d}`, s.strips.msTop]] as const) for (const r of runs(d, m.count, perWidth(m, across)))
          add({ element: "slab", mark: s.id, bar, dia: m.dia, shape: "straight", perMember: r.n, members: 1, length: r.run + over * m.dia });
        add({ element: "slab", mark: s.id, bar: "strip-bottom", dia: s.strips.csBot.dia, shape: "straight", perMember: Math.ceil((s.strips.csBot.count * st.width) / 1000), members: 1, length: run + over * s.strips.csBot.dia });
      }
      for (const t of st.tops)
        add({ element: "slab", mark: s.id, bar: "strip-top", dia: s.strips.csTop.dia, shape: t.hooked ? "hooked" : "straight", perMember: Math.ceil((s.strips.csTop.count * st.width) / 1000), members: 1, length: t.length / 1000 + (t.hooked ? (2 * HOOK * s.strips.csTop.dia) / 1000 : 0) });
      continue;
    }
    for (const [d, m, across] of [[shortIsX ? "x" : "y", s.bottomShort, longL], [shortIsX ? "y" : "x", s.bottomLong, shortL]] as ["x" | "y", BarSet, number][]) for (const r of runs(d, m.count, perWidth(m, across)))
      add({ element: "slab", mark: s.id, bar: `bottom-${d}`, dia: m.dia, shape: "straight", perMember: r.n, members: 1, length: r.run + (lap * m.dia) / 1000 });
    // top bars over each beam it runs on over: one bar from this slab into the next, listed with the slab before it
    // (supportTops.ts: the bar the slab sheet draws), its ends bent down
    for (const t of slabTops.filter((q) => q.a === s.id)) add({ element: "slab", mark: s.id, bar: "top-edges", slabTop: t.b, dia: t.bars.dia, shape: "hooked", perMember: perWidth(t.bars, t.along / 1000), members: 1, length: (2 * t.reach + 2 * HOOK * t.bars.dia) / 1000 });
    // where what it runs on into is not a solid slab (ribs have top bars of their own): its own bars, anchored past the beam
    const edges: [boolean, number, number][] = (["left", "right", "bottom", "top"] as const).map((side) => {
      const X = side === "left" || side === "right", back = { left: "right", bottom: "top" } as const;
      const shared = slabTops.reduce((a, t) => a + ((t.a === s.id && t.side === side) || (t.b === s.id && (side === "left" || side === "bottom") && t.side === back[side]) ? t.along : 0), 0) / 1000;
      return [panel.cont[side], (X ? wy : wx) - shared, X ? wx : wy];
    });
    for (const [cont, edgeLen, spanAcross] of edges) {
      if (!cont || edgeLen < 0.3) continue;
      add({ element: "slab", mark: s.id, bar: "top-edges", dia: s.top.dia, shape: "hooked", perMember: perWidth(s.top, edgeLen), members: 1, length: spanAcross / 4 + (lap * s.top.dia) / 2000 + (HOOK * s.top.dia) / 1000 });
    }
    // the top steel along the outer edges (slabDetailing.ts: what the slab sheet shows): hooked at both ends
    for (const e of edgeTops(panel, s))
      add({ element: "slab", mark: s.id, bar: "top-outer", slabTop: e.side, dia: e.bars.dia, shape: "hooked", perMember: perWidth(e.bars, e.edge / 1000), members: 1, length: e.reach / 1000 + (2 * HOOK * e.bars.dia) / 1000 });
  }
  // ---- the bars round the openings, top and bottom, as the slab sheet draws them
  for (const t of openingTrimmers(layout, design.slabs))
    add({ element: "slab", mark: `OP${t.opening + 1}`, bar: "trimmer", dia: t.dia, shape: "straight", perMember: 2 * t.count, members: 1, length: t.length / 1000 });
  // ---- the drop panels of a flat slab: their bottom mesh, both ways, bent up into the slab at its ends
  for (const p of design.punching ?? []) {
    if (!p.panel) continue;
    const X = (p.panel.max.x - p.panel.min.x) / 1000, Y = (p.panel.max.y - p.panel.min.y) / 1000, m = p.panel.mesh, ends = (2 * p.panel.extra) / 1000 + (lap * m.dia) / 1000;
    add({ element: "slab", mark: `DP-${p.id}`, bar: "bottom-x", dia: m.dia, shape: "bent", perMember: Math.ceil(m.count * Y) + 1, members: 1, length: X + ends });
    add({ element: "slab", mark: `DP-${p.id}`, bar: "bottom-y", dia: m.dia, shape: "bent", perMember: Math.ceil(m.count * X) + 1, members: 1, length: Y + ends });
  }
  // ---- the top bars over the columns that stand inside a hollow-block panel, both ways
  for (const p of design.punching ?? []) for (const way of ["x", "y"] as const) {
    const b = p.ribs?.top?.[way];
    if (!b) continue;
    const cut = headBarCut(b, way, design.slabThickness);
    add({ element: "slab", mark: `TH-${p.id}`, bar: `top-${way}`, dia: b.bars.dia, shape: b.bent ? "bent" : "straight", perMember: cut.count, members: 1, length: cut.length / 1000 });
  }
  // ---- the stirrups that carry punching at a flat slab's columns, and the bars at their corners
  for (const p of design.punching ?? []) if (p.stirrups)
    for (const q of stirrupPieces(p.stirrups))
      add({ element: "slab", mark: `PS-${p.id}`, bar: q.kind === "bar" ? "punching-bar" : q.kind === "inner" ? "punching-inner" : "punching-stirrup", dia: q.dia, shape: q.kind === "bar" ? "straight" : "stirrup", perMember: q.count, members: 1, length: q.length, ...(q.dims ? { dims: q.dims } : {}) });
  // ---- hanger stirrups where a beam off the grid rests on a beam: closed, the size of the carrying beam
  for (const sb of design.slopedBeams ?? []) for (const s of sb.supports) {
    if (!s.hangers) continue;
    const carrier = s.kind === "beam" ? design.beams.find((x) => x.id === s.ref) : (design.slopedBeams ?? []).find((x) => x.id === s.ref);
    const cb = carrier ? ("b0" in carrier ? carrier.b0 : carrier.b) : 250, ch = carrier?.h ?? 600;
    add({ element: "beam", mark: `${sb.id}→${s.ref ?? ""}`, bar: "hanger-stirrup", dia: s.hangers.dia, shape: "stirrup", perMember: s.hangers.count, members: 1, length: (2 * (cb + ch) - 8 * BEAM_COVER) / 1000 + (2 * HOOK * s.hangers.dia) / 1000, dims: `${cb - 2 * BEAM_COVER}×${ch - 2 * BEAM_COVER}` });
  }
  // ---- the stairs' landing beams: bottom and top bars its whole span, stirrups along it
  // (those only other floors have: once in the whole building's schedule, each on its own storeys)
  const more = foundation ? design.floorStairs ?? [] : [], stairs = [...(design.stairs ?? []), ...more.map((q) => q.design)];
  for (const st of stairs) {
    const lb = st.landingBeam;
    if (!lb?.ok) continue;
    const L = lb.span / 1000, anchor = (dia: number) => (lap * dia) / 1000, mark = `${st.id}-LB`;
    add({ element: "stair", mark, bar: "bottom", dia: lb.bottom.dia, shape: "hooked", perMember: lb.bottom.count, members: 1, length: L + anchor(lb.bottom.dia) + (2 * HOOK * lb.bottom.dia) / 1000 });
    add({ element: "stair", mark, bar: "top", dia: lb.top.dia, shape: "hooked", perMember: lb.top.count, members: 1, length: L + anchor(lb.top.dia) + (2 * HOOK * lb.top.dia) / 1000 });
    const sq = stirrupOf(lb.stirrups);
    add({ element: "stair", mark, bar: "stirrup", dia: sq.dia, shape: "stirrup", perMember: Math.ceil(sq.perM * L) + 1, members: 1, length: (2 * (lb.b + lb.h) - 8 * BEAM_COVER) / 1000 + (2 * HOOK * sq.dia) / 1000, dims: `${lb.b - 2 * BEAM_COVER}×${lb.h - 2 * BEAM_COVER}` });
  }
  // ---- stairs: per flight, main bars along the slope, distribution across, top at both ends
  for (const st of stairs) {
    const stair = layout.stairs?.find((k) => k.id === st.id) ?? more.find((q) => q.stair.id === st.id)?.stair;
    const flights = stair?.flights.length ?? 1;
    const slopeLen = Math.hypot(st.span, (st.riser * st.span) / Math.max(1, st.going)) / 1000; // m along the waist
    const W = st.width / 1000;
    add({ element: "stair", mark: st.id, bar: "bottom", dia: st.main.dia, shape: "bent", perMember: Math.ceil(st.main.count * W) + 1, members: flights, length: slopeLen + (lap * st.main.dia) / 1000 });
    add({ element: "stair", mark: st.id, bar: "bottom-x", dia: st.distribution.dia, shape: "straight", perMember: Math.ceil(st.distribution.count * slopeLen) + 1, members: flights, length: W - 0.05 });
    add({ element: "stair", mark: st.id, bar: "top", dia: st.top.dia, shape: "hooked", perMember: 2 * (Math.ceil(st.top.count * W) + 1), members: flights, length: st.span / 4000 + (lap * st.top.dia) / 1000 });
  }

  // ---- balconies: top bars over the beam (out to the tip + back into the floor), bottom mesh
  for (const c of design.cantilevers ?? []) {
    const P = c.projection / 1000, W = c.length / 1000;
    add({ element: "cantilever", mark: c.id, bar: "top", dia: c.top.dia, shape: "hooked", perMember: Math.ceil(c.top.count * W) + 1, members: 1, length: P + c.anchorBack / 1000 + (2 * HOOK * c.top.dia) / 1000 });
    add({ element: "cantilever", mark: c.id, bar: "bottom-x", dia: c.bottom.dia, shape: "straight", perMember: Math.ceil(c.bottom.count * W) + 1, members: 1, length: P + (lap * c.bottom.dia) / 1000 });
    add({ element: "cantilever", mark: c.id, bar: "bottom-y", dia: c.bottom.dia, shape: "straight", perMember: Math.ceil(c.bottom.count * P) + 1, members: 1, length: W - 0.05 });
  }

  // How many times each row is built: the typical floor's slabs, beams and
  // balconies on every floor but the roof; stairs on every storey; columns are
  // already per group of floors; the roof once.
  const roof = design.roof && floors > 1;
  // floors that differ from the design floor take their share of the floor slabs
  const others = roof ? design.otherFloors ?? [] : [];
  const otherSlabs = others.reduce((s, f) => s + f.count, 0);
  for (const r of rows) r.times = r.element === "column" ? 1 : r.element === "stair" ? more.find((q) => q.design.id === r.mark.replace("-LB", ""))?.count ?? floors - (inputs.site?.rooms ? 1 : 0) : roof ? Math.max(0, floors - 1 - otherSlabs) : floors;
  // the beams off the grid and the balconies are on every floor with this plan — the roof too, when it is built on this plan
  // (it has no rows of its own for them)
  const roofOn = design.roof?.floor, here = Math.max(0, floors - otherSlabs - (roof && roofOn !== undefined ? 1 : 0));
  const offGrid = new Set((design.slopedBeams ?? []).flatMap((sb) => [sb.id, ...sb.supports.map((s) => `${sb.id}→${s.ref ?? ""}`)]));
  for (const r of rows) if (r.element === "cantilever" || (r.element === "beam" && offGrid.has(r.mark))) r.times = here;
  if (roof) {
    const rs = barSchedule(roofPlan(layout, design), { ...design, slabs: design.roof!.slabs, beams: design.roof!.beams, punching: design.roof!.punching, stairs: [], cantilevers: [], slopedBeams: undefined, roof: undefined, otherFloors: undefined, transfers: undefined, lateral: undefined }, { ...inputs, floors: 1 }, []);
    for (const r of rs.rows) rows.push({ ...r, mark: `R-${r.mark}`, times: 1 });
  }
  // each different floor: its own slabs and beams, on as many slabs as it has (marks F1-…, F2-…)
  others.forEach((f, k) => {
    const fs = barSchedule(
      f.layout,
      { ...design, slabs: f.slabs, beams: f.beams, punching: f.punching, slabThickness: f.slabThickness, thinSlabThickness: f.thinSlabThickness, system: f.system, stairs: [], cantilevers: f.cantilevers ?? [], slopedBeams: f.slopedBeams, roof: undefined, basement: undefined, otherFloors: undefined, transfers: undefined, lateral: undefined },
      { ...inputs, floors: 1 },
      [],
    );
    for (const r of fs.rows) {
      // its balconies and its beams off the grid are on the roof too, when the roof is built on this plan
      const onRoof = roofOn === k && (r.element === "cantilever" || (r.element === "beam" && (f.slopedBeams ?? []).some((sb) => r.mark === sb.id || r.mark.startsWith(`${sb.id}→`))));
      rows.push({ ...r, mark: `F${k + 1}-${r.mark}`, times: f.count + (onRoof ? 1 : 0) });
    }
  });
  // the basement: its roof (the ground floor slab) once, and the retaining walls all round
  if (design.basement) {
    const bs = barSchedule(design.basement.layout ?? layout, { ...design, slabs: design.basement.slabs, beams: design.basement.beams, punching: design.basement.punching, stairs: [], cantilevers: [], slopedBeams: undefined, roof: undefined, basement: undefined, otherFloors: undefined, transfers: undefined, lateral: undefined }, { ...inputs, floors: 1 }, []);
    for (const r of bs.rows) rows.push({ ...r, mark: `BS-${r.mark}`, times: 1 });
    const w = design.basement.wall;
    const P = w.perimeter, H = w.H / 1000;
    const before = rows.length;
    add({ element: "wall", mark: "W", bar: "vertical", dia: w.outside.dia, shape: "hooked", perMember: Math.ceil(w.outside.count * P), members: 1, length: H + (lap * w.outside.dia) / 1000 + (2 * HOOK * w.outside.dia) / 1000 });
    add({ element: "wall", mark: "W", bar: "vertical", dia: w.inside.dia, shape: "hooked", perMember: Math.ceil(w.inside.count * P), members: 1, length: H + (lap * w.inside.dia) / 1000 + (2 * HOOK * w.inside.dia) / 1000 });
    // horizontal bars on both faces: bars of 12 m at most, lapped (they were one bar the wall's whole length: P-289)
    const hz = supplied(P, (lap * w.horizontal.dia) / 1000);
    add({ element: "wall", mark: "W", bar: "bottom-x", dia: w.horizontal.dia, shape: "straight", perMember: 2 * Math.ceil(w.horizontal.count * H) * hz.pieces, members: 1, length: hz.each });
    for (const r of rows.slice(before)) r.times = 1;
  }
  // the site works, once
  if (foundation && design.site) {
    // (a run longer than 12 m is several bars lapped — it was written as one bar of the run's whole length: P-289)
    const S = design.site, before = rows.length, bent = (dia: number) => (lap * dia + 2 * HOOK * dia) / 1000, long = (L: number, dia: number) => supplied(L, (lap * dia) / 1000);
    const mat = (element: "wall" | "slab", mark: string, bar: "vertical" | "bottom" | "top", b: { count: number; dia: number }, spread: number, length: number) => add({ element, mark, bar, dia: b.dia, shape: "hooked", perMember: Math.ceil(b.count * spread) + 1, members: 1, length });
    for (const w of S.walls) {
      if (!w.ok) continue; // not adequate: the bars in its design only hold the place (DL-03)
      mat("wall", w.mark, "vertical", w.earth, w.length, w.Hw / 1000 + bent(w.earth.dia)); mat("wall", w.mark, "vertical", w.inner, w.length, w.Hw / 1000 + bent(w.inner.dia));
      { const r = long(w.length, w.horizontal.dia); add({ element: "wall", mark: w.mark, bar: "bottom-x", dia: w.horizontal.dia, shape: "straight", perMember: 2 * (Math.ceil((w.horizontal.count * w.Hw) / 1000) + 1) * r.pieces, members: 1, length: r.each }); }
    }
    const slab = (mark: string, s: { span: number; main: BarSet; top: BarSet; spread: BarSet }, wide: number) => {
      const L = s.span / 1000 + 0.25;
      mat("slab", mark, "bottom", s.main, wide, L); mat("slab", mark, "top", s.top, wide, L);
      { const r = long(wide, s.spread.dia); add({ element: "slab", mark, bar: "bottom-x", dia: s.spread.dia, shape: "straight", perMember: 2 * (Math.ceil(s.spread.count * L) + 1) * r.pieces, members: 1, length: r.each }); }
    };
    const beam = (g: NonNullable<typeof S.pool>["beams"][number]) => {
      if (!g.ok) return;
      const L = g.span / 1000, sq = stirrupOf(g.stirrups);
      for (const [bar, b] of [["bottom", g.bottom], ["top", g.top]] as const) add({ element: "beam", mark: g.mark, bar, dia: b.dia, shape: "hooked", perMember: b.count, members: 1, length: L + bent(b.dia) });
      const side = sideBarsOf(g.h);
      if (side) add({ element: "beam", mark: g.mark, bar: "side", dia: side.dia, shape: "straight", perMember: side.count, members: 1, length: L + (lap * side.dia) / 1000 });
      add({ element: "beam", mark: g.mark, bar: "stirrup", dia: sq.dia, shape: "stirrup", perMember: Math.ceil(sq.perM * L) + 1, members: 1, length: (2 * (g.b + g.h) - 8 * BEAM_COVER) / 1000 + (2 * HOOK * sq.dia) / 1000, dims: `${g.b - 2 * BEAM_COVER}×${g.h - 2 * BEAM_COVER}` });
    };
    if (S.ramp) {
      const on = Math.hypot(S.ramp.length, S.ramp.drop) / 1000, H = S.ramp.drop / 2000;
      slab("RS1", S.ramp, on);
      add({ element: "wall", mark: "RW3", bar: "vertical", dia: S.ramp.walls.bars.dia, shape: "hooked", perMember: 2 * (Math.ceil((S.ramp.walls.bars.count * S.ramp.length) / 1000) + 1), members: 1, length: H + bent(S.ramp.walls.bars.dia) });
      { const r = long(S.ramp.length / 1000, S.ramp.walls.bars.dia); add({ element: "wall", mark: "RW3", bar: "bottom-x", dia: S.ramp.walls.bars.dia, shape: "straight", perMember: 2 * (Math.ceil(S.ramp.walls.bars.count * H) + 1) * r.pieces, members: 1, length: r.each }); }
    }
    for (const b of S.bridges) { slab(b.mark, b, b.width / 1000); slab(`${b.mark}-ST`, { ...b, span: b.steps * 300 + 300 }, b.width / 1000); if (b.beam) beam(b.beam); }
    if (S.pool) {
      const round = (2 * (S.pool.lx + S.pool.ly)) / 1000 + 0.8, H = (S.pool.wall.h + S.pool.base.t) / 1000;
      slab("PS1", S.pool.base, S.pool.ly / 1000 + 0.4);
      add({ element: "wall", mark: "PW1", bar: "vertical", dia: S.pool.wall.bars.dia, shape: "hooked", perMember: 2 * (Math.ceil(S.pool.wall.bars.count * round) + 1), members: 1, length: H + bent(S.pool.wall.bars.dia) });
      { const r = long(round, S.pool.wall.horizontal.dia); add({ element: "wall", mark: "PW1", bar: "bottom-x", dia: S.pool.wall.horizontal.dia, shape: "straight", perMember: 2 * (Math.ceil((S.pool.wall.horizontal.count * S.pool.wall.h) / 1000) + 1) * r.pieces, members: 1, length: r.each }); }
      S.pool.beams.forEach(beam);
    }
    for (const r of rows.slice(before)) r.times = 1;
  }
  // the foundations, once: footing meshes (legs bent up half the depth at both
  // ends) and tie beams (bars over the span + a lap into the starter zone, stirrups)
  if (foundation) {
    const before = rows.length;
    const ftypes = new Map<string, { f: FootingDesign; n: number }>();
    for (const f of foundation.footings) {
      const g = ftypes.get(f.type);
      if (g) g.n++;
      else ftypes.set(f.type, { f, n: 1 });
    }
    for (const { f, n } of ftypes.values()) {
      const L = f.L / 1000, B = f.B / 1000, leg = f.h / 2000, c = 0.1, acrossB = (q: BarSet) => barsAcross(q.count, f.B - 100), acrossL = (q: BarSet) => barsAcross(q.count, f.L - 100);
      add({ element: "footing", mark: f.type, bar: "bottom-x", dia: f.meshL.dia, shape: "hooked", perMember: acrossB(f.meshL), members: n, length: L - c + 2 * leg });
      add({ element: "footing", mark: f.type, bar: "bottom-y", dia: f.meshB.dia, shape: "hooked", perMember: acrossL(f.meshB), members: n, length: B - c + 2 * leg });
      // combined footing: top mesh along L (the hogging between the columns), distribution across
      if (f.top) {
        add({ element: "footing", mark: f.type, bar: "top", dia: f.top.dia, shape: "hooked", perMember: acrossB(f.top), members: n, length: L - c + 2 * leg });
        add({ element: "footing", mark: f.type, bar: "top", dia: f.meshB.dia, shape: "straight", perMember: acrossL(f.meshB), members: n, length: B - c });
      }
    }
    // the columns' starter bars in the footings / the raft (foundationDetailing.ts: what the detail sheets show)
    {
      const colOf = new Map(design.columns.map((c) => [c.id, c]));
      const depthOf = new Map<string, number>();
      for (const f of foundation.footings) for (const id of f.parts ? f.parts.map((q) => q.id) : [f.id]) depthOf.set(id, f.h);
      const groups = new Map<string, { n: number; st: ReturnType<typeof starterBars>; type: string }>();
      for (const c of design.columns) {
        const hF = foundation.raft ? foundation.raft.h : depthOf.get(c.id);
        if (!hF || !colOf.has(c.id)) continue;
        const st = starterBars(c.bars, hF, lap);
        const key = `${c.type}|${st.count}|${st.dia}|${st.length}`;
        const g = groups.get(key);
        if (g) g.n++; else groups.set(key, { n: 1, st, type: c.type });
      }
      for (const { n, st, type } of groups.values()) add({ element: "footing", mark: type, bar: "starter", dia: st.dia, shape: "hooked", perMember: st.count, members: n, length: st.length / 1000 });
    }
    // a raft: its bottom and top meshes, both ways, over its whole area — in 12 m
    // bars with a lap at every bar end (the largest steel quantity of the building)
    if (foundation.raft) {
      const r = foundation.raft;
      const bars = (m: { count: number; dia: number }) => Math.ceil((m.count * r.area * (1 + (lap * m.dia) / 1000 / 12)) / 12);
      for (const [bar, m] of [["bottom-x", r.bottom], ["bottom-y", r.bottom], ["top-x", r.top], ["top-y", r.top]] as const)
        add({ element: "footing", mark: "RAFT", bar, dia: m.dia, shape: "straight", perMember: bars(m), members: 1, length: 12 });
      // the bars added under the columns, by their marks
      const extras = new Map<string, { x: (typeof r.extra)[number]; n: number }>();
      for (const x of r.extra) { const g = extras.get(x.mark + x.dir); if (g) g.n++; else extras.set(x.mark + x.dir, { x, n: 1 }); }
      for (const { x, n } of extras.values()) add({ element: "footing", mark: `RAFT ${x.mark}`, bar: x.dir === "X" ? "bottom-x" : "bottom-y", dia: x.bars.dia, shape: "straight", perMember: x.count, members: n, length: (x.back + x.fore) / 1000 });
      // chairs holding the top mesh: Φ16, one per square metre, standing the raft's depth
      add({ element: "footing", mark: "RAFT", bar: "chair", dia: 16, shape: "hooked", perMember: Math.ceil(r.area), members: 1, length: r.h / 1000 + 0.6 });
    }    const tgroups = new Map<string, { t: TieBeamDesign; n: number }>();
    for (const t of foundation.ties) {
      const key = `${t.type}|${Math.round(t.length / 50)}`;
      const g = tgroups.get(key);
      if (g) g.n++;
      else tgroups.set(key, { t, n: 1 });
    }
    // (a type's rows together, as the beams')
    for (const { t, n } of [...tgroups.values()].sort((p, q) => p.t.type.localeCompare(q.t.type, "en", { numeric: true }))) {
      const L = t.length / 1000;
      add({ element: "tie-beam", mark: t.type, bar: "bottom", dia: t.bottom.dia, shape: "straight", perMember: t.bottom.count, members: n, length: L + (lap * t.bottom.dia) / 1000 });
      add({ element: "tie-beam", mark: t.type, bar: "top", dia: t.top.dia, shape: "straight", perMember: t.top.count, members: n, length: L + (lap * t.top.dia) / 1000 });
      const st = tieOf(t.stirrups);
      const perim = (2 * (t.b + t.h) - 8 * BEAM_COVER) / 1000 + (2 * HOOK * st.dia) / 1000;
      add({ element: "tie-beam", mark: t.type, bar: "stirrup", dia: st.dia, shape: "stirrup", perMember: Math.ceil((L * 1000) / st.s) + 1, members: n, length: perim, dims: `${t.b - 2 * BEAM_COVER}×${t.h - 2 * BEAM_COVER}` });
    }
    for (const r of rows.slice(before)) r.times = 1;
  }
  // the transfer beams, each once in the slab it is in: long bars its whole length, side bars, closed stirrups
  const beforeTransfers = rows.length;
  for (const t of builtTransfers(design)) {
    const L = t.span / 1000, st = stirrupOf(t.stirrups), count = Math.ceil(st.perM * L) + 1, tall = t.h - 2 * BEAM_COVER, wide = t.b0 - 2 * BEAM_COVER;
    for (const [bar, set] of [["bottom", t.bottom], ["top", t.top]] as const) {
      // between two columns: anchored in both; a cantilever: anchored past its column only
      const run = supplied(L + ((t.cantilever ? 1 : 2) * transferAnchor(t, set.dia, lap, bar)) / 1000 + (2 * HOOK * set.dia) / 1000, (lap * set.dia) / 1000);
      add({ element: "beam", mark: t.id, bar, dia: set.dia, shape: "hooked", perMember: set.count * run.pieces, members: 1, length: run.each });
    }
    const side = sideBarsOf(t.h);
    if (side) { const s = supplied(L + (lap * side.dia) / 1000, (lap * side.dia) / 1000); add({ element: "beam", mark: t.id, bar: "side", dia: side.dia, shape: "straight", perMember: side.count * s.pieces, members: 1, length: s.each }); }
    const closed = (w: number, per: number) => add({ element: "beam", mark: t.id, bar: "stirrup", dia: st.dia, shape: "stirrup", perMember: per * count, members: 1, length: (2 * (w + tall)) / 1000 + (2 * HOOK * st.dia) / 1000, dims: `${w}×${tall}` });
    closed(wide, 1);
    if (st.legs > 2) closed(innerStirrup(t.b0, st.legs), st.legs / 2 - 1);
  }
  for (const r of rows.slice(beforeTransfers)) r.times = 1;
  // the concrete walls round the lifts and stairs, storey by storey from the foundation up (lateral loads sheet): the end
  // bars and the web's own, spliced at every floor; the web's horizontal bars and the closed ties of the two ends
  const beforeWalls = rows.length, storeysOf = new Map<number, number>();
  for (const v of [...(inputs.basement ? [inputs.basement.height] : []), ...storeyHeights(inputs)]) storeysOf.set(v, (storeysOf.get(v) ?? 0) + 1);
  const wallFoot = foundation?.raft?.h ?? foundation?.footings.find((f) => f.core)?.h;
  for (const w of design.lateral?.walls ?? []) {
    const end = /(\d+)Φ(\d+)/.exec(w.ends), web = /Φ(\d+)@(\d+)/.exec(w.web);
    if (!end || !web) continue;
    const [n, d, dw, sw] = [+end[1], +end[2], +web[1], +web[2]], between = Math.max(0, w.length - 2 * w.endLength), across = 2 * Math.max(0, Math.ceil(between / sw) - 1);
    for (const [H, storeys] of storeysOf) {
      add({ element: "core-wall", mark: w.id, bar: "end-vertical", dia: d, shape: "straight", perMember: 2 * n, members: storeys, length: (H + lap * d) / 1000 });
      add({ element: "core-wall", mark: w.id, bar: "vertical", dia: dw, shape: "straight", perMember: across, members: storeys, length: (H + lap * dw) / 1000 });
      add({ element: "core-wall", mark: w.id, bar: "horizontal", dia: dw, shape: "hooked", perMember: 2 * (Math.ceil(H / sw) + 1), members: storeys, length: (w.length - 2 * BEAM_COVER + 2 * HOOK * dw) / 1000 });
      add({ element: "core-wall", mark: w.id, bar: "tie", dia: 8, shape: "stirrup", perMember: 2 * (Math.ceil(H / 100) + 1), members: storeys, length: (2 * (w.endLength + w.thickness) - 8 * BEAM_COVER + 2 * HOOK * 8) / 1000, dims: `${w.thickness - 2 * BEAM_COVER}×${w.endLength - 2 * BEAM_COVER}` });
    }
    // out of the foundation, where the platform designs one under it
    if (wallFoot) for (const [bars, dia] of [[2 * n, d], [across, dw]]) add({ element: "core-wall", mark: w.id, bar: "starter", dia, shape: "hooked", perMember: bars, members: 1, length: (wallFoot + lap * dia + HOOK * dia) / 1000 });
  }
  for (const r of rows.slice(beforeWalls)) r.times = 1;
  // the design floor's bars where no slab of the building has its plan (a mezzanine under a roof): nothing to cut
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].times === 0) rows.splice(i, 1);
  // bar marks: the rows numbered in the order of the schedule
  rows.forEach((r, i) => { r.no = i + 1; });
  const once = new Set(builtTransfers(design).map((t) => t.id));
  const floorKg = rows.filter((r) => !once.has(r.mark) && r.element !== "column" && !r.mark.startsWith("R-") && !r.mark.startsWith("BS-") && r.element !== "wall" && r.element !== "core-wall" && r.element !== "footing" && r.element !== "tie-beam").reduce((a, r) => a + r.weight, 0);
  const byDia = new Map<number, number>();
  for (const r of rows) byDia.set(r.dia, (byDia.get(r.dia) ?? 0) + r.weight * (r.times ?? 1));
  const byDiameter = [...byDia].sort((a, b) => a[0] - b[0]).map(([dia, kg]) => ({ dia, kg: Math.round(kg) }));
  const totalKg = rows.reduce((a, r) => a + r.weight * (r.times ?? 1), 0);
  return { rows, byDiameter, totalKg: Math.round(totalKg), floorKg: Math.round(floorKg), columnsKg: Math.round(columnsKg) };
}

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** What the file says besides its rows: the mark the Arabic sheets write beside each, and the piles, whose steel has no row. */
export interface BbsFileNotes { arMark?: (mark: string) => string; piles?: PileFoundation | null }
/** CSV of the bar schedule (BOM so Excel shows Arabic). */
export function barScheduleCsv(s: BarSchedule, label: (k: string) => string, floors: number, checks?: CheckStatus, more: BbsFileNotes = {}): string {
  const mark = (m: string) => { const ar = more.arMark?.(m) ?? m; return ar === m ? m : `${m} = ${ar}`; };
  const out: (string | number)[][] = [];
  if (checks) { const st = statusLines(checks); out.push([st.ar]); out.push([st.en]); out.push([]); }
  out.push([label("st.bbs.title")]);
  out.push(["No.", label("st.bbs.element"), label("st.bbs.mark"), label("st.bbs.bar"), "Φ", label("st.bbs.shape"), "a×b mm", label("st.bbs.perMember"), label("st.bbs.members"), label("st.bbs.length"), label("st.bbs.totalLength"), label("st.bbs.weight"), label("st.bbs.times"), label("st.bbs.weightAll")]);
  for (const r of s.rows)
    out.push([
      r.no ?? "", label(`st.bbs.el.${r.element}`), mark(r.mark), label(`st.bbs.b.${r.bar}`), r.dia, label(`st.bbs.sh.${r.shape}`), r.dims ?? "",
      r.perMember, r.members, r.length.toFixed(2), (r.perMember * r.members * r.length).toFixed(1), r.weight.toFixed(1),
      r.times ?? 1, (r.weight * (r.times ?? 1)).toFixed(1),
    ]);
  out.push([]);
  out.push([label("st.bbs.summary"), label("st.bbs.floors").replace("{n}", String(floors))]);
  out.push(["Φ", label("st.bbs.weightT")]);
  for (const d of s.byDiameter) out.push([d.dia, (d.kg / 1000).toFixed(2)]);
  out.push([label("st.bbs.total"), (s.totalKg / 1000).toFixed(2)]);
  if (more.piles) {
    const n = more.piles.caps.reduce((q, c) => q + c.piles.length, 0);
    out.push([], [`NOT IN THIS FILE: the steel of the ${n} piles. Their length is the soil report's; their bars are on the foundation sheet.`]);
    out.push([`غير مدرج في هذا الملف: حديد الخوازيق وعددها ${n}. طولها يحدده تقرير التربة، وتسليحها في لوحة الأساسات.`]);
  }
  return "﻿" + out.map((r) => r.map(cell).join(",")).join("\r\n");
}
