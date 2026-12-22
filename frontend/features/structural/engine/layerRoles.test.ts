import { describe, expect, it } from "vitest";
import { applyLayerRoles, guessLayerRoles, roleFromName } from "./layerRoles";
import { rebarMarks, STRUCTURAL_MARKS } from "./rebarMarks";
import { detectWalls } from "./walls";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { ParsedDrawing, Segment } from "./types";

const villa = parseDxf(sampleVillaDxf());
const seg = (x1: number, y1: number, x2: number, y2: number, layer: string): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer });
/** the villa as an architect who names layers by numbers would have drawn it, with furniture drawn in double lines */
function numbered(): { d: ParsedDrawing; wallLayer: string } {
  const wallLayer = guessLayerRoles(villa).find((l) => l.role === "wall")!.name;
  const sofa: Segment[] = [];
  for (let k = 0; k < 12; k++) {
    const x = 2000 + k * 700;
    sofa.push(seg(x, 2000, x, 3600, "9"), seg(x + 200, 2000, x + 200, 3600, "9"));
  }
  return { wallLayer, d: { ...villa, segments: [...villa.segments.map((s) => (s.layer === wallLayer ? { ...s, layer: "7" } : s)), ...sofa] } };
}

describe("what each layer holds", () => {
  it("takes the role from a name that states it, in Arabic or English, and nothing from a name that does not", () => {
    expect(roleFromName("A-WALL")).toBe("wall");
    expect(roleFromName("حوائط")).toBe("wall");
    expect(roleFromName("S-COL")).toBe("column");
    expect(roleFromName("أعمدة")).toBe("column");
    expect(roleFromName("AXIS")).toBe("axis");
    expect(roleFromName("محاور")).toBe("axis");
    expect(roleFromName("A-DIMS")).toBe("annotation");
    expect(roleFromName("FURNITURE")).toBe("furniture");
    expect(roleFromName("HATCH")).toBe("hatch");
    expect(roleFromName("DOORS")).toBe("opening");
    for (const n of ["0", "2", "A", "Layer1", "7"]) expect(roleFromName(n)).toBeNull();
  });

  it("guesses a layer named by a number from what is drawn on it, and says it is a guess", () => {
    const { d } = numbered();
    const walls = guessLayerRoles(d).find((l) => l.name === "7")!;
    expect(walls.role).toBe("wall");
    expect(walls.by).toBe("content");
    // long lone lines across the drawing: axes; a dense pattern: a hatch; texts: annotation
    const w = d.bounds.max.x - d.bounds.min.x;
    const axes = Array.from({ length: 8 }, (_, k) => seg(d.bounds.min.x - 2000, k * 3000, d.bounds.max.x + 2000, k * 3000, "3"));
    const hatch = Array.from({ length: 80 }, (_, k) => seg(k * 150, 0, k * 150 + 3000, 3000, "4"));
    const more: ParsedDrawing = { ...d, segments: [...d.segments, ...axes, ...hatch], texts: [...d.texts, ...Array.from({ length: 6 }, (_, k) => ({ at: { x: k, y: 0 }, text: "3.20", height: 200, layer: "5" }))] };
    const by = new Map(guessLayerRoles(more).map((l) => [l.name, l]));
    expect(w).toBeGreaterThan(0);
    expect(by.get("3")!.role).toBe("axis");
    expect(by.get("4")!.role).toBe("hatch");
    expect(by.get("5")!.role).toBe("annotation");
    expect(by.get("3")!.by).toBe("content");
  });

  it("reads the walls the engineer's layers say, and leaves a layer alone when no role is set", () => {
    const { d } = numbered();
    const asDrawn = detectWalls(d).length, right = detectWalls(villa).length;
    // furniture in double lines on a numbered layer reads as walls
    expect(asDrawn).toBeGreaterThan(right);
    const fixed = applyLayerRoles(d, { "7": "wall", "9": "furniture" });
    expect(detectWalls(fixed).length).toBe(right);
    expect(fixed.wallLayersSet).toBe(true);
    // leaving the furniture out alone is enough too
    expect(detectWalls(applyLayerRoles(d, { "9": "ignore" })).length).toBe(right);
    // nothing set, or "not set": the same drawing
    expect(applyLayerRoles(d, {})).toBe(d);
    expect(applyLayerRoles(d, { "9": "other" })).toBe(d);
    // the drawing given is not changed
    expect(d.segments.some((s) => s.layer === "7")).toBe(true);
  });
});

describe("reinforcement marks say a sheet is structural", () => {
  const sheet = (texts: string[]): ParsedDrawing => ({ ...villa, texts: texts.map((text, k) => ({ at: { x: k, y: 0 }, text, height: 200, layer: "T" })) });
  it("counts bar marks in the ways offices write them", () => {
    expect(rebarMarks(sheet(["5Φ16", "7 %%c12/m'", "5T12", "Φ8@200", "6Y16", "4Ø12", "3 # 5"]))).toBe(7);
  });
  it("finds none on an architect's plan", () => {
    expect(rebarMarks(sheet(["GROUND FLOOR PLAN", "1:100", "3.20", "4.50 x 3.80", "W1", "D2", "غرفة نوم", "T", "+3.50"]))).toBe(0);
    expect(rebarMarks(villa)).toBeLessThan(STRUCTURAL_MARKS);
  });
});
