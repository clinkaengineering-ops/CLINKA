// The building as concrete solids: every column, beam, slab and footing as a
// box with its real size, at its real place and level — for the 3-D concrete
// view. Taken from the analysis model (so it shows exactly what was analysed,
// floor by floor, with the floors that differ) and the designed foundations.
import type { BuildingModel } from "./buildingModel";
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
}

/**
 * `model`: the 3-D analysis model. Beams hang below the slab's top surface;
 * a flat slab's strips are not beams and are left out (the slab shows them).
 */
export function concreteSolids(model: BuildingModel, footings: FootingDesign[] = [], raft: RaftDesign | null = null): Solid[] {
  const out: Solid[] = [];
  const N = model.nodes;
  for (const m of model.members) {
    const a = N[m.i], b = N[m.j];
    if (m.kind === "column") {
      const z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
      out.push({ kind: "column", cx: a.x, cy: a.y, cz: (z0 + z1) / 2, sx: m.b / 1000, sy: m.h / 1000, sz: z1 - z0, rot: 0, storey: m.storey, label: `${m.ref} ${m.b / 10}×${m.h / 10}` });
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
    out.push({ kind: "slab", cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: st.z - t / 2, sx: x1 - x0, sy: y1 - y0, sz: t, rot: 0, storey: p.storey, label: `${p.panel.id} ${st.slabThickness} mm` });
  }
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

/** Volume of the boxes, m³ (a beam's box overlaps its slab: this is not a bill of quantities). */
export function solidsVolume(solids: Solid[], kind?: SolidKind): number {
  return solids.filter((s) => !kind || s.kind === kind).reduce((v, s) => v + s.sx * s.sy * s.sz, 0);
}
