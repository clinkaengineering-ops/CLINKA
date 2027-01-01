// The engineer's edits floor by floor, in the ONE model of the building.
//
// The edits used to belong to the design floor alone. Every other floor (a mezzanine, a set-back) is laid out again
// from its own plan on the design floor's columns, and that layout never heard of them: a beam deleted on the plan was
// still on the other floors, so it was still in the 3-D view. And there was no way at all to edit one floor by itself.
//
// Now a slab of the building can have edits of its own:
//   edits.floors["1"] … — the slab with that number (1 = the ceiling of the ground floor, n = the roof)
//   edits.floors["*"]   — every slab whose plan is not the design floor's (what "on all floors" adds to the design floor's edits)
//   edits.columnTops    — a column that stops at a slab: it is on no slab above it
// A slab with edits becomes a floor of its own for the design (its slabs, beams, loads, sheets, 3-D). With no such
// edits nothing here changes anything: the floors come back exactly as they were.
import type { LayoutEdits } from "./edits";
import { remapGridKeys } from "./editIdentity";
import type { FreeElements } from "./freeElements";
import { floorSequence, galleryFloor, type OtherFloorLayout } from "./floorDesign";
import type { Layout, Pt } from "./types";

export const ALL_OTHER = "*";
/** how far an axis may have moved between two readings of the same drawing and still be the same axis, mm */
export const SAME_AXIS = 150;

type Grid = { x: number[]; y: number[] };
export const gridOfLayout = (l: Pick<Layout, "grid">): Grid => ({ x: l.grid.x.map((g) => g.pos), y: l.grid.y.map((g) => g.pos) });
/** a column's place, as a key */
export const placeKey = (p: Pt): string => `${Math.round(p.x)},${Math.round(p.y)}`;

/**
 * Edits keyed by the axes they were made on, moved to the axes there are now. The axes are proposed again whenever the
 * design data changes (a longer span, another way of placing the columns): kept by number, a deleted beam came back and
 * another one went. `lost`: the keys whose axis is no longer there.
 */
export function onGrid(e: LayoutEdits, base: Grid): { edits: LayoutEdits; lost: number } {
  if (!e.on) return { edits: { ...e, on: base }, lost: 0 };
  const from = { x: e.gridX ?? e.on.x, y: e.gridY ?? e.on.y }, to = { x: e.gridX ?? base.x, y: e.gridY ?? base.y };
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) < 1);
  if (same(from.x, to.x) && same(from.y, to.y)) return { edits: same(e.on.x, base.x) && same(e.on.y, base.y) ? e : { ...e, on: base }, lost: 0 };
  let lost = 0;
  const kept = { columns: {} as Record<string, boolean>, beams: {} as Record<string, boolean> };
  for (const [k, v] of Object.entries(e.columns)) {
    const r = remapGridKeys({ columns: { [k]: v }, beams: {} }, from, to, SAME_AXIS).columns;
    if (Object.keys(r).length) Object.assign(kept.columns, r); else lost++;
  }
  for (const [k, v] of Object.entries(e.beams ?? {})) {
    const r = remapGridKeys({ columns: {}, beams: { [k]: v } }, from, to, SAME_AXIS).beams;
    if (Object.keys(r).length) Object.assign(kept.beams, r); else lost++;
  }
  return { edits: { ...e, columns: kept.columns, ...(e.beams ? { beams: kept.beams } : {}), on: base }, lost };
}

/** the key of an edited slab the building no longer has: kept, in case its storey comes back */
const PARKED = "was:";
/**
 * The floors' edits for a building of `n` storeys. A slab is known by its number and the roof is the last one: with a
 * storey added the roof's edits landed on the slab under it, and with one taken away they vanished (MS-03). The roof's
 * stay the roof's; those of a slab that is no longer there are put by, counted as lost, and come back with it.
 */
