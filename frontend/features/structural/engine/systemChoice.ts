// Choosing the floor system part by part, as an engineer does on one plan:
// a thin solid slab on dropped beams for the small rooms, hourdi with hidden
// beams for the medium spans, and over a hall (a mosque, a conference room) a
// grid of beams both ways with no column inside — the slab then spans the
// small bays between them.
//
//   short span ≤ 4.5 m          solid on dropped beams
//   4.5 – 7.5 m                 hourdi, beams hidden in it
//   7.5 – 16 m (a hall)         beam grid every 3–3.5 m both ways, solid bays
//   beyond 16 m                 the grid beams themselves exceed the platform's
//                               limits and the design stops (steel trusses)
// Bathrooms and kitchens stay solid (lowered). A floor system the engineer picks
// for the whole floor (solid, hourdi, hidden) is applied to every panel instead.

import { remapGridKeys } from "./editIdentity";
import type { DesignInputs, Layout, PanelSystem, SlabPanel, Wall } from "./types";
import type { Door } from "./walls";
import { proposeLayout, type LayoutOptions } from "./layout";

export const SYSTEM_SPANS = {
  /** short span up to which a solid slab on dropped beams is chosen, mm */
  solid: 4500,
  /** up to which a hourdi is chosen; beyond, the panel is a hall, mm */
  hourdi: 7500,
  /** beam spacing in a hall grid, mm (bays of about 3–3.5 m) */
  gridBay: 3500,
} as const;

const shortSpan = (p: SlabPanel) => Math.min(p.max.x - p.min.x, p.max.y - p.min.y);

/** The system of one panel under "auto". */
export function autoPanelSystem(p: SlabPanel): PanelSystem {
  if (p.wet || p.inGrid) return "solid";
  const la = shortSpan(p);
  return la <= SYSTEM_SPANS.solid ? "solid" : "hourdi";
}

/**
 * A slab's key for the engineer's choice of its system: its centre, to 10 cm —
 * it stays the same when axes elsewhere are added or moved (grid indices do not).
 */
export const panelKey = (p: { min: { x: number; y: number }; max: { x: number; y: number } }) => `${Math.round((p.min.x + p.max.x) / 200) * 100},${Math.round((p.min.y + p.max.y) / 200) * 100}`;

/** The engineer's choices of slab systems, on top of what the platform chose. */
export function applySystemChoices(layout: Layout, choices: Record<string, PanelSystem> | undefined): Layout {
  if (!choices || !Object.keys(choices).length) return layout;
  const key = choiceOf(layout.slabs, choices);
  return { ...layout, slabs: layout.slabs.map((p) => { const k = key.get(p); return k ? { ...p, system: choices[k] } : p; }) };
}

/**
 * Which choice each slab has. With its own centre moved a little (an axis beside it moved 10 cm) a slab is the one whose
 * middle the choice still points at: within a quarter of its sides, and only when no other choice is its own.
 */
export function choiceOf(slabs: SlabPanel[], choices: Record<string, PanelSystem>): Map<SlabPanel, string> {
  const out = new Map<SlabPanel, string>(), used = new Set<string>();
  for (const p of slabs) { const k = panelKey(p); if (choices[k]) { out.set(p, k); used.add(k); } }
  for (const k of Object.keys(choices)) {
    if (used.has(k)) continue;
    const [x, y] = k.split(",").map(Number);
    const off = (p: SlabPanel) => Math.max(Math.abs(x - (p.min.x + p.max.x) / 2) / (p.max.x - p.min.x), Math.abs(y - (p.min.y + p.max.y) / 2) / (p.max.y - p.min.y));
    const near = slabs.filter((p) => !out.has(p) && off(p) <= 0.25).sort((a, b) => off(a) - off(b))[0];
    if (near) out.set(near, k);
  }
  return out;
}

/** Every panel gets its system: chosen per panel ("auto") or the floor's. */
export function assignPanelSystems(layout: Layout, inputs: DesignInputs): Layout {
  const floor = inputs.system;
  return {
    ...layout,
    slabs: layout.slabs.map((p) => ({
      ...p,
      system: floor === "auto" ? autoPanelSystem(p) : floor === "hourdi" ? (p.wet ? "solid" : "hourdi") : floor === "hidden" ? "hidden" : "solid",
    })),
  };
}

/**
 * The halls of a plan: rooms — grid cells joined wherever no wall runs between
 * them — that are rectangles with a short side beyond the hourdi range. Read
 * from the walls, not from the slabs: the layout may already have put columns
 * in the middle of a hall, which the grid takes away.
 */
