// Gravity analysis of a floor by sub-frames (ECP 203 / BS 8110 method): every
// continuous line of beams is a plane frame together with the columns just
// above and below it, their far ends fixed, no sway. Solved exactly by the
// stiffness method (frame2d.ts) for the live-load patterns that give the
// largest moments: live load on all spans, on alternate spans, and on the two
// spans beside each support. The envelope gives the beam moments and shears
// and the column moments of the typical storey; the top storey (columns below
// only) is solved too.
//
// When a column's long side direction is not known, the frame is solved both
// ways and the worse result kept.
import type { BeamDesign, Column, ColumnDesign, DesignInputs, Layout } from "./types";
import { analyzeFrame, endHogging, maxSagging, nodeReaction, type FrameMember, type FrameNode } from "./frame2d";
import { PATTERN_UNLOADED_DEAD, concreteE } from "./codes/active";

export interface BeamForces {
  /** largest hogging moment at the start / end support, kN·m */
  mNegStart: number;
  mNegEnd: number;
  /** largest sagging moment in the span, kN·m */
  mPos: number;
  /** largest shear, kN */
  vu: number;
  /** total line load the analysis used (full load), kN/m */
  w: number;
}

export interface ColumnFrameMoments {
  /** moment at the floor joint in the column, typical storey (columns above and below), frame along X / Y, kN·m */
  mX: number;
  mY: number;
  /** same for the top storey (column below only) */
  mXTop: number;
  mYTop: number;
}

export interface GravityAnalysis {
  beams: Map<string, BeamForces>;
  columns: Map<string, ColumnFrameMoments>;
  /** plane frames solved and load cases per frame (for the report) */
  frames: number;
  solves: number;
  /** beams resting on other beams: reactions carried onto girders */
  transfers: number;
}

const FIXED: [boolean, boolean, boolean] = [true, true, true];

export interface FrameOptions {
  /**
   * Flat slab (equivalent frame): the slab meets the column only over its
   * width, and the slab beside the column twists. The columns' stiffness is
   * replaced by the equivalent column's: 1/Kec = 1/ΣKc + 1/Kt, with
   * Kt = Σ 9 E C / (l2 (1 − c2/l2)³), C = (1 − 0.63 x/y) x³ y / 3 (x = slab
   * thickness, y = column side along the frame).
   */
  equivalentColumns?: boolean;
  /**
   * Concentrated loads on beams of the grid from members that are not part of the grid's lines — the beams under
   * sloped walls and the beams the engineer drew, where they rest on a grid beam (slopedBeams.ts): beam id → the
   * loads, each at its place along the beam's axis (m, the plan coordinate) with its ultimate value (kN).
   */
  extraPoints?: Map<string, { at: number; P: number; from: string }[]>;
  /**
   * Columns that pass a floor unheld (a hall open to the floor below): column id → the real height below this floor,
   * mm. Taken as one storey high they would be twice as stiff as they are and draw a moment they never get.
   */
  unbraced?: Map<string, number>;
}

