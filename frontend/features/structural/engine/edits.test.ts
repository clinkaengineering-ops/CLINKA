import { describe, expect, it } from "vitest";
import { addAxis, deleteAxis, isEdited, NO_EDITS } from "./edits";
import { proposeLayout } from "./layout";
import { detectDoors, detectWalls } from "./walls";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";

describe("layout edits", () => {
  it("adding an X axis shifts the keys after it and splits the edge it cuts", () => {
    const e = { columns: { "0,0": false, "2,1": true }, beams: { "X:1,1": false, "Y:2,0": true } };
    const r = addAxis(e, "X", [0, 4000, 8000], 6000)!; // new line index 2
    expect(r.gridX).toEqual([0, 4000, 6000, 8000]);
    expect(r.columns).toEqual({ "0,0": false, "3,1": true });
    expect(r.beams).toEqual({ "X:1,1": false, "X:1,2": false, "Y:3,0": true });
  });

  it("refuses an axis on top of another", () => {
    expect(addAxis(NO_EDITS, "Y", [0, 4000], 4100)).toBeNull();
  });

  it("deleting a Y axis drops what was on it and merges the edges either side", () => {
    const e = { columns: { "1,1": true, "1,2": false }, beams: { "X:1,0": true, "Y:0,0": false, "Y:0,1": false, "Y:0,2": true } };
    const r = deleteAxis(e, "Y", [0, 3000, 6000, 9000], 1)!;
    expect(r.gridY).toEqual([0, 6000, 9000]);
    expect(r.columns).toEqual({ "1,1": false });
    // X edge on the deleted line goes; Y edges 0 and 1 merge into 0; edge 2 becomes 1
    expect(r.beams).toEqual({ "Y:0,0": false, "Y:0,1": true });
  });

  it("keeps at least two axes", () => {
    expect(deleteAxis(NO_EDITS, "X", [0, 5000], 0)).toBeNull();
  });

  it("isEdited sees beams too", () => {
    expect(isEdited(NO_EDITS)).toBe(false);
    expect(isEdited({ columns: {}, beams: { "X:0,0": false } })).toBe(true);
  });

  it("a beam taken away merges the two slab panels; added back, they split again", () => {
    const d = parseDxf(sampleVillaDxf());
    const walls = detectWalls(d), doors = detectDoors(d);
    const base = proposeLayout(walls, doors, TEST_INPUTS);
    // an inside beam along X between two inside cells
    const inner = base.beams.find((b) => b.axis === "X" && base.inside[b.from]?.[b.line - 1] && base.inside[b.from]?.[b.line])!;
    expect(inner).toBeDefined();
    const key = `X:${inner.line},${inner.from}`;
    const opts = { gridX: base.grid.x.map((g) => g.pos), gridY: base.grid.y.map((g) => g.pos) };
    const off = proposeLayout(walls, doors, TEST_INPUTS, { ...opts, beamOverrides: { [key]: false } });
    expect(off.slabs.length).toBeLessThan(base.slabs.length);
    expect(off.beams.some((b) => b.axis === "X" && b.line === inner.line && b.from <= inner.from && b.to > inner.from)).toBe(false);
    const on = proposeLayout(walls, doors, TEST_INPUTS, { ...opts, beamOverrides: { [key]: true } });
    expect(on.slabs.length).toBe(base.slabs.length);
  });
});
