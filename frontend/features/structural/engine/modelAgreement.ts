// Do the models of one building agree?
//
// A building stands in the platform several times over: the layout (grid,
// columns, beams, slabs), the design (sections and steel), the analysis model
// (nodes and members), the 3-D view (solids), the sheets and the bar schedule.
// Each is built from the one before — and each can leave something out that the
// next never hears of. On a real mosque ten beams under sloped walls stood on
// the sheets and in the bar schedule and in neither the analysis model nor the
// 3-D view, because they were designed after the model was made.
//
// This lists, element by element, what each model holds:
//
//   agree     the element is in every model it belongs in, the same place and size
//   differs   it is in them, but not the same (a slab drawn as the box round its outline)
//   missing   it is designed or drawn, and absent from the analysis or from the 3-D view
//   apart     it is knowingly outside a model, and the engineer is told (a beam with no support under it)
//
// It changes nothing: it is the test every change to these models has to pass,
// and the list the engineer can be shown.
import type { BuildingModel } from "./buildingModel";
import { slabSolidArea, type Solid } from "./solids";
import type { DesignResult, Layout } from "./types";

export type Agreement = "agree" | "differs" | "missing" | "apart";

export interface AgreementItem {
  /** the element's id: C3, B12, SB2, S7 */
  id: string;
  kind: "column" | "beam" | "sloped-beam" | "slab";
  status: Agreement;
  /** which model it is absent from or differs in, in plain words (language-neutral numbers) */
  detail: string;
}

export interface AgreementReport {
  items: AgreementItem[];
  counts: Record<Agreement, number>;
  /** nothing designed or drawn is missing from the analysis or the 3-D view */
  ok: boolean;
  /** elements of the plan that no model holds at all (walls, stairs): said, not judged */
  outside: string[];
}

/** mm: a member's or a solid's place against the element's own */
const PLACE = 60;
/** mm: a sloped beam's end is taken to the column or the beam that holds it (slopedBeams.ts reaches 800 mm for a column) */
const SLOPED_END = 850;

