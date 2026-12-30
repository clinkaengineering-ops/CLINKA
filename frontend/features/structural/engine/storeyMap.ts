// Which storey each plan of the file is, and how sure that is (P-314).
//
// A plan says its storey twice: in its title ("first floor") and in the level written in its rooms (+4.10). The two can
// go against each other, a plan can carry no level, a level of the sections can have no plan, and one storey can be
// drawn on two sheets. Each of those changes which plan makes which slab — the building itself — so each is found
// here, before anything is designed, and put to the engineer once. Nothing is renamed and nothing is guessed: what is
// read stays as read, and what the engineer says is kept beside it.
//
// This file reads. It designs nothing.
import { ownLevel, type FloorPlan, type StoreyLevels } from "./buildingFloors";
import type { Sheet } from "./sheets";
import type { ParsedDrawing } from "./types";

/** what a plan's storey is known by */
export type StoreyProof =
  /** its title and the level written on it agree */
  | "title-and-level"
  /** the level written on it alone (no title, or a title naming no storey) */
  | "level"
  /** its title alone: no level is written on it, or two are written as often */
  | "title"
  /** neither: its place in the file */
  | "place";

export interface StoreyPlan {
  /** index of its sheet in the file: the drawing it was read from */
  sheet: number;
  /** its title as drawn (never changed) */
  title: string;
  kind: FloorPlan["kind"];
  /** the storey its title names: −1 a basement, 0 the ground floor, 1 the first…; null: it names none */
  named: number | null;
  /** the level written on it most often, m; null: none */
  level: number | null;
  /** how many times that level is written on it */
  written: number;
  proof: StoreyProof;
  /** the sheet of the named plan whose storey this one is, drawn again */
  repeats?: number;
}

export interface StoreyMap {
  /** every plan, bottom to top as the file's titles put them */
  plans: StoreyPlan[];
  /** two plans whose titles put them one way and whose levels the other: "first floor" at +7.30 over "second" at +4.10 */
  swapped: { below: string; above: string; levels: [number, number] }[];
  /** named storeys with no level written on them, in a file whose other plans have one */
  unmarked: string[];
  /** floor levels of the sections that no plan is marked with, m (the ceiling of rooms on the roof is none of them) */
  unplanned: number[];
  /** storeys drawn on two sheets: the untitled one, the named one, their level */
  twice: { title: string; of: string; level: number }[];
  /** the basements the plans show: how many, and the lowest level written on them, m */
  basement: { storeys: number; titles: string[]; level: number | null } | null;
  /** the level of the ceiling over rooms on the roof, m: above the roof plan's own level, and no storey */
  roofRooms: number | null;
  /**
   * What the engineer has to settle before the design: the order of the storeys where the file itself says two things.
   * `swapped` is one; a named storey with no level beside a level with no plan is the other (the plan may belong there).
   */
  askOrder: boolean;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 0.1;

/** The storeys of a file as its plans' titles and levels give them, with all that does not agree. */
export function storeyMap(d: ParsedDrawing, sheets: Sheet[], floors: FloorPlan[], levels: StoreyLevels | null): StoreyMap {
  const own = floors.map((f) => ownLevel(d, sheets[f.sheet]));
  const plans = floors.map((f, k): StoreyPlan => {
    const o = own[k], level = o ? o.level : null, firm = !!o && !o.tie;
    const proof: StoreyProof = f.level !== null ? (firm ? "title-and-level" : "title") : firm ? "level" : "place";
    return { sheet: f.sheet, title: f.title, kind: f.kind, named: f.level, level, written: o?.times ?? 0, proof, ...(f.repeats !== undefined ? { repeats: floors[f.repeats].sheet } : {}) };
  });
  // the storeys above the ground whose order the titles give: the ground floor and the numbered ones
  const stacked = plans.filter((p) => (p.kind === "ground" || p.kind === "upper") && p.named !== null);
  const marked = stacked.filter((p) => p.level !== null && p.proof === "title-and-level");
  const swapped = marked.flatMap((p) => marked.filter((q) => q.named! > p.named! && q.level! < p.level! - 0.1).map((q) => ({ below: p.title, above: q.title, levels: [p.level!, q.level!] as [number, number] })));
  for (const s of swapped) for (const p of plans) if (p.title === s.below || p.title === s.above) p.proof = "title";
  const unmarked = marked.length >= 2 ? stacked.filter((p) => p.level === null).map((p) => p.title) : [];
  const roof = plans.find((p) => p.kind === "roof"), top = roof?.level ?? null;
  // what stands over the roof plan's own level is the ceiling of the rooms on it
  const over = levels && top !== null ? levels.levels.filter((v) => v > top + 0.2) : [];
  const roofRooms = over.length === 1 ? over[0] : null;
  const unplanned = levels ? levels.levels.filter((v) => !over.includes(v) && !plans.some((p) => p.level !== null && near(p.level, v))) : [];
  const twice = plans.filter((p) => p.repeats !== undefined && p.level !== null).map((p) => ({ title: p.title, of: plans.find((q) => q.sheet === p.repeats)!.title, level: p.level! }));
  const below = plans.filter((p) => p.kind === "basement"), low = below.map((p) => p.level).filter((v): v is number => v !== null);
  const basement = below.length ? { storeys: new Set(below.map((p) => p.named)).size, titles: below.map((p) => p.title), level: low.length ? Math.min(...low) : null } : null;
  return { plans, swapped, unmarked, unplanned, twice, basement, roofRooms, askOrder: swapped.length > 0 || (unmarked.length > 0 && unplanned.length > 0) };
}
