// The engineer is asked if the walls round a lift are concrete, and his yes makes them a core (P-292)
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { buildModel } from "./buildingModel";
import { columnsThroughFloors } from "./buildingFloors";
import { coreOf } from "./coreShapes";
import { DEFAULT_INPUTS, PRESETS, designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { setLiftCore, deleteElements, type EditContext } from "./editOps";
import { NO_EDITS, isEdited, type LayoutEdits } from "./edits";
import { mergeEdits } from "./floorEdits";
import { layoutOnFloor } from "./floorDesign";
import { openingKey } from "./freeElements";
import { coreRound, doorSide, liftsToAsk } from "./liftCore";
import { finishLayout, layoutWithEdits, readPlan } from "./planLayout";
import { proposeWithSystems } from "./systemChoice";
import { concreteSolids } from "./solids";
import { TEST_INPUTS } from "./testInputs";
import { LIFT, liftVillaDxf } from "./testLiftPlan";
import type { DesignInputs, Pt } from "./types";

const inputs = { ...DEFAULT_INPUTS, ...PRESETS.villa, ...TEST_INPUTS, buildingType: "villa", system: "solid", floors: 6 } as DesignInputs;
const loaded = readPlan("lift.dxf", "الدور المتكرر", parseDxf(liftVillaDxf()));
const opts = { edges: loaded.edges, offAxisWalls: loaded.offAxis, archAxes: loaded.axes ?? undefined };
const auto = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, opts), loaded, inputs);
const plan = (e: LayoutEdits) => layoutWithEdits(loaded, auto, e, inputs, opts);
const lift = auto.openings!.find((o) => o.lift)!;
const yes = setLiftCore(NO_EDITS, lift.at, { concrete: true, open: "E", t: 250 }), no = setLiftCore(NO_EDITS, lift.at, { concrete: false });

describe("the walls the engineer's yes stands round a lift", () => {
  it("are what the same walls drawn as a U are read as, whichever side the door is on", () => {
    const o = { at: { x: 0, y: 0 }, w: 2000, h: 1800 }, t = 250, x = 1000, y = 900;
    // the U open at the top, and the same turned
    const top: Pt[] = [[-x - t, -y - t], [x + t, -y - t], [x + t, y], [x, y], [x, -y], [-x, -y], [-x, y], [-x - t, y]].map(([a, b]) => ({ x: a, y: b }));
    const side: Pt[] = [[-x - t, -y - t], [x, -y - t], [x, -y], [-x, -y], [-x, y], [x, y], [x, y + t], [-x - t, y + t]].map(([a, b]) => ({ x: a, y: b }));
    const flip = (r: Pt[], kx: number, ky: number) => r.map((p) => ({ x: p.x * kx, y: p.y * ky }));
    for (const [open, ring] of [["N", top], ["S", flip(top, 1, -1)], ["E", side], ["W", flip(side, -1, 1)]] as const) {
      const drawn = coreOf(ring)!, made = coreRound(o, open, t);
      expect([made.legs.length, drawn.legs.length]).toEqual([3, 3]);
      // (the reading of a drawn one walks to the outer face by steps of 10 mm)
      const off = (l: (typeof made.legs)[number], q: typeof l) => (l.t === q.t ? Math.max(Math.abs(l.a.x - q.a.x), Math.abs(l.a.y - q.a.y), Math.abs(l.b.x - q.b.x), Math.abs(l.b.y - q.b.y)) : Infinity);
      for (const l of made.legs) expect(Math.min(...drawn.legs.map((q) => off(l, q)))).toBeLessThanOrEqual(10);
      expect([made.min, made.max]).toEqual([drawn.min, drawn.max]);
    }
  });
  it("leave the door's side open: it is proposed from the gap in the drawn walls, and not guessed where they do not tell", () => {
    expect(lift).toMatchObject({ kind: "well", w: LIFT.w, h: LIFT.h });
    expect(doorSide(lift, loaded.walls)).toBe("E");
    expect(doorSide(lift, [])).toBeNull();
  });
});

