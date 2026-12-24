import { describe, expect, it } from "vitest";
import { findArchColumns } from "./archColumns";
import { parseDxf } from "./dxfParser";
import { cropToSheet } from "./sheets";
import { rotateDrawing } from "./level";
import { sweepOf } from "./dxfShapes";
import type { Pt } from "./types";

// Small drawings with known answers. $INSUNITS 4: millimetres, so numbers come back as written.
const p = (...a: (string | number)[]) => a.join("\n");
const line = (x1: number, y1: number, x2: number, y2: number, layer = "0") => p(0, "LINE", 8, layer, 10, x1, 20, y1, 11, x2, 21, y2);
const read = (entities: string, blocks = "") => parseDxf(p(0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 4, 0, "ENDSEC",
  0, "SECTION", 2, "BLOCKS", ...(blocks ? [blocks] : []), 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES", line(-50000, -50000, 50000, -50000), entities, 0, "ENDSEC", 0, "EOF"));
const block = (name: string, body: string) => p(0, "BLOCK", 2, name, 10, 0, 20, 0, body, 0, "ENDBLK");
const near = (a: Pt, x: number, y: number) => { expect(a.x).toBeCloseTo(x, 3); expect(a.y).toBeCloseTo(y, 3); };
const on = (a: { c: Pt; r: number }, deg: number) => ({ x: a.c.x + a.r * Math.cos((deg * Math.PI) / 180), y: a.c.y + a.r * Math.sin((deg * Math.PI) / 180) });
const mid = (a: { c: Pt; r: number; start: number; end: number }) => on(a, a.start + sweepOf(a) / 2);

describe("DXF reader: positions", () => {
  const door = block("DOOR", p(0, "ARC", 8, "0", 10, 0, 20, 0, 40, 900, 50, 0, 51, 90));
  it("a mirrored block's arc is on its mirrored side", () => {
    const [a] = read(p(0, "INSERT", 2, "DOOR", 10, 5000, 20, 0, 41, -1, 42, 1), door).arcs;
    expect(sweepOf(a)).toBeCloseTo(90, 6);
    near(mid(a), 5000 - 900 * Math.SQRT1_2, 900 * Math.SQRT1_2);
  });
  it("mirrored and turned together, and nested in another mirrored block", () => {
    const [a] = read(p(0, "INSERT", 2, "DOOR", 10, 0, 20, 0, 41, -1, 42, 1, 50, 90), door).arcs;
    near(mid(a), -900 * Math.SQRT1_2, -900 * Math.SQRT1_2);
    const two = p(door, block("PAIR", p(0, "INSERT", 2, "DOOR", 10, 1000, 20, 0, 41, 1, 42, 1, 50, 90)));
    const [b] = read(p(0, "INSERT", 2, "PAIR", 10, 0, 20, 0, 41, -1, 42, 1), two).arcs;
    near(b.c, -1000, 0);
    near(mid(b), -1000 + 900 * Math.SQRT1_2, 900 * Math.SQRT1_2);
  });
  it("a plane seen from behind has its X reversed; a LINE is always in world coordinates", () => {
    const d = read(p(p(0, "CIRCLE", 8, "0", 10, -4000, 20, 100, 40, 200, 230, -1), p(0, "LINE", 8, "W", 10, 10, 20, 0, 11, 20, 21, 0, 230, -1)));
    near(d.arcs[0].c, 4000, 100);
    near(d.segments.find((s) => s.layer === "W")!.a, 10, 0);
  });
  it("rows and columns of one block reference", () => {
    const d = read(p(0, "INSERT", 2, "DOOR", 10, 100, 20, 0, 70, 3, 71, 2, 44, 2000, 45, 3000), door);
    expect(d.arcs.map((a) => `${Math.round(a.c.x)},${Math.round(a.c.y)}`)).toEqual(["100,0", "2100,0", "4100,0", "100,3000", "2100,3000", "4100,3000"]);
  });
});

describe("DXF reader: shapes it used to leave out", () => {
  it("a polyline's bulge is an arc; its straight sides stay lines", () => {
    const d = read(p(0, "LWPOLYLINE", 8, "S", 90, 3, 70, 0, 10, 0, 20, 0, 10, 2000, 20, 0, 42, 1, 10, 2000, 20, 2000));
    expect(d.segments.filter((s) => s.layer === "S")).toHaveLength(1);
    expect(d.arcs[0]).toMatchObject({ side: true });
    expect(d.arcs[0].r).toBeCloseTo(1000, 6);
    near(mid(d.arcs[0]), 3000, 1000);
  });
  it("a clockwise bulge bows to the other side, and a shallow one stays short lines", () => {
    const [a] = read(p(0, "LWPOLYLINE", 8, "S", 90, 2, 70, 0, 10, 0, 20, 0, 42, -1, 10, 2000, 20, 0)).arcs;
    near(mid(a), 1000, 1000);
    const d = read(p(0, "LWPOLYLINE", 8, "S", 90, 2, 70, 0, 10, 0, 20, 0, 42, 0.05, 10, 2000, 20, 0));
    expect(d.arcs).toHaveLength(0);
    expect(d.segments.filter((s) => s.layer === "S").length).toBeGreaterThan(1);
  });
  it("two half circles closed are a circle", () => {
    const [a] = read(p(0, "LWPOLYLINE", 8, "S", 90, 2, 70, 1, 10, 0, 20, 0, 42, 1, 10, 500, 20, 0, 42, 1)).arcs;
    expect([a.start, a.end]).toEqual([0, 360]);
    near(a.c, 250, 0);
  });
  it("a multiline is its lines, cut where it was cut for a door", () => {
    const vertex = (x: number, cuts: number[]) => p(11, x, 21, 0, 12, 1, 22, 0, 13, 0, 23, 1, 74, 1 + cuts.length, 41, 100, ...cuts.flatMap((c) => [41, c]), 75, 0, 74, 1 + cuts.length, 41, -100, ...cuts.flatMap((c) => [41, c]), 75, 0);
    const d = read(p(0, "MLINE", 8, "wall", 40, 1, 70, 1, 71, 1, 72, 2, 73, 2, 10, 0, 20, 0, vertex(0, [0, 1000, 1900]), vertex(5000, [0])));
    const w = d.segments.filter((s) => s.layer === "wall").map((s) => [s.a.x, s.b.x, s.a.y].map(Math.round));
    expect(w).toEqual([[0, 1000, 100], [1900, 5000, 100], [0, 1000, -100], [1900, 5000, -100]]);
  });
  it("a big ellipse and a big spline are lines along the curve; small ones are decoration", () => {
    const ell = (r: number) => p(0, "ELLIPSE", 8, "E", 10, 0, 20, 0, 11, r, 21, 0, 40, 0.5, 41, 0, 42, 2 * Math.PI);
    const big = read(ell(3000)).segments.filter((s) => s.layer === "E");
    expect(big).toHaveLength(24);
    for (const s of big) expect((s.a.x / 3000) ** 2 + (s.a.y / 1500) ** 2).toBeCloseTo(1, 6);
    expect(read(ell(300)).segments.filter((s) => s.layer === "E")).toHaveLength(0);
    // a cubic with one span is its Bézier curve: halfway is (P0 + 3 P1 + 3 P2 + P3) / 8
    const sp = read(p(0, "SPLINE", 8, "S", 70, 8, 71, 3, 72, 8, 73, 4, 40, 0, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1, 40, 1, 10, 0, 20, 0, 10, 0, 20, 4000, 10, 4000, 20, 4000, 10, 4000, 20, 0)).segments.filter((s) => s.layer === "S");
    near(sp[0].a, 0, 0);
    near(sp[sp.length - 1].b, 4000, 0);
    expect(sp.some((s) => Math.hypot(s.a.x - 2000, s.a.y - 3000) < 1)).toBe(true);
  });
  it("a block's attribute is a text; a hidden one is not", () => {
    const att = (flag: number, v: string) => p(0, "ATTRIB", 8, "AXIS", 10, 10, 20, 20, 40, 300, 1, v, 2, "NO", 70, flag);
    expect(read(p(att(0, "A"), att(1, "secret"))).texts.map((t) => t.text)).toEqual(["A"]);
  });
});

describe("DXF reader: filled shapes and dimensions", () => {
  const ring = (pts: [number, number][]) => p(92, 3, 72, 0, 73, 1, 93, pts.length, ...pts.flatMap(([x, y]) => [10, x, 20, y]), 97, 0);
  const hatch = (...rings: string[]) => p(0, "HATCH", 8, "columns", 10, 0, 20, 0, 2, "SOLID", 70, 1, 91, rings.length, ...rings, 75, 0, 76, 1);
  const turned = (cx: number, cy: number, w: number, h: number, deg: number): [number, number][] =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const g = (deg * Math.PI) / 180, x = (a * w) / 2, y = (b * h) / 2; return [cx + x * Math.cos(g) - y * Math.sin(g), cy + x * Math.sin(g) + y * Math.cos(g)]; });
  it("a turned hatched column keeps its own sides and angle", () => {
    const cols = findArchColumns(read(p(...[0, 6000, 12000, 18000].map((x) => hatch(ring(turned(x, 0, 300, 600, 30)))))));
    expect(cols).toHaveLength(4);
    for (const c of cols) {
      expect([c.w, c.h].sort((a, b) => a - b)).toEqual([300, 600]);
      expect(Math.abs((((c.angle ?? 0) % 90) + 90) % 90 - 30)).toBeLessThan(0.5);
    }
  });
  it("a hole in a hatch is not filled", () => {
    const d = read(hatch(ring(turned(0, 0, 4000, 4000, 0)), ring(turned(0, 0, 500, 500, 0))));
    expect(d.fills).toHaveLength(1);
    expect(d.fills![0].pts[0].x).toBeCloseTo(-2000, 6);
  });
  it("a dimension is kept as the architect's own number, not as lines or text", () => {
    const dim = (kind: number, text = "") => p(0, "DIMENSION", 8, "DIM", 70, 32 + kind, 1, text, 13, 0, 23, 0, 14, 4000, 24, 3000, 50, 0, 42, 4000);
    const d = read(dim(0, "4.00"));
    expect(d.texts).toHaveLength(0);
    expect(d.dims).toHaveLength(1);
    expect(d.dims![0]).toMatchObject({ shown: 4000, text: "4.00", dir: { x: 1, y: 0 } });
    const aligned = read(dim(1)).dims![0];
    expect(aligned.dir.x).toBeCloseTo(0.8, 6);
    expect(read(dim(3)).dims).toBeUndefined(); // a diameter
    // it follows the drawing when it is turned, and a cut keeps only what is inside
    const r = rotateDrawing(d, 90).dims![0];
    expect(Math.abs(r.dir.y)).toBeCloseTo(1, 6);
    expect(cropToSheet(d, { id: 0, min: { x: -100, y: -100 }, max: { x: 100, y: 100 }, title: "", segments: 0, plan: true }).dims).toHaveLength(0);
  });
});
