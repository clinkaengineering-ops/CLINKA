// What the engineer does in the editor, as pure functions on the edits of the one model: the page calls them, and the
// acceptance tests call the same ones. Every operation says WHERE it holds:
//   floor ""            the design floor's plan (the columns and axes of the whole building, and every slab with that plan)
//   floor "1" … "n"     that slab only
//   all                 every slab of the building
//
// Columns and axes belong to the building, not to one floor: a column drawn on any floor stands from the foundation up
// to the roof, and one taken out on a floor above the first STOPS under that floor (it is not left hanging above it).
import { addAxis, deleteAxis, type LayoutEdits } from "./edits";
import { ALL_OTHER, freeOn, gridOfLayout, onGrid, placeKey, SAME_AXIS, TO_ROOF } from "./floorEdits";
import { openingKey, type FreeBeam, type FreeColumn, type FreeElements, type FreeOpening } from "./freeElements";
import { bakedOn } from "./planLayout";
import type { FreeSlab } from "./freeSlabs";
import { answerFor, type LiftCore } from "./liftCore";
import type { SlabCut } from "./slabCuts";
import type { Layout, PanelSystem, Pt } from "./types";

/** one thing to take out of the model; a list of them is deleted in one edit (one step of undo) */
export type DeleteOp =
  | { t: "col"; xi: number; yi: number }
  | { t: "beam"; axis: "X" | "Y"; line: number; from: number; to: number }
  | { t: "free"; uid: string }
  | { t: "opening"; key: string }
  | { t: "sloped"; key: string };

export interface EditContext {
  /** the automatic proposal, and the design floor's layout with the edits (its axes are what the keys are read on) */
  auto: Layout;
  layout: Layout;
  /** the floor the edit is made on: "" the design floor's plan, else the slab's number */
  floor: string;
  /** hold the edit on every floor */
  all: boolean;
  /** does this slab have the design floor's plan (and so its drawn elements)? */
  ofDesign: boolean;
}

type Kind = "beams" | "openings" | "cuts" | "slabs";
type Drawn = { beams: FreeBeam; openings: FreeOpening; cuts: SlabCut; slabs: FreeSlab };
type Target = "design" | "floor" | "other";

/** `fn` on every set of edits the operation holds on; `add`: something new, kept once and not on each edited floor */
function onTargets(e0: LayoutEdits, c: EditContext, fn: (e: LayoutEdits, target: Target) => LayoutEdits, o: { keyed?: boolean; add?: boolean } = {}): LayoutEdits {
  const grid = gridOfLayout(c.layout);
  let e = e0;
  const on = (key: string, target: Target) => { e = { ...e, floors: { ...e.floors, [key]: fn(onGrid(e.floors?.[key] ?? { columns: {} }, grid).edits, target) } }; };
  if (c.floor && !c.all) { on(c.floor, "floor"); return e; }
  e = fn(o.keyed ? bakedOn(e, c.auto) : e, "design");
  if (c.all) for (const key of new Set([ALL_OTHER, ...(o.add ? [] : Object.keys(e.floors ?? {}))])) on(key, "other");
  return e;
}
const withFree = (e: LayoutEdits, f: (x: FreeElements) => FreeElements): LayoutEdits => ({ ...e, free: f(e.free ?? {}) });

export const drawElement = <K extends Kind>(e: LayoutEdits, c: EditContext, kind: K, el: Drawn[K]): LayoutEdits =>
  onTargets(e, c, (x) => withFree(x, (f) => ({ ...f, [kind]: [...(f[kind] ?? []), el] })), { add: true });
/** a column stands in the whole building, whatever floor it is drawn on */
export const drawColumnOn = (e: LayoutEdits, el: FreeColumn): LayoutEdits => withFree(e, (f) => ({ ...f, columns: [...(f.columns ?? []), el] }));
export const patchColumn = (e: LayoutEdits, uid: string, patch: Partial<FreeColumn>): LayoutEdits => {
  const old = e.free?.columns?.find((x) => x.uid === uid);
  const next = withFree(e, (f) => ({ ...f, columns: (f.columns ?? []).map((x) => (x.uid === uid ? { ...x, ...patch } : x)) }));
  // a column that stops at a slab keeps stopping there where it is moved to
  if (!old || !patch.at || !e.columnTops) return next;
  return { ...next, columnTops: Object.fromEntries(Object.entries(e.columnTops).map(([k, v]) => { const [x, y] = k.split(",").map(Number); return [Math.hypot(x - old.at.x, y - old.at.y) < 300 ? placeKey(patch.at!) : k, v]; })) };
};

/** A drawn element changed. On one floor, an element that came from the building's edits becomes that floor's own. */
export function patchElement<K extends Kind>(e: LayoutEdits, c: EditContext, kind: K, uid: string, patch: Partial<Drawn[K]>): LayoutEdits {
  const from = freeOn(e, c.floor, c.ofDesign);
  return onTargets(e, c, (x, target) => withFree(x, (f) => {
    const list = (f[kind] ?? []) as Drawn[K][];
    if (list.some((q) => q.uid === uid)) return { ...f, [kind]: list.map((q) => (q.uid === uid ? { ...q, ...patch } : q)) };
    const old = target === "floor" ? ((from[kind] ?? []) as Drawn[K][]).find((q) => q.uid === uid) : undefined;
    return old ? { ...f, [kind]: [...list, { ...old, ...patch }] } : f;
  }));
}