export function checkModelsAgree(layout: Layout, design: DesignResult, model: BuildingModel, solids: Solid[]): AgreementReport {
  const items: AgreementItem[] = [];
  const add = (id: string, kind: AgreementItem["kind"], status: Agreement, detail = "") => items.push({ id, kind, status, detail });
  const floating = new Set(model.notes.filter((n) => n.startsWith("floating:")).flatMap((n) => n.slice(9).split(",")));
  const label = (s: Solid) => s.label.split(" ")[0];
  const storeys = model.storeys.length;
  // the storeys that have the design floor's own plan (a different floor has its own columns and beams)
  const others = design.otherFloors ?? [];
  const plans = [
    { tag: "", layout, beams: design.beams, sloped: design.slopedBeams ?? [], own: model.storeys.map((st, i) => (st.floor === undefined ? i : -1)).filter((i) => i >= 0), flat: model.notes.includes("flat-strips") },
    // a floor with a plan of its own: its beams and slabs on its own storeys, named O1:B4
    ...others.map((f, k) => ({ tag: `O${k + 1}:`, layout: f.layout, beams: f.beams, sloped: f.slopedBeams ?? [], own: model.storeys.map((st, i) => (st.floor === k ? i : -1)).filter((i) => i >= 0), flat: f.system === "flat" })),
  ].filter((p) => p.own.length); // a plan no slab of the building has is in no model
  const own = plans[0]?.tag === "" ? plans[0].own : [];

  // ---- columns: designed, a member on every storey they reach, a solid on each, the same place and section
  const designCol = new Map(design.columns.map((c) => [c.id, c]));
  for (const c of layout.columns) {
    const d = designCol.get(c.id);
    if (!d) { add(c.id, "column", "missing", "not designed"); continue; }
    const ms = model.members.filter((m) => m.kind === "column" && m.ref === c.id);
    const ss = solids.filter((s) => s.kind === "column" && label(s) === c.id);
    if (!ms.length) { add(c.id, "column", "missing", "not in the analysis model"); continue; }
    if (ss.length !== ms.length) { add(c.id, "column", "missing", `analysis ${ms.length} storeys, 3-D ${ss.length}`); continue; }
    const off = Math.max(...ms.map((m) => Math.hypot(model.nodes[m.i].x * 1000 - c.at.x, model.nodes[m.i].y * 1000 - c.at.y)), ...ss.map((s) => Math.hypot(s.cx * 1000 - c.at.x, s.cy * 1000 - c.at.y)));
    if (off > PLACE) { add(c.id, "column", "differs", `off its place by ${Math.round(off)} mm`); continue; }
    // every solid has its member's section
    const bad = ms.find((m, k) => Math.abs(ss[k].sx * 1000 - m.b) > 1 || Math.abs(ss[k].sy * 1000 - m.h) > 1);
    if (bad) { add(c.id, "column", "differs", `3-D section is not the analysis section ${bad.b}×${bad.h}`); continue; }
    // a column drawn turned is turned by the same angle in the analysis and in the view
    const want = c.arch && !c.arch.round ? c.arch.angle ?? 0 : 0;
    const off2 = Math.max(...ms.map((m) => Math.abs((m.angle ?? 0) - want)), ...ss.map((s) => Math.abs((s.rot * 180) / Math.PI - want)));
    if (off2 > 0.2) { add(c.id, "column", "differs", `drawn turned ${want}°; another angle in the analysis or the 3-D view`); continue; }
    add(c.id, "column", ms.length === storeys || ms.length > 0 ? "agree" : "missing", want ? `turned ${want}° in every model` : "");
  }

  for (const { tag, layout: lay, beams, sloped, own, flat } of plans) {
  // ---- beams of the grid: designed (unless a flat slab's strip), members on the floors of this plan, a solid for each member
  const add = (id: string, kind: AgreementItem["kind"], status: Agreement, detail = "") => items.push({ id: tag + id, kind, status, detail });
  const designBeam = new Map(beams.map((b) => [b.id, b]));
  for (const b of lay.beams) {
    const d = designBeam.get(b.id);
    const ms = model.members.filter((m) => m.kind === "beam" && m.ref === b.id && own.includes(m.storey));
    if (floating.has(b.id)) { add(b.id, "beam", "apart", "rests on nothing: left out of the analysis and of the 3-D view (said to the engineer)"); continue; }
    // under a column that starts in mid-air the floor's beam is the transfer beam, with its section (transferBeams.ts)
    const tb = ms.length ? undefined : (design.transfers ?? []).find((q) => q.ok && q.axis === b.axis && own.includes(q.below - 1 + (design.basement ? 1 : 0))
      && Math.abs(b.axis === "X" ? q.a.y - b.a.y : q.a.x - b.a.x) < PLACE && (b.axis === "X" ? [b.a.x, b.b.x] : [b.a.y, b.b.y]).every((v) => v > (b.axis === "X" ? q.a.x : q.a.y) - PLACE && v < (b.axis === "X" ? q.b.x : q.b.y) + PLACE));
    if (tb && model.members.some((m) => m.ref === tb.id) && solids.some((s) => label(s) === tb.id)) { add(b.id, "beam", "agree", `part of the transfer beam ${tb.id}`); continue; }
    if (!ms.length) { add(b.id, "beam", "missing", "not in the analysis model"); continue; }
    if (!d) { add(b.id, "beam", flat ? "agree" : "missing", flat ? "" : "in the analysis, not designed"); continue; }
    const ss = solids.filter((s) => s.kind === "beam" && label(s) === b.id && own.includes(s.storey));
    if (ss.length !== ms.length) { add(b.id, "beam", "missing", `analysis ${ms.length} members, 3-D ${ss.length}`); continue; }
    // the members lie on the beam's own line, end to end
    const len = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) || 1, ux = (b.b.x - b.a.x) / len, uy = (b.b.y - b.a.y) / len;
    const off = Math.max(...ms.flatMap((m) => [m.i, m.j]).map((n) => Math.abs((model.nodes[n].x * 1000 - b.a.x) * -uy + (model.nodes[n].y * 1000 - b.a.y) * ux)));
    if (off > PLACE) { add(b.id, "beam", "differs", `off its line by ${Math.round(off)} mm`); continue; }
    const first = ms.filter((m) => m.storey === own[0]);
    const total = first.reduce((s, m) => s + Math.hypot(model.nodes[m.j].x - model.nodes[m.i].x, model.nodes[m.j].y - model.nodes[m.i].y), 0) * 1000;
    if (Math.abs(total - len) > PLACE) { add(b.id, "beam", "differs", `length ${Math.round(len)} mm, in the analysis ${Math.round(total)} mm`); continue; }
    add(b.id, "beam", "agree");
  }

  // ---- beams under sloped walls: on the sheets and in the bar schedule by design.slopedBeams — and in the analysis and the 3-D view
  for (const sb of sloped) {
    const ms = model.members.filter((m) => m.kind === "beam" && m.ref === sb.id && own.includes(m.storey));
    const ss = solids.filter((s) => s.kind === "beam" && label(s) === sb.id && own.includes(s.storey));
    if (floating.has(sb.id)) { add(sb.id, "sloped-beam", "apart", "rests on nothing: left out of the analysis and of the 3-D view (said to the engineer)"); continue; }
    if (!ms.length) { add(sb.id, "sloped-beam", "missing", "on the sheets and in the bar schedule, not in the analysis model"); continue; }
    if (ss.length !== ms.length) { add(sb.id, "sloped-beam", "missing", `analysis ${ms.length} members, 3-D ${ss.length}`); continue; }
    if (ms.some((m) => m.b !== sb.b0 || m.h !== sb.h)) { add(sb.id, "sloped-beam", "differs", `designed ${sb.b0}×${sb.h}, another section in the analysis`); continue; }
    const first = ms.filter((m) => m.storey === own[0]);
    const a = model.nodes[first[0].i], z = model.nodes[first[first.length - 1].j];
    const end = Math.max(Math.hypot(a.x * 1000 - sb.a.x, a.y * 1000 - sb.a.y), Math.hypot(z.x * 1000 - sb.b.x, z.y * 1000 - sb.b.y));
    if (end > SLOPED_END) { add(sb.id, "sloped-beam", "differs", `its ends in the analysis are ${Math.round(end)} mm from the wall's`); continue; }
    add(sb.id, "sloped-beam", "agree", end > PLACE ? `ends taken ${Math.round(end)} mm to their supports` : "");
  }

  // ---- slabs: a panel of the analysis and a solid on every floor; a panel that is not its rectangle is still drawn as one
  for (const p of lay.slabs) {
    const ps = model.panels.filter((q) => q.panel.id === p.id && own.includes(q.storey));
    const ss = solids.filter((s) => s.kind === "slab" && label(s) === p.id && own.includes(s.storey));
    if (!ps.length) { add(p.id, "slab", "missing", "not in the analysis model"); continue; }
    // floor by floor: the piece of floor beyond the grid that a panel carries is a second solid with its name
    if (new Set(ss.map((s) => s.storey)).size !== new Set(ps.map((q) => q.storey)).size) { add(p.id, "slab", "missing", `analysis ${ps.length} floors, 3-D ${ss.length}`); continue; }
    const box = ((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6;
    // the outline the design worked on, and what the view draws: its outline (or its box, when it has none)
    const outlineArea = p.poly ? Math.abs(p.poly.reduce((a, c, i) => a + c.x * p.poly![(i + 1) % p.poly!.length].y - p.poly![(i + 1) % p.poly!.length].x * c.y, 0)) / 2e6 : box;
    const drawn = Math.max(...ss.map((s) => slabSolidArea(s) + (s.holes ?? []).reduce((a, h) => a + Math.abs(h.reduce((x, c, i) => x + c.x * h[(i + 1) % h.length].y - h[(i + 1) % h.length].x * c.y, 0)) / 2, 0)));
    if (Math.abs(drawn - outlineArea) > Math.max(0.05, 0.02 * outlineArea)) {
      add(p.id, "slab", "differs", `its outline is ${Math.round(outlineArea * 100) / 100} m²; the 3-D view draws ${Math.round(drawn * 100) / 100} m²`);
      continue;
    }
    // a panel with no outline of its own whose designed area is not its box's (pieces beyond the grid): the view draws the box
    const real = p.area ?? outlineArea;
    if (!p.poly && Math.abs(box - real) > 0.02 * real) {
      add(p.id, "slab", "differs", `designed on ${Math.round(real * 100) / 100} m² with no outline of its own; the 3-D view and the sheets draw its box, ${Math.round(box * 100) / 100} m²`);
      continue;
    }
    add(p.id, "slab", "agree", p.poly ? "drawn by its own outline" : "");
  }
  }

  const counts: Record<Agreement, number> = { agree: 0, differs: 0, missing: 0, apart: 0 };
  for (const i of items) counts[i.status]++;
  const outside: string[] = [];
  if (layout.slopedWalls?.length) outside.push(`sloped walls ${layout.slopedWalls.length}: loads only, not drawn in 3-D`);
  if (design.stairs?.length) outside.push(`stairs ${design.stairs.length}: designed, not in the analysis model, ${solids.some((s) => s.kind === "stair") ? "shown in 3-D in their place" : "not drawn in 3-D"}`);
  if (design.basement) outside.push("basement walls: designed and on their sheet, not in the analysis model, not drawn in 3-D");
  if (layout.openings?.length) {
    // cut by a hole of its own, or inside a stair's well
    const holes = solids.filter((s) => s.kind === "slab" && own.includes(s.storey)).flatMap((s) => (s.holes ?? []).map((h) => ({ x0: Math.min(...h.map((q) => q.x)) * 1000 - 20, x1: Math.max(...h.map((q) => q.x)) * 1000 + 20, y0: Math.min(...h.map((q) => q.y)) * 1000 - 20, y1: Math.max(...h.map((q) => q.y)) * 1000 + 20 })));
    const cut = layout.openings.filter((o) => holes.some((h) => o.at.x - o.w / 2 >= h.x0 && o.at.x + o.w / 2 <= h.x1 && o.at.y - o.h / 2 >= h.y0 && o.at.y + o.h / 2 <= h.y1)).length;
    if (cut < layout.openings.length) outside.push(`openings ${layout.openings.length}: ${cut} cut through the 3-D slabs, ${layout.openings.length - cut} not (they cross a panel's edge)`);
  }
  return { items, counts, ok: counts.missing === 0, outside };
}
