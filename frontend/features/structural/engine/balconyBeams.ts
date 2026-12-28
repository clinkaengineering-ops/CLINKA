// The beams that balconies twist. Where no floor slab stands behind a balcony's beam, the balcony's moment has nowhere to
// go but along the beam, by torsion, to the columns at its ends, which take it by bending. The beam is given closed
// stirrups and bars around it for that (torsion.ts), a bigger section where its strut is too weak, and the columns the
// moment — all inside the design, so that the 3-D analysis, the drawings and the bar schedule see the same beam.
//
// The ends are taken as held against turning by the columns; the torque goes half to the column under the floor and half
// to the one over it, all of it to the one under a top floor. It is needed for equilibrium: none is let go by cracking.
import { BEAM_COVER, withCode } from "./codes/active";
import { cantileverStrips, type Cantilever, type CantileverDesign } from "./cantilevers";
import { stirrupArea } from "./stirrups";
import { designTwist, twistEnds } from "./torsion";
import type { BarSet, BeamDesign, DesignInputs, DesignResult, Layout } from "./types";

export interface BeamNeed {
  /** the least section, mm */
  b: number;
  h: number;
  /** closed stirrups for the shear and the torsion */
  stirrups: string;
  /** bars for the torsion over those of bending, mm² */
  bottom: number;
  top: number;
  side: Pick<BarSet, "count" | "dia" | "label">;
  /** what they were designed for, kN·m and kN, and the bars in all */
  t: number;
  v: number;
  along: number;
}
export interface TwistNeeds {
  beams: Record<string, BeamNeed>;
  /** by the building's column: the moment of a typical storey and of the top one, bending it along X and along Y, kN·m */
  columns?: Record<string, { mX: number; mY: number; mXTop: number; mYTop: number }>;
  roof?: TwistNeeds;
  /** by the place in the result's otherFloors */
  floors?: Record<number, TwistNeeds>;
}

const ROUNDS = 6;

interface Floor {
  key: "main" | "roof" | number;
  layout: Layout;
  beams: BeamDesign[];
  balconies: CantileverDesign[];
  t: number;
  /** this floor's column ids → the building's */
  ids?: Record<string, string>;
}

/** the floors that have a balcony with no slab behind it */
function twistedFloors(layout: Layout, r: DesignResult): Floor[] {
  const out: Floor[] = [], loose = (c?: CantileverDesign[]) => (c ?? []).filter((q) => q.backed === false);
  const main = loose(r.cantilevers);
  if (main.length) out.push({ key: "main", layout, beams: r.beams, balconies: main, t: r.slabThickness });
  // the roof has only the parts of the floor that stand out under it, not the balconies
  const projects = main.filter((d) => layout.cantilevers?.find((c) => c.id === d.id)?.projects);
  if (r.roof && !r.roof.layout && projects.length) out.push({ key: "roof", layout, beams: r.roof.beams, balconies: projects, t: r.roof.slabThickness });
  r.otherFloors?.forEach((f, k) => { const own = loose(f.cantilevers); if (own.length) out.push({ key: k, layout: f.layout, beams: f.beams, balconies: own, t: f.slabThickness, ids: f.ids }); });
  return out;
}

/** each twisted beam's torque at its two ends, kN·m: the balconies of one side together, the worse of the two sides */
function torques(f: Floor, inputs: DesignInputs): Map<string, { start: number; end: number; ids: string[] }> {
  const m = new Map<string, { start: number; end: number; ids: string[] }>();
  for (const plus of [true, false]) {
    const side = new Map<string, { start: number; end: number; ids: string[] }>();
    for (const d of f.balconies) {
      const c = f.layout.cantilevers?.find((q) => q.id === d.id) as Cantilever | undefined, bm = f.layout.beams.find((b) => b.id === d.beamId);
      if (!c || !bm || c.side.startsWith("+") !== plus) continue;
      const [s] = cantileverStrips({ ...f.layout, cantilevers: [c] }, f.t, inputs), T = twistEnds(d.mu, s.from / 1000, s.to / 1000, bm.length / 1000), o = side.get(bm.id) ?? { start: 0, end: 0, ids: [] };
      side.set(bm.id, { start: o.start + T.start, end: o.end + T.end, ids: [...o.ids, d.id] });
    }
    for (const [id, s] of side) {
      const o = m.get(id);
      m.set(id, o ? { start: Math.max(o.start, s.start), end: Math.max(o.end, s.end), ids: [...o.ids, ...s.ids] } : s);
    }
  }
  return m;
}