/** The engineer's word on the walls round one lift (liftCore.ts): the building's, whatever floor is open; undefined takes it back. */
export const setLiftCore = (e: LayoutEdits, at: Pt, said: Omit<LiftCore, "at"> | undefined): LayoutEdits =>
  withFree(e, (f) => { const old = answerFor({ at }, f.cores), rest = (f.cores ?? []).filter((c) => c !== old); return { ...f, cores: said ? [...rest, { at, ...said }] : rest }; });

/** The highest slab the column at this place carries is `top` (TO_ROOF: up to the roof; undefined: as the floors' plans have it). */
export function setColumnTop(e: LayoutEdits, at: Pt, top: number | undefined): LayoutEdits {
  const tops = Object.fromEntries(Object.entries(e.columnTops ?? {}).filter(([k]) => { const [x, y] = k.split(",").map(Number); return Math.hypot(x - at.x, y - at.y) >= SAME_AXIS; }));
  if (top !== undefined) tops[placeKey(at)] = top;
  return { ...e, columnTops: Object.keys(tops).length ? tops : undefined };
}
export const columnTopAt = (e: LayoutEdits, at: Pt): number | undefined =>
  Object.entries(e.columnTops ?? {}).find(([k]) => { const [x, y] = k.split(",").map(Number); return Math.hypot(x - at.x, y - at.y) < SAME_AXIS; })?.[1];

/** Everything in the list taken out, as one edit. */
export function deleteElements(e0: LayoutEdits, c: EditContext, ops: DeleteOp[]): LayoutEdits {
  let e = e0;
  const at = (xi: number, yi: number): Pt => ({ x: c.layout.grid.x[xi].pos, y: c.layout.grid.y[yi].pos });
  const uids = new Set(ops.flatMap((o) => (o.t === "free" ? [o.uid] : [])));
  // ── columns: of the whole building, or stopping under this floor
  const level = c.all ? 0 : Number(c.floor) || 0;
  const stop = level > 1;
  const cols = ops.flatMap((o) => (o.t === "col" ? [o] : []));
  const drawnCols = (e.free?.columns ?? []).filter((x) => uids.has(x.uid));
  if (stop) {
    for (const o of cols) e = setColumnTop(e, at(o.xi, o.yi), level - 1);
    // a drawn column stands on its axes, which can be a little off where it was drawn
    for (const x of drawnCols) e = setColumnTop(e, c.layout.columns.find((q) => q.freeUid === x.uid)?.at ?? x.at, level - 1);
  } else if (cols.length || drawnCols.length) {
    if (cols.length) { e = bakedOn(e, c.auto); e = { ...e, columns: { ...e.columns, ...Object.fromEntries(cols.map((o) => [`${o.xi},${o.yi}`, false])) } }; }
    e = withFree(e, (f) => ({ ...f, columns: (f.columns ?? []).filter((x) => !uids.has(x.uid)) }));
  }
  // ── what is on a floor
  const from = freeOn(e, c.floor, c.ofDesign);
  const openKeys = new Set(ops.flatMap((o) => (o.t === "opening" ? [o.key] : [])));
  const ownOpen = (from.openings ?? []).filter((o) => openKeys.has(openingKey(o)));
  const readOpen = [...openKeys].filter((k) => !ownOpen.some((o) => openingKey(o) === k));
  const gone = new Set([...uids, ...ownOpen.map((o) => o.uid)]);
  for (const x of drawnCols) gone.delete(x.uid);
  const sloped = ops.flatMap((o) => (o.t === "sloped" ? [o.key] : []));
  const beams = ops.flatMap((o) => (o.t === "beam" ? Array.from({ length: Math.max(1, o.to - o.from) }, (_, k) => `${o.axis}:${o.line},${o.from + k}`) : []));
  if (!gone.size && !readOpen.length && !sloped.length && !beams.length) return e;
  return onTargets(e, c, (x, target) => {
    const f = x.free ?? {};
    const has = new Set([...(f.beams ?? []), ...(f.openings ?? []), ...(f.cuts ?? []), ...(f.slabs ?? [])].map((q) => q.uid));
    const stay = <T extends { uid: string }>(l: T[] | undefined) => (l ?? []).filter((q) => !gone.has(q.uid));
    // drawn for the building and taken out on this floor only: hidden here, there everywhere else
    const hide = target === "floor" ? [...gone].filter((u) => !has.has(u) || [e.free, e.floors?.[ALL_OTHER]?.free].some((g) => [...(g?.beams ?? []), ...(g?.openings ?? []), ...(g?.cuts ?? []), ...(g?.slabs ?? [])].some((q) => q.uid === u))) : [];
    return {
      ...x,
      beams: { ...x.beams, ...Object.fromEntries(beams.map((k) => [k, false])) },
      free: {
        ...f,
        beams: stay(f.beams), openings: stay(f.openings), cuts: stay(f.cuts), slabs: stay(f.slabs),
        removedOpenings: [...new Set([...(f.removedOpenings ?? []), ...readOpen])],
        removedSloped: [...new Set([...(f.removedSloped ?? []), ...sloped])],
        ...(hide.length || f.hidden ? { hidden: [...new Set([...(f.hidden ?? []), ...hide])] } : {}),
      },
    };
  }, { keyed: beams.length > 0 });
}

