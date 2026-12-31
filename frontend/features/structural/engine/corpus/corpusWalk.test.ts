// The corpus walk: real drawings through the whole workflow, one row each.
//
// The engineer's drawings are never in this repository (it is public): they are walked on his own PC, by
// scripts/corpus/run.mjs, which sets CORPUS_WORK to a folder holding <id>.dxf files and a names.txt. Without that
// folder only the tests of the tools themselves run, on drawings made in code.
import { describe, expect, it } from "vitest";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { decodeDxfBytes } from "../dxfParser";
import { testBlockDxf } from "./testBlock";
import { CATEGORIES, checkCategory, classify } from "./classify";
import { COMPARED, moveDrawing, walkDrawing, type WalkRow } from "./walkDrawing";

const WORK = process.env.CORPUS_WORK;
/** the moves a drawing is tried at: far away, and by an amount no grid of round numbers hides */
export const MOVES = [{ name: "1km", x: 1_000_000, y: 1_000_000 }, { name: "137mm", x: 137.3, y: -61.7 }] as const;
const MOVED = ["sheets", "walls", "doors", "archCols", "columns", "beams", "slabs", "slabArea"] as const;

describe.runIf(WORK)("the corpus, on this PC", () => {
  it("every drawing of the folder is walked and its row written", { timeout: 3_000_000 }, () => {
    const dir = WORK!.replace(/[\\/]?$/, "/");
    const names = readFileSync(dir + "names.txt", "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.split("\t"));
    for (const [id, state, name] of names) {
      const t0 = Date.now(), write = (row: WalkRow) => appendFileSync(dir + "walk.jsonl", JSON.stringify({ id, name, ...row, sec: Math.round((Date.now() - t0) / 100) / 10 }) + "\n");
      if (state !== "OK" || !existsSync(dir + id + ".dxf")) { write({ status: "BLOCKED", stage: "convert", why: state, category: "file-ingestion", nature: /over \d+ MB/.test(state) ? "not-supported" : "software" }); continue; }
      const text = decodeDxfBytes(new Uint8Array(readFileSync(dir + id + ".dxf")));
      const row = walkDrawing(text, name, { onStage: (s) => appendFileSync(dir + "stage.txt", `${id} ${s}\n`) });
      if (process.env.CORPUS_MOVE === "1" && typeof row.columns === "number") {
        // the same drawing read in another place: what differs is written, never hidden
        const still = walkDrawing(text, name, { only: "layout" }), diff: string[] = [];
        for (const m of MOVES) { const there = walkDrawing(text, name, { only: "layout", move: m }); const d = MOVED.filter((k) => still[k] !== there[k]); if (d.length) diff.push(`${m.name}: ${d.map((k) => `${k} ${still[k]}>${there[k]}`).join(" ")}`); }
        row.moved = diff.join(" | ");
      }
      write(row);
    }
  });
});

describe("where a failure comes from", () => {
  it("each stage a walk can stop at has its category, and a passing drawing has none", () => {
    expect(classify({ status: "PASS", stage: "done" })).toBeNull();
    expect(classify({ status: "BLOCKED", stage: "convert", why: "the converter refused it" })).toMatchObject({ category: "file-ingestion", nature: "software" });
    expect(classify({ status: "BLOCKED", stage: "convert", why: "DWG over 20 MB: not sent" })).toMatchObject({ category: "file-ingestion", nature: "not-supported" });
    expect(classify({ status: "FAIL", stage: "read", why: "empty @ dxfParser.ts" })).toMatchObject({ category: "cad-parsing", nature: "not-supported" });
    expect(classify({ status: "FAIL", stage: "read", why: "Cannot read properties of undefined" })).toMatchObject({ category: "cad-parsing", nature: "software" });
    expect(classify({ status: "UNSUPPORTED", stage: "plan", why: "no floor plan found" })).toMatchObject({ category: "semantic-interpretation", nature: "not-supported" });
    expect(classify({ status: "REVIEW", stage: "layout", why: "too many columns for one building (228)" })).toMatchObject({ category: "semantic-interpretation", nature: "engineering" });
    expect(classify({ status: "FAIL", stage: "layout", why: "no structural layout: no grid" })).toMatchObject({ category: "geometry-extraction", nature: "software" });
    expect(classify({ status: "FAIL", stage: "hang", why: "not finished within the 10 minutes" })).toMatchObject({ nature: "software" });
    expect(classify({ status: "FAIL", stage: "export", why: "the DXF written reads back nearly empty" })).toMatchObject({ category: "export", nature: "software" });
  });

  it("failing checks are placed by what they judge; the earliest stage among them is the drawing's category", () => {
    expect(checkCategory("issue-beamEnd")).toBe("connectivity");
    expect(checkCategory("floor-covered")).toBe("model-generation");
    expect(checkCategory("val-model-3d")).toBe("sync-2d-3d");
    expect(checkCategory("calc-ECP201.seismic.drift")).toBe("analysis");
    expect(checkCategory("calc-ECP203.shear.qmax")).toBe("design");
    expect(checkCategory("geo-units-scale")).toBe("geometry-extraction");
    const both = classify({ status: "REVIEW", stage: "done", fail: "calc-ECP203.shear.qmax,issue-beamEnd,floor-covered" })!;
    expect(both.category).toBe("model-generation");
    expect(both.all.sort()).toEqual(["connectivity", "design", "model-generation"]);
    expect(both.nature).toBe("engineering");
    for (const c of both.all) expect(CATEGORIES).toContain(c);
  });
});

describe("one drawing walked", () => {
  const text = testBlockDxf();
  const row = walkDrawing(text, "test block");

  it("a block of flats drawn in code goes through every stage and answers with its figures", () => {
    expect(row.stage).toBe("done");
    expect(["PASS", "REVIEW"]).toContain(row.status);
    expect(row.columns as number).toBeGreaterThan(4);
    expect(row.slabs as number).toBeGreaterThan(0);
    expect(row.rc as number).toBeGreaterThan(0);
    expect(row.sheetsOut as number).toBeGreaterThan(5);
    expect(row.members as number).toBeGreaterThan(10);
    for (const k of COMPARED) expect(row, `the row has "${k}"`).toHaveProperty(k);
  });

  it("walked twice it answers the same: nothing in the workflow is left to chance", () => {
    const again = walkDrawing(text, "test block");
    for (const k of COMPARED) expect(again[k], k).toBe(row[k]);
  });

  it("a text that is no drawing stops at the reading, and says so: never a crash, never a pass", () => {
    const bad = walkDrawing("not a drawing at all", "junk");
    expect(bad.status).toBe("FAIL");
    expect(bad.stage).toBe("read");
    expect(bad.category).toBe("cad-parsing");
  });

  it("moving a read drawing moves every point of it, and leaves a dimension's direction alone", () => {
    const d = { segments: [{ a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }], dims: [{ a: { x: 1, y: 1 }, dir: { x: 1, y: 0 } }], bounds: { min: { x: 0, y: 0 }, max: { x: 10, y: 0 } } };
    moveDrawing(d, 100, -50);
    expect(d.segments[0]).toEqual({ a: { x: 100, y: -50 }, b: { x: 110, y: -50 } });
    expect(d.dims[0]).toEqual({ a: { x: 101, y: -49 }, dir: { x: 1, y: 0 } });
    expect(d.bounds.max).toEqual({ x: 110, y: -50 });
  });
});

describe("what must not change the reading: where the drawing lies, and the unit it is drawn in", () => {
  const still = walkDrawing(testBlockDxf(), "test block", { only: "layout" });
  const same = (r: WalkRow, what: string) => { for (const k of MOVED) expect(r[k], `${what}: ${k}`).toBe(still[k]); };

  it("the block drawn a kilometre away, far to the other side, and off every round number is laid out the same", () => {
    for (const at of [{ x: 1e6, y: 1e6 }, { x: -3.2e6, y: 7.7e6 }, { x: 137.3, y: -61.7 }, { x: 55555.5, y: 12345.25 }]) same(walkDrawing(testBlockDxf({ at }), "test block", { only: "layout" }), `at ${at.x}, ${at.y}`);
  });

  it("the block read and then moved bodily is laid out the same as the block drawn there", () => {
    for (const m of MOVES) same(walkDrawing(testBlockDxf(), "test block", { only: "layout", move: m }), `moved ${m.name}`);
  });

  it("the block drawn in centimetres or in metres is the same building: 20 × 12 m, the same columns, beams and slabs", () => {
    for (const unit of ["cm", "m"] as const) {
      const r = walkDrawing(testBlockDxf({ unit }), "test block", { only: "layout" });
      same(r, `in ${unit}`);
      expect([r.w, r.h]).toEqual([20, 12]);
    }
    same(walkDrawing(testBlockDxf({ unit: "m", at: { x: 1e6, y: 1e6 } }), "test block", { only: "layout" }), "in m, a kilometre away");
  });
});