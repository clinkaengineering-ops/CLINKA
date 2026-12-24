import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import { NO_EDITS } from "./edits";
import { remapGridKeys, resolveSelection, staleEdits, stampSelection } from "./editIdentity";
import { slopedKey } from "./freeElements";
import type { DesignInputs, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 16000, 0), wall(16000, 0, 16000, 8000), wall(0, 8000, 16000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000), wall(12000, 0, 12000, 8000)];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 2 };
const edges = hall.map(seg);
const auto = proposeLayout(hall, [], inputs, { edges });
const gx = auto.grid.x.map((g) => g.pos), gy = auto.grid.y.map((g) => g.pos);

describe("a selection is the element, not its label", () => {
  // the first column is taken out: every column after it is renumbered
  const first = auto.columns[0];
  const after = proposeLayout(hall, [], inputs, { edges, gridX: gx, gridY: gy, columnOverrides: { [`${first.xi},${first.yi}`]: false } });

  it("the labels do move: the label picked belongs to another column after the edit", () => {
    const third = auto.columns[2];
    const sameLabel = after.columns.find((c) => c.id === third.id)!;
    expect(Math.hypot(sameLabel.at.x - third.at.x, sameLabel.at.y - third.at.y)).toBeGreaterThan(1000);
  });

  it("picked on one layout, it is found on the next at the same place under its new label", () => {
    const third = auto.columns[2];
    const sel = stampSelection({ kind: "column" as const, id: third.id }, auto, []);
    expect(sel.uid).toBeDefined();
    const now = resolveSelection(sel, after, [])!;
    const c = after.columns.find((x) => x.id === now.id)!;
    expect(c.at).toEqual(third.at);
    expect(now.id).not.toBe(third.id);
  });

  it("an element that is gone is no longer selected — its label living on in another does not keep it", () => {
    const sel = stampSelection({ kind: "column" as const, id: first.id }, auto, []);
    expect(after.columns.some((c) => c.id === first.id)).toBe(true); // the label is still in use
    expect(resolveSelection(sel, after, [])).toBeNull();
  });

  it("a beam and a slab are found the same way", () => {
    const b = auto.beams[auto.beams.length - 1], s = auto.slabs[auto.slabs.length - 1];
    const nb = resolveSelection(stampSelection({ kind: "beam" as const, id: b.id }, auto, []), after, []);
    const ns = resolveSelection(stampSelection({ kind: "slab" as const, id: s.id }, auto, []), after, []);
    expect(after.beams.find((x) => x.id === nb!.id)).toMatchObject({ a: b.a, b: b.b });
    expect(after.slabs.find((x) => x.id === ns!.id)).toMatchObject({ min: s.min, max: s.max });
  });

  it("a beam under a sloped wall is its wall; a drawn beam is itself — whatever number it has", () => {
    const w = { id: "SB2", a: { x: 0, y: 0 }, b: { x: 3000, y: 3000 } }, f = { id: "SB3", a: { x: 0, y: 0 }, b: { x: 500, y: 2000 }, freeUid: "fb-1" };
    const sw = stampSelection({ kind: "sloped" as const, id: "SB2" }, auto, [w, f]), sf = stampSelection({ kind: "sloped" as const, id: "SB3" }, auto, [w, f]);
    // the one before them is taken out: both move up a number
    const renumbered = [{ ...w, id: "SB1" }, { ...f, id: "SB2" }];
    expect(resolveSelection(sw, auto, renumbered)!.id).toBe("SB1");
    expect(resolveSelection(sf, auto, renumbered)!.id).toBe("SB2");
  });

  it("a selection with no place on it is looked up by its label, as before", () => {
    expect(resolveSelection({ kind: "column" as const, id: auto.columns[1].id }, auto, [])).toEqual({ kind: "column", id: auto.columns[1].id });
    expect(resolveSelection({ kind: "column" as const, id: "C999" }, auto, [])).toBeNull();
  });
});

describe("saved edits that no longer match the drawing", () => {
  it("counts keys beyond the grid, and removed sloped beams and openings that are no longer read", () => {
    const run = { a: { x: 0, y: 0 }, b: { x: 3000, y: 3000 } };
    const e = { ...NO_EDITS, columns: { "1,1": false, "40,2": false }, beams: { "X:0,1": false, "Y:30,0": false, "X:0,99": false }, free: { removedSloped: [slopedKey(run), "sb:1,2-3,4"], removedOpenings: ["o:10,10", "o:5,5"] } };
    expect(staleEdits(e, gx.length, gy.length, new Set([slopedKey(run)]), new Set(["o:10,10"]))).toEqual({ columns: 1, beams: 2, sloped: 1, openings: 1, total: 5 });
  });
  it("edits that all match count nothing", () => {
    expect(staleEdits({ ...NO_EDITS, columns: { "0,0": false } }, gx.length, gy.length, new Set(), new Set()).total).toBe(0);
  });
});

describe("a hall's settings follow the grid", () => {
  const from = { x: [0, 5000, 10000], y: [0, 6000] };
  const keys = { columns: { "1,0": false, "2,1": false }, beams: { "X:1,0": true, "Y:1,0": false } };
  it("on the same grid they are not touched", () => {
    expect(remapGridKeys(keys, from, { x: [0, 5000, 10000], y: [0, 6000] })).toBe(keys);
  });
  it("an axis added before them moves them with their places; a beam over the added axis covers both new edges", () => {
    const out = remapGridKeys(keys, from, { x: [0, 2000, 5000, 10000], y: [0, 6000] });
    expect(out.columns).toEqual({ "2,0": false, "3,1": false });
    expect(out.beams).toEqual({ "X:1,0": true, "X:1,1": true, "Y:2,0": false });
  });
  it("a key whose axis is gone is dropped", () => {
    const out = remapGridKeys(keys, from, { x: [0, 10000], y: [0, 6000] });
    expect(out.columns).toEqual({ "1,1": false });
    expect(out.beams).toEqual({});
  });
});
