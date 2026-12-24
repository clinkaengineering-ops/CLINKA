// The building as concrete solids: every column, beam, slab and footing as a
// box with its real size, at its real place and level — for the 3-D concrete
// view. Taken from the analysis model (so it shows exactly what was analysed,
// floor by floor, with the floors that differ) and the designed foundations.
import type { BuildingModel } from "./buildingModel";
import { pointInPolygon } from "./polygon";
import type { DesignResult, Layout, Pt } from "./types";
import type { FootingDesign, RaftDesign } from "./footings";

export type SolidKind = "column" | "beam" | "slab" | "footing";

/** A box, metres: centre, size along its own x / y / z, and its turn about the vertical axis (radians). */
export interface Solid {
  kind: SolidKind;
  cx: number; cy: number; cz: number;
  sx: number; sy: number; sz: number;
  rot: number;
  /** index of the storey it belongs to (−1: the foundations) */
  storey: number;
  /** what it is, for the engineer: "C3 30×60", "B4 25×60", "slab 160 mm" */
  label: string;
  /**
   * A slab that is not the box above: its own outline on plan, metres (the box is then the box round it), and the
   * openings cut through it. The design works on this outline (slabEdges.ts): the view draws the same.
   */
  poly?: { x: number; y: number }[];
  holes?: { x: number; y: number }[][];
}

/** the pieces of slab outside the grid at a sloped wall (slabEdges.ts), on the plan a storey has: the design floor's, or a different floor's own */
export function edgePieces(layout: Layout, design: DesignResult, floor: number | undefined): { panel: string; poly: Pt[] }[] {
  const lay = floor === undefined ? layout : design.otherFloors?.[floor]?.layout;
  return (lay?.edgeCells ?? []).filter((c) => !c.inside && c.panel && c.poly.length >= 3).map((c) => ({ panel: c.panel!, poly: c.poly }));
}

/** an opening of the floor, plan mm (a shaft, a light well, a stair's well) */
export interface FloorOpening { at: { x: number; y: number }; w: number; h: number }

/**
 * `model`: the 3-D analysis model. Beams hang below the slab's top surface;
 * a flat slab's strips are not beams and are left out (the slab shows them).
 */