export function onStoreys(e: LayoutEdits, n: number): LayoutEdits {
  if (!e.floors || !Object.keys(e.floors).length || e.storeys === n) return e;
  const was = e.storeys;
  if (was === undefined) return { ...e, storeys: n };
  const floors: Record<string, LayoutEdits> = {}, roof = e.floors[String(was)];
  for (const [k, v] of Object.entries(e.floors)) {
    if (k === String(was)) continue;
    const num = Number(k.startsWith(PARKED) ? k.slice(PARKED.length) : k);
    if (Number.isNaN(num)) floors[k] = v; // every other plan's
    else floors[num < n ? String(num) : `${PARKED}${num}`] = v;
  }
  if (roof) floors[String(n)] = roof;
  return { ...e, floors, storeys: n };
}

/**
 * What the engineer said of single floors and slabs that finds nothing on this plan now, and is done nowhere: changed
 * keys whose axis is gone, slabs of a storey taken away, a column stopped where no crossing is, a slab's system with no
 * slab there. `systems`: the keys found (systemChoice.ts).
 */
export function staleFloorEdits(e: LayoutEdits, grid: Grid, systems: Set<string>): number {
  let n = 0;
  for (const [k, f] of Object.entries(e.floors ?? {})) if (touched(f)) n += k.startsWith(PARKED) ? 1 : onGrid(f, grid).lost;
  for (const k of Object.keys(e.columnTops ?? {})) {
    const [x, y] = k.split(",").map(Number), on = (g: number[], v: number) => g.some((q) => Math.abs(q - v) < SAME_AXIS);
    if (!on(grid.x, x) || !on(grid.y, y)) n++;
  }
  for (const k of Object.keys(e.systems ?? {})) if (!systems.has(k)) n++;
  return n;
}

const byUid = <T extends { uid: string }>(a: T[] | undefined, b: T[] | undefined, gone: Set<string>): T[] => {
  const own = new Set((b ?? []).map((x) => x.uid));
  return [...(a ?? []).filter((x) => !own.has(x.uid) && !gone.has(x.uid)), ...(b ?? [])];
};
/** Drawn elements of a floor on top of those it has from elsewhere: its own win, and those it took out are out. */
export function mergeFree(a: FreeElements | undefined, b: FreeElements | undefined): FreeElements | undefined {
  if (!a || !b) return b ? { ...b, hidden: undefined } : a;
  const gone = new Set(b.hidden ?? []);
  return {
    columns: byUid(a.columns, b.columns, gone),
    beams: byUid(a.beams, b.beams, gone),
    openings: byUid(a.openings, b.openings, gone),
    cuts: byUid(a.cuts, b.cuts, gone),
    slabs: byUid(a.slabs, b.slabs, gone),
    ...(a.cores ? { cores: a.cores } : {}),
    ...(a.stands || b.stands ? { stands: [...(b.stands ?? []), ...(a.stands ?? [])] } : {}), // (the floor's own word is found first)
    removedOpenings: [...new Set([...(a.removedOpenings ?? []), ...(b.removedOpenings ?? [])])],
    removedSloped: [...new Set([...(a.removedSloped ?? []), ...(b.removedSloped ?? [])])],
  };
}
/** The edits `b` of one floor on top of `a`. Both keyed on the same axes. */
export function mergeEdits(a: LayoutEdits | undefined, b: LayoutEdits | undefined): LayoutEdits {
  if (!a || !b) return a ?? b ?? { columns: {} };
  return {
    ...a,
    columns: { ...a.columns, ...b.columns },
    beams: { ...a.beams, ...b.beams },
    systems: { ...a.systems, ...b.systems },
    free: mergeFree(a.free, b.free),
  };
}

/** has any single floor edits of its own? */
export const hasFloorEdits = (e: LayoutEdits): boolean =>
  Object.values(e.floors ?? {}).some(touched) || Object.keys(e.columnTops ?? {}).length > 0;
