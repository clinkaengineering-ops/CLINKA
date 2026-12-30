// The floors the building really has, bottom to top — one list for the sheets, the quantities, the checks and the page.
//
// The design works on one "design floor" plus what differs from it: the roof (lighter), the floors with a plan of
// their own (a mezzanine, a set-back), the ground slab over a basement. Showing "the design floor" as if it were a
// floor of the building was wrong twice: a two-slab building whose only floor is a mezzanine has NO slab with the
// design floor's plan, and a one-storey building's design floor is its roof. Here every entry is a slab that is
// built, with the storeys it covers, its plan, its beams, its slabs, its loads and the columns that stand under it.
import { BASEMENT, ROOF, withCode } from "./codes/active";
import { floorSequence } from "./floorDesign";
import { columnLevels, type ColumnTypeLevels } from "./levels";
import { siteDatum, slabLevels, storeyHeights } from "./storeys";
import { roofLayoutOf } from "./design";
import type { DesignInputs, DesignResult, Layout, OtherFloorDesign } from "./types";

export type RealFloorKind = "ground" | "typical" | "other" | "roof";

export interface RealFloor {
  /** GF (the ground slab over a basement), F (the design floor's slabs), O1, O2 … (floors with their own plan), R (the roof) */
  key: string;
  kind: RealFloorKind;
  /** the slabs of the building with this plan: 1 = the ceiling of the ground floor … n = the roof; 0 = the slab over the basement */
  slabs: number[];
  /** which slab it is, in words */
  title: { en: string; ar: string };
  /** the plan it comes from, when it is one of its own (the title the engineer's drawing gives it) */
  plan?: string;
  /** levels of its slabs above the ground floor's, m */
  levels: number[];
  /** index in design.otherFloors */
  other?: number;
  layout: Layout;
  /** this floor as a design the sheets and tables can draw: its slabs and beams, and the columns under its lowest slab */
  design: DesignResult;
  /** live load and finishes it is designed for, kN/m² */
  live: number;
  finishes: number;
}

const AR = ["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع", "الثامن", "التاسع", "العاشر"];
const EN = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
type Named = Pick<DesignInputs, "floors" | "site">;
/**
 * The storey numbered k: 1 is the ground floor, 0 the basement. With the site works the lowest storey, in its open
 * yard, is number 1 and the ground floor number 2; the last may be the rooms on the roof (`of`: that building).
 */
export const storeyName = (k: number, of?: Named): { en: string; ar: string } =>
  of?.site ? (of.site.rooms && k === of.floors ? { en: "rooms on the roof", ar: "غرف السطح" } : storeyName(k - 1))
  : k <= 0 ? { en: "basement", ar: "البدروم" }
  : k === 1 ? { en: "ground floor", ar: "الدور الأرضي" }
  : { en: `${EN[k - 2] ?? `floor ${k - 1}`}${EN[k - 2] ? " floor" : ""}`, ar: `الدور ${AR[k - 2] ?? k - 1}` };

/** storeys from–to in words: "الدور الأرضي", "من الدور الأرضي إلى الدور الثالث" */
export function storeyRange(from: number, to: number, of?: Named): { en: string; ar: string } {
  const a = storeyName(from, of), b = storeyName(to, of);
  return from === to ? a : { en: `${a.en} to ${b.en}`, ar: `من ${a.ar} إلى ${b.ar}` };
}

const slabTitle = (slabs: number[], n: number, of?: Named): { en: string; ar: string } => {
  const lo = slabs[0], hi = slabs[slabs.length - 1];
  if (lo === 0) return { en: "Slab over the basement (ground floor level)", ar: "سقف البدروم (أرضية الدور الأرضي)" };
  if (lo === n) return { en: `Roof slab (over the ${storeyName(n, of).en})`, ar: `بلاطة السطح (سقف ${storeyName(n, of).ar})` };
  const r = storeyRange(lo, hi, of);
  return lo === hi ? { en: `Slab over the ${r.en}`, ar: `سقف ${r.ar}` } : { en: `Slabs over the ${r.en}`, ar: `الأسقف ${r.ar}` };
};

/** a column with the section and steel its type has in one storey */
export function columnsInStorey(design: DesignResult, levels: ColumnTypeLevels[], storey: number): DesignResult["columns"] {
  const at = new Map(levels.map((t) => [t.type, t.levels.find((l) => storey >= l.fromFloor && storey <= l.toFloor) ?? t.levels[0]]));
  return design.columns.map((c) => {
    const l = storey <= 1 ? undefined : at.get(c.type); // the lowest storey is the design's own column
    return l ? { ...c, b: l.b, t: l.t, bars: l.bars, ties: l.ties } : c;
  });
}

/**
 * A different floor as a design the sheet functions can draw: its slabs and beams, and the building's columns under
 * this floor's own column ids.
 */