/** a beam along one grid edge: on if it is not there, off if it is */
export const toggleGridBeam = (e: LayoutEdits, c: EditContext, key: string, present: boolean): LayoutEdits =>
  onTargets(e, c, (x) => ({ ...x, beams: { ...x.beams, [key]: !present } }), { keyed: true });
export const setPanelSystem = (e: LayoutEdits, c: EditContext, key: string, system: PanelSystem): LayoutEdits =>
  onTargets(e, c, (x) => ({ ...x, systems: { ...x.systems, [key]: system } }));

/** A crossing clicked: the column there goes, or one comes. `there`: the column on the plan shown. */
export function toggleColumnAt(e: LayoutEdits, c: EditContext, xi: number, yi: number, there: { freeUid?: string } | undefined): LayoutEdits {
  if (there) return deleteElements(e, c, [there.freeUid ? { t: "free", uid: there.freeUid } : { t: "col", xi, yi }]);
  const at = { x: c.layout.grid.x[xi].pos, y: c.layout.grid.y[yi].pos };
  // the building has a column here that stops below: it goes on up
  if (c.layout.columns.some((q) => q.xi === xi && q.yi === yi)) return setColumnTop(e, at, TO_ROOF);
  const b = bakedOn(e, c.auto);
  return { ...b, columns: { ...b.columns, [`${xi},${yi}`]: true } };
}

// ── the axes: of the whole building. The edits of single floors are kept by the axes' places, so they follow.
const eachFloor = (e: LayoutEdits, grid: { x: number[]; y: number[] }, fn: (f: LayoutEdits) => LayoutEdits): LayoutEdits =>
  e.floors ? { ...e, floors: Object.fromEntries(Object.entries(e.floors).map(([k, f]) => [k, fn(onGrid(f, grid).edits)])) } : e;

export function moveAxisTo(e0: LayoutEdits, c: EditContext, axis: "X" | "Y", index: number, pos: number): LayoutEdits {
  const grid = gridOfLayout(c.layout), key = axis === "X" ? "x" : "y", old = grid[key][index];
  const next = [...grid[key]];
  next[index] = pos;
  const e = eachFloor(bakedOn(e0, c.auto), grid, (f) => ({ ...f, on: { ...f.on!, [key]: next } }));
  const tops = e.columnTops && Object.fromEntries(Object.entries(e.columnTops).map(([k, v]) => {
    const p = k.split(",").map(Number), n = axis === "X" ? 0 : 1;
    if (Math.abs(p[n] - old) < SAME_AXIS) p[n] = Math.round(pos);
    return [p.join(","), v];
  }));
  return { ...e, ...(tops ? { columnTops: tops } : {}), ...(axis === "X" ? { gridX: next } : { gridY: next }) };
}
export function addAxisAt(e0: LayoutEdits, c: EditContext, axis: "X" | "Y", pos: number): LayoutEdits | null {
  const e = bakedOn(e0, c.auto), grid = gridOfLayout(c.layout);
  const out = addAxis(e, axis, grid[axis === "X" ? "x" : "y"], pos);
  if (!out || !c.layout.settled) return out;
  // Columns were moved into the walls: they are given one by one, and a new axis would have none. As on straight axes,
  // it gets a column at every beam it crosses (P-141), each an edit like any other.
  const k = grid[axis === "X" ? "x" : "y"].filter((p) => p < pos).length, lines = axis === "X" ? grid.y : grid.x;
  const columns = { ...out.columns };
  lines.forEach((v, j) => {
    const crossed = c.layout.beams.some((b) => {
      const [across, along] = axis === "X" ? [[b.a.y, b.b.y], [b.a.x, b.b.x]] : [[b.a.x, b.b.x], [b.a.y, b.b.y]];
      return across.every((q) => Math.abs(q - v) < 1) && Math.min(...along) < pos && Math.max(...along) > pos;
    });
    const key = axis === "X" ? `${k},${j}` : `${j},${k}`;
    if (crossed && columns[key] === undefined) columns[key] = true;
  });
  return { ...out, columns };
}
export function deleteAxisAt(e0: LayoutEdits, c: EditContext, axis: "X" | "Y", index: number): LayoutEdits | null {
  const e = bakedOn(e0, c.auto);
  return deleteAxis(e, axis, gridOfLayout(c.layout)[axis === "X" ? "x" : "y"], index);
}
