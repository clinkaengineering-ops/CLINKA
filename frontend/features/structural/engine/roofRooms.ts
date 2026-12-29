// The rooms standing on the roof (a maid's room, a laundry, the stair hall): when the building has a storey for them,
// their ceiling is the building's highest slab, over those rooms only. The rest of the roof is a terrace: the slab under
// that storey. Before, such a slab was only a weight on the stair's columns (roofRoom.ts) and was designed by no one.
import { layoutOfFloor, type OtherFloorLayout } from "./floorDesign";
import type { GroundCheck } from "./groundCheck";
import type { DesignInputs, Layout, ParsedDrawing, Pt, Wall } from "./types";
import { findShafts } from "./archColumns";
import type { LayoutEdits } from "./edits";
import { columnsThroughFloors } from "./buildingFloors";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";

const STEP = 100; // the plan is looked at in squares this big, mm
const DOOR = 500; // half the widest door: an opening narrower than twice this parts two rooms
const COVERED = 0.5; // a cell of the grid is a room's when this much of it is

/** a room's name on a roof; a terrace's or a pool's says there is no ceiling */
const ROOM = /غرف|خادم|شغال|غسيل|تواليت|حمام(?! *سباح)|دور[ةه] مياه|مخزن|\b(maid|laundry|toilet|wc|bath|store|kitchen)\b/i;

/**
 * The cells of the building's grid that are rooms on the roof plan: the space round each room's name up to the lines that
 * close it (a door's opening closed too), and the stair hall: the stair and the lift beside it. A deck's boards and a
 * pergola's bars are drawn like walls, so it is not enough to ask where walls are. Null when no cell comes out, or all do.
 */
export function roomCells(design: Layout, drawing: ParsedDrawing, names: { at: Pt; text: string }[]): boolean[][] | null {
  const X = design.grid.x.map((g) => g.pos), Y = design.grid.y.map((g) => g.pos), x0 = X[0] - 1000, y0 = Y[0] - 1000;
  const W = X[X.length - 1] - X[0], D = Y[Y.length - 1] - Y[0], nx = Math.ceil((W + 2000) / STEP), ny = Math.ceil((D + 2000) / STEP);
  // how far each square is from a line, up to a door's half width
  const far = new Uint8Array(nx * ny).fill(255), reach = Math.ceil(DOOR / STEP);
  for (const g of drawing.segments) {
    const l = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    if (l < 200 || (Math.abs(g.b.x - g.a.x) > W + 1500 || Math.abs(g.b.y - g.a.y) > D + 1500)) continue; // (an axis runs past the building)
    for (let k = 0, n = Math.ceil(l / (STEP / 2)); k <= n; k++) {
      const i = Math.floor((g.a.x + ((g.b.x - g.a.x) * k) / n - x0) / STEP), j = Math.floor((g.a.y + ((g.b.y - g.a.y) * k) / n - y0) / STEP);
      if (i >= 0 && j >= 0 && i < nx && j < ny) far[j * nx + i] = 0;
    }
  }
  const dist = new Uint8Array(far);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (far[j * nx + i] === 0) for (let q = -reach; q <= reach; q++) for (let p = -reach; p <= reach; p++) {
    const u = i + p, v = j + q, r = Math.hypot(p, q);
    if (r <= reach && u >= 0 && v >= 0 && u < nx && v < ny) dist[v * nx + u] = Math.min(dist[v * nx + u], Math.floor(r));
  }
  const room = new Uint8Array(nx * ny);
  for (const n of names) {
    if (!ROOM.test(n.text)) continue;
    const ci = Math.floor((n.at.x - x0) / STEP), cj = Math.floor((n.at.y - y0) / STEP);
    // the open square nearest the name, within a metre
    let best = -1, near = 11;
    for (let q = -10; q <= 10; q++) for (let p = -10; p <= 10; p++) { const u = ci + p, v = cj + q, r = Math.hypot(p, q); if (u >= 0 && v >= 0 && u < nx && v < ny && r < near && dist[v * nx + u] === 255) { near = r; best = v * nx + u; } }
    if (best < 0) continue;
    const got = new Set([best]), stack = [best];
    let out = false;
    while (stack.length) {
      const c = stack.pop()!, i = c % nx, j = (c - i) / nx;
      if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) { out = true; break; }
      for (const d of [c - 1, c + 1, c - nx, c + nx]) if (dist[d] === 255 && !got.has(d)) { got.add(d); stack.push(d); }
    }
    if (out) continue; // not closed: a name on the open roof
    for (const c of got) { const i = c % nx, j = (c - i) / nx; for (let q = -reach; q <= reach; q++) for (let p = -reach; p <= reach; p++) if (Math.hypot(p, q) <= reach + 0.5) room[(j + q) * nx + i + p] = 1; }
  }
  // the stair hall
  const boxes = (design.stairs ?? []).map((q) => ({ ...q.min, X: q.max.x, Y: q.max.y }));
  for (const o of [...(design.openings ?? []), ...findShafts(drawing)]) {
    const m = { x: o.at.x - o.w / 2, y: o.at.y - o.h / 2, X: o.at.x + o.w / 2, Y: o.at.y + o.h / 2 }, by = boxes.find((q) => m.x < q.X + 1500 && m.X > q.x - 1500 && m.y < q.Y + 1500 && m.Y > q.y - 1500);
    if (by) { by.x = Math.min(by.x, m.x); by.y = Math.min(by.y, m.y); by.X = Math.max(by.X, m.X); by.Y = Math.max(by.Y, m.Y); }
  }
  const hall = (x: number, y: number) => boxes.some((q) => x >= q.x - 200 && x <= q.X + 200 && y >= q.y - 200 && y <= q.Y + 200);
  const out = design.inside.map((r, i) => r.map((v, j) => {
    if (!v) return false;
    let n = 0, all = 0;
    for (let x = X[i] + STEP / 2; x < X[i + 1]; x += STEP) for (let y = Y[j] + STEP / 2; y < Y[j + 1]; y += STEP) { all++; if (hall(x, y) || room[Math.floor((y - y0) / STEP) * nx + Math.floor((x - x0) / STEP)]) n++; }
    return n >= COVERED * all;
  }));
  const all = design.inside.flat().filter(Boolean).length, n = out.flat().filter(Boolean).length;
  return n && n < all ? out : null;
}

