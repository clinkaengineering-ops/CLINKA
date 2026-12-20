import { describe, expect, it } from "vitest";
import { bezierArc, detectPdfScale, guessPdfScale, joinGlyphs, mergeArcs, pdfToDxf, scaleFromDimensions, scaleFromStairs, scaleFromTitle, type PdfPage } from "./pdfReader";
import { parseDxf } from "./dxfParser";
import { detectWalls } from "./walls";

// the standard cubic Bézier of a quarter circle of radius r about the origin
const K = 0.5523;
const quarter = (r: number) => bezierArc({ x: r, y: 0 }, { x: r, y: K * r }, { x: K * r, y: r }, { x: 0, y: r });

describe("PDF plans", () => {
  it("a circular Bézier is an arc: centre, radius and the quarter it sweeps", () => {
    const a = quarter(9)!;
    expect(a.c.x).toBeCloseTo(0, 1);
    expect(a.c.y).toBeCloseTo(0, 1);
    expect(a.r).toBeCloseTo(9, 1);
    expect(a.start).toBeCloseTo(0, 0);
    expect(a.end).toBeCloseTo(90, 0);
  });

  it("a curve that is not circular stays a curve", () => {
    expect(bezierArc({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 })).toBeNull();
  });

  it("two 45° pieces of one door swing join into one 90° arc", () => {
    const m = mergeArcs([
      { c: { x: 5, y: 5 }, r: 9, start: 0, end: 45 },
      { c: { x: 5, y: 5 }, r: 9, start: 45, end: 90 },
      { c: { x: 50, y: 5 }, r: 9, start: 180, end: 270 },
    ]);
    expect(m).toHaveLength(2);
    expect(m.find((a) => a.c.x === 5)).toMatchObject({ start: 0, end: 90 });
  });

  // a 6 × 4 m room at 1:100 on paper: walls 2 mm apart (20 cm), as lines
  const room = (): PdfPage => {
    const lines: PdfPage["lines"] = [];
    const box = (x0: number, y0: number, x1: number, y1: number) => {
      lines.push({ a: { x: x0, y: y0 }, b: { x: x1, y: y0 } }, { a: { x: x1, y: y0 }, b: { x: x1, y: y1 } }, { a: { x: x1, y: y1 }, b: { x: x0, y: y1 } }, { a: { x: x0, y: y1 }, b: { x: x0, y: y0 } });
    };
    box(20, 20, 80, 60); // outer face
    box(22, 22, 78, 58); // inner face, 2 mm in
    box(100, 20, 140, 50);
    box(102, 22, 138, 48);
    return { lines, arcs: [], texts: [{ at: { x: 40, y: 40 }, h: 2.5, text: "صالة" }], width: 297, height: 210, images: 0 };
  };

  it("joins letters drawn one by one: Arabic back in reading order, digits as a number", () => {
    // "مطبخ" drawn left to right as joined forms ﺦ ﺒ ﻄ ﻣ, and "4.50" digit by digit
    const ar = [..."ﺦﺒﻄﻣ"].map((ch, i) => ({ at: { x: 10 + i * 1.5, y: 50 }, h: 2.5, text: ch }));
    const num = [..."4.50"].map((ch, i) => ({ at: { x: 40 + i * 1.5, y: 20 }, h: 2.5, text: ch }));
    const out = joinGlyphs([...ar, ...num]).map((t) => t.text);
    expect(out).toContain("مطبخ");
    expect(out).toContain("4.50");
  });

  it("reads the scale written in the title block", () => {
    const pg = { ...room(), texts: [{ at: { x: 200, y: 20 }, h: 3, text: "SCALE 1:50" }, { at: { x: 200, y: 30 }, h: 3, text: "التاريخ 1/12/2026" }] };
    expect(scaleFromTitle([pg])).toBe(50);
    expect(detectPdfScale([pg])).toMatchObject({ scale: 50, source: "title", sure: true });
  });

  it("works the scale out from the dimensions: 4.50 m written over a 45 mm line is 1:100", () => {
    const pg = room();
    for (const [x, len, v] of [[10, 45, "4.50"], [80, 30, "300"], [130, 20, "2.00"], [170, 62, "6200"]] as [number, number, string][]) {
      pg.lines.push({ a: { x, y: 100 }, b: { x: x + len, y: 100 } });
      pg.texts.push({ at: { x: x + len / 2 - 2.5 * 0.3 * v.length, y: 101 }, h: 2.5, text: v });
    }
    expect(scaleFromDimensions([pg])).toMatchObject({ scale: 100 });
    expect(detectPdfScale([pg])).toMatchObject({ scale: 100, source: "dims", sure: true }); // the walls agree
  });

  it("finds the scale from a stair: 10 steps 3 mm apart, 11 mm wide, is a stair only at 1:100", () => {
    const pg = room();
    for (let i = 0; i < 10; i++) pg.lines.push({ a: { x: 30 + i * 3, y: 30 }, b: { x: 30 + i * 3, y: 41 } });
    expect(scaleFromStairs([pg])).toBe(100);
    expect(detectPdfScale([pg])).toMatchObject({ scale: 100, source: "stairs", sure: true });
  });

  it("guesses 1:100 from 2 mm walls on paper (20 cm on site)", () => {
    expect(guessPdfScale([room()])).toBe(100);
  });

  it("writes a DXF in millimetres the platform reads back: walls 200 mm, room 6 m", () => {
    const d = parseDxf(pdfToDxf([room()], 100), { trustHeader: true });
    expect(d.unitScale).toBe(1);
    const walls = detectWalls(d);
    expect(walls.length).toBeGreaterThanOrEqual(4);
    expect(walls.every((w) => Math.abs(w.thickness - 200) < 5)).toBe(true);
    const xs = d.segments.flatMap((s) => [s.a.x, s.b.x]);
    expect(Math.min(...xs)).toBeCloseTo(2000, -1);
    expect(d.texts.some((t) => t.text === "صالة")).toBe(true);
  });
});

describe("scale from the doors (a PDF whose numbers are drawn as lines)", () => {
  const page = (arcs: PdfPage["arcs"]): PdfPage => ({ lines: [], arcs, texts: [], width: 420, height: 297, images: 0 });
  const quarter = (r: number, at = 0) => ({ c: { x: 50 + at * 30, y: 50 }, r, start: 0, end: 90 });
  it("eight door swings of 9 mm on paper are 0.9 m doors at 1:100", async () => {
    const { scaleFromDoors } = await import("./pdfReader");
    const doors = Array.from({ length: 8 }, (_, k) => quarter(9, k));
    // lettering: many small curves, and a few big one-off ones
    const letters = Array.from({ length: 40 }, (_, k) => quarter(0.3 + (k % 7) * 0.1, k));
    const flourish = [quarter(6.3), quarter(7.1, 1), quarter(5.9, 2)];
    expect(scaleFromDoors([page([...doors, ...letters, ...flourish])])).toEqual({ scale: 100, votes: 8 });
    expect(detectPdfScale([page([...doors, ...letters])]).source).toBe("doors");
  });
  it("no repeated door-sized swing: no answer", async () => {
    const { scaleFromDoors } = await import("./pdfReader");
    expect(scaleFromDoors([page([quarter(9), quarter(6.2, 1), quarter(12, 2)])])).toBeNull();
  });
});
