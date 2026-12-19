// Preliminary isolated footings (ECP 203): area from the allowable soil
// pressure, depth from punching shear, bottom mesh from bending.
import type { BarSet, Column, DesignInputs, DesignResult, Layout } from "./types";
import { flexureSteel } from "./design";
import { punchingQcupFooting, shearQcu } from "./codes/ecp203";

export interface FootingDesign {
  id: string; // column id it carries
  type: string; // F1, F2…
  at: { x: number; y: number };
  /** L along the column's long side, B across it (mm) */
  L: number;
  B: number;
  h: number; // reinforced concrete thickness (mm)
  orient: "X" | "Y"; // direction of L
  meshL: BarSet; // bars running along L
  meshB: BarSet; // bars running along B
  pWork: number; // working load kN
}

export const PC_PROJECTION = 200; // plain concrete beyond the footing, each side (mm)
export const PC_THICKNESS = 300;

const area = (d: number) => (Math.PI * d * d) / 4;
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

function footingBars(asPerM: number): BarSet {
  for (const dia of [12, 14, 16, 18, 20, 22, 25]) {
    const n = Math.max(5, Math.ceil(asPerM / area(dia)));
    if (n <= 9) return { count: n, dia, label: `${n}Φ${dia}/m'`, area: n * area(dia) };
  }
  const n = Math.ceil(asPerM / area(25));
  return { count: n, dia: 25, label: `${n}Φ25/m'`, area: n * area(25) };
}

export interface RaftDesign {
  x0: number; y0: number; x1: number; y1: number; // mm, concrete outline
  h: number;
  bottom: BarSet; // each direction
  top: BarSet; // each direction
  qWork: number; // kN/m² under working loads
  span: number; // largest column spacing used for bending (mm)
}

/** A raft under the whole building, used when isolated footings overlap. */
export function designRaft(layout: Layout, design: DesignResult, inputs: DesignInputs): RaftDesign {
  const cols = layout.columns;
  const projection = 1000;
  const x0 = Math.min(...cols.map((c) => c.at.x)) - projection, x1 = Math.max(...cols.map((c) => c.at.x)) + projection;
  const y0 = Math.min(...cols.map((c) => c.at.y)) - projection, y1 = Math.max(...cols.map((c) => c.at.y)) + projection;
  const A = ((x1 - x0) / 1000) * ((y1 - y0) / 1000);
  const sumPu = design.columns.reduce((s, c) => s + c.pu, 0);
  const qWork = (1.1 * sumPu) / 1.45 / A;
  const qu = sumPu / A;
  let h = 600;
  for (; h < 3000; h += 50) {
    const d = h - 80;
    const ok = design.columns.every((c) => {
      const pa = (c.t + d) / 1000, pb = (c.b + d) / 1000;
      const qp = ((c.pu - qu * pa * pb) * 1000) / (2 * (pa + pb) * 1000 * d);
      return qp <= punchingQcupFooting(inputs.fcu, c.b, c.t);
    });
    if (ok) break;
  }
  // largest spacing between neighbouring columns on a grid line
  let span = 0;
  const along = (key: "xi" | "yi", pos: "x" | "y") => {
    const lines = new Map<number, number[]>();
    for (const c of cols) lines.set(c[key], [...(lines.get(c[key]) ?? []), c.at[pos]]);
    for (const v of lines.values()) {
      v.sort((a, b) => a - b);
      for (let i = 1; i < v.length; i++) span = Math.max(span, v[i] - v[i - 1]);
    }
  };
  along("yi", "x");
  along("xi", "y");
  span = Math.min(span || 5000, 9000);
  const d = h - 80;
  const M = (qu * (span / 1000) ** 2) / 10; // kN·m per m, both faces
  const asMin = 0.0015 * 1000 * h * 0.5;
  const as = Math.max(flexureSteel(M, 1000, d, inputs.fcu, inputs.fy) ?? asMin * 3, asMin);
  const mesh = (v: number) => {
    for (const dia of [16, 18, 20, 22, 25]) {
      const n = Math.max(5, Math.ceil(v / area(dia)));
      if (n <= 8) return { count: n, dia, label: `${n}Φ${dia}/m'`, area: n * area(dia) };
    }
    const n = Math.ceil(v / area(25));
    return { count: n, dia: 25, label: `${n}Φ25/m'`, area: n * area(25) };
  };
  return { x0, y0, x1, y1, h, bottom: mesh(as), top: mesh(as), qWork, span };
}