const touched = (e: LayoutEdits): boolean =>
  !!(Object.keys(e.columns).length || Object.keys(e.beams ?? {}).length || Object.keys(e.systems ?? {}).length || Object.values(e.free ?? {}).some((v) => Array.isArray(v) && v.length));

/** The crossings whose column stops below slab `level`, switched off. */
export function columnsStoppedBelow(design: Pick<Layout, "columns">, tops: Record<string, number> | undefined, level: number): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, top] of Object.entries(tops ?? {})) {
    if (top >= level) continue;
    const [x, y] = k.split(",").map(Number);
    const c = design.columns.find((q) => Math.hypot(q.at.x - x, q.at.y - y) < SAME_AXIS);
    if (c) out[`${c.xi},${c.yi}`] = false;
  }
  return out;
}

/** columnTops: up to the roof, however many storeys the building has */
export const TO_ROOF = 999;
/** The crossings whose column the engineer takes up to slab `level` or beyond, on a floor its own plan does not take it to. */
export function columnsRaisedTo(design: Pick<Layout, "columns">, tops: Record<string, number> | undefined, level: number, naturalTop: (id: string) => number): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, top] of Object.entries(tops ?? {})) {
    if (top < level) continue;
    const [x, y] = k.split(",").map(Number);
    const c = design.columns.find((q) => Math.hypot(q.at.x - x, q.at.y - y) < SAME_AXIS);
    if (c && naturalTop(c.id) < level) out[`${c.xi},${c.yi}`] = true;
  }
  return out;
}

/** what a floor with a plan of its own is, before its edits */
export interface FloorSource {
  title: string;
  count: number;
  below?: boolean;
  lay: Omit<OtherFloorLayout, "title" | "count" | "below" | "levels">;
  /** the same floor laid out with these edits (keyed on the design layout's axes) */
  make: (e: LayoutEdits) => Omit<OtherFloorLayout, "title" | "count" | "below" | "levels">;
}

export interface EditedFloors {
  others: OtherFloorLayout[];
  /** the roof, when it is not simply built on the floor under it */
  roof?: Pick<OtherFloorLayout, "layout" | "ids" | "ended">;
  /** edits whose axis is no longer there */
  lost: number;
}

/** a floor with the design floor's plan and edits of its own, as a floor of the building */
export function asOtherFloor(layout: Layout, design: Layout): Pick<OtherFloorLayout, "layout" | "ids" | "ended"> {
  const ids: Record<string, string> = {};
  for (const c of layout.columns) {
    const b = design.columns.find((q) => Math.hypot(q.at.x - c.at.x, q.at.y - c.at.y) < 5);
    if (b) ids[c.id] = b.id;
  }
  const on = new Set(Object.values(ids));
  return { layout, ids, ended: design.columns.filter((c) => !on.has(c.id)).map((c) => c.id) };
}

/**
 * The floors of the building with their edits. `makeDesign(e)`: the design floor's plan laid out with its own edits and
 * `e` on top.
 */
