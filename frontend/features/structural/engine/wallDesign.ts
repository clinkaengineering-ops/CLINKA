// The walls round the lifts and stairs, the drift and the columns' moments, from the 3-D analysis that has the walls in it
// (P-106, P-211).
//
// The simple method shares the earthquake between walls and columns by one ratio, taken from how far each would sway at
// the roof. In a tall building the walls hold the columns back near the ground and lean on them near the roof: the walls'
// base shear came out up to a hundred times too small, and the drift too. Here every force is the analysis' own.
import { lateralCombos, type ModelResults, type Pattern } from "./buildingModel";
import { compareWithDesign } from "./buildingModel";
import { CONCRETE_UNIT } from "./codes/active";
import { FRAME_MIN_SHARE } from "./codes/assumptions";
import { barArea, wallEnds, wallWeb, type CoreDesign, type LateralResult, type WallDesign } from "./lateral";
import type { DesignInputs, DesignResult } from "./types";
import { wallFramePlan } from "./wallFrame";
import { centroidOf, designSection, type SectionForce, type SectionLeg } from "./wallSection";

const GRAVITY: Pattern[] = ["DEAD", "SDL", "LIVE"];
/** the least and the most gravity on a wall with the earthquake: 0.9 D, and 1.12 D + the live load (1.4 taken) */
const LOW = 0.9, HIGH = 1.4;
/** the slab a wall holds beside it, m, and what a square metre of it weighs, kN: as the simple method takes them */
const STRIP = 1.5, STRIP_WEIGHT = 5;

/** both faces of a web's bars, "Φ10@200", mm² a metre */
const webArea = (label: string) => { const m = /Φ(\d+)@(\d+)/.exec(label); return m ? (2 * barArea(+m[1]) * 1000) / +m[2] : 0; };

