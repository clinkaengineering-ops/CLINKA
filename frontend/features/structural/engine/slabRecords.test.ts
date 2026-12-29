// P-290: every slab panel is in the calculation records — a rectangular panel, a ribbed one and a flat one, not only
// the panels that are not rectangles. One record stands for the panels of a floor that were given the same bars.
import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { builtFloors } from "./floorSet";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs } from "./types";
import { detectDoors, detectWalls } from "./walls";

const build = (system: DesignInputs["system"]) => {
  const d = parseDxf(sampleVillaDxf()), inputs = { ...TEST_INPUTS, buildingType: "residential", floors: 4, system } as DesignInputs;
  const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs), design = designStructure(layout, inputs);
  return { inputs, design };
};
const slabRecords = (b: ReturnType<typeof build>) => b.design.records!.filter((r) => /^(slab|ribbed slab|flat slab) /.test(r.subject.en));
/** panels a record stands for: "S3 and 4 like it" → 5 */
const stands = (en: string) => 1 + Number(/ and (\d+) like it/.exec(en)?.[1] ?? 0);

describe("P-290: the slabs in the calculation records", () => {
  for (const system of ["solid", "hourdi", "flat"] as const)
    it(`${system}: every panel of every floor is recorded, once`, () => {
      const b = build(system), recs = slabRecords(b);
      const floors = builtFloors(b.design, b.inputs).filter((f, i, all) => all.findIndex((g) => g.beams === f.beams && g.slabs === f.slabs) === i);
      expect(floors.length).toBeGreaterThan(0);
      for (const f of floors) {
        const here = recs.filter((r) => r.subject.en.endsWith(`— ${f.title.en}`));
        expect(here.reduce((s, r) => s + stands(r.subject.en), 0), f.title.en).toBe(f.slabs.length);
        // each record carries its panel's own thickness, load and bars
        for (const r of here) {
          const id = /^(?:slab|ribbed slab|flat slab) (\S+)/.exec(r.subject.en)![1], s = f.slabs.find((q) => q.id === id)!;
          expect(s, id).toBeDefined();
          expect(r.inputs.t).toBe(s.thickness);
          expect(r.inputs["short span mm"]).toBe(s.la);
          if (s.plate) continue; // (a panel that is not a rectangle keeps its own, fuller record)
          const out = Object.values(r.output).map(String);
          if (s.kind === "ribbed" && s.rib) { expect(r.subject.en.startsWith("ribbed slab")).toBe(true); expect(out).toContain(s.rib.bars); expect(r.inputs["rib spacing mm"]).toBe(s.rib.spacing); }
          else if (s.kind === "flat" && s.strips) { expect(r.subject.en.startsWith("flat slab")).toBe(true); expect(out).toContain(s.strips.csTop.label); expect(out).toContain(s.strips.msBot.label); }
          else { expect(out).toContain(s.bottomShort.label); expect(out).toContain(s.top.label); }
          // a panel that stands has no failing check; one that does not, fails
          expect(!!r.check && !r.check.ok).toBe(!s.ok);
        }
      }
    });

  it("a ribbed floor's records are of ribs, a solid floor's of bars both ways", () => {
    expect(slabRecords(build("hourdi")).some((r) => r.subject.en.startsWith("ribbed slab") && "rib bars" in r.output)).toBe(true);
    expect(slabRecords(build("solid")).every((r) => !r.subject.en.startsWith("ribbed slab"))).toBe(true);
    expect(slabRecords(build("flat")).some((r) => "column strip top" in r.output)).toBe(true);
  });
});
