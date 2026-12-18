import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { validateDesign } from "./validation";

const d = parseDxf(sampleVillaDxf());
const layout = proposeLayout(detectWalls(d), detectDoors(d), TEST_INPUTS);

describe("independent validation", () => {
  it.each(["solid", "hourdi", "flat"] as const)("%s: the floor load reaches the columns (85–125 %%)", (system) => {
    const r = designStructure(layout, { ...TEST_INPUTS, system });
    const lb = r.validation!.items.find((i) => i.id === "load-balance")!;
    expect(lb.status).toBe("pass");
  });

  it("column loads add up to the floor load even when some columns are removed", () => {
    // drop a third of the columns: the old tributary rule lost their load
    const keep = layout.columns.filter((_, i) => i % 3 !== 1);
    const sparse = { ...layout, columns: keep };
    const r = designStructure(sparse, TEST_INPUTS);
    const lb = r.validation!.items.find((i) => i.id === "load-balance")!;
    expect(lb.status, lb.detail).not.toBe("fail");
  });

  it("catches a result that does not add up", () => {
    const r = designStructure(layout, TEST_INPUTS);
    // pretend the columns were designed for half the load
    const broken = { ...r, columns: r.columns.map((c) => ({ ...c, pu: c.pu / 2 })) };
    const v = validateDesign(layout, broken, TEST_INPUTS);
    expect(v.items.find((i) => i.id === "load-balance")!.status).toBe("fail");
  });

  it("catches beams whose bars cannot carry the moment", () => {
    const r = designStructure(layout, TEST_INPUTS);
    const broken = { ...r, beams: r.beams.map((b, i) => (i === 0 ? { ...b, mPos: b.mPos * 3 } : b)) };
    expect(validateDesign(layout, broken, TEST_INPUTS).items.find((i) => i.id === "beams-capacity")!.status).toBe("fail");
  });

  it("catches columns over 4 % steel", () => {
    const r = designStructure(layout, TEST_INPUTS);
    const c0 = r.columns[0];
    const broken = { ...r, columns: [{ ...c0, bars: { ...c0.bars, area: 0.05 * c0.b * c0.t } }, ...r.columns.slice(1)] };
    expect(validateDesign(layout, broken, TEST_INPUTS).items.find((i) => i.id === "columns-capacity")!.status).toBe("fail");
  });
});