export function designFootings(
  layout: Layout,
  design: DesignResult,
  inputs: DesignInputs,
  orient: (c: Column) => "X" | "Y",
): { footings: FootingDesign[]; warnings: string[] } {
  const q = Math.max(50, inputs.soilBearing); // kN/m²
  const byId = new Map(layout.columns.map((c) => [c.id, c]));
  const out: FootingDesign[] = [];

  for (const cd of design.columns) {
    const col = byId.get(cd.id);
    if (!col) continue;
    const b0 = cd.b / 1000, t0 = cd.t / 1000; // m
    const pWork = cd.pu / 1.45;
    const A = (1.1 * pWork) / q;
    // equal projections from the column faces: (t0+2e)(b0+2e) = A
    const s = b0 + t0;
    const e = Math.max(0.3, (-s + Math.sqrt(s * s - 4 * (b0 * t0 - A))) / 4);
    const L = Math.max(1000, up((t0 + 2 * e) * 1000, 50));
    const B = Math.max(1000, up((b0 + 2 * e) * 1000, 50));
    const qu = (cd.pu / ((L / 1000) * (B / 1000))); // kN/m²

    // punching shear at d/2 from the column faces, and one-way (wide beam)
    // shear at d from the faces in both directions — concrete only, no stirrups
    let h = 500;
    for (; h <= 2000; h += 50) {
      const d = h - 70;
      const pa = (cd.t + d) / 1000, pb = (cd.b + d) / 1000;
      const Qp = cd.pu - qu * pa * pb;
      const qp = (Qp * 1000) / (2 * (pa + pb) * 1000 * d);
      const lim = punchingQcupFooting(inputs.fcu, cd.b, cd.t);
      const reachL = Math.max(0, (L - cd.t) / 2 - d) / 1000, reachB = Math.max(0, (B - cd.b) / 2 - d) / 1000; // m
      const qL = (qu * reachL * (B / 1000) * 1000) / (B * d), qB = (qu * reachB * (L / 1000) * 1000) / (L * d); // N/mm²
      const oneWay = shearQcu(inputs.fcu);
      if (qp <= lim && qL <= oneWay && qB <= oneWay) break;
    }
    const d = h - 70;
    // bending at the column faces, per metre
    const cL = (L - cd.t) / 2 / 1000, cB = (B - cd.b) / 2 / 1000;
    const asMin = 0.0015 * 1000 * h * 0.5; // each face direction, practical minimum
    const asL = Math.max(flexureSteel((qu * cL * cL) / 2, 1000, d, inputs.fcu, inputs.fy) ?? asMin * 3, asMin);
    const asB = Math.max(flexureSteel((qu * cB * cB) / 2, 1000, d - 15, inputs.fcu, inputs.fy) ?? asMin * 3, asMin);
    out.push({
      id: cd.id,
      type: "",
      at: col.at,
      L,
      B,
      h,
      orient: orient(col),
      meshL: footingBars(asL),
      meshB: footingBars(asB),
      pWork,
    });
  }

  // Types: identical footings share a name; merge to at most 5 (rounding up).
  type G = { L: number; B: number; h: number; mL: BarSet; mB: BarSet; members: FootingDesign[] };
  let groups: G[] = [];
  for (const f of out) {
    const g = groups.find((x) => x.L === f.L && x.B === f.B && x.h === f.h);
    if (g) {
      g.members.push(f);
      if (f.meshL.area > g.mL.area) g.mL = f.meshL;
      if (f.meshB.area > g.mB.area) g.mB = f.meshB;
    } else groups.push({ L: f.L, B: f.B, h: f.h, mL: f.meshL, mB: f.meshB, members: [f] });
  }
  while (groups.length > 5) {
    let best: [number, number, number] | null = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = 0; j < groups.length; j++) {
        if (i === j) continue;
        const L = Math.max(groups[i].L, groups[j].L), B = Math.max(groups[i].B, groups[j].B);
        const cost = groups[i].members.length * (L * B - groups[i].L * groups[i].B) + groups[j].members.length * (L * B - groups[j].L * groups[j].B);
        if (!best || cost < best[2]) best = [i, j, cost];
      }
    }
    if (!best) break;
    const [i, j] = best;
    const a = groups[i], o = groups[j];
    const merged: G = {
      L: Math.max(a.L, o.L), B: Math.max(a.B, o.B), h: Math.max(a.h, o.h),
      mL: a.mL.area >= o.mL.area ? a.mL : o.mL, mB: a.mB.area >= o.mB.area ? a.mB : o.mB,
      members: [...a.members, ...o.members],
    };
    groups = groups.filter((_, k) => k !== i && k !== j);
    groups.push(merged);
  }
  groups.sort((a, b) => a.L * a.B - b.L * b.B);
  groups.forEach((g, k) => {
    for (const f of g.members) {
      Object.assign(f, { L: g.L, B: g.B, h: g.h, meshL: g.mL, meshB: g.mB, type: `F${k + 1}` });
    }
  });

  // Footings running into each other → combined footings or a raft.
  const warnings: string[] = [];
  const rect = (f: FootingDesign) => {
    const hx = (f.orient === "X" ? f.L : f.B) / 2 + PC_PROJECTION;
    const hy = (f.orient === "X" ? f.B : f.L) / 2 + PC_PROJECTION;
    return { x0: f.at.x - hx, x1: f.at.x + hx, y0: f.at.y - hy, y1: f.at.y + hy };
  };
  const overlapping = new Set<string>();
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = rect(out[i]), b = rect(out[j]);
      if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) {
        overlapping.add(out[i].id);
        overlapping.add(out[j].id);
      }
    }
  }
  if (overlapping.size > 0.3 * out.length) warnings.push("raft-recommended");
  else if (overlapping.size) warnings.push(`footings-overlap:${[...overlapping].join("، ")}`);
  return { footings: out, warnings };
}