/** side bars at the two faces for this much steel, no more than 30 cm apart */
function sideBars(as: number, h: number): BeamNeed["side"] {
  const pairs = Math.max(1, Math.ceil((h - 2 * BEAM_COVER - 40) / 300) - 1);
  for (const dia of [10, 12, 16, 18, 20]) {
    const n = 2 * Math.max(pairs, Math.ceil(as / 2 / ((Math.PI * dia * dia) / 4)));
    if (n <= 2 * Math.max(pairs, Math.floor(h / 120))) return { count: n, dia, label: `${n}Φ${dia}` };
  }
  const n = 2 * Math.ceil(as / 2 / ((Math.PI * 400) / 4));
  return { count: n, dia: 20, label: `${n}Φ20` };
}

/** what a beam needs for its torque, in its own section or the next one that stands; null: none does */
function needOf(b: BeamDesign, t: number, slab: number, inputs: DesignInputs): BeamNeed | null | "none" {
  const sizes: { b: number; h: number }[] = [{ b: b.b, h: b.h }];
  if (b.hidden) for (let w = b.b + 50; w <= 1200; w += 50) sizes.push({ b: w, h: b.h });
  const dropped: { b: number; h: number }[] = [];
  for (const w of [250, 300, 350, 400, 500, 600]) for (let h = Math.max(500, b.hidden ? slab : b.h); h <= 1000; h += 50) if (b.hidden || w >= b.b) dropped.push({ b: w, h });
  sizes.push(...dropped.sort((p, q) => p.b * p.h - q.b * q.h));
  for (const s of sizes) {
    const w = designTwist(t, b.vu, s.b, s.h, BEAM_COVER, inputs.fcu, inputs.fy);
    if (!w.needed) return "none";
    if (!w.ok) continue;
    const x = s.b - 2 * BEAM_COVER, y = s.h - 2 * BEAM_COVER, along = Math.ceil(w.along), across = (along * x) / (2 * (x + y));
    return { ...s, stirrups: w.stirrups, bottom: across, top: across, side: sideBars((along * y) / (x + y), s.h), t: Math.round(t * 10) / 10, v: Math.round(b.vu * 10) / 10, along };
  }
  return null;
}

/** the beam as it stands has what `n` asks for */
const holds = (b: BeamDesign, n: BeamNeed) =>
  !!b.twist && b.b >= n.b && b.h >= n.h && stirrupArea(b.stirrups) >= stirrupArea(n.stirrups) * 0.999 && b.twist.along >= n.along * 0.98 && !!b.side && b.side.count * b.side.dia ** 2 >= n.side.count * n.side.dia ** 2 * 0.98;

/**
 * The building designed until every beam a balcony twists, and the columns at its ends, have what the torque asks for.
 * A building with no such balcony is designed once, as it was.
 */