export function concreteSolids(model: BuildingModel, footings: FootingDesign[] = [], raft: RaftDesign | null = null, openings: FloorOpening[] = [], pieces?: (floor: number | undefined) => { panel: string; poly: Pt[] }[]): Solid[] {
  const out: Solid[] = [];
  const N = model.nodes;
  for (const m of model.members) {
    const a = N[m.i], b = N[m.j];
    if (m.kind === "column") {
      const z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
      out.push({ kind: "column", cx: a.x, cy: a.y, cz: (z0 + z1) / 2, sx: m.b / 1000, sy: m.h / 1000, sz: z1 - z0, rot: ((m.angle ?? 0) * Math.PI) / 180, storey: m.storey, label: `${m.ref} ${m.b / 10}×${m.h / 10}` });
    } else if (!m.section.startsWith("S")) {
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-6) continue;
      const d = m.h / 1000;
      out.push({
        kind: "beam", cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, cz: a.z - d / 2,
        sx: L, sy: m.b / 1000, sz: d, rot: Math.atan2(b.y - a.y, b.x - a.x), storey: m.storey, label: `${m.ref} ${m.b / 10}×${m.h / 10}`,
      });
    }
  }
  for (const p of model.panels) {
    const st = model.storeys[p.storey];
    const t = st.slabThickness / 1000;
    const x0 = p.panel.min.x / 1000, x1 = p.panel.max.x / 1000, y0 = p.panel.min.y / 1000, y1 = p.panel.max.y / 1000;
    // The slab's own outline where it is not its box (a panel a sloped edge cuts, an L-shaped one), and the openings
    // that lie wholly inside it. An opening that crosses the panel's edge is not cut here: it belongs to two panels,
    // or to the edge itself.
    const boxMm = [{ x: p.panel.min.x, y: p.panel.min.y }, { x: p.panel.max.x, y: p.panel.min.y }, { x: p.panel.max.x, y: p.panel.max.y }, { x: p.panel.min.x, y: p.panel.max.y }];
    const outline = p.panel.poly && p.panel.poly.length >= 3 ? p.panel.poly : boxMm;
    const holes: { x: number; y: number }[][] = [];
    // only on the floors that have this plan's openings (a different floor has its own)
    if (st.floor === undefined)
      for (const o of openings) {
        const c = [{ x: o.at.x - o.w / 2, y: o.at.y - o.h / 2 }, { x: o.at.x + o.w / 2, y: o.at.y - o.h / 2 }, { x: o.at.x + o.w / 2, y: o.at.y + o.h / 2 }, { x: o.at.x - o.w / 2, y: o.at.y + o.h / 2 }];
        if (o.w > 50 && o.h > 50 && c.every((q) => pointInPolygon(q, outline))) holes.push(c.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })));
      }
    const shaped = outline !== boxMm || holes.length > 0;
    out.push({
      kind: "slab", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: st.z - t / 2, sx: x1 - x0, sy: y1 - y0, sz: t, rot: 0, storey: p.storey, label: `${p.panel.id} ${st.slabThickness} mm`,
      ...(shaped ? { poly: outline.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })) } : {}),
      ...(holes.length ? { holes } : {}),
    });
  }
  // the pieces of slab outside the grid, up to a sloped wall: real slab, carried by the panel beside them
  if (pieces)
    model.storeys.forEach((st, storey) => {
      const t = st.slabThickness / 1000;
      for (const q of pieces(st.floor)) {
        const xs = q.poly.map((c) => c.x / 1000), ys = q.poly.map((c) => c.y / 1000);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        out.push({ kind: "slab", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: st.z - t / 2, sx: x1 - x0, sy: y1 - y0, sz: t, rot: 0, storey, label: `${q.panel} ${st.slabThickness} mm`, poly: q.poly.map((c) => ({ x: c.x / 1000, y: c.y / 1000 })) });
      }
    });
  // the foundations: their top at the columns' feet (z = 0)
  if (raft) {
    const x0 = raft.x0 / 1000, x1 = raft.x1 / 1000, y0 = raft.y0 / 1000, y1 = raft.y1 / 1000;
    const t = raft.h / 1000;
    out.push({ kind: "footing", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: -t / 2, sx: x1 - x0, sy: y1 - y0, sz: t, rot: 0, storey: -1, label: `raft ${raft.h} mm` });
  } else {
    for (const f of footings) {
      const t = f.h / 1000;
      // a combined footing's L runs along X; an isolated one's along its column's long side
      const alongX = f.parts ? true : f.orient === "X";
      out.push({
        kind: "footing", cx: f.at.x / 1000, cy: f.at.y / 1000, cz: -t / 2,
        sx: (alongX ? f.L : f.B) / 1000, sy: (alongX ? f.B : f.L) / 1000, sz: t, rot: 0, storey: -1, label: `${f.type} ${f.L / 10}×${f.B / 10}×${f.h / 10}`,
      });
    }
  }
  return out;
}

/** the plan area a slab solid really covers, m²: its outline less its openings (its box when it has no outline) */
export function slabSolidArea(s: Solid): number {
  if (!s.poly) return s.sx * s.sy;
  const area = (q: { x: number; y: number }[]) => Math.abs(q.reduce((a, c, i) => a + c.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * c.y, 0)) / 2;
  return area(s.poly) - (s.holes ?? []).reduce((a, h) => a + area(h), 0);
}

/** Volume of the boxes, m³ (a beam's box overlaps its slab: this is not a bill of quantities). */
export function solidsVolume(solids: Solid[], kind?: SolidKind): number {
  return solids.filter((s) => !kind || s.kind === kind).reduce((v, s) => v + s.sx * s.sy * s.sz, 0);
}
