// What is wrong with the building, one fault at a time: which element, on which floor, where, how serious, on what
// evidence, what would put it right, and whether that needs the engineer's judgement.
//
// The layout that MAKES the building works with grid indices; none is read here. Every floor is taken as shapes in the
// drawing's coordinates (points, lines, polygons), and the way down to the ground is followed on the members of the
// analysis model by where their ends are. So a fault in how the layout was made cannot hide itself here.
//
// Nothing is changed and nothing is removed: an unusual element is named, not taken out.
import { beamsWithoutSlab } from "./beamsWithoutSlab";
import type { BuildingModel } from "./buildingModel";
import { checkModelsAgree } from "./modelAgreement";
import { outsideMap } from "./outside";
import { overlapArea, pointInPolygon, polygonArea, polygonIssues } from "./polygon";
import type { SlopedBeamDesign } from "./slopedBeams";
import type { Solid } from "./solids";
import type { DesignResult, Layout, Pt, SlabPanel } from "./types";

/**
 * critical  the building as modelled cannot stand there, or the model is not a building (no way down, two slabs in one place)
 * major     a part is missing or unsound until an engineer settles it
 * minor     unusual: to be looked at
 */
export type Severity = "critical" | "major" | "minor";
export type IssueKind =
  | "colTwice" | "colNoBeam" | "colVoid" | "colPlanted" | "colOffset"
  | "beamTwice" | "beamEnd" | "beamNoSlab" | "beamInVoid"
  | "slabShape" | "slabOverlap" | "slabEdge" | "slabGap"
  | "domeClosed" | "noPath" | "modelMissing" | "modelDiffers";

export interface Issue {
  /** the same fault keeps its key from one design to the next: kind, floor and place */
  key: string;
  kind: IssueKind;
  severity: Severity;
  /** the slab's number (1 = the ceiling of the ground floor); 0: the building */
  floor: number;
  /** the elements concerned, by their labels on that floor */
  elements: string[];
  /** where, drawing coordinates (mm) */
  at: Pt | null;
  /** the numbers behind it, for the sentence that says it */
  v: Record<string, string | number>;
  /** taking the correction needs no judgement (a thing drawn twice in one place) */
  safe: boolean;
}

export interface IssueFloor {
  /** the slab's number */
  slab: number;
  layout: Layout;
  sloped: SlopedBeamDesign[];
  /** a floor with no dropped beams (flat slab): its beams are strips, not concrete */
  flat?: boolean;
}

const SAME = 150; // mm: two things this near are in one place
const OFFSET = 800; // mm: a column this near the one below was meant to stand on it
const EDGE = 350; // mm: a slab's side this near a beam's line rests on it (half a beam and a wall's thickness)
const STEP = 300; // mm: the raster of the gaps
const SHAFT = 1200; // mm: a minaret is read by its stair; its walls and base stand this far outside it
const NEAR_FLOOR = 1500; // mm: a place farther than this from every slab is not this building's floor
const GAP_MIN = 1.5; // m²: smaller is the thickness of a wall or a niche
const ORDER: Record<Severity, number> = { critical: 0, major: 1, minor: 2 };

