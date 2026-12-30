// The CAD file's dimensions (P-297): DIMENSION entities that measure the model, not lines and typed figures.
import { beforeAll, describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSheet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { drawingSetDxf, sheetSvg } from "./sheetRender";
import { TEST_INPUTS } from "./testInputs";
import { detectDoors, detectWalls } from "./walls";

type Pairs = [number, string][];
/** the file's records: each from its group 0 to the next */
const records = (dxf: string): Pairs[] => {
  const l = dxf.split("\n"), out: Pairs[] = [];
  for (let i = 0; i + 1 < l.length; i += 2) {
    if (Number(l[i]) === 0) out.push([]);
    out[out.length - 1].push([Number(l[i]), l[i + 1]]);
  }
  return out;
};
const get = (r: Pairs, code: number) => r.find(([c]) => c === code)?.[1];

let sheets: DrawingSheet[], rec: Pairs[];
beforeAll(() => {
  const d = parseDxf(sampleVillaDxf()), inputs = { ...TEST_INPUTS, buildingType: "villa", floors: 3 } as typeof TEST_INPUTS;
  const w = detectWalls(d), l = proposeLayout(w, detectDoors(d), inputs), r = designStructure(l, inputs);
  sheets = buildDrawingSet(l, r, w, inputs, { project: "t", date: "-" }).sheets;
  rec = records(drawingSetDxf(sheets, { lang: "en" }));
});

describe("dimensions in the CAD file", () => {
  it("P-297: every distance between axes is a DIMENSION in the CAD file, and measures the figure it shows", () => {
    const dims = rec.filter((r) => r[0][1] === "DIMENSION");
    expect(dims.length).toBe(sheets.reduce((s, q) => s + (q.dims?.length ?? 0), 0));
    expect(sheets.find((s) => s.no === "S-01")!.dims!.length).toBeGreaterThanOrEqual(10);
    // the figure of each block, by the block's name
    const shown = new Map<string, string>();
    let block = "";
    for (const r of rec) {
      if (r[0][1] === "BLOCK") block = get(r, 2)!;
      else if (r[0][1] === "ENDBLK") block = "";
      else if (block && r[0][1] === "TEXT") shown.set(block, get(r, 1)!);
    }
    for (const d of dims) {
      expect(get(d, 1), "a typed figure would not follow the model").toBeUndefined();
      const [from, to] = get(d, 50) === "90" ? [23, 24] : [13, 14];
      const measured = Math.abs(Number(get(d, to)) - Number(get(d, from))) / 1000;
      expect(Math.abs(measured - Number(shown.get(get(d, 2)!)))).toBeLessThanOrEqual(0.0051);
    }
  });

  it("a dimension is not in the file a second time as loose lines and a figure", () => {
    const at = rec.findIndex((r) => r[0][1] === "SECTION" && get(r, 2) === "ENTITIES");
    const loose = rec.slice(at).filter((r) => r[0][1] === "TEXT" && get(r, 8) === "DIM").length;
    const other = sheets.reduce((s, q) => s + q.items.filter((i) => i.k === "text" && i.layer === "DIM" && !i.paper).length, 0);
    expect(loose).toBe(other);
  });

  it("each scale's style is whole (AutoCAD refuses the file if a variable is missing) and reads metres", () => {
    const styles = rec.filter((r) => r[0][1] === "DIMSTYLE");
    const used = new Set(rec.filter((r) => r[0][1] === "DIMENSION").map((d) => get(d, 3)));
    expect(new Set(styles.map((r) => get(r, 2)))).toEqual(used);
    const all = [3, 4, 5, 6, 7, 40, 41, 42, 43, 44, 45, 46, 47, 48, 71, 72, 73, 74, 75, 76, 77, 78, 140, 141, 142, 143, 144, 145, 146, 147, 170, 171, 172, 173, 174, 175, 176, 177, 178];
    for (const r of styles) {
      for (const c of all) expect(get(r, c), `variable ${c}`).toBeDefined();
      expect(get(r, 144)).toBe("0.001");
    }
  });

  it("the paper keeps its dimensions", () => {
    const s = sheets.find((q) => q.no === "S-01")!, svg = sheetSvg(s, "en");
    for (const d of s.dims!) expect(svg).toContain(d.s);
  });
});