// The steel of slabs, stairs, tie beams, footings and pile caps, held to figures worked out here from statics and not by
// the engine (audit of January 2027, VR-01: half of a footing's steel could vanish and every test still passed).
// Demand: the moment from the loads, by hand. Capacity: the bars written on the sheet ("8Φ12/m"), by the equilibrium of
// the cracked section. Each part also has a case where the bending governs, so that losing steel cannot pass unseen.
import { describe, expect, it } from "vitest";
import { designSlab, designStructure } from "./design";
import { designFootings, load } from "./footings";
import { designPiles } from "./piles";
import { designStair } from "./stairs";
import { designTieBeams } from "./tieBeams";
import { parseDxf } from "./dxfParser";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { BarSet } from "./types";
import { detectDoors, detectWalls } from "./walls";

/** mm² of the bars as the sheet writes them: "8Φ12/m", "3Φ16" */
function written(bars: BarSet): number {
  const m = /(\d+)Φ(\d+)/.exec(bars.label);
  if (!m) throw new Error(`no bars in "${bars.label}"`);
  return (Number(m[1]) * Math.PI * Number(m[2]) ** 2) / 4;
}
/** kN·m a section resists: the steel's pull against a block of concrete at 0.67 fcu/1.5, steel at fy/1.15 */
function resists(as: number, b: number, d: number, fcu: number, fy: number): number {
  const T = (as * fy) / 1.15, a = T / (((0.67 * fcu) / 1.5) * b);
  return (T * (d - a / 2)) / 1e6;
}

const inputs = { ...TEST_INPUTS, buildingType: "residential" as const, floors: 6 };
const { fcu, fy } = inputs;
const drawing = parseDxf(sampleVillaDxf());
const layout = proposeLayout(detectWalls(drawing), detectDoors(drawing), inputs);
const design = designStructure(layout, inputs);
const columnOf = new Map(design.columns.map((c) => [c.id, c]));

/** every part is strong enough, and at least one would not be with half its bars */
function strongEnough(parts: { name: string; need: number; has: (share: number) => number }[]) {
  expect(parts.length).toBeGreaterThan(0);
  for (const p of parts) expect(p.has(1), `${p.name}: needs ${p.need.toFixed(1)} kN·m`).toBeGreaterThanOrEqual(p.need * 0.995);
  expect(parts.some((p) => p.has(0.5) < p.need), "no case here where the bending governs").toBe(true);
}