export function findHalls(layout: Layout, walls: Wall[]): { min: { x: number; y: number }; max: { x: number; y: number } }[] {
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const nx = xs.length, ny = ys.length;
  const cellIn = (i: number, j: number) => !!layout.inside[i]?.[j];
  // a wall along a grid edge (half its length at least)
  const wallOn = (axis: "X" | "Y", at: number, lo: number, hi: number) => {
    let covered = 0;
    for (const w of walls) {
      if (w.orientation !== (axis === "X" ? "H" : "V")) continue;
      const c = axis === "X" ? w.a.y : w.a.x;
      if (Math.abs(c - at) > Math.max(200, w.thickness)) continue;
      const a = axis === "X" ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y), b = axis === "X" ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y);
      covered += Math.max(0, Math.min(b, hi) - Math.max(a, lo));
    }
    return covered >= 0.5 * (hi - lo);
  };
  const parent = new Map<string, string>();
  const find = (k: string): string => (parent.get(k) === k ? k : (parent.set(k, find(parent.get(k)!)), parent.get(k)!));
  for (let i = 0; i + 1 < nx; i++) for (let j = 0; j + 1 < ny; j++) if (cellIn(i, j)) parent.set(`${i},${j}`, `${i},${j}`);
  for (let i = 0; i + 1 < nx; i++)
    for (let j = 0; j + 1 < ny; j++) {
      if (!cellIn(i, j)) continue;
      if (cellIn(i + 1, j) && !wallOn("Y", xs[i + 1], ys[j], ys[j + 1])) parent.set(find(`${i},${j}`), find(`${i + 1},${j}`));
      if (cellIn(i, j + 1) && !wallOn("X", ys[j + 1], xs[i], xs[i + 1])) parent.set(find(`${i},${j}`), find(`${i},${j + 1}`));
    }
  const rooms = new Map<string, { x0: number; x1: number; y0: number; y1: number; n: number }>();
  for (const k of parent.keys()) {
    const [i, j] = k.split(",").map(Number);
    const r = rooms.get(find(k));
    if (r) {
      r.x0 = Math.min(r.x0, i); r.x1 = Math.max(r.x1, i + 1); r.y0 = Math.min(r.y0, j); r.y1 = Math.max(r.y1, j + 1); r.n++;
    } else rooms.set(find(k), { x0: i, x1: i + 1, y0: j, y1: j + 1, n: 1 });
  }
  return [...rooms.values()]
    .filter((r) => r.n === (r.x1 - r.x0) * (r.y1 - r.y0)) // a rectangle
    .map((r) => ({ min: { x: xs[r.x0], y: ys[r.y0] }, max: { x: xs[r.x1], y: ys[r.y1] } }))
    .filter((h) => Math.min(h.max.x - h.min.x, h.max.y - h.min.y) > SYSTEM_SPANS.hourdi);
}

/** Positions dividing [a, b] into even bays of at most `bay`. */
function evenDivisions(a: number, b: number, bay: number): number[] {
  const n = Math.ceil((b - a) / bay);
  return Array.from({ length: Math.max(0, n - 1) }, (_, k) => Math.round(a + ((b - a) * (k + 1)) / n));
}

/**
 * The layout, with each hall (a panel whose short span exceeds the hourdi range)
 * divided by a beam grid both ways — new axes with beams on them inside the hall
 * only, and no column at their crossings. Only under "auto", and only while the
 * engineer has not set the grid by hand.
 */
/** The grid beams and bays inside the halls, marked. */
function markHalls(l: Layout, rects: { min: { x: number; y: number }; max: { x: number; y: number } }[]): Layout {
  const inHall = (x: number, y: number) => rects.some((h) => x > h.min.x + 1 && x < h.max.x - 1 && y > h.min.y + 1 && y < h.max.y - 1);
  return {
    ...l,
    beams: l.beams.map((b) => (inHall((b.a.x + b.b.x) / 2, (b.a.y + b.b.y) / 2) ? { ...b, grid: true } : b)),
    slabs: l.slabs.map((p) => (inHall((p.min.x + p.max.x) / 2, (p.min.y + p.max.y) / 2) ? { ...p, inGrid: true } : p)),
  };
}

