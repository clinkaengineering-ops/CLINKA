import { describe, expect, it } from "vitest";
import { parseDxf } from "../engine/dxfParser";
import { readPlan } from "../engine/planLayout";
import { sampleVillaDxf } from "../engine/sampleVilla";
import { fromPacked, toPacked } from "./packRecord";

const again = <T,>(v: T): T => fromPacked(JSON.parse(JSON.stringify(toPacked(v))) as ReturnType<typeof toPacked>) as T;

describe("a project's record comes back exactly as it was", () => {
  it("what JSON has no word for", () => {
    const v = { a: undefined, n: NaN, i: -Infinity, z: -0, d: new Date(5), m: new Map<unknown, unknown>([["k", { x: 1 }], [2, undefined]]), s: new Set([1, "b"]), b: new Uint8Array([0, 128, 255]), f: new Float64Array([1.5, -2.25]), list: [undefined, null, 0, ""], $t: "a key like a mark", deep: { $r: 7 } };
    const w = again(v);
    expect(w).toEqual(v);
    expect("a" in w).toBe(true);
    expect(Object.is(w.z, -0)).toBe(true);
  });
  it("one object in two places is one object, in a ring too", () => {
    const sheet = { title: "ground" }, ring: { self?: unknown; sheet: unknown } = { sheet };
    ring.self = ring;
    const w = again({ sheets: [sheet, { title: "ground" }], pick: { sheet }, ring });
    expect(w.pick.sheet).toBe(w.sheets[0]);
    expect(w.sheets[1]).not.toBe(w.sheets[0]);
    expect(w.ring.self).toBe(w.ring);
    expect(w.ring.sheet).toBe(w.sheets[0]);
  });
  it("a drawing and the plan read from it", () => {
    const drawing = parseDxf(sampleVillaDxf()), loaded = readPlan("villa.dxf", "", drawing), record = { raw: null, base: { whole: drawing }, loaded, plain: { key: "0", drawing } };
    const w = again(record);
    expect(w).toEqual(record);
    expect(w.base.whole).toBe(w.plain.drawing);
  });
  it("refuses what is not one, and no key of it reaches the prototype", () => {
    expect(() => fromPacked({ v: 2 } as never)).toThrow();
    const w = fromPacked({ v: 1, shared: [], root: JSON.parse('{"__proto__": {"bad": 1}, "a": 1}') }) as Record<string, unknown>;
    expect(w.bad).toBeUndefined();
    expect(w.a).toBe(1);
  });
});