describe("steel against a hand calculation", () => {
  const loads = { ...inputs, liveLoad: 5, floorCover: 1.5 };
  const panel = (lx: number, ly: number) => ({ id: "S", min: { x: 0, y: 0 }, max: { x: lx, y: ly }, cont: { left: false, right: false, top: false, bottom: false } }) as unknown as Parameters<typeof designSlab>[0];
  const t = 140, wu = 1.4 * (0.14 * 25 + 1.5) + 1.6 * 5; // 15 kN/m²

  it("a one-way slab: wL²/8", () => {
    const s = designSlab(panel(3500, 9000), t, loads), d = t - loads.cover - 6;
    expect(s.wu).toBeCloseTo(wu, 1);
    strongEnough([{ name: "slab", need: (wu * 3.5 ** 2) / 8, has: (k) => resists(k * written(s.bottomShort), 1000, d, fcu, fy) }]);
  });

  it("a square slab on four simple edges: 0.0365 wL² both ways (Marcus)", () => {
    const s = designSlab(panel(5000, 5000), t, loads), d = t - loads.cover - 6, need = 0.0365 * wu * 25;
    strongEnough([s.bottomShort, s.bottomLong].map((bars, i) => ({ name: `way ${i + 1}`, need, has: (k) => resists(k * written(bars), 1000, d - 10 * i, fcu, fy) })));
  });

  it("a stair waist: wL²/8 over the flight and its landing", () => {
    const flight = { dir: "X", treads: 10, going: 300, width: 1500, min: { x: 0, y: 0 }, max: { x: 3000, y: 1500 } };
    const stair = { id: "ST", flights: [flight, { ...flight, min: { x: 0, y: 1600 }, max: { x: 3000, y: 3100 } }], min: { x: 0, y: 0 }, max: { x: 3000, y: 3100 } } as unknown as Parameters<typeof designStair>[0];
    const s = designStair(stair, { ...loads, floorHeight: 3300 }), L = 3 + 1.5;
    const slope = Math.hypot(s.riser, 300) / 300;
    const w = 1.4 * ((s.t / 1000) * 25 * slope + (s.riser / 2000) * 25 + 1.5) + 1.6 * 5;
    strongEnough([{ name: "waist", need: (w * L * L) / 8, has: (k) => resists(k * written(s.main), 1000, s.t - loads.cover - 6, fcu, fy) }]);
  });

  it("tie beams: wL²/10 together with a tenth of the larger column load in tension", () => {
    const ends = (b: (typeof layout.beams)[number]) => layout.columns.filter((c) => (b.axis === "X" ? c.yi === b.line && (c.xi === b.from || c.xi === b.to) : c.xi === b.line && (c.yi === b.from || c.yi === b.to)));
    strongEnough(designTieBeams(layout, design, inputs).flatMap((tb) => {
      const beam = layout.beams.find((b) => b.id === tb.id)!;
      const pull = 0.1 * Math.max(...ends(beam).map((c) => columnOf.get(c.id)!.pu));
      const own = 1.4 * 25 * (tb.b / 1000) * (tb.h / 1000);
      expect(tb.wu, `${tb.id} carries less than its own weight`).toBeGreaterThanOrEqual(own - 0.1);
      const need = (tb.wu * (tb.length / 1000) ** 2) / 10, forTie = (pull * 1000) / (fy / 1.15) / 2;
      return [tb.top, tb.bottom].map((bars) => ({ name: tb.id, need, has: (k: number) => resists(Math.max(0, k * written(bars) - forTie), tb.b, tb.h - 50, fcu, fy) }));
    }));
  });

  it("isolated footings: the soil pushing up on the part beyond the column, both ways", () => {
    const parts = [1, 2, 4, 6, 8].flatMap((floors) => {
      const own = { ...inputs, floors }, whole = designStructure(layout, own), of = new Map(whole.columns.map((c) => [c.id, c]));
      return [100, 150, 250].flatMap((soilBearing) => designFootings(layout, whole, { ...own, soilBearing }, () => "X", { keepIsolated: true }).footings
        .filter((f) => of.has(f.id) && f.type.startsWith("F")) // one column each
        .flatMap((f) => {
          // a footing carries the column's load without the 10 % its own design adds for eccentricity
          const c = of.get(f.id)!, q = load(c) / ((f.L / 1000) * (f.B / 1000)), name = `${floors} floors, ${soilBearing} kN/m², ${f.id} ${f.type} ${f.L}x${f.B}x${f.h}`;
          const m = (side: number, column: number) => (q * ((side - column) / 2000) ** 2) / 2;
          return [
            { name: `${name} long`, need: m(f.L, c.t), has: (k: number) => resists(k * written(f.meshL), 1000, f.h - 70, fcu, fy) },
            { name: `${name} short`, need: m(f.B, c.b), has: (k: number) => resists(k * written(f.meshB), 1000, f.h - 85, fcu, fy) },
          ];
        }));
    });
    strongEnough(parts);
  }, 60_000); // fifteen buildings designed
  it("pile caps: the piles beyond the column's face, each with its arm", () => {
    const caps = designPiles(layout, design, inputs, { diameter: 500, capacity: 600 }, () => "X").caps.filter((c) => !c.top && columnOf.has(c.id) && c.piles.length > 1);
    strongEnough(caps.flatMap((c) => {
      const col = columnOf.get(c.id)!;
      const m = (way: "dx" | "dy", half: number) => Math.max(...[1, -1].map((s) => c.piles.reduce((sum, p) => sum + Math.max(0, s * p[way] - half) * c.pileUlt, 0))) / 1000;
      return [
        { name: `${c.id} X`, need: m("dx", col.t / 2), has: (k: number) => resists((k * written(c.bottomX) * c.B) / 1000, c.B, c.h - 100, fcu, fy) },
        { name: `${c.id} Y`, need: m("dy", col.b / 2), has: (k: number) => resists((k * written(c.bottomY) * c.L) / 1000, c.L, c.h - 100, fcu, fy) },
      ];
    }));
  });
});