export function analyzeGravityFrames(
  layout: Layout,
  beams: BeamDesign[],
  columns: Pick<ColumnDesign, "id" | "b" | "t">[],
  t: number,
  inputs: DesignInputs,
  opts: FrameOptions = {},
): GravityAnalysis {
  const E = concreteE(inputs.fcu) * 1000; // kN/m²
  const H = inputs.floorHeight / 1000;
  const dById = new Map(beams.map((b) => [b.id, b]));
  const size = new Map(columns.map((c) => [c.id, c]));
  const colAt = new Map(layout.columns.map((c) => [`${c.xi},${c.yi}`, c]));
  const xs = layout.grid.x.map((g) => g.pos / 1000), ys = layout.grid.y.map((g) => g.pos / 1000);

  const beamOut = new Map<string, BeamForces>();
  const colOut = new Map<string, ColumnFrameMoments>();
  const colRec = (id: string) => {
    if (!colOut.has(id)) colOut.set(id, { mX: 0, mY: 0, mXTop: 0, mYTop: 0 });
    return colOut.get(id)!;
  };
  let frames = 0, solves = 0;

  // continuous lines of beams: same axis and grid line, touching end to end
  const lines = new Map<string, typeof layout.beams>();
  for (const bm of layout.beams) {
    if (!dById.has(bm.id)) continue;
    const k = `${bm.axis}|${bm.line}`;
    if (!lines.has(k)) lines.set(k, []);
    lines.get(k)!.push(bm);
  }
  const chains: (typeof layout.beams)[] = [];
  for (const list of lines.values()) {
    const sorted = [...list].map((b) => (b.from <= b.to ? b : { ...b, from: b.to, to: b.from })).sort((a, b) => a.from - b.from);
    let cur: typeof layout.beams = [];
    for (const b of sorted) {
      if (cur.length && cur[cur.length - 1].to !== b.from) {
        chains.push(cur);
        cur = [];
      }
      cur.push(b);
    }
    if (cur.length) chains.push(cur);
  }

  // A beam end with no column, where another beam runs through, rests on that
  // beam (the girder): a spring support (the girder's stiffness there), and its
  // reaction goes onto the girder as a point load. Solved three times so the
  // reactions reach girders that themselves rest on girders.
  const girderAt = (dir: "X" | "Y", line: number, k: number) =>
    layout.beams.find((g) => dById.has(g.id) && g.axis !== dir && g.line === k && Math.min(g.from, g.to) < line && Math.max(g.from, g.to) > line);
  const gridPos = (axis: "X" | "Y", k: number) => (axis === "X" ? xs[k] : ys[k]);
  /** the short overhang a line rests on at a corner of the floor with no column (beamEnds.ts) */
  const cornerHolder = (dir: "X" | "Y", line: number, k: number) =>
    layout.beams.find((g) => dById.has(g.id) && g.axis !== dir && g.line === k && ((g.corner?.a === "holds" && g.from === line) || (g.corner?.b === "holds" && g.to === line)));
  let pointLoads = new Map<string, { at: number; P: number; from: string }[]>(); // girder id → loads at a grid position (m)
  let reactions = pointLoads;

  const TIP_REACH = 0.5, TIP_IN = 0.001; // m
  const PASSES = 3;
  for (let pass = 0; pass < PASSES; pass++) {
  const last = pass === PASSES - 1;
  pointLoads = reactions;
  if (opts.extraPoints?.size) {
    // with the reactions of the lines that rest on girders: what rests on the grid from outside it
    pointLoads = new Map(reactions);
    for (const [id, list] of opts.extraPoints) pointLoads.set(id, [...(pointLoads.get(id) ?? []), ...list]);
  }
  reactions = new Map();
  if (last) { beamOut.clear(); colOut.clear(); }
  for (const chain of chains) {
    const dir = chain[0].axis;
    const line = chain[0].line;
    const idx = [chain[0].from, ...chain.map((b) => b.to)];
    const pos = idx.map((k) => (dir === "X" ? xs[k] : ys[k]));
    // an end taken to a sloped edge beam is where the beam really ends, not at the axis
    const firstB = chain[0], lastB = chain[chain.length - 1];
    const mm = (p: { x: number; y: number }) => (dir === "X" ? p.x : p.y) / 1000;
    const tip = [false, false];
    if (firstB.onSloped) { const lo = mm(firstB.a) <= mm(firstB.b) ? "a" : "b"; if (firstB.onSloped[lo]) { pos[0] = mm(firstB[lo]); tip[0] = firstB.onSloped[lo] === "holds"; } }
    if (lastB.onSloped) { const hi = mm(lastB.a) <= mm(lastB.b) ? "b" : "a"; if (lastB.onSloped[hi]) { pos[pos.length - 1] = mm(lastB[hi]); tip[1] = lastB.onSloped[hi] === "holds"; } }
    // the overhang carrying another beam at a corner of the floor: its tip is free
    const endOf = (b: (typeof chain)[number], k: number) => b.corner?.[k === b.from ? "a" : "b"];
    if (endOf(firstB, idx[0]) === "holds") tip[0] = true;
    if (endOf(lastB, idx[idx.length - 1]) === "holds") tip[1] = true;
    // a beam between columns that are not on one line runs slantwise: it spans its real length, not that length's
    // projection on the axis (the plan coordinates along it are stretched by the same ratio)
    const stretch = chain.map((b, k) => (b.skew && pos[k + 1] > pos[k] ? Math.max(1, b.length / 1000 / (pos[k + 1] - pos[k])) : 1));
    const run = [pos[0]];
    chain.forEach((_, k) => run.push(run[k] + (pos[k + 1] - pos[k]) * stretch[k]));
    const cols: (Column | undefined)[] = idx.map((k) => colAt.get(dir === "X" ? `${k},${line}` : `${line},${k}`));
    const girders = idx.map((k, n) => (cols[n] ? undefined : girderAt(dir, line, k) ?? cornerHolder(dir, line, k)));
    if (!cols.some(Boolean) && !girders.some(Boolean)) continue; // nothing holds this line up
    // the column side along the frame: from the architect's drawing, else both ways
    const unknown = cols.some((c) => c && !(c.arch && c.arch.w !== c.arch.h) && size.get(c.id) && size.get(c.id)!.b !== size.get(c.id)!.t);
    const variants = unknown ? (["long", "short"] as const) : (["known"] as const);
    const along = (c: Column, v: "long" | "short" | "known") => {
      const s = size.get(c.id);
      const b = (s?.b ?? 250) / 1000, tt = (s?.t ?? 400) / 1000;
      const lo = Math.min(b, tt), hi = Math.max(b, tt);
      if (c.arch && c.arch.w !== c.arch.h) {
        const longAlongX = c.arch.w > c.arch.h;
        return (dir === "X") === longAlongX ? { d: hi, w: lo } : { d: lo, w: hi };
      }
      return v === "short" ? { d: lo, w: hi } : { d: hi, w: lo };
    };
    if (last) frames++;
    const spans = chain.length;
    // spring stiffness of each girder where this line rests on it: 3 E I L / (a² b²)
    const springs = girders.map((g) => {
      if (!g) return 0;
      const d = dById.get(g.id)!;
      const EIg = (E * (d.b / 1000) * (d.h / 1000) ** 3) / 12;
      const g0 = gridPos(g.axis, Math.min(g.from, g.to)), g1 = gridPos(g.axis, Math.max(g.from, g.to));
      const at = gridPos(g.axis, line);
      if (g.corner && (Math.abs(at - g0) < 1e-6 || Math.abs(at - g1) < 1e-6)) return (3 * EIg) / (g1 - g0) ** 3; // at the tip of an overhang
      const a = Math.max(0.05, at - g0), b = Math.max(0.05, g1 - at);
      return (3 * EIg * (g1 - g0)) / (a * a * b * b);
    });
    const wTot = chain.map((b) => dById.get(b.id)!.wu);
    const wLive = chain.map((b) => Math.min(dById.get(b.id)!.wl ?? 0, dById.get(b.id)!.wu));
    // live-load patterns: all, alternate (both ways), the two spans beside each inner support
    const patterns: boolean[][] = [chain.map(() => true)];
    if (spans > 1) {
      patterns.push(chain.map((_, k) => k % 2 === 0), chain.map((_, k) => k % 2 === 1));
      for (let k = 0; k + 1 < spans; k++) patterns.push(chain.map((_, s) => s === k || s === k + 1));
    }
    for (const v of variants) {
      for (const top of [false, true]) {
        // nodes: the beam joints, then column far ends
        // column joints free, girder joints on springs, other ends held (flagged by the layout)
        const nodes: FrameNode[] = run.map((p, k) => ({ x: p, y: 0, fix: [true, !cols[k] && !girders[k] && !(k === 0 && tip[0]) && !(k === pos.length - 1 && tip[1]), false], spring: girders[k] ? springs[k] : undefined }));
        const colMembers: { k: number; member: number; id: string }[] = [];
        const members: FrameMember[] = chain.map((b, k) => {
          const d = dById.get(b.id)!;
          const I = ((d.b / 1000) * (d.h / 1000) ** 3) / 12;
          // beams resting on this one: their reactions, at their positions along it
          const points = (pointLoads.get(b.id) ?? [])
            .map((q) => {
              // What a bracket carries sits at its very tip, or a few centimetres past it (where the two centre lines
              // cross): it is taken at the tip. It was left out, and the bracket designed for its own weight only.
              const a = (q.at - pos[k]) * stretch[k], len = run[k + 1] - run[k];
              if (k === 0 && tip[0] && a > -TIP_REACH && a < TIP_IN) return { a: TIP_IN, P: q.P };
              if (k === spans - 1 && tip[1] && a > len - TIP_IN && a < len + TIP_REACH) return { a: len - TIP_IN, P: q.P };
              return { a, P: q.P };
            })
            .filter((q) => q.a > 1e-6 && q.a < run[k + 1] - run[k] - 1e-6);
          return { i: k, j: k + 1, EI: E * I, EA: E * (d.b / 1000) * (d.h / 1000), points };
        });
        cols.forEach((c, k) => {
          if (!c) return;
          const { d, w } = along(c, v);
          const Hb = Math.max(H, (opts.unbraced?.get(c.id) ?? 0) / 1000); // the column below: down to where it is held
          let EI = (E * w * d ** 3) / 12;
          const EA = E * w * d;
          if (opts.equivalentColumns) {
            // strip width at this joint (the spans either side), transverse span l2
            const near = [chain[k - 1], chain[k]].filter(Boolean).map((b) => dById.get(b!.id)!.b / 1000);
            const l2 = Math.max(...near, w + 0.1);
            const x = t / 1000, y = d;
            const [xs_, ys_] = x <= y ? [x, y] : [y, x];
            const C = (1 - (0.63 * xs_) / ys_) * (xs_ ** 3 * ys_) / 3;
            const Kt = 2 * ((9 * E * C) / (l2 * (1 - w / l2) ** 3));
            const sumKc = (4 * EI) / Hb + (top ? 0 : (4 * EI) / H);
            EI *= 1 / (1 + sumKc / Kt); // Kec / ΣKc
          }
          nodes.push({ x: run[k], y: -Hb, fix: FIXED });
          colMembers.push({ k, member: members.length, id: c.id });
          members.push({ i: nodes.length - 1, j: k, EI, EA }); // below: base → joint
          if (!top) {
            nodes.push({ x: run[k], y: H, fix: FIXED });
            members.push({ i: k, j: nodes.length - 1, EI, EA }); // above: joint → top
          }
        });
        for (const pat of patterns) {
          const loaded = members.map((m, mi) => {
            if (mi >= spans) return m;
            const dead = wTot[mi] - wLive[mi];
            return { ...m, w: pat[mi] ? wTot[mi] : dead * (patterns.length > 1 ? PATTERN_UNLOADED_DEAD : 1) };
          });
          const r = analyzeFrame(nodes, loaded);
          solves++;
          // all spans loaded, typical storey: what this line puts on its girders
          if (pat === patterns[0] && !top) {
            girders.forEach((g, k) => {
              if (!g) return;
              const R = Math.max(0, nodeReaction(r, loaded, k));
              const at = gridPos(g.axis, line); // where it sits along the girder
              const list = reactions.get(g.id) ?? [];
              const same = list.find((q) => Math.abs(q.at - at) < 1e-6 && q.from === `${dir}${line}`);
              if (same) same.P = Math.max(same.P, R); // the worse of the column variants
              else list.push({ at, P: R, from: `${dir}${line}` });
              reactions.set(g.id, list);
            });
          }
          chain.forEach((b, k) => {
            const e = r.members[k];
            const hog = endHogging(e);
            const o = beamOut.get(b.id) ?? { mNegStart: 0, mNegEnd: 0, mPos: 0, vu: 0, w: wTot[k] };
            o.mNegStart = Math.max(o.mNegStart, hog.i);
            o.mNegEnd = Math.max(o.mNegEnd, hog.j);
            o.mPos = Math.max(o.mPos, maxSagging(e));
            o.vu = Math.max(o.vu, Math.abs(e.Vi), Math.abs(e.Vj));
            beamOut.set(b.id, o);
          });
          for (const cm of colMembers) {
            const m = Math.abs(r.members[cm.member].Mj); // the column below, at the floor joint
            const rec = colRec(cm.id);
            if (dir === "X") {
              if (top) rec.mXTop = Math.max(rec.mXTop, m);
              else rec.mX = Math.max(rec.mX, m);
            } else if (top) rec.mYTop = Math.max(rec.mYTop, m);
            else rec.mY = Math.max(rec.mY, m);
          }
        }
      }
    }
  }
  }
  const transfers = [...pointLoads.values()].reduce((s, l) => s + l.length, 0);
  return { beams: beamOut, columns: colOut, frames, solves, transfers };
}