describe("P-292: the question, and what the answer does", () => {
  it("P-292: a tall building with a lift and no concrete core is asked about; a low one, an answered one and one with a core are not", () => {
    expect(liftsToAsk(auto, undefined, 6)).toHaveLength(1);
    expect(liftsToAsk(auto, undefined, 4)).toEqual([]);
    expect(liftsToAsk(plan(yes), yes.free!.cores, 6)).toEqual([]);
    expect(liftsToAsk(plan(no), no.free!.cores, 6)).toEqual([]);
  });
  it("no answer, a no, and an answer taken back leave the plan as it was", () => {
    expect(isEdited(no)).toBe(false);
    expect(plan(no)).toEqual(auto);
    const back = setLiftCore(yes, lift.at, undefined);
    expect(isEdited(back)).toBe(false);
    expect(plan(back)).toEqual(auto);
    expect(isEdited(yes)).toBe(true);
  });
  it("a second answer takes the first one's place, and it holds on a floor with edits of its own", () => {
    const other = setLiftCore(yes, { x: lift.at.x + 10, y: lift.at.y }, { concrete: true, open: "N", t: 300 });
    expect(other.free!.cores).toHaveLength(1);
    expect(plan(other).cores![0].legs.every((l) => l.t === 300)).toBe(true);
    expect(mergeEdits(yes, { columns: {}, free: { beams: [] } }).free!.cores).toEqual(yes.free!.cores);
  });
  it("a lift no longer on the plan is said, and no wall stands where it was", () => {
    const ctx = { auto, layout: auto, floor: "", all: false, ofDesign: true } as EditContext;
    const gone = plan(deleteElements(yes, ctx, [{ t: "opening", key: openingKey(lift) }]));
    expect(gone.warnings).toContain("lift-core-lost");
    expect(gone.cores ?? []).toEqual([]);
  });
  it("on the other floors' own plans the lift is a shaft as well", () => {
    const of = (e: LayoutEdits) => { const l = plan(e), check = columnsThroughFloors(l, loaded.walls, [{ title: "m", same: false, drawing: loaded.drawing }]).floors[0].check!; return layoutOnFloor(l, check, inputs).layout.openings!.find((o) => o.lift)!.kind; };
    expect(of(NO_EDITS)).toBe("well");
    expect(of(yes)).toBe("shaft");
  });
  it("the three walls are designed, founded, scheduled and in the 3-D view, and the building is no longer without a core", () => {
    const bare = designStructure(auto, inputs), l = plan(yes), d = designStructure(l, inputs), set = buildDrawingSet(l, d, loaded.walls, inputs, { project: "t", date: "-" });
    expect(bare.warnings).toContain("lateral-no-core");
    expect(bare.lateral!.walls).toEqual([]);
    expect(d.warnings).not.toContain("lateral-no-core");
    expect(d.lateral!.walls.map((w) => w.dir).sort()).toEqual(["X", "X", "Y"]);
    // the one along Y is the wall across from the door
    expect(d.lateral!.walls.find((w) => w.dir === "Y")!.a.x).toBeLessThan(lift.at.x);
    // taken from the 3-D analysis as one bent wall, not three apart
    expect(d.lateral!.analysed).toBe(true);
    expect(d.lateral!.cores![0].legs).toHaveLength(3);
    const share = (dir: "X" | "Y") => d.lateral!.walls.filter((w) => w.dir === dir).reduce((s, w) => s + w.share, 0);
    expect(share("X")).toBeGreaterThan(0.05);
    expect(set.raft?.core ?? set.footings.filter((f) => f.core).length).toBeGreaterThan(0);
    const bbs = barSchedule(l, d, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft });
    expect(new Set(bbs.rows.filter((r) => r.element === "core-wall").map((r) => r.mark)).size).toBe(3);
    expect(concreteSolids(buildModel(l, d, inputs)!, [], null, l.openings ?? [], undefined, undefined, l).filter((s) => s.kind === "core")).toHaveLength(18);
  });
});