export function otherFloorAsDesign(design: DesignResult, f: OtherFloorDesign): DesignResult {
  return {
    ...design,
    slabs: f.slabs, beams: f.beams, columns: columnsByIds(design.columns, f.layout, f.ids),
    slabThickness: f.slabThickness, thinSlabThickness: f.thinSlabThickness, system: f.system, quantities: f.quantities, punching: f.punching,
    stairs: [], cantilevers: f.cantilevers ?? [], slopedBeams: f.slopedBeams,
    roof: undefined, basement: undefined, otherFloors: undefined,
  };
}
const columnsByIds = (columns: DesignResult["columns"], lay: Layout, ids: Record<string, string>) => {
  const byId = new Map(columns.map((c) => [c.id, c]));
  return lay.columns.flatMap((c) => { const b = byId.get(ids[c.id]); return b ? [{ ...b, id: c.id }] : []; });
};

/** the plan the roof is built on: the design floor's, or a set-back floor's when that is what stands under it */
export const roofPlan = (layout: Layout, design: DesignResult): Layout => design.roof?.layout ?? roofLayoutOf(layout);

export function realFloors(layout: Layout, design: DesignResult, inputs: DesignInputs, given?: ColumnTypeLevels[]): RealFloor[] {
  return withCode(inputs.profile, () => {
    if (!design.slabs.length && !design.otherFloors?.length) return [];
    const n = Math.max(1, inputs.floors);
    const levels = given ?? columnLevels(layout, design, inputs);
    const z = slabLevels(inputs).map((v) => v + siteDatum(inputs));
    const others = n > 1 ? design.otherFloors ?? [] : [];
    const seq = floorSequence(n, others);
    const bare = { ...design, otherFloors: undefined, roof: undefined, basement: undefined };
    const roofLive = inputs.roofAccessible === false ? ROOF.liveInaccessible : ROOF.liveAccessible;
    const out: RealFloor[] = [];
    if (design.basement)
      out.push({
        // (from the ground floor's own plan where it has one, on the columns that reach it: P-317)
        key: "GF", kind: "ground", slabs: [0], title: slabTitle([0], n), levels: [0], layout: design.basement.layout ?? layout, ...(design.basement.plan?.trim() ? { plan: design.basement.plan } : {}),
        design: { ...bare, ...(design.basement.layout && design.basement.ids ? { columns: columnsByIds(design.columns, design.basement.layout, design.basement.ids) } : {}), slabs: design.basement.slabs, beams: design.basement.beams, slabThickness: design.basement.slabThickness, punching: design.basement.punching, stairs: [], cantilevers: [], slopedBeams: undefined },
        live: Math.max(inputs.basement?.groundLive ?? 0, BASEMENT.groundLiveMin), finishes: inputs.floorCover,
      });
    // the floor slabs, neighbours with the same plan together
    for (let k = 1; k < n; ) {
      const of = seq[k - 1] ?? null;
      const slabs = [k];
      while (k + slabs.length < n && (seq[k + slabs.length - 1] ?? null) === of) slabs.push(k + slabs.length);
      const cols = columnsInStorey(design, levels, k);
      const common = { slabs, title: slabTitle(slabs, n, inputs), levels: slabs.map((s) => z[s - 1]), live: inputs.liveLoad, finishes: inputs.floorCover };
      if (of === null) out.push({ key: "F", kind: "typical", ...common, layout, design: { ...bare, columns: cols } });
      else out.push({ key: `O${of + 1}`, kind: "other", ...common, plan: others[of].title.trim() || undefined, other: of, layout: others[of].layout, design: otherFloorAsDesign({ ...design, columns: cols }, others[of]) });
      k += slabs.length;
    }
    const top = columnsInStorey(design, levels, n);
    const roof = design.roof;
    const roofLay = n > 1 ? roofPlan(layout, design) : layout;
    out.push({
      key: "R", kind: "roof", slabs: [n], title: slabTitle([n], n, inputs), levels: [z[n - 1]], layout: roofLay,
      design: roof && n > 1
        ? {
            ...bare, slabs: roof.slabs, beams: roof.beams, slabThickness: roof.slabThickness, thinSlabThickness: roof.thinSlabThickness, quantities: roof.quantities, punching: roof.punching,
            columns: roof.ids ? columnsByIds(top, roofLay, roof.ids) : top, stairs: [],
            ...(roof.floor !== undefined ? { slopedBeams: others[roof.floor]?.slopedBeams, cantilevers: others[roof.floor]?.cantilevers ?? [], system: others[roof.floor]?.system } : {}),
          }
        : { ...bare, columns: top },
      live: roofLive, finishes: ROOF.finishes,
    });
    return out;
  });
}