export function settleTwist(layout: Layout, inputs: DesignInputs, design: (inputs: DesignInputs) => DesignResult): DesignResult {
  let r = design(inputs);
  if (!twistedFloors(layout, r).length) return r;
  const n = Math.max(1, inputs.floors);
  let given: TwistNeeds = { beams: {} };
  for (let round = 0; ; round++) {
    const undone: string[] = [], done: string[] = [];
    let short = false;
    const next: TwistNeeds = { beams: {}, columns: {}, floors: {} };
    withCode(inputs.profile, () => {
      for (const f of twistedFloors(layout, r)) {
        const mark = typeof f.key === "number" ? `F${f.key + 1}-` : "", was = f.key === "main" ? given : f.key === "roof" ? given.roof : given.floors?.[f.key], beams: Record<string, BeamNeed> = {};
        for (const [id, T] of torques(f, inputs)) {
          const b = f.beams.find((q) => q.id === id), bm = f.layout.beams.find((q) => q.id === id)!, names = T.ids.map((k) => `${mark}${k} (${id})`);
          const need = b && b.stirrups !== "-" ? needOf(b, Math.max(T.start, T.end), f.t, inputs) : null;
          if (need === null) { if (f.key !== "roof") undone.push(...names); continue; }
          if (need === "none") { if (f.key !== "roof") done.push(...names); }
          else {
            // (never less than it was given, nor than the section the 3-D analysis left it: the next design starts there)
            const o = was?.beams[id];
            beams[id] = { ...need, b: Math.max(need.b, b!.hidden && need.h > b!.h ? 0 : b!.b, o && o.h === need.h ? o.b : 0), h: Math.max(need.h, b!.h), along: Math.max(need.along, o?.along ?? 0), bottom: Math.max(need.bottom, o?.bottom ?? 0), top: Math.max(need.top, o?.top ?? 0) };
            if (!holds(b!, need)) { short = true; if (round === ROUNDS && f.key !== "roof") undone.push(...names); }
            if (f.key !== "roof" && !undone.includes(names[0])) done.push(...names);
          }
          for (const [end, m] of [[bm.a, T.start], [bm.b, T.end]] as const) {
            const c = f.layout.columns.find((q) => Math.hypot(q.at.x - end.x, q.at.y - end.y) < 300), col = c && (f.ids?.[c.id] ?? c.id);
            if (!col) { if (m > 1 && f.key !== "roof") undone.push(...names.filter((q) => !undone.includes(q))); continue; }
            const o = (next.columns![col] ??= { mX: 0, mY: 0, mXTop: 0, mYTop: 0 }), top = f.key === "roof" || n === 1;
            const k = bm.axis === "X" ? (top ? "mYTop" : "mY") : top ? "mXTop" : "mX";
            o[k] = Math.max(o[k], Math.ceil(top ? m : m / 2));
          }
        }
        if (f.key === "main") next.beams = beams;
        else if (f.key === "roof") next.roof = { beams };
        else next.floors![f.key] = { beams };
      }
    });
    const same = Object.entries(next.columns!).every(([id, m]) => { const o = given.columns?.[id]; return !!o && (["mX", "mY", "mXTop", "mYTop"] as const).every((k) => o[k] >= m[k]); });
    if ((!short && same) || round === ROUNDS) {
      const failed = [...new Set(undone)], well = [...new Set(done)].filter((q) => !failed.includes(q));
      const weak = r.columns.filter((c) => !c.ok && given.columns?.[c.id]).map((c) => c.id);
      const label = (d: CantileverDesign, mark: string) => ({ ...d, ...(d.backed === false && well.includes(`${mark}${d.id} (${d.beamId})`) ? { twisted: true } : {}) });
      const warnings = r.warnings.filter((w) => !w.startsWith("balcony-torsion:"));
      if (failed.length) warnings.push(`balcony-torsion:${failed.join("، ")}`);
      if (well.length) warnings.push(`balcony-torsion-designed:${well.join("، ")}`);
      if (weak.length) warnings.push(`balcony-torsion-column:${weak.join("، ")}`);
      return {
        ...r, warnings,
        ...(r.cantilevers ? { cantilevers: r.cantilevers.map((d) => label(d, "")) } : {}),
        ...(r.otherFloors ? { otherFloors: r.otherFloors.map((f, k) => (f.cantilevers ? { ...f, cantilevers: f.cantilevers.map((d) => label(d, `F${k + 1}-`)) } : f)) } : {}),
      };
    }
    // a column's moment never comes down between rounds
    for (const [id, m] of Object.entries(given.columns ?? {})) {
      const o = (next.columns![id] ??= { mX: 0, mY: 0, mXTop: 0, mYTop: 0 });
      for (const k of ["mX", "mY", "mXTop", "mYTop"] as const) o[k] = Math.max(o[k], m[k]);
    }
    given = next;
    r = design({ ...inputs, twistNeeds: given });
  }
}
