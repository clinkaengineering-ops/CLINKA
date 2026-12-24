// Stage 0 of the editor: a column or a beam the engineer draws anywhere is a real element of the one model —
// designed, analysed, in the 3-D view and on the sheets — and a floor with nothing drawn is exactly as before.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { removeVoidPanels } from "./openings";
import { designStructure } from "./design";
import { buildModel } from "./buildingModel";
import { buildDrawingSet } from "./drawings";
import { concreteSolids } from "./solids";
import { checkModelsAgree } from "./modelAgreement";
import { TEST_INPUTS } from "./testInputs";
import { NO_EDITS, isEdited, type LayoutEdits } from "./edits";
import { applyFreeOpenings, beamUid, columnUid, openingKey, resolveFreeColumns, slopedKey, type FreeBeam, type FreeColumn } from "./freeElements";
import type { DesignInputs, Pt, Segment, Wall } from "./types";
import { slabShareOfDrawnBeam } from "./slopedBeams";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 3 };

/** the floor as the page builds it: the automatic proposal, then the engineer's edits on it */
function build(edits: LayoutEdits = NO_EDITS) {
  const edges = hall.map(seg);
  const auto = proposeLayout(hall, [], inputs, { edges });
  const res = resolveFreeColumns(edits, auto.grid.x.map((g) => g.pos), auto.grid.y.map((g) => g.pos));
  const L = applySlabEdges(
    isEdited(edits)
      ? proposeLayout(hall, [], inputs, {
          edges,
          gridX: res.edits.gridX ?? auto.grid.x.map((g) => g.pos),
          gridY: res.edits.gridY ?? auto.grid.y.map((g) => g.pos),
          columnOverrides: res.edits.columns,
          beamOverrides: res.edits.beams,
          columnSizes: res.sizes,
          freeBeams: edits.free?.beams,
        })
      : auto,
    [], edges, inputs,
  );
  const r = designStructure(L, inputs);
  const model = buildModel(L, r, inputs);
  const set = buildDrawingSet(L, r, hall, inputs, { project: "t", date: "-" });
  const solids = concreteSolids(model, set.footings, set.raft);
  return { L, r, model, set, solids, placed: res.placed, agree: checkModelsAgree(L, r, model, solids) };
}

describe("nothing drawn: nothing changes", () => {
  it("empty free lists leave the layout and the design exactly as they were", () => {
    const plain = build();
    const empty = build({ columns: {}, free: { columns: [], beams: [] } });
    expect(empty.L).toEqual(plain.L);
    expect(empty.r.columns).toEqual(plain.r.columns);
    expect(empty.r.beams).toEqual(plain.r.beams);
    expect(empty.r.warnings).toEqual(plain.r.warnings);
    expect(plain.r.slopedBeams).toBeUndefined();
  });
});