/** Is the design floor's own plan a slab of the building (a floor, or the roof of a one-storey one)? */
export const designFloorIsBuilt = (floors: RealFloor[]) => floors.some((f) => f.kind === "typical") || (floors.length > 0 && floors.every((f) => f.kind === "roof" || f.kind === "ground"));

/** the storeys' names with their heights, bottom to top: 0 is the basement */
export function storeyList(inputs: DesignInputs): { storey: number; name: { en: string; ar: string }; height: number }[] {
  const hs = storeyHeights(inputs).map((h, i) => ({ storey: i + 1, name: storeyName(i + 1, inputs), height: h }));
  return inputs.basement ? [{ storey: 0, name: storeyName(0), height: inputs.basement.height }, ...hs] : hs;
}

/**
 * The columns standing in each storey, bottom to top (index 0: the ground storey). A column stands in a storey when
 * the slab over it, or any slab above, is built on it: a set-back floor ends the columns it does not reach.
 */
export function columnsStanding(layout: Layout, design: DesignResult, inputs: DesignInputs): Set<string>[] {
  const n = Math.max(1, inputs.floors), all = new Set(design.columns.map((c) => c.id));
  const others = n > 1 ? design.otherFloors ?? [] : [], seq = floorSequence(n, others);
  const out: Set<string>[] = [];
  let above = new Set<string>();
  for (let k = n; k >= 1; k--) {
    const of = k === n ? design.roof?.floor ?? null : seq[k - 1] ?? null;
    const on = of === null ? all : new Set(Object.values(others[of].ids));
    above = new Set([...above, ...[...on].filter((id) => all.has(id))]);
    // a column on a transfer beam does not go on under it
    for (const t of design.transfers ?? []) if (t.ok && k <= t.below) above.delete(t.column);
    out.unshift(above);
  }
  void layout;
  return out;
}

/** the storeys whose columns are the same — sections, steel and which of them stand — bottom to top */
export function columnPlans(layout: Layout, design: DesignResult, inputs: DesignInputs, levels: ColumnTypeLevels[]): { from: number; to: number; columns: DesignResult["columns"]; ended: string[] }[] {
  const standing = columnsStanding(layout, design, inputs);
  const out: { from: number; to: number; columns: DesignResult["columns"]; ended: string[]; key: string }[] = [];
  standing.forEach((ids, i) => {
    const cols = columnsInStorey(design, levels, i + 1).filter((c) => ids.has(c.id));
    const key = cols.map((c) => `${c.id}:${c.b}x${c.t}:${c.bars.label}`).join("|");
    const last = out[out.length - 1];
    if (last && last.key === key) last.to = i + 1;
    else out.push({ from: i + 1, to: i + 1, columns: cols, ended: design.columns.filter((c) => !ids.has(c.id)).map((c) => c.id), key });
  });
  return out.map(({ from, to, columns, ended }) => ({ from, to, columns, ended }));
}

/** the slabs and beams of every floor that is built, by the design alone — for the calculation records */
export function builtFloors(design: DesignResult, inputs: DesignInputs): { key: string; title: { en: string; ar: string }; slabs: DesignResult["slabs"]; beams: DesignResult["beams"]; cantilevers: NonNullable<DesignResult["cantilevers"]>; live: number; finishes: number; slabThickness: number }[] {
  const n = Math.max(1, inputs.floors), others = n > 1 ? design.otherFloors ?? [] : [], seq = floorSequence(n, others);
  const out: ReturnType<typeof builtFloors> = [];
  const floor = { live: inputs.liveLoad, finishes: inputs.floorCover };
  if (design.basement) out.push({ key: "GF", title: slabTitle([0], n), slabs: design.basement.slabs, beams: design.basement.beams, cantilevers: [], live: Math.max(inputs.basement?.groundLive ?? 0, BASEMENT.groundLiveMin), finishes: inputs.floorCover, slabThickness: design.basement.slabThickness });
  for (let k = 1; k < n; ) {
    const of = seq[k - 1] ?? null, slabs = [k];
    while (k + slabs.length < n && (seq[k + slabs.length - 1] ?? null) === of) slabs.push(k + slabs.length);
    const src = of === null ? design : others[of];
    out.push({ key: of === null ? "F" : `O${of + 1}`, title: slabTitle(slabs, n, inputs), slabs: src.slabs, beams: src.beams, cantilevers: src.cantilevers ?? [], slabThickness: src.slabThickness, ...floor });
    k += slabs.length;
  }
  const roof = n > 1 ? design.roof : undefined, src = roof ?? design;
  out.push({ key: "R", title: slabTitle([n], n), slabs: src.slabs, beams: src.beams, cantilevers: roof ? [] : design.cantilevers ?? [], slabThickness: src.slabThickness, live: inputs.roofAccessible === false ? ROOF.liveInaccessible : ROOF.liveAccessible, finishes: ROOF.finishes });
  return out;
}
