// Corrections that need no engineering judgement: the same element drawn twice in the same place, with the same size.
//
// Only what the engineer drew himself is looked at, and only an exact copy is taken out: the first one drawn stays. Two
// elements that merely lie near each other, or differ in size, are a question for him (causes.ts, class B). Nothing is
// done by itself: the page offers it, it goes through the ordinary edit (undone with one step), and the design is made
// and checked again after it.
import type { LayoutEdits } from "../edits";
import type { FreeElements } from "../freeElements";
import type { Pt } from "../types";

const SAME = 5; // mm
const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) < SAME;
const samePoly = (a: Pt[], b: Pt[]) => a.length === b.length && a.every((p, i) => near(p, b[i]));

export interface SafeCorrection { kind: "column" | "beam" | "opening" | "slab" | "cut"; uid: string; copyOf: string; floor: string }

/** the copies in one list, by the first of each */
function copies<T extends { uid: string }>(list: T[] | undefined, same: (a: T, b: T) => boolean): { uid: string; copyOf: string }[] {
  const kept: T[] = [], out: { uid: string; copyOf: string }[] = [];
  for (const e of list ?? []) {
    const first = kept.find((k) => same(k, e));
    if (first) out.push({ uid: e.uid, copyOf: first.uid });
    else kept.push(e);
  }
  return out;
}

export function safeCorrections(edits: LayoutEdits, floor = ""): { edits: LayoutEdits; log: SafeCorrection[] } {
  const f = edits.free, log: SafeCorrection[] = [];
  let next = edits;
  if (f) {
    const add = (kind: SafeCorrection["kind"], xs: { uid: string; copyOf: string }[]) => log.push(...xs.map((x) => ({ kind, floor, ...x })));
    add("column", copies(f.columns, (a, b) => near(a.at, b.at) && a.w === b.w && a.h === b.h && !!a.round === !!b.round && (a.angle ?? 0) === (b.angle ?? 0)));
    add("beam", copies(f.beams, (a, b) => ((near(a.a, b.a) && near(a.b, b.b)) || (near(a.a, b.b) && near(a.b, b.a))) && a.width === b.width && a.depth === b.depth && (a.wall ?? 0) === (b.wall ?? 0)));
    add("opening", copies(f.openings, (a, b) => near(a.at, b.at) && a.w === b.w && a.h === b.h));
    add("slab", copies(f.slabs, (a, b) => samePoly(a.poly, b.poly)));
    add("cut", copies(f.cuts, (a, b) => samePoly(a.poly, b.poly)));
    if (log.length) {
      const gone = new Set(log.map((x) => x.uid)), less = <T extends { uid: string }>(xs?: T[]) => xs?.filter((x) => !gone.has(x.uid));
      const free: FreeElements = { ...f, columns: less(f.columns), beams: less(f.beams), openings: less(f.openings), slabs: less(f.slabs), cuts: less(f.cuts) };
      next = { ...edits, free };
    }
  }
  if (edits.floors) {
    const floors = Object.entries(edits.floors).map(([k, e]) => [k, safeCorrections(e, k)] as const);
    if (floors.some(([, r]) => r.log.length)) {
      next = { ...next, floors: Object.fromEntries(floors.map(([k, r]) => [k, r.edits])) };
      for (const [, r] of floors) log.push(...r.log);
    }
  }
  return { edits: next, log };
}