export function applyFloorEdits(n: number, design: Layout, sources: FloorSource[], edits: LayoutEdits, makeDesign: (e: LayoutEdits) => Layout | null, /** the highest slab, when it is the ceiling of the rooms on the roof (roofRooms.ts): only the edits of that slab itself change it */ rooms?: { lay: NonNullable<EditedFloors["roof"]>; make: (e: LayoutEdits) => EditedFloors["roof"] | null }): EditedFloors {
  const plain = sources.map(({ title, count, below, lay }) => ({ title, count, below, ...lay }));
  if (n < 2 || !hasFloorEdits(edits)) return { others: plain, ...(rooms ? { roof: rooms.lay } : {}), lost: 0 };
  const grid = gridOfLayout(design);
  let lost = 0;
  const of = (key: string): LayoutEdits | undefined => {
    const e = edits.floors?.[key];
    if (!e || !touched(e)) return undefined;
    const r = onGrid(e, grid);
    lost += r.lost;
    return r.edits;
  };
  const star = of(ALL_OTHER);
  const own = new Map<number, LayoutEdits | undefined>();
  for (let k = 1; k <= n; k++) own.set(k, of(String(k)));
  const seq = floorSequence(n, sources);
  // the roof: on the plan of the floor under it unless that floor is a gallery (then the building's own)
  const onOther = designPlanOn(n, sources, n) ? null : seq[n - 2];
  /** the highest slab the plans themselves take a column to */
  const naturalTop = (id: string): number => {
    const on = (lay: { ids: Record<string, string> }) => Object.values(lay.ids).includes(id);
    if (onOther === null || on(sources[onOther].lay.top ?? sources[onOther].lay)) return n;
    for (let k = n - 1; k >= 1; k--) { const src = seq[k - 1] ?? null; if (src === null || on(sources[src].lay)) return k; }
    return 0;
  };
  /** what is edited on slab k, on top of the plan it has (null: the design floor's) */
  const editsOn = (k: number, src: number | null): LayoutEdits | null => {
    const stop = columnsStoppedBelow(design, edits.columnTops, k);
    const up = src === null ? {} : columnsRaisedTo(design, edits.columnTops, k, naturalTop);
    const parts = [src === null ? undefined : star, own.get(k), Object.keys(stop).length || Object.keys(up).length ? { columns: { ...stop, ...up } } : undefined].filter((e): e is LayoutEdits => !!e);
    return parts.length ? parts.reduce((a, b) => mergeEdits(a, b)) : null;
  };
  const others: OtherFloorLayout[] = [];
  const made = new Map<string, number>();
  for (let k = 1; k < n; k++) {
    const src = seq[k - 1] ?? null, e = editsOn(k, src);
    if (src === null && !e) continue; // the design floor's own plan, as it is
    const key = `${src}|${e ? JSON.stringify([e.columns, e.beams, e.systems, e.free]) : ""}`;
    const same = made.get(key);
    if (same !== undefined) { others[same].levels!.push(k); others[same].count++; continue; }
    let lay: FloorSource["lay"] | null;
    if (src === null) { const l = makeDesign(e!); lay = l && l.slabs.length ? asOtherFloor(l, design) : null; }
    else lay = e ? sources[src].make(e) : sources[src].lay;
    if (!lay) continue;
    made.set(key, others.length);
    // (the roof is given apart below: it is not this slab's edits that make it)
    others.push({ title: src === null ? "" : sources[src].title, count: 1, below: src === null ? undefined : sources[src].below, levels: [k], ...lay });
  }
  // the roof, with its own edits
  const re = editsOn(n, onOther);
  let roof: EditedFloors["roof"];
  // (an edit made on all the floors once put a whole floor's slab in the place of the rooms' ceiling: P-246)
  if (rooms) { const e = own.get(n); roof = (e ? rooms.make(e) : null) ?? rooms.lay; }
  else if (onOther !== null) { const l = re ? sources[onOther].make(re) : sources[onOther].lay; roof = l.top ?? { layout: l.layout, ids: l.ids, ended: l.ended }; }
  else if (re) { const l = makeDesign(re); if (l && l.slabs.length) roof = asOtherFloor(l, design); }
  return { others, ...(roof ? { roof } : {}), lost };
}

/** Does slab k have the design floor's plan? (n: the roof) */
export function designPlanOn(n: number, sources: FloorSource[], k: number): boolean {
  const seq = floorSequence(n, sources), src = seq[Math.min(k, n - 1) - 1] ?? null;
  return src === null || (k >= n && galleryFloor((sources[src].lay.top ?? sources[src].lay).layout));
}

/** the drawn elements a floor shows: those of the plan it has, with its own on top */
export function freeOn(edits: LayoutEdits, floor: string, ofDesign: boolean): FreeElements {
  if (!floor) return edits.free ?? {};
  return mergeFree(ofDesign ? edits.free : edits.floors?.[ALL_OTHER]?.free, edits.floors?.[floor]?.free) ?? {};
}
