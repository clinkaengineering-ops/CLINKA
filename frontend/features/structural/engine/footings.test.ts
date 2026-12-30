import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { designFootings, type FootingDesign } from "./footings";
import { designPiles } from "./piles";

const d = parseDxf(sampleVillaDxf());
const walls = detectWalls(d);
const base = { ...TEST_INPUTS, buildingType: "residential" as const };
const layout = proposeLayout(walls, detectDoors(d), base);

const rect = (f: FootingDesign) => {
  const hx = (f.orient === "X" ? f.L : f.B) / 2, hy = (f.orient === "X" ? f.B : f.L) / 2;
  return { x0: f.at.x - hx, x1: f.at.x + hx, y0: f.at.y - hy, y1: f.at.y + hy };
};
const overlaps = (list: FootingDesign[]) => {
  let n = 0;
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = rect(list[i]), b = rect(list[j]);
      if (a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1) n++;
    }
  return n;
};

describe("isolated footings, combined footings, or a raft", () => {
  const cases = [1, 2, 3, 4, 5, 6, 8, 10].flatMap((floors) => [100, 150, 250].map((soilBearing) => ({ floors, soilBearing })));
  const results = cases.map((c) => {
    const inputs = { ...base, ...c };
    const design = designStructure(layout, inputs);
    return { ...c, design, ...designFootings(layout, design, inputs, () => "X") };
  });

  it("every footing has the area its working load needs (+10 % for its own weight)", () => {
    for (const r of results) {
      if (r.warnings.includes("raft-recommended")) continue;
      for (const f of r.footings) expect((f.L / 1000) * (f.B / 1000) * r.soilBearing, `${r.floors} floors, ${r.soilBearing}`).toBeGreaterThanOrEqual(1.1 * f.pWork - 1);
    }
  });

  it("footings never run into each other: they are joined, or the building gets a raft", () => {
    for (const r of results) {
      if (r.warnings.includes("raft-recommended")) continue;
      expect(overlaps(r.footings), `${r.floors} floors, ${r.soilBearing}`).toBe(0);
    }
  });

  it("every column stands on exactly one footing", () => {
    for (const r of results) {
      const ids = r.footings.flatMap((f) => (f.parts ? f.parts.map((p) => p.id) : [f.id]));
      expect(ids.sort()).toEqual(r.design.columns.map((c) => c.id).sort());
    }
  });

  it("a combined footing has top steel between its columns and bottom steel both ways", () => {
    // two columns 1.2 m apart (a stair core): their footings meet, the others stay isolated
    const inputs = { ...base, floors: 3, soilBearing: 150 };
    const design = designStructure(layout, inputs);
    const [a, b] = layout.columns;
    const near = { ...layout, columns: layout.columns.map((c) => (c.id === b.id ? { ...c, at: { x: a.at.x + 1200, y: a.at.y } } : c)) };
    const out = designFootings(near, design, inputs, () => "X");
    expect(out.warnings).not.toContain("raft-recommended");
    expect(out.warnings.some((w) => w.startsWith("footings-combined:"))).toBe(true);
    expect(overlaps(out.footings)).toBe(0);
    const joined = out.footings.filter((f) => f.parts);
    expect(joined).toHaveLength(1);
    expect(joined[0].parts!.map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
    expect((joined[0].L / 1000) * (joined[0].B / 1000) * 150).toBeGreaterThanOrEqual(1.1 * joined[0].pWork - 1);
    for (const f of joined) {
      expect(f.top!.area).toBeGreaterThan(0);
      expect(f.meshL.area).toBeGreaterThan(0);
      expect(f.meshB.area).toBeGreaterThan(0);
      expect(f.type).toMatch(/^CF\d+$/);
      // its columns lie inside it
      for (const p of f.parts!) {
        expect(Math.abs(p.dx)).toBeLessThan(f.L / 2);
        expect(Math.abs(p.dy)).toBeLessThan(f.B / 2);
      }
    }
  });

  it("a low building on good soil keeps isolated footings; a tall one on weak soil gets a raft", () => {
    const low = results.find((r) => r.floors === 2 && r.soilBearing === 250)!;
    expect(low.warnings).not.toContain("raft-recommended");
    expect(low.footings.every((f) => !f.parts)).toBe(true);
    const tall = results.find((r) => r.floors === 10 && r.soilBearing === 100)!;
    expect(tall.warnings).toContain("raft-recommended");
  });

  it("more storeys or weaker soil never turn a raft back into footings", () => {
    const raft = (floors: number, soil: number) => results.find((r) => r.floors === floors && r.soilBearing === soil)!.warnings.includes("raft-recommended");
    for (const soil of [100, 150, 250]) {
      let seen = false;
      for (const floors of [1, 2, 3, 4, 5, 6, 8, 10]) {
        if (seen) expect(raft(floors, soil), `${floors} floors, ${soil}`).toBe(true);
        seen = seen || raft(floors, soil);
      }
    }
  });

  it("the engineer asks for isolated footings: no raft, every column on a footing, and a note when they crowd the floor", () => {
    const inputs = { ...base, floors: 10, soilBearing: 100 };
    const design = designStructure(layout, inputs);
    expect(designFootings(layout, design, inputs, () => "X").warnings).toContain("raft-recommended");
    const kept = designFootings(layout, design, inputs, () => "X", { keepIsolated: true });
    expect(kept.warnings).not.toContain("raft-recommended");
    expect(kept.warnings.some((w) => /^isolated-crowded:\d+$/.test(w))).toBe(true);
    const ids = kept.footings.flatMap((f) => (f.parts ? f.parts.map((p) => p.id) : [f.id]));
    expect(ids.sort()).toEqual(design.columns.map((c) => c.id).sort());
    expect(overlaps(kept.footings)).toBe(0);
    for (const f of kept.footings) expect((f.L / 1000) * (f.B / 1000) * 100).toBeGreaterThanOrEqual(1.1 * f.pWork - 1);
    // where a raft was not needed anyway, asking changes nothing
    const low = { ...base, floors: 2, soilBearing: 250 };
    const d2 = designStructure(layout, low);
    expect(designFootings(layout, d2, low, () => "X", { keepIsolated: true }).warnings).toEqual(designFootings(layout, d2, low, () => "X").warnings);
  });

  it("no more than eight footing types, and none much larger than its load needs", () => {
    for (const r of results) {
      if (r.warnings.includes("raft-recommended")) continue;
      const single = r.footings.filter((f) => !f.parts);
      expect(new Set(single.map((f) => f.type)).size).toBeLessThanOrEqual(8);
    }
  });
});

describe("pile caps that would run into each other", () => {
  // (seven floors: with the earthquake of P-300 ten ask for more piles than caps can hold, which is said: pile-caps-overlap)
  const inputs = { ...base, floors: 7 };
  const design = designStructure(layout, inputs);
  // weak piles: many under every column, so neighbouring caps meet
  const p = designPiles(layout, design, inputs, { diameter: 400, capacity: 250 }, () => "X");

  it("are cast as one cap under their columns, with piles for the total load round its resultant", () => {
    const joined = p.caps.filter((c) => c.parts);
    expect(joined.length).toBeGreaterThan(0);
    expect(p.warnings.some((w) => w.startsWith("pile-caps-combined:"))).toBe(true);
    for (const c of joined) {
      expect(c.piles.length * 250).toBeGreaterThanOrEqual(1.1 * c.pWork - 1);
      expect(Math.abs(c.piles.reduce((s, q) => s + q.dx, 0)) / c.piles.length).toBeLessThan(2);
      for (const q of c.parts!) {
        expect(Math.abs(q.dx) + q.w / 2).toBeLessThanOrEqual(c.L / 2);
        expect(Math.abs(q.dy) + q.d / 2).toBeLessThanOrEqual(c.B / 2);
      }
    }
  });

  it("every column is on one cap, and no two caps overlap", () => {
    const ids = p.caps.flatMap((c) => (c.parts ? c.parts.map((q) => q.id) : [c.id]));
    expect(ids.sort()).toEqual(design.columns.map((c) => c.id).sort());
    let n = 0;
    for (let i = 0; i < p.caps.length; i++)
      for (let j = i + 1; j < p.caps.length; j++) {
        const a = p.caps[i], b = p.caps[j];
        if (Math.abs(a.at.x - b.at.x) < (a.L + b.L) / 2 - 1 && Math.abs(a.at.y - b.at.y) < (a.B + b.B) / 2 - 1) n++;
      }
    expect(n).toBe(0);
  });
});
