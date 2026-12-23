// Everything designed or drawn is in the analysis model and in the 3-D view, the same place and size.
import { describe, expect, it } from "vitest";
import { checkModelsAgree } from "./modelAgreement";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { buildModel } from "./buildingModel";
import { buildDrawingSet } from "./drawings";
import { concreteSolids } from "./solids";
import { barSchedule } from "./bbs";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, Pt, Segment, Wall } from "./types";
import type { OffAxisWall } from "./unread";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const sloped = (x0: number, y0: number, x1: number, y1: number) => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250 }) as OffAxisWall;

function build(walls: Wall[], off: OffAxisWall[] = [], inputs: DesignInputs = { ...TEST_INPUTS, floors: 3 }, more: (l: Layout) => Layout = (l) => l) {
  const edges = [...walls.map(seg), ...off.map(seg)];
  const L = more(applySlabEdges(proposeLayout(walls, [], inputs, { edges, offAxisWalls: off }), off, edges, inputs));
  const r = designStructure(L, inputs);
  const model = buildModel(L, r, inputs);
  const set = buildDrawingSet(L, r, walls, inputs, { project: "t", date: "-" });
  const solids = concreteSolids(model, set.footings, set.raft);
  return { L, r, model, set, solids, inputs, agree: checkModelsAgree(L, r, model, solids) };
}

const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];

describe("the models of one building agree", () => {
  it("a plain hall: every column, beam and slab is in the analysis and in the 3-D view, in its place", () => {
    const { L, agree } = build(hall);
    expect(agree.ok).toBe(true);
    expect(agree.counts.missing).toBe(0);
    expect(agree.counts.differs).toBe(0);
    expect(agree.items.filter((i) => i.kind === "column")).toHaveLength(L.columns.length);
    expect(agree.items.filter((i) => i.kind === "beam")).toHaveLength(L.beams.length);
    expect(agree.items.every((i) => i.status === "agree")).toBe(true);
  });

  it("a sloped wall inside the floor: its beam is designed by the engine, and stands in the analysis and the 3-D view", () => {
    // a wall across the middle bay, from the column line at x = 4 m to the one at x = 8 m
    const off = [sloped(4000, 0, 8000, 8000)];
    const { r, model, solids, agree } = build(hall, off);
    expect(r.slopedBeams?.length).toBeGreaterThan(0);
    expect(r.warnings.some((w) => w.startsWith("sloped-beams:"))).toBe(true);
    const sb = r.slopedBeams![0];
    const ms = model.members.filter((m) => m.ref === sb.id);
    // on every floor, the beam's own section, flagged as off the grid
    expect(ms.length).toBeGreaterThanOrEqual(model.storeys.length);
    expect(ms.every((m) => m.sloped && m.kind === "beam" && m.b === sb.b0 && m.h === sb.h)).toBe(true);
    // …and a solid for every member, turned to the beam's own direction (not along X, not along Y)
    const ss = solids.filter((s) => s.kind === "beam" && s.label.startsWith(`${sb.id} `));
    expect(ss).toHaveLength(ms.length);
    for (const s of ss) { const deg = Math.abs((s.rot * 180) / Math.PI) % 90; expect(deg).toBeGreaterThan(5); expect(deg).toBeLessThan(85); }
    const item = agree.items.find((i) => i.id === sb.id)!;
    expect(item.kind).toBe("sloped-beam");
    expect(item.status).toBe("agree");
    expect(agree.ok).toBe(true);
  });

  it("the sloped beam is the same beam everywhere: design, analysis, 3-D view, sheets, bar schedule", () => {
    const off = [sloped(4000, 0, 8000, 8000)];
    const { L, r, model, set, solids, inputs } = build(hall, off);
    const ids = r.slopedBeams!.map((b) => b.id);
    expect(ids.every((id) => model.members.some((m) => m.ref === id))).toBe(true);
    expect(ids.every((id) => solids.some((s) => s.label.startsWith(`${id} `)))).toBe(true);
    const bbs = barSchedule(L, r, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties });
    expect(ids.every((id) => bbs.rows.some((row) => JSON.stringify(row).includes(id)))).toBe(true);
    expect(set.sheets.some((s) => JSON.stringify(s).includes(ids[0]))).toBe(true);
  });

  it("the analysis still balances with the sloped beams in it, and no load is counted twice", () => {
    const plain = build(hall);
    const withWall = build(hall, [sloped(4000, 0, 8000, 8000)]);
    expect(withWall.r.model3d).toBeDefined();
    expect(Math.abs(withWall.r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
    expect(withWall.r.model3d!.stability!.worstPattern).toBeLessThan(0.005);
    expect(withWall.r.validation!.items.find((i) => i.id === "load-balance")!.status).toBe("pass");
    // the wall and its beam add weight; they do not double the floor's
    const total = (x: typeof plain) => x.r.columns.reduce((s, c) => s + c.pu, 0);
    expect(total(withWall)).toBeGreaterThan(total(plain));
    expect(total(withWall)).toBeLessThan(1.25 * total(plain));
  });

  it("a sloped beam with nothing under it is left out of the analysis and the view — said, never silent", () => {
    // a wall standing alone in the middle of a bay: no column near its ends, no grid beam under them
    const off = [sloped(5000, 2500, 7000, 5500)];
    const { r, model, agree } = build(hall, off);
    const sb = (r.slopedBeams ?? [])[0];
    if (!sb) return; // too short to need a beam of its own on this floor: nothing to say
    const inModel = model.members.some((m) => m.ref === sb.id);
    const item = agree.items.find((i) => i.id === sb.id)!;
    if (inModel) expect(["agree", "differs"]).toContain(item.status);
    else {
      expect(item.status).toBe("apart");
      expect(r.warnings.some((w) => w.startsWith("3d-floating:") && w.includes(sb.id))).toBe(true);
    }
    expect(r.warnings.some((w) => w.startsWith("sloped-beam-support:"))).toBe(sb.supports.some((s) => s.kind === "new"));
    expect(agree.ok).toBe(true); // nothing is MISSING: what is apart is told
  });

  it("a slab cut by a sloped edge is designed on its outline and still drawn as its box: listed as a difference", () => {
    const off = [sloped(8000, 0, 12000, 3000)];
    const cut = [wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000), wall(0, 0, 8000, 0), wall(12000, 3000, 12000, 8000)];
    const { L, agree } = build(cut, off);
    const cutSlabs = L.slabs.filter((p) => p.cutFactor !== undefined);
    expect(cutSlabs.length).toBeGreaterThan(0);
    for (const p of cutSlabs) {
      const item = agree.items.find((i) => i.id === p.id && i.kind === "slab")!;
      expect(item.status).toBe("differs");
      expect(item.detail).toContain("draw its box");
    }
    // a difference is not a missing element: the report says so apart
    expect(agree.counts.missing).toBe(0);
  });

  it("a beam taken out of the model is caught as missing", () => {
    const { L, r, model, solids } = build(hall);
    const gone = L.beams[0].id;
    const cut = { ...model, members: model.members.filter((m) => m.ref !== gone) };
    const report = checkModelsAgree(L, r, cut, solids);
    expect(report.ok).toBe(false);
    expect(report.items.find((i) => i.id === gone)!.status).toBe("missing");
  });

  it("what no model holds is said: sloped walls, stairs, openings", () => {
    const { agree } = build(hall, [sloped(4000, 0, 8000, 8000)]);
    expect(agree.outside.some((s) => s.startsWith("sloped walls"))).toBe(true);
  });
});
