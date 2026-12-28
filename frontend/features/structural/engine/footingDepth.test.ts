import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { designFootings } from "./footings";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult, Segment, Wall } from "./types";

describe("P-220: a footing the earthquake leans is made longer, not two metres deep", () => {
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  // two corners, 20 m apart: their footings stay by themselves
  const at = [0, 7000, 14000], walls = [...at.map((y) => wall(0, y, 14000, y)), ...at.map((x) => wall(x, 0, x, 14000))], edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
  const inputs = { ...TEST_INPUTS, system: "solid", floors: 2, soilBearing: 150 } as DesignInputs, whole = proposeLayout(walls, [], inputs, { edges }), all = designStructure(whole, inputs);
  const corner = (p: { x: number; y: number }) => p.x === p.y && (p.x === 0 || p.x === 14000);
  const layout = { ...whole, columns: whole.columns.filter((c) => corner(c.at)) }, d = { ...all, columns: all.columns.filter((c) => layout.columns.some((k) => k.id === c.id)) };
  it("a corner column of 400 × 1000 with 40 to 440 kN·m at its foot (from 300 on it was 2.05 m deep)", () => {
    expect(d.columns.length).toBe(2);
    const deep: string[] = [], said: string[] = [];
    for (let m = 40; m <= 440; m += 20) {
      const leaned: DesignResult = { ...d, columns: d.columns.map((c) => ({ ...c, b: 400, t: 1000 })), lateral: { ...d.lateral!, columnMoments: d.columns.map((c) => ({ id: c.id, strong: m, weak: m / 4 })) } };
      const { footings, warnings } = designFootings(layout, leaned, inputs, () => "X", { keepIsolated: true });
      for (const f of footings) if (f.h > 1500) deep.push(`${f.id} ${m} kN·m ${f.L}x${f.B}x${f.h}`);
      const bad = footings.filter((f) => f.quake && !f.quake.ok).length;
      if (bad > 0 !== warnings.some((w) => w.startsWith("footings-quake-failed"))) said.push(`${m}: ${bad}`);
    }
    expect(deep.slice(0, 6)).toEqual([]);
    // and the warning is about the footings that are built, not about those that went into a joined one
    expect(said).toEqual([]);
  });
});