/** the roof's plan laid over the building, and the ceiling of its rooms; null when the plan cannot be laid or shows no rooms */
export function roofOverRooms(design: Layout, designWalls: Wall[], roof: ParsedDrawing, inputs: DesignInputs, edits?: LayoutEdits): Pick<OtherFloorLayout, "layout" | "ids" | "ended"> | null {
  const check = columnsThroughFloors(design, designWalls, [{ title: "", drawing: roof, same: false }], inputs.site).floors[0]?.check;
  if (!check) return null;
  const kc = fileUsesKeyCodedArabic(check.drawing.texts);
  return roofRoomsLayout(design, check, inputs, check.drawing.texts.map((x) => ({ at: x.at, text: decodeArabic(x.text, kc) })), edits);
}

/** the roof's plan laid over the building, and the cells of the rooms standing on it (floorDesign.ts storeysOfSite) */
export function roofPlan(design: Layout, designWalls: Wall[], roof: ParsedDrawing, inputs: DesignInputs): { check: GroundCheck; rooms: boolean[][] | null; names: { at: Pt; text: string }[] } | null {
  const check = columnsThroughFloors(design, designWalls, [{ title: "", drawing: roof, same: false }], inputs.site).floors[0]?.check;
  if (!check) return null;
  const kc = fileUsesKeyCodedArabic(check.drawing.texts), names = check.drawing.texts.map((x) => ({ at: x.at, text: decodeArabic(x.text, kc) }));
  return { check, rooms: roomCells(design, check.drawing, names), names };
}

/**
 * The building's columns with one more at each corner of those rooms that has none: only from the terrace up, on the
 * beam of the slab below it when that beam has a column at each end (or it is left to the engineer).
 */
export function withRoofPosts(design: Layout, designWalls: Wall[], roof: ParsedDrawing, inputs: DesignInputs): Layout {
  const check = columnsThroughFloors(design, designWalls, [{ title: "", drawing: roof, same: false }], inputs.site).floors[0]?.check;
  if (!check) return design;
  const kc = fileUsesKeyCodedArabic(check.drawing.texts), only = roomCells(design, check.drawing, check.drawing.texts.map((x) => ({ at: x.at, text: decodeArabic(x.text, kc) })));
  if (!only) return design;
  const X = design.grid.x, Y = design.grid.y, has = new Set(design.columns.map((c) => `${c.xi},${c.yi}`));
  let next = Math.max(0, ...design.columns.map((c) => Number(/^C(\d+)$/.exec(c.id)?.[1] ?? 0)));
  const posts: Layout["columns"] = [];
  for (let i = 0; i < X.length; i++) for (let j = 0; j < Y.length; j++) {
    const round = [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]].filter(([a, b]) => only[a]?.[b]).length;
    if (round !== 1 || has.has(`${i},${j}`)) continue;
    const between = design.columns.some((c) => c.yi === j && c.xi < i) && design.columns.some((c) => c.yi === j && c.xi > i) || design.columns.some((c) => c.xi === i && c.yi < j) && design.columns.some((c) => c.xi === i && c.yi > j);
    if (between) posts.push({ id: `C${++next}`, xi: i, yi: j, at: { x: X[i].pos, y: Y[j].pos }, inRoom: false, roofPost: true });
  }
  return posts.length ? { ...design, columns: [...design.columns, ...posts] } : design;
}

/** the ceiling of the rooms on the roof, as the building's highest slab */
export function roofRoomsLayout(design: Layout, check: GroundCheck, inputs: DesignInputs, names: { at: Pt; text: string }[], edits?: LayoutEdits): Pick<OtherFloorLayout, "layout" | "ids" | "ended"> | null {
  const only = roomCells(design, check.drawing, names);
  if (!only) return null;
  const { layout, ids, ended } = layoutOfFloor(design, check, inputs, { only, edits });
  return layout.slabs.length ? { layout, ids, ended } : null;
}