export function proposeWithSystems(walls: Wall[], doors: Door[], inputs: DesignInputs, opts: LayoutOptions = {}, prior?: Layout | null): Layout {
  // the engineer edited a layout that had halls: keep their grid (no columns, the
  // grid beams) under the edits, which win where they touch the same place
  if ((opts.gridX || opts.gridY) && prior?.halls && inputs.system === "auto") {
    // the hall's own settings are keyed by the grid they were made on: moved to where the same places are on the
    // engineer's grid (an axis added for a drawn column put every "no column here" one crossing off)
    const px = prior.grid.x.map((g) => g.pos), py = prior.grid.y.map((g) => g.pos);
    const halls = remapGridKeys({ columns: prior.halls.columns, beams: prior.halls.beams }, { x: px, y: py }, { x: opts.gridX ?? px, y: opts.gridY ?? py });
    const edited = proposeLayout(walls, doors, inputs, {
      ...opts,
      columnOverrides: { ...halls.columns, ...(opts.columnOverrides ?? {}) },
      beamOverrides: { ...halls.beams, ...(opts.beamOverrides ?? {}) },
    });
    return assignPanelSystems({ ...markHalls(edited, prior.halls.rects), halls: prior.halls }, inputs);
  }
  const first = proposeLayout(walls, doors, inputs, opts);
  if (inputs.system !== "auto" || opts.gridX || opts.gridY) return assignPanelSystems(first, inputs);
  // A column-free grid is for a mosque or a hall — or a room the architect left
  // free of the columns they drew everywhere else. A large living room in a
  // house the architect drew no columns for gets a column, as an engineer would.
  const arch = opts.archColumns ?? [];
  const halls = findHalls(first, walls).filter((h) => {
    if (Math.min(h.max.x - h.min.x, h.max.y - h.min.y) > 20000) return false; // beyond a concrete grid
    // columns the architect stood inside it are his: the grid would take them away (a mosque's four, holding its dome)
    if (arch.length >= 4 && arch.some((a) => a.at.x > h.min.x + 500 && a.at.x < h.max.x - 500 && a.at.y > h.min.y + 500 && a.at.y < h.max.y - 500)) return false;
    if (inputs.buildingType === "assembly") return true;
    return arch.length >= 4;
  });
  if (!halls.length) return assignPanelSystems(first, inputs);

  const gx0 = first.grid.x.map((g) => g.pos), gy0 = first.grid.y.map((g) => g.pos);
  const extraX = new Set<number>(), extraY = new Set<number>();
  // the grid lines of each hall: even bays; an existing line within 60 cm of a
  // division is used instead of a new one, the other existing lines across the
  // hall carry no beam there
  const gridLinesX = new Set<number>(), gridLinesY = new Set<number>();
  for (const h of halls) {
    for (const v of evenDivisions(h.min.x, h.max.x, SYSTEM_SPANS.gridBay)) {
      const near = gx0.find((e) => Math.abs(e - v) < 600);
      if (near !== undefined) gridLinesX.add(near);
      else {
        extraX.add(v);
        gridLinesX.add(v);
      }
    }
    for (const v of evenDivisions(h.min.y, h.max.y, SYSTEM_SPANS.gridBay)) {
      const near = gy0.find((e) => Math.abs(e - v) < 600);
      if (near !== undefined) gridLinesY.add(near);
      else {
        extraY.add(v);
        gridLinesY.add(v);
      }
    }
  }
  const gx = [...new Set([...gx0, ...extraX])].sort((a, b) => a - b);
  const gy = [...new Set([...gy0, ...extraY])].sort((a, b) => a - b);
  const inHall = (x: number, y: number) => halls.some((h) => x > h.min.x + 1 && x < h.max.x - 1 && y > h.min.y + 1 && y < h.max.y - 1);
  const overHallX = (x0: number, x1: number, y: number) => halls.some((h) => x0 >= h.min.x - 1 && x1 <= h.max.x + 1 && y > h.min.y + 1 && y < h.max.y - 1);
  const overHallY = (x: number, y0: number, y1: number) => halls.some((h) => y0 >= h.min.y - 1 && y1 <= h.max.y + 1 && x > h.min.x + 1 && x < h.max.x - 1);

  const columnOverrides: Record<string, boolean> = {};
  const beamOverrides: Record<string, boolean> = {};
  gx.forEach((x, i) =>
    gy.forEach((y, j) => {
      // no column inside a hall, nor anywhere on a line added for it
      if (inHall(x, y) || extraX.has(x) || extraY.has(y)) columnOverrides[`${i},${j}`] = false;
    }),
  );
  // the added lines carry beams across the hall only
  gy.forEach((y, j) => {
    if (!extraY.has(y)) return;
    for (let i = 0; i + 1 < gx.length; i++) beamOverrides[`X:${j},${i}`] = overHallX(gx[i], gx[i + 1], y);
  });
  gx.forEach((x, i) => {
    if (!extraX.has(x)) return;
    for (let j = 0; j + 1 < gy.length; j++) beamOverrides[`Y:${i},${j}`] = overHallY(x, gy[j], gy[j + 1]);
  });
  // an existing line across a hall: a grid beam where it is one of the hall's
  // grid lines, none elsewhere inside the hall
  gy.forEach((y, j) => {
    if (extraY.has(y)) return;
    for (let i = 0; i + 1 < gx.length; i++) if (overHallX(gx[i], gx[i + 1], y)) beamOverrides[`X:${j},${i}`] = gridLinesY.has(y);
  });
  gx.forEach((x, i) => {
    if (extraX.has(x)) return;
    for (let j = 0; j + 1 < gy.length; j++) if (overHallY(x, gy[j], gy[j + 1])) beamOverrides[`Y:${i},${j}`] = gridLinesX.has(x);
  });

  const second = proposeLayout(walls, doors, inputs, { ...opts, gridX: gx, gridY: gy, columnOverrides, beamOverrides });
  const rects = halls.map((h) => ({ min: h.min, max: h.max }));
  const marked: Layout = {
    ...markHalls(second, rects),
    warnings: [...second.warnings.filter((w) => !w.startsWith("hall-grid")), `hall-grid:${halls.length}`],
    halls: { rects, columns: columnOverrides, beams: beamOverrides },
  };
  return assignPanelSystems(marked, inputs);
}
