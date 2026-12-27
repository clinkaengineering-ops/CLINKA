// The architect's columns drawn as outlines on a layer whose name does not say so (columnOutlines.ts).
import { describe, expect, it } from "vitest";
import { findArchColumns } from "./archColumns";
import { outlineColumnLayers } from "./columnOutlines";
import type { Arc, DrawingText, ParsedDrawing, Segment } from "./types";

const seg = (x0: number, y0: number, x1: number, y1: number, layer: string): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer });
const rect = (x: number, y: number, w: number, h: number, layer: string) => [
  seg(x - w / 2, y - h / 2, x + w / 2, y - h / 2, layer), seg(x + w / 2, y - h / 2, x + w / 2, y + h / 2, layer), seg(x + w / 2, y + h / 2, x - w / 2, y + h / 2, layer), seg(x - w / 2, y + h / 2, x - w / 2, y - h / 2, layer),
];
/** a wall's two faces */
const wallH = (y: number, x0: number, x1: number) => [seg(x0, y - 125, x1, y - 125, "A"), seg(x0, y + 125, x1, y + 125, "A")];
const wallV = (x: number, y0: number, y1: number) => [seg(x - 125, y0, x - 125, y1, "A"), seg(x + 125, y0, x + 125, y1, "A")];
const XS = [0, 4000, 8000, 12000], YS = [0, 4500, 9000], places = XS.flatMap((x) => YS.map((y) => ({ x, y })));
/** three walls each way, 12 × 9 m, meeting where the columns stand */
const walls = [...YS.flatMap((y) => wallH(y, 125, 11875)), ...XS.flatMap((x) => wallV(x, 125, 8875))];
const drawing = (segments: Segment[], arcs: Arc[] = [], texts: DrawingText[] = []): ParsedDrawing => ({
  segments: [...walls, ...segments], arcs, texts, layers: [...new Set(["A", ...segments.map((s) => s.layer), ...arcs.map((a) => a.layer)])], unitScale: 1, unitSource: "header", bounds: { min: { x: -2000, y: -2000 }, max: { x: 14000, y: 11000 } },
});
const columns = (layer: string) => places.flatMap((p) => rect(p.x, p.y, 250, 600, layer));
const sorted = (d: ParsedDrawing) => findArchColumns(d).map((c) => [c.at.x, c.at.y, c.w, c.h].map(Math.round)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const READ = places.map((p) => [p.x, p.y, 250, 600]);

describe("columns on a layer whose name does not say so", () => {
  it("P-161: are read as they are on a layer named for them", () => {
    expect(sorted(drawing(columns("COL")))).toEqual(READ);
    for (const layer of ["COLUM", "COOL", "7"]) expect(sorted(drawing(columns(layer)))).toEqual(READ);
  });
  it("are read with their hatching, and with other lines on the layer", () => {
    const hatch = places.flatMap((p) => [seg(p.x - 125, p.y - 300, p.x + 125, p.y - 50, "7"), seg(p.x - 125, p.y - 50, p.x + 125, p.y + 200, "7")]);
    expect(sorted(drawing([...columns("7"), ...hatch]))).toEqual(READ);
    // (a loose shape there is no column)
    expect(sorted(drawing([...columns("7"), ...rect(2000, 2000, 1500, 1500, "7"), seg(1000, 6000, 3000, 6000, "7"), seg(3000, 6000, 3000, 7000, "7"), seg(3000, 7000, 1500, 6500, "7")]))).toEqual(READ);
  });
  it("are not looked for where a layer is named for them", () => {
    expect(sorted(drawing([...columns("COL"), ...places.flatMap((p) => rect(p.x + 1000, p.y, 250, 600, "7"))]))).toEqual(READ);
  });
  it("are not seats, tags, axes' names, little tables or windows", () => {
    const seats = XS.slice(0, 3).flatMap((x) => [1500, 3000, 6000, 7500].flatMap((y) => rect(x + 2000, y, 450, 450, "7")));
    expect(outlineColumnLayers(drawing(seats))).toEqual([]);
    const boxes = places.flatMap((p) => rect(p.x, p.y, 500, 500, "7"));
    expect(outlineColumnLayers(drawing(boxes))).toHaveLength(1);
    expect(outlineColumnLayers(drawing(boxes, [], places.map((p) => ({ at: { x: p.x - 80, y: p.y - 80 }, text: "12", height: 200, layer: "7" }))))).toEqual([]);
    expect(outlineColumnLayers(drawing(boxes, places.map((p) => ({ c: p, r: 250, start: 0, end: 360, layer: "8" }))))).toEqual([]);
    expect(outlineColumnLayers(drawing([...boxes, ...places.flatMap((p) => [seg(p.x - 250, p.y, p.x + 250, p.y, "7"), seg(p.x, p.y - 250, p.x, p.y + 250, "7")])]))).toEqual([]);
    expect(outlineColumnLayers(drawing(places.flatMap((p) => rect(p.x, p.y, 1500, 250, "7"))))).toEqual([]);
  });
  it("are the building's, not the posts of the fence round it", () => {
    const line = [-6000, -2000, 2000, 6000, 10000, 14000, 18000], posts = [...line.flatMap((x) => [{ x, y: -6000 }, { x, y: 15000 }]), ...[-2000, 2000, 6000, 10000].flatMap((y) => [{ x: -6000, y }, { x: 18000, y }])];
    const fence = [...wallH(-6000, -6000, 18000), ...wallH(15000, -6000, 18000), ...wallV(-6000, -6000, 15000), ...wallV(18000, -6000, 15000)];
    expect(outlineColumnLayers(drawing([...fence, ...columns("7"), ...posts.flatMap((p) => rect(p.x, p.y, 250, 400, "9"))])).map((l) => l.layer)).toEqual(["7"]);
  });
});