const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const r1 = (v: number) => Math.round(v * 10) / 10;
function toLine(p: Pt, a: Pt, b: Pt): { d: number; s: number; L: number } {
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
  const s = L ? Math.max(0, Math.min(L, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return { d: Math.hypot(p.x - (a.x + (dx * s) / (L || 1)), p.y - (a.y + (dy * s) / (L || 1))), s, L };
}
const outline = (s: SlabPanel): Pt[] => (s.poly && s.poly.length > 2 ? s.poly : [{ x: s.min.x, y: s.min.y }, { x: s.max.x, y: s.min.y }, { x: s.max.x, y: s.max.y }, { x: s.min.x, y: s.max.y }]);
/** a slab known by its area only (no outline, not its box): no shape to judge */
const known = (s: SlabPanel) => !!(s.poly && s.poly.length > 2) || (s.cutFactor === undefined && !s.irregular);

export function findIssues(floors: IssueFloor[], built?: { model: BuildingModel; solids: Solid[]; layout: Layout; design: DesignResult }): Issue[] {
  const out: Issue[] = [];
  const add = (kind: IssueKind, severity: Severity, floor: number, elements: string[], at: Pt | null, v: Issue["v"] = {}, safe = false) =>
    out.push({ key: `${kind}:${floor}:${at ? `${Math.round(at.x / 100)},${Math.round(at.y / 100)}` : elements.join("+")}`, kind, severity, floor, elements, at, v, safe });
  const sorted = [...floors].sort((a, b) => a.slab - b.slab);

  // steps, minarets and domes are the building's: a floor's own plan may show them or not, the design plan does
  const plans = [...sorted.map((f) => f.layout), ...(built ? [built.layout] : [])];
  const steps = plans.flatMap((l) => l.steps ?? []), minarets = plans.flatMap((l) => l.minarets ?? []);
  const strips = sorted.flatMap((f) => f.layout.outsideStrips ?? []);
  for (const f of sorted) {
    const { layout, slab: k } = f;
    const cols = layout.columns;
    const lines = [...layout.beams.map((b) => ({ id: b.id, a: b.a, b: b.b, grid: !!b.grid })), ...f.sloped.map((b) => ({ id: b.id, a: b.a, b: b.b, grid: false }))];
    const wells = (layout.openings ?? []).map((o) => ({ x0: o.at.x - o.w / 2, y0: o.at.y - o.h / 2, x1: o.at.x + o.w / 2, y1: o.at.y + o.h / 2 }));
    const inWell = (p: Pt, by: number) => wells.some((w) => p.x > w.x0 + by && p.x < w.x1 - by && p.y > w.y0 + by && p.y < w.y1 - by);

    // ---- columns
    cols.forEach((c, i) => {
      const twin = cols.slice(0, i).find((o) => dist(o.at, c.at) <= SAME);
      if (twin) add("colTwice", "critical", k, [twin.id, c.id], c.at, { d: Math.round(dist(twin.at, c.at)) }, dist(twin.at, c.at) < 5);
      if (!f.flat && lines.length && !lines.some((b) => toLine(c.at, b.a, b.b).d <= SAME + 100)) {
        if (inWell(c.at, 0)) add("colVoid", "minor", k, [c.id], c.at);
        else add("colNoBeam", "major", k, [c.id], c.at);
      }
    });

    // ---- beams
    lines.forEach((b, i) => {
      const L = dist(b.a, b.b);
      const twin = lines.slice(0, i).find((o) => (dist(o.a, b.a) <= SAME && dist(o.b, b.b) <= SAME) || (dist(o.a, b.b) <= SAME && dist(o.b, b.a) <= SAME));
      if (twin) add("beamTwice", "critical", k, [twin.id, b.id], mid(b.a, b.b), {}, true);
      // the length of it over an opening, well inside: a beam crossing a well
      const N = Math.max(4, Math.round(L / 250));
      let over = 0;
      for (let q = 0; q < N; q++) { const t = (q + 0.5) / N; if (inWell({ x: b.a.x + (b.b.x - b.a.x) * t, y: b.a.y + (b.b.y - b.a.y) * t }, 300)) over += L / N; }
      if (over > 600) add("beamInVoid", "major", k, [b.id], mid(b.a, b.b), { len: r1(over / 1000) });
    });
    // an end of a grid beam: on a column, on a beam running through, or (a hall's beam grid) at a crossing
    if (!f.flat)
      for (const b of layout.beams)
        for (const e of ["a", "b"] as const) {
          const q = b[e];
          if (b.onSloped?.[e] || b.corner?.[e] || cols.some((c) => dist(c.at, q) <= SAME)) continue;
          const held = lines.some((o) => { if (o.id === b.id) return false; const z = toLine(q, o.a, o.b); return z.d <= SAME && ((z.s > 100 && z.L - z.s > 100) || (!!b.grid && o.grid)); });
          if (!held) add("beamEnd", "critical", k, [b.id], q, { len: r1(dist(b.a, b.b) / 1000) });
        }
    // a beam off the grid was given its supports by the design, which says when there is nothing under one
    for (const b of f.sloped) for (const s of b.supports) if (s.kind === "new") add("beamEnd", "critical", k, [b.id], s.at, { len: r1(dist(b.a, b.b) / 1000) });
    if (!f.flat) for (const id of beamsWithoutSlab(layout, f.sloped)) { const b = lines.find((x) => x.id === id)!; add("beamNoSlab", "major", k, [id], mid(b.a, b.b)); }

    // ---- slabs
    const slabs = layout.slabs.map((s) => ({ s, poly: outline(s), known: known(s) }));
    for (const { s, poly } of slabs) {
      const bad = polygonIssues(poly, 1e4);
      if (bad.length) add("slabShape", "critical", k, [s.id], mid(s.min, s.max), { what: bad.join(", ") });
    }
    for (let i = 0; i < slabs.length; i++)
      for (let j = i + 1; j < slabs.length; j++) {
        const a = slabs[i], b = slabs[j];
        if (!a.known || !b.known || a.s.max.x <= b.s.min.x || b.s.max.x <= a.s.min.x || a.s.max.y <= b.s.min.y || b.s.max.y <= a.s.min.y) continue;
        const ov = overlapArea({ outer: a.poly }, { outer: b.poly }) / 1e6;
        if (ov > 0.05) add("slabOverlap", ov > 0.5 ? "critical" : "minor", k, [a.s.id, b.s.id], mid({ x: Math.max(a.s.min.x, b.s.min.x), y: Math.max(a.s.min.y, b.s.min.y) }, { x: Math.min(a.s.max.x, b.s.max.x), y: Math.min(a.s.max.y, b.s.max.y) }), { area: r1(ov) });
      }
    // a side of a slab with no beam under it: 25 cm by 25 cm along the side
    if (!f.flat && lines.length) {
      const said: Pt[] = [];
      for (const { s, poly, known: ok } of slabs) {
        if (!ok) continue;
        poly.forEach((a, q) => {
          const b = poly[(q + 1) % poly.length], L = dist(a, b);
          if (L < 1000) return;
          const N = Math.round(L / 250);
          let bare = 0;
          for (let z = 0; z < N; z++) { const t = (z + 0.5) / N, p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; if (!lines.some((l) => toLine(p, l.a, l.b).d <= EDGE)) bare++; }
          const m = mid(a, b), len = (bare * L) / N;
          if (len < 1000 || said.some((o) => dist(o, m) < 500)) return; // (two slabs share the side: said once)
          said.push(m);
          add("slabEdge", s.edgeFree?.[q] ? "minor" : "major", k, [s.id], m, { len: r1(len / 1000), of: r1(L / 1000) });
        });
      }
    }
    // floor inside the walls under no slab, each place by itself
    const floor = layout.floorLines?.length && slabs.length ? outsideMap(layout.floorLines) : null;
    if (floor && layout.floorLines) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const l of layout.floorLines) for (const q of [l.a, l.b]) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
      let step = STEP;
      while (((x1 - x0) / step) * ((y1 - y0) / step) > 60_000) step *= 1.25;
      const nx = Math.ceil((x1 - x0) / step), ny = Math.ceil((y1 - y0) / step);
      const at = (i: number, j: number): Pt => ({ x: x0 + (i + 0.5) * step, y: y0 + (j + 0.5) * step });
      const covered = (p: Pt) =>
        slabs.some(({ s, poly }) => p.x >= s.min.x - 200 && p.x <= s.max.x + 200 && p.y >= s.min.y - 200 && p.y <= s.max.y + 200 && pointInPolygon(p, poly)) ||
        wells.some((w) => p.x >= w.x0 - EDGE && p.x <= w.x1 + EDGE && p.y >= w.y0 - EDGE && p.y <= w.y1 + EDGE) ||
        (layout.stairs ?? []).some((s) => p.x >= s.min.x - 150 && p.x <= s.max.x + 150 && p.y >= s.min.y - 150 && p.y <= s.max.y + 150) ||
        // steps up to a door stand on the ground, with their landing (as deep as a door is wide)
        steps.some((s) => p.x >= s.min.x - 1200 && p.x <= s.max.x + 1200 && p.y >= s.min.y - 1200 && p.y <= s.max.y + 1200) ||
        strips.some((s) => p.x >= s.min.x - EDGE && p.x <= s.max.x + EDGE && p.y >= s.min.y - EDGE && p.y <= s.max.y + EDGE) ||
        minarets.some((m) => dist(p, m.c) <= m.r + SHAFT) ||
        (layout.roundStairs ?? []).some((s) => dist(p, s.c) <= s.outer + 150) ||
        (layout.cantilevers ?? []).some((c) => p.x >= c.min.x && p.x <= c.max.x && p.y >= c.min.y && p.y <= c.max.y) ||
        (layout.edgeCells ?? []).some((c) => !c.inside && c.poly.length > 2 && pointInPolygon(p, c.poly)) ||
        (layout.slabCuts ?? []).some((c) => pointInPolygon(p, c.poly)) || (layout.freeSlabVoids ?? []).some((v) => pointInPolygon(p, v));
      const box = { x0: Math.min(...slabs.map((q) => q.s.min.x)), y0: Math.min(...slabs.map((q) => q.s.min.y)), x1: Math.max(...slabs.map((q) => q.s.max.x)), y1: Math.max(...slabs.map((q) => q.s.max.y)) };
      const bare = new Uint8Array(nx * ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const p = at(i, j);
        if ([[0, 0], [400, 0], [-400, 0], [0, 400], [0, -400]].every(([dx, dy]) => floor.inside({ x: p.x + dx, y: p.y + dy })) && !covered(p)) bare[j * nx + i] = 1;
      }
      for (let c = 0; c < bare.length; c++) {
        if (bare[c] !== 1) continue;
        const stack = [c], got: number[] = [];
        bare[c] = 2;
        while (stack.length) {
          const z = stack.pop()!, i = z % nx, j = (z - i) / nx;
          got.push(z);
          for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) if (a >= 0 && b >= 0 && a < nx && b < ny && bare[b * nx + a] === 1) { bare[b * nx + a] = 2; stack.push(b * nx + a); }
        }
        const area = (got.length * step * step) / 1e6;
        if (area < GAP_MIN) continue;
        // its own cell nearest its middle: the middle of an L is outside it
        const c0 = { x: got.reduce((s, z) => s + at(z % nx, Math.floor(z / nx)).x, 0) / got.length, y: got.reduce((s, z) => s + at(z % nx, Math.floor(z / nx)).y, 0) / got.length };
        const p = got.map((z) => at(z % nx, Math.floor(z / nx))).reduce((a, b) => (dist(b, c0) < dist(a, c0) ? b : a));
        if (!got.some((z) => { const q = at(z % nx, Math.floor(z / nx)); return slabs.some(({ s }) => q.x >= s.min.x - NEAR_FLOOR && q.x <= s.max.x + NEAR_FLOOR && q.y >= s.min.y - NEAR_FLOOR && q.y <= s.max.y + NEAR_FLOOR); })) continue;
        // wholly beyond the last slab: a porch or steps before a door more likely than a missing slab
        const beyond = got.every((z) => { const q = at(z % nx, Math.floor(z / nx)); return q.x < box.x0 || q.x > box.x1 || q.y < box.y0 || q.y > box.y1; });
        add("slabGap", beyond ? "minor" : "major", k, [], p, { area: r1(area) });
      }
    }
  }

  // ---- a dome drawn on the plan is open to the hall under it: nothing of the roof runs through its circle
  const roof = sorted[sorted.length - 1];
  const domes: { c: Pt; r: number }[] = [];
  for (const d of plans.flatMap((l) => l.domes ?? [])) if (!domes.some((o) => dist(o.c, d.c) < o.r)) domes.push(d);
  if (roof) for (const d of domes) {
    const lines = [...(roof.flat ? [] : roof.layout.beams), ...roof.sloped];
    const through = lines.filter((b) => { const L = dist(b.a, b.b), N = Math.max(4, Math.round(L / 250)); let len = 0; for (let q = 0; q < N; q++) { const t = (q + 0.5) / N; if (dist({ x: b.a.x + (b.b.x - b.a.x) * t, y: b.a.y + (b.b.y - b.a.y) * t }, d.c) < d.r - 300) len += L / N; } return len > 600; });
    // slab over it: 25 places inside the circle, those in an opening or a cut left out
    const open = [...(roof.layout.openings ?? []).map((o) => (p: Pt) => Math.abs(p.x - o.at.x) < o.w / 2 && Math.abs(p.y - o.at.y) < o.h / 2), ...(roof.layout.slabCuts ?? []).map((c) => (p: Pt) => pointInPolygon(p, c.poly))];
    const over = new Map<string, number>();
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      const p = { x: d.c.x + i * d.r * 0.3, y: d.c.y + j * d.r * 0.3 };
      if (open.some((h) => h(p))) continue;
      const s = roof.layout.slabs.find((x) => pointInPolygon(p, outline(x)));
      if (s) over.set(s.id, (over.get(s.id) ?? 0) + 1);
    }
    if (through.length || over.size) add("domeClosed", "major", roof.slab, [...through.map((b) => b.id), ...over.keys()], d.c, { d: r1((2 * d.r) / 1000), beams: through.length, slabs: over.size });
  }

  // ---- down to the ground, on the members of the analysis model
  if (built) {
    const { model } = built, ground = model.storeys[0]?.kind === "ground" ? 0 : 1;
    const slabNo = (storey: number) => storey + ground;
    const place = (n: number): Pt => ({ x: model.nodes[n].x * 1000, y: model.nodes[n].y * 1000 });
    const columns = model.members.filter((m) => m.kind === "column").map((m) => { const [lo, hi] = model.nodes[m.i].z <= model.nodes[m.j].z ? [m.i, m.j] : [m.j, m.i]; return { m, foot: place(lo), z0: model.nodes[lo].z, z1: model.nodes[hi].z }; });
    const base = Math.min(...columns.map((c) => c.z0));
    const planted = new Set((built.design.transfers ?? []).map((x) => x.column));
    for (const c of columns) {
      if (c.z0 - base < 0.01) continue;
      const under = columns.filter((o) => Math.abs(o.z1 - c.z0) < 0.05).map((o) => dist(o.foot, c.foot));
      const near = under.length ? Math.min(...under) : Infinity;
      if (near <= 50) continue;
      if (near <= OFFSET) add("colOffset", "critical", slabNo(c.m.storey), [c.m.ref], c.foot, { d: Math.round(near) });
      else add("colPlanted", planted.has(c.m.ref) ? "major" : "critical", slabNo(c.m.storey), [c.m.ref], c.foot, { beam: planted.has(c.m.ref) ? 1 : 0 });
    }
    // every member joined, end to end, to the foundation
    const root = model.nodes.map((_, i) => i);
    const find = (i: number): number => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
    for (const m of model.members) root[find(m.i)] = find(m.j);
    const footed = new Set(model.nodes.flatMap((n, i) => (n.storey < 0 && !n.master ? [find(i)] : [])));
    const loose = new Map<number, typeof model.members>();
    for (const m of model.members) { const g = find(m.i); if (!footed.has(g)) loose.set(g, [...(loose.get(g) ?? []), m]); }
    for (const ms of loose.values()) add("noPath", "critical", slabNo(ms[0].storey), [...new Set(ms.map((m) => m.ref))], place(ms[0].i), { n: ms.length });

    // what the plan, the design, the analysis and the 3-D view each hold
    const own = model.storeys.findIndex((s) => s.floor === undefined);
    for (const i of checkModelsAgree(built.layout, built.design, model, built.solids).items) {
      if (i.status === "agree") continue;
      const other = /^O(\d+):(.+)$/.exec(i.id);
      const storey = other ? model.storeys.findIndex((s) => s.floor === Number(other[1]) - 1) : own;
      const id = other ? other[2] : i.id, lay = other ? built.design.otherFloors?.[Number(other[1]) - 1]?.layout : built.layout;
      const c = lay?.columns.find((x) => x.id === id), b = lay?.beams.find((x) => x.id === id), s = lay?.slabs.find((x) => x.id === id);
      const at = c ? c.at : b ? mid(b.a, b.b) : s ? mid(s.min, s.max) : null;
      add(i.status === "differs" ? "modelDiffers" : "modelMissing", i.status === "differs" ? "major" : "critical", storey < 0 ? 0 : slabNo(storey), [id], at, { what: i.detail });
    }
  }

  // one fault said once, the worst first, then floor by floor
  const seen = new Set<string>();
  return out.filter((i) => !seen.has(i.key) && !!seen.add(i.key)).sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.floor - b.floor);
}

/** the area of a floor's slabs, m² (for the list's head) */
export const slabsArea = (l: Layout) => r1(l.slabs.reduce((s, p) => s + polygonArea(outline(p)) / 1e6, 0));