export function designWalls(res: ModelResults, design: DesignResult, inputs: DesignInputs): LateralResult {
  const L = design.lateral!, { model } = res;
  if (!model.walled) return L;
  const floors = model.storeys.map((s, i) => ({ s, i })).filter((q) => q.s.kind !== "ground").map((q) => q.i);
  // what the earthquake and the wind alone give, by every combination
  const combos = lateralCombos(design, true).map((f) => Object.fromEntries(Object.entries(f).filter(([p]) => !GRAVITY.includes(p as Pattern))) as typeof f);
  const seen = new Set<string>(), sway = combos.filter((f) => { const k = JSON.stringify(f); return seen.has(k) ? false : !!seen.add(k); }).map((f) => res.combine(f).ends);
  const memberOf = new Map(model.members.map((m, k) => [`${m.kind}|${m.ref}|${m.storey}`, k]));
  const wallAt = (id: string, si: number) => memberOf.get(`wall|${id}|${si}`)!;

  // ---- each leg's own shear and moment, over every storey and combination
  const h = inputs.floorHeight / 1000;
  const gravity = (w: WallDesign, above: number) => above * ((w.length / 1000) * (w.thickness / 1000) * h * CONCRETE_UNIT + (w.length / 1000) * STRIP * STRIP_WEIGHT);
  const forces = new Map(L.walls.map((w) => {
    let vu = 0, mu = 0;
    for (const si of floors) for (const e of sway) { const f = e[wallAt(w.id, si)]; for (const q of [f.i, f.j]) { vu = Math.max(vu, Math.abs(q[w.dir === "X" ? 1 : 2])); mu = Math.max(mu, Math.abs(q[w.dir === "X" ? 5 : 4])); } }
    return [w.id, { vu, mu }] as const;
  }));

  // ---- the legs joined round their corners, as one section
  const plan = wallFramePlan(L.walls, model.joined), root = L.walls.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  for (const c of plan.corners) { const all = [...c.from, ...(c.own === undefined ? [] : [c.own])]; for (const k of all) root[find(k)] = find(all[0]); }
  const groups = [...new Set(L.walls.map((_, i) => find(i)))].map((r) => L.walls.flatMap((_, i) => (find(i) === r ? [i] : []))).filter((g) => g.length > 1);
  const cores: CoreDesign[] = [], ends = new Map<string, { label: string; endLength: number; ok: boolean }>();
  for (const g of groups) {
    const legs: SectionLeg[] = g.map((i) => { const l = plan.legs[i]; return { a: l.a, b: l.b, t: l.t, endLength: Math.min(Math.max(Math.round((0.15 * l.length) / 50) * 50, 2 * l.t, 400), l.length / 2), web: webArea(wallWeb(forces.get(L.walls[i].id)!.vu, L.walls[i].length, l.t, inputs.fcu, inputs.fy).label) }; });
    const c = centroidOf(legs), at = g.map((i) => plan.legs[i].at), demand: SectionForce[] = [];
    let mx = 0, my = 0;
    floors.forEach((si, k) => {
      const down = g.reduce((s, i) => s + gravity(L.walls[i], floors.length - k), 0);
      for (const e of sway) {
        // the storey's foot: a push up on a leg presses it; its lever about the centroid, and the leg's own moment
        let n = 0, x = 0, y = 0;
        g.forEach((i, q) => { const f = e[wallAt(L.walls[i].id, si)].i; n += f[0]; x += (f[0] * (at[q].x - c.x)) / 1000 - f[5]; y += (f[0] * (at[q].y - c.y)) / 1000 + f[4]; });
        if (k === 0) { mx = Math.max(mx, Math.abs(x)); my = Math.max(my, Math.abs(y)); }
        demand.push({ n: LOW * down + n, mx: x, my: y }, { n: HIGH * down + n, mx: x, my: y });
      }
    });
    const d = designSection(legs, demand, inputs.fcu, inputs.fy);
    g.forEach((i, q) => ends.set(L.walls[i].id, { label: `${d.bars[q].n}Φ${d.bars[q].d}`, endLength: legs[q].endLength, ok: d.ok }));
    cores.push({ legs: g.map((i) => L.walls[i].id), mx: Math.round(mx), my: Math.round(my), use: Math.round(d.use * 100) / 100, ok: d.ok });
  }

  const base = { X: 0, Y: 0 }, soX = L.secondOrder?.x ?? 1, soY = L.secondOrder?.y ?? 1;
  base.X = Math.max(1, soX * L.baseShearSeismic, L.baseShearWind.x); base.Y = Math.max(1, soY * L.baseShearSeismic, L.baseShearWind.y);
  const walls: WallDesign[] = L.walls.map((w) => {
    const { vu, mu } = forces.get(w.id)!, web = wallWeb(vu, w.length, w.thickness, inputs.fcu, inputs.fy);
    const end = ends.get(w.id) ?? wallEnds(mu, LOW * gravity(w, floors.length), w.length, w.thickness, inputs.fcu, inputs.fy);
    return { ...w, share: Math.min(1, vu / base[w.dir]), vu: Math.round(vu), mu: Math.round(mu), web: web.label, ends: end.label, endLength: end.endLength, ok: web.ok && end.ok, notes: [...(web.ok ? [] : ["shear"]), ...(end.ok ? [] : ["flexure"])] };
  });

  // ---- the columns: what the analysis gives each, and never less than a quarter of the earthquake shared among them
  const used = Math.max(FRAME_MIN_SHARE, Math.min(1, L.frameShare.x, L.frameShare.y)), quarter = FRAME_MIN_SHARE / used;
  const columnAt = (si: number) => new Map(L.columnMoments.map((m) => {
    const k = memberOf.get(`column|${m.id}|${si}`);
    if (k === undefined) return [m.id, { strong: 0, weak: 0 }];
    let alongB = 0, alongH = 0;
    for (const e of sway) { alongB = Math.max(alongB, Math.abs(e[k].i[5]), Math.abs(e[k].j[5])); alongH = Math.max(alongH, Math.abs(e[k].i[4]), Math.abs(e[k].j[4])); }
    return [m.id, model.members[k].b >= model.members[k].h ? { strong: alongB, weak: alongH } : { strong: alongH, weak: alongB }];
  }));
  const perFloor = floors.map(columnAt);
  const columnMoments = L.columnMoments.map((m) => ({ id: m.id, strong: Math.round(Math.max(quarter * m.strong, ...perFloor.map((f) => f.get(m.id)!.strong))), weak: Math.round(Math.max(quarter * m.weak, ...perFloor.map((f) => f.get(m.id)!.weak))) }));
  // going up the building: the part of those moments each storey still has (the largest of any column's)
  const shearRatio = L.shearRatio.map((r, k) => {
    const f = perFloor[Math.min(k, perFloor.length - 1)];
    return Math.round(Math.max((r * quarter * Math.max(1, ...L.columnMoments.map((m) => m.strong))) / Math.max(1, ...columnMoments.map((m) => m.strong)), ...columnMoments.map((m) => Math.max(f.get(m.id)!.strong / Math.max(1, m.strong), f.get(m.id)!.weak / Math.max(1, m.weak)))) * 1000) / 1000;
  }).map((r) => Math.min(1, r));

  // ---- the sway, and what the frames take of the shear at the ground
  const cmp = compareWithDesign(res, design), amp = L.driftAmp ?? 1;
  const drift = { x: Math.round(cmp.drift.x * amp * 1e5) / 1e5, y: Math.round(cmp.drift.y * amp * 1e5) / 1e5, limit: L.drift.limit, ok: cmp.drift.x * amp <= L.drift.limit && cmp.drift.y * amp <= L.drift.limit };
  const taken = (p: "EQX" | "EQY" | "WX" | "WY", d: 1 | 2) => {
    let col = 0, wal = 0;
    model.members.forEach((m, k) => { if (m.storey !== floors[0]) return; const v = Math.abs(res.byPattern[p].ends[k].i[d]); if (m.kind === "column") col += v; else if (m.kind === "wall") wal += v; });
    return col + wal > 1e-6 ? Math.round((col / (col + wal)) * 100) / 100 : 0;
  };
  const quake = L.baseShearSeismic > 0, frameShare = { x: taken(quake ? "EQX" : "WX", 1), y: taken(quake ? "EQY" : "WY", 2) };

  const failed = walls.some((w) => !w.ok) || cores.some((c) => !c.ok);
  const warnings = [...L.warnings.filter((w) => w !== "wall-failed" && w !== "drift"), ...(failed ? ["wall-failed"] : []), ...(drift.ok ? [] : ["drift"])];
  const reasons = [...L.reasons.filter((r) => r !== "inadequate"), ...(failed || !drift.ok ? ["inadequate"] : [])];
  return {
    ...L, walls, ...(cores.length ? { cores } : {}), drift, frameShare, columnMoments, shearRatio, analysed: true,
    columnMoment: Math.max(0, ...columnMoments.map((m) => Math.max(m.strong, m.weak))), needsDynamic: reasons.length > 0, reasons, warnings,
  };
}