describe("a beam drawn by the engineer, in any direction", () => {
  // from the column at (4 m, 0) to the column at (8 m, 8 m): 63° from the X axis
  const beam: FreeBeam = { uid: "fb-1", a: { x: 4000, y: 0 }, b: { x: 8000, y: 8000 } };
  const b = build({ columns: {}, free: { beams: [beam] } });
  const sb = b.r.slopedBeams?.find((s) => s.freeUid === "fb-1");

  it("is designed, with the points it was drawn with and the key it was drawn with", () => {
    expect(sb).toBeDefined();
    expect(sb!.a).toEqual(beam.a);
    expect(sb!.b).toEqual(beam.b);
    expect(sb!.angle).toBe(63);
    expect(sb!.ok).toBe(true);
    expect(sb!.fixed).toBeUndefined();
    // it rests on the two columns it was drawn between
    expect(sb!.supports[0].kind).toBe("column");
    expect(sb!.supports[sb!.supports.length - 1].kind).toBe("column");
  });

  it("keeps the span the engineer drew: no support is imagined in its middle, however long it is", () => {
    // 8.94 m from column to column, longer than the span the platform allows itself
    expect(sb!.length).toBeGreaterThan(inputs.maxSpan);
    expect(sb!.supports.some((s) => s.kind === "new")).toBe(false);
    // the supports it has are real ones: the two columns, and the grid beams it crosses on the way
    expect(sb!.supports.every((s) => s.kind === "column" || s.kind === "beam")).toBe(true);
  });

  it("is in the analysis model on every floor, and the building still balances", () => {
    const ms = b.model.members.filter((m) => m.ref === sb!.id);
    expect(ms.length).toBeGreaterThanOrEqual(b.model.storeys.length);
    expect(ms.every((m) => m.sloped && m.kind === "beam" && m.b === sb!.b0 && m.h === sb!.h)).toBe(true);
    expect(Math.abs(b.r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
  });

  it("is in the 3-D view, turned to its own direction, and the models agree", () => {
    const ss = b.solids.filter((s) => s.kind === "beam" && s.label.startsWith(`${sb!.id} `));
    expect(ss.length).toBeGreaterThan(0);
    for (const s of ss) { const deg = Math.abs((s.rot * 180) / Math.PI) % 90; expect(deg).toBeGreaterThan(5); expect(deg).toBeLessThan(85); }
    expect(b.agree.items.find((i) => i.id === sb!.id)?.status).toBe("agree");
    expect(b.agree.ok).toBe(true);
  });

  it("is said to the engineer, and carries its share of the slab", () => {
    expect(b.r.warnings.some((w) => w.startsWith("free-beams:"))).toBe(true);
    // the slab nearer to it than to the grid's beams and columns is on it
    expect(sb!.slab).toBeGreaterThan(1);
    const bare = (0.25 * (sb!.h - b.r.slabThickness)) / 1000 * 25 * 1.4;
    expect(sb!.wu).toBeGreaterThan(bare + 2);
  });

  it("its share is the slab nearer to it than to the panel's other supports (the 45° rule)", () => {
    const plain = build();
    const p = plain.L.slabs[0];
    const w = p.max.x - p.min.x, h = p.max.y - p.min.y, mid = (p.min.y + p.max.y) / 2;
    // across the panel at mid-height, parallel to X: by hand the band is h/4 deep each side, cut at 45° at the ends
    const got = slabShareOfDrawnBeam(plain.L, { x: p.min.x, y: mid }, { x: p.max.x, y: mid });
    const byHand = (h * h / 8 + (w - h / 2) * (h / 2)) / 1e6;
    expect(w).toBeGreaterThanOrEqual(h / 2);
    expect(Math.abs(got - byHand) / byHand).toBeLessThan(0.06);
    // never more than the panel
    expect(got).toBeLessThan((w * h) / 1e6);
    // two drawn beams side by side share it: neither takes what is nearer to the other
    const up = { a: { x: p.min.x, y: mid + h / 6 }, b: { x: p.max.x, y: mid + h / 6 } }, down = { a: { x: p.min.x, y: mid - h / 6 }, b: { x: p.max.x, y: mid - h / 6 } };
    const s1 = slabShareOfDrawnBeam(plain.L, up.a, up.b, [down]), s2 = slabShareOfDrawnBeam(plain.L, down.a, down.b, [up]);
    expect(Math.abs(s1 - s2)).toBeLessThan(0.05 * s1);
    expect(s1 + s2).toBeLessThan((w * h) / 1e6);
  });

  it("the grid's beams, the slab and the columns are not lightened by it (its share is carried twice, on the safe side)", () => {
    const plain = build();
    expect(b.r.beams.map((x) => [x.id, x.wu])).toEqual(plain.r.beams.map((x) => [x.id, x.wu]));
    expect(b.r.slabs.map((x) => [x.id, x.thickness, x.wu])).toEqual(plain.r.slabs.map((x) => [x.id, x.thickness, x.wu]));
    expect(b.r.columns.map((x) => [x.id, Math.round(x.pu)])).toEqual(plain.r.columns.map((x) => [x.id, Math.round(x.pu)]));
  });

  it("the rest of the floor is as it was: the same columns, grid beams and slabs", () => {
    const plain = build();
    expect(b.L.columns).toEqual(plain.L.columns);
    expect(b.L.beams).toEqual(plain.L.beams);
    expect(b.L.slabs).toEqual(plain.L.slabs);
  });

  it("a section the engineer fixed is checked as given — never enlarged, and said when it does not carry", () => {
    const thin = build({ columns: {}, free: { beams: [{ ...beam, uid: "fb-2", width: 120, depth: 200, wall: 250 }] } });
    const t = thin.r.slopedBeams!.find((s) => s.freeUid === "fb-2")!;
    expect(t.b0).toBe(120);
    expect(t.h).toBe(200);
    expect(t.fixed).toBe(true);
    expect(t.ok).toBe(false);
    expect(thin.r.warnings.some((w) => w.startsWith("sloped-beam-failed:"))).toBe(true);
    const fine = build({ columns: {}, free: { beams: [{ ...beam, uid: "fb-3", width: 300, depth: 900 }] } });
    const f = fine.r.slopedBeams!.find((s) => s.freeUid === "fb-3")!;
    expect([f.b0, f.h, f.ok]).toEqual([300, 900, true]);
  });
});

describe("a drawn beam that no section can carry", () => {
  // 40 m in one span, from far outside the floor to far outside it: nothing holds it on the way
  const huge: FreeBeam = { uid: "fb-h", a: { x: -14000, y: 30000 }, b: { x: 26000, y: 30000 } };
  const h = build({ columns: {}, free: { beams: [huge] } });
  it("is not dropped: it is listed as failing, with what it would carry, and said in the warnings", () => {
    const sb = h.r.slopedBeams?.find((s) => s.freeUid === "fb-h");
    expect(sb).toBeDefined();
    expect(sb!.ok).toBe(false);
    expect(sb!.length).toBe(40000);
    expect(sb!.mPos).toBeGreaterThan(0);
    expect(h.r.warnings.some((w) => w.startsWith("sloped-beam-failed:") && w.includes(sb!.id))).toBe(true);
    expect(Math.abs(h.r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
  });
});

describe("a beam that rests on a beam of the grid", () => {
  // from the column at (4 m, 0) to the middle of the grid beam along the top edge, between x = 4 m and x = 8 m
  const onGirder: FreeBeam = { uid: "fb-g", a: { x: 4000, y: 0 }, b: { x: 6000, y: 8000 }, wall: 250 };
  const g = build({ columns: {}, free: { beams: [onGirder] } });
  const plain = build();
  const sb = g.r.slopedBeams!.find((s) => s.freeUid === "fb-g")!;
  const end = sb.supports[sb.supports.length - 1];

  it("its end is on that beam, with a reaction", () => {
    expect(end.kind).toBe("beam");
    expect(end.reaction).toBeGreaterThan(5);
    expect(g.r.warnings.some((w) => w.startsWith("sloped-on-beams:") && w.includes(end.ref!))).toBe(true);
  });

  it("the grid beam is designed for that reaction as a concentrated load: more shear and more moment than without it", () => {
    const withIt = g.r.beams.find((b) => b.id === end.ref)!, without = plain.r.beams.find((b) => b.id === end.ref)!;
    expect(withIt.vu).toBeGreaterThan(without.vu + 0.3 * end.reaction);
    expect(withIt.mPos).toBeGreaterThan(without.mPos);
    // the other beams of the floor are as they were
    const far = plain.r.beams.find((b) => b.id !== end.ref && Math.abs(b.vu - g.r.beams.find((x) => x.id === b.id)!.vu) < 1e-9);
    expect(far).toBeDefined();
  });

  it("the columns carry what they carried: the wall reaches them through the slab, once", () => {
    expect(g.r.columns.map((c) => [c.id, Math.round(c.perFloor ?? 0)])).toEqual(plain.r.columns.map((c) => [c.id, Math.round(c.perFloor ?? 0)]));
  });

  it("the geometry check says every support is on a column or a beam", () => {
    const item = g.r.geometry!.items.find((i) => i.id === "sloped-ends")!;
    expect(item.status).toBe("pass");
  });
});

describe("a beam with an end that rests on nothing", () => {
  // from a column into the middle of a panel
  const open: FreeBeam = { uid: "fb-o", a: { x: 4000, y: 0 }, b: { x: 6000, y: 2000 } };
  const o = build({ columns: {}, free: { beams: [open] } });

  it("is an item of the geometry check, with the beam and the place — to review, without stopping the analysis", () => {
    const item = o.r.geometry!.items.find((i) => i.id === "sloped-ends")!;
    const sb = o.r.slopedBeams!.find((s) => s.freeUid === "fb-o")!;
    expect(item.status).toBe("review");
    expect(item.elements).toEqual([sb.id]);
    expect(item.at).toEqual([{ x: 6000, y: 2000 }]);
    expect(item.fix).toBeDefined();
    expect(o.r.geometry!.ok).toBe(true);
    expect(o.r.model3d).toBeDefined();
  });

  it("a floor with no beam off the grid has no such item", () => {
    expect(build().r.geometry!.items.some((i) => i.id === "sloped-ends")).toBe(false);
  });
});

describe("a column drawn by the engineer, off the grid", () => {
  const col: FreeColumn = { uid: "fc-1", at: { x: 6000, y: 4000 }, w: 300, h: 600, angle: 30 };
  const c = build({ columns: {}, free: { columns: [col] } });
  const made = c.L.columns.find((k) => k.freeUid === "fc-1");

  it("stands where it was drawn, with its size and angle, as the engineer's own", () => {
    expect(made).toBeDefined();
    expect(made!.at).toEqual({ x: 6000, y: 4000 });
    expect(made!.manual).toBe(true);
    expect(made!.arch).toEqual({ w: 300, h: 600, angle: 30 });
    expect(c.placed).toEqual([{ uid: "fc-1", key: `${made!.xi},${made!.yi}`, at: { x: 6000, y: 4000 }, moved: 0 }]);
  });

  it("is designed, carries load, and is in the analysis and the 3-D view at its angle", () => {
    const d = c.r.columns.find((k) => k.id === made!.id)!;
    expect(d).toBeDefined();
    expect(d.pu).toBeGreaterThan(0);
    const ms = c.model.members.filter((m) => m.kind === "column" && m.ref === made!.id);
    expect(ms.length).toBe(c.model.storeys.length);
    expect(ms.every((m) => m.angle === 30)).toBe(true);
    expect(c.agree.items.find((i) => i.kind === "column" && i.id === made!.id)?.status).toBe("agree");
    expect(Math.abs(c.r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
  });

  it("within 30 cm of an axis it sits on that axis, and the move is reported", () => {
    const nearAxis = build({ columns: {}, free: { columns: [{ ...col, uid: "fc-2", at: { x: 4150, y: 4000 } }] } });
    expect(nearAxis.placed[0].moved).toBe(150);
    expect(nearAxis.placed[0].at).toEqual({ x: 4000, y: 4000 });
    expect(nearAxis.L.grid.x.map((g) => g.pos)).toEqual(build().L.grid.x.map((g) => g.pos));
  });

  it("edits made before it keep their place when its axes are added", () => {
    const plain = build();
    // the corner column at the far end switched off by the engineer
    const far = plain.L.columns.find((k) => k.at.x === 12000 && k.at.y === 8000)!;
    const both = build({ columns: { [`${far.xi},${far.yi}`]: false }, free: { columns: [col] } });
    expect(both.L.columns.some((k) => k.at.x === 12000 && k.at.y === 8000)).toBe(false);
    expect(both.L.columns.some((k) => k.freeUid === "fc-1")).toBe(true);
  });
});

describe("openings the engineer draws or takes out", () => {
  const read = [{ at: { x: 2000, y: 2000 }, w: 1500, h: 1500, kind: "shaft" as const }, { at: { x: 9000, y: 6000 }, w: 1000, h: 1000, kind: "well" as const }];
  it("nothing drawn, nothing taken out: the very same list", () => {
    expect(applyFreeOpenings(read, undefined)).toBe(read);
    expect(applyFreeOpenings(read, { beams: [] })).toBe(read);
  });
  it("a drawn opening is a hole in the slab, with its key; one taken out is gone", () => {
    const out = applyFreeOpenings(read, { openings: [{ uid: "fo-1", at: { x: 6000, y: 4000 }, w: 1200, h: 800 }], removedOpenings: [openingKey(read[1])] });
    expect(out).toEqual([read[0], { at: { x: 6000, y: 4000 }, w: 1200, h: 800, kind: "well", uid: "fo-1" }]);
  });
  it("a hole drawn in a slab is cut from it: the design carries it and still balances", () => {
    const edges = hall.map(seg);
    const base = proposeLayout(hall, [], inputs, { edges });
    const withHole = applySlabEdges({ ...base, openings: applyFreeOpenings([], { openings: [{ uid: "fo-2", at: { x: 2000, y: 2000 }, w: 1200, h: 1200 }] }) }, [], edges, inputs);
    const r = designStructure(withHole, inputs);
    // it is the floor's opening like one read from the drawing: kept in its panel (trimmer bars on the sheet), cut through the 3-D slab
    expect(withHole.openings).toHaveLength(1);
    expect(withHole.slabs).toHaveLength(base.slabs.length);
    const model = buildModel(withHole, r, inputs);
    const set = buildDrawingSet(withHole, r, hall, inputs, { project: "t", date: "-" });
    const solids = concreteSolids(model, set.footings, set.raft, withHole.openings);
    expect(solids.some((s) => s.kind === "slab" && (s.holes?.length ?? 0) > 0)).toBe(true);
    expect(Math.abs(r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
    expect(r.geometry!.counts.fail).toBe(0);
  });
  it("a hole that takes up a panel leaves no slab there, and says so", () => {
    const edges = hall.map(seg);
    const base = proposeLayout(hall, [], inputs, { edges });
    const p = base.slabs[0];
    const big = { uid: "fo-3", at: { x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2 }, w: (p.max.x - p.min.x) * 0.95, h: (p.max.y - p.min.y) * 0.95 };
    const out = removeVoidPanels({ ...base, openings: applyFreeOpenings([], { openings: [big] }) });
    expect(out.slabs).toHaveLength(base.slabs.length - 1);
    expect(out.warnings.some((w) => w.startsWith("void-panels:"))).toBe(true);
  });
});

describe("a beam under a sloped wall, taken out by the engineer", () => {
  const off = [{ a: { x: 4000, y: 0 }, b: { x: 8000, y: 8000 }, thickness: 250 }, { a: { x: 8000, y: 0 }, b: { x: 12000, y: 8000 }, thickness: 250 }];
  const edges = [...hall.map(seg), ...off.map(seg)];
  const make = (skip: string[] = []) => {
    const L = applySlabEdges(proposeLayout(hall, [], inputs, { edges, offAxisWalls: off, ...(skip.length ? { skipSloped: skip } : {}) }), off, edges, inputs);
    const r = designStructure(L, inputs);
    return { L, r, model: buildModel(L, r, inputs) };
  };
  const all = make();

  it("with nothing taken out, every sloped wall has its beam", () => {
    expect(all.r.slopedBeams!.length).toBe(2);
    expect(all.r.warnings.some((w) => w.startsWith("sloped-beam-removed:"))).toBe(false);
  });

  it("the one taken out is no longer designed nor in the analysis model; the other keeps its name", () => {
    const [first, second] = all.r.slopedBeams!;
    const less = make([slopedKey(first)]);
    expect(less.r.slopedBeams!.map((b) => b.id)).toEqual([second.id]);
    expect(less.model.members.some((m) => m.ref === first.id)).toBe(false);
    expect(less.model.members.some((m) => m.ref === second.id)).toBe(true);
    expect(less.r.warnings).toContain(`sloped-beam-removed:${first.id}`);
    expect(Math.abs(less.r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
  });

  it("the wall is still there: the slab and the columns carry what they carried", () => {
    const less = make([slopedKey(all.r.slopedBeams![0])]);
    expect(less.L.slabs.map((s) => [s.id, s.wallLoad])).toEqual(all.L.slabs.map((s) => [s.id, s.wallLoad]));
    expect(less.r.slabs.map((s) => [s.id, s.wu])).toEqual(all.r.slabs.map((s) => [s.id, s.wu]));
  });
});

describe("keys that do not change when another element is deleted", () => {
  it("a column's and a beam's key come from where they stand, not from their number", () => {
    const plain = build();
    const far = plain.L.columns.find((k) => k.at.x === 0 && k.at.y === 0)!;
    const less = build({ columns: { [`${far.xi},${far.yi}`]: false } });
    const keep = plain.L.columns.find((k) => k.at.x === 12000 && k.at.y === 8000)!;
    const same = less.L.columns.find((k) => k.at.x === 12000 && k.at.y === 8000)!;
    // its number on the sheet moved up, its key did not
    expect(same.id).not.toBe(keep.id);
    expect(columnUid(same)).toBe(columnUid(keep));
    expect(beamUid({ a: { x: 4000, y: 0 }, b: { x: 0, y: 0 } })).toBe(beamUid({ a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } }));
  });
});
