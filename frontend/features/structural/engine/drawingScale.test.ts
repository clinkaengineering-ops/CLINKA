// The size a drawing is drawn at (P-319). Every figure here is set by hand: a door leaf is 0.9 m, a plan drawn twice
// its size shows it as 1.8 m, and its dimensions, which show the true lengths, show half of what they span.
import { describe, expect, it } from "vitest";
import { drawnScale, factorsFromDimensions } from "./drawingScale";
import { parseDxf } from "./dxfParser";

const many = (v: number, n = 10) => Array.from({ length: n }, () => v);

describe("the size the drawing is drawn at (P-319)", () => {
  it("a plan drawn twice its size is halved by its own dimensions: doors of 1.5 m become 0.75 m", () => {
    // read in metres; every dimension shows half the length it spans
    expect(drawnScale({ unitScale: 1000, dimRatios: many(0.5), dimFactor: 0.5, doors: many(1500, 15) })).toEqual({ factor: 0.5, from: "dimensions", door: 750 });
    // …with no door on the sheet too (a basement, a roof)
    expect(drawnScale({ unitScale: 1000, dimRatios: many(0.5), dimFactor: 0.5, doors: [] })).toEqual({ factor: 0.5, from: "dimensions" });
  });

  it("a plan at its size is left alone, whatever unit its dimensions are shown in", () => {
    // drawn in mm, dimensioned in metres: each shows a thousandth of what it spans — a unit, not a scale
    expect(drawnScale({ unitScale: 1, dimRatios: many(0.001), dimFactor: 0.001, doors: many(900, 8) })).toEqual({ factor: 1, door: 900 });
    // drawn and dimensioned in cm; drawn in metres and dimensioned in metres
    expect(drawnScale({ unitScale: 10, dimRatios: many(1), dimFactor: 1, doors: many(850, 8) })).toEqual({ factor: 1, door: 850 });
    expect(drawnScale({ unitScale: 1000, dimRatios: many(1), dimFactor: 1, doors: [] })).toEqual({ factor: 1 });
    // no dimensions at all, doors of 0.9 m
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: null, doors: many(900, 6) })).toEqual({ factor: 1, door: 900 });
  });

  it("corrects a unit read wrongly: taken for feet, the dimensions say half a metre a unit", () => {
    // a door of 0.9 m at 500 mm a unit is 1.8 units: read in feet (304.8) it is 549 mm
    const r = drawnScale({ unitScale: 304.8, dimRatios: many(0.5), dimFactor: 0.5, doors: many(548.64, 8) });
    expect(r.from).toBe("dimensions");
    // 1000 × 0.5 ÷ 304.8
    expect(r.factor).toBeCloseTo(1.64, 2);
    expect(r.door).toBe(900);
  });

  it("the header's factor alone is used only where the doors need it", () => {
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: 0.5, doors: many(1500, 6) })).toEqual({ factor: 0.5, from: "header", door: 750 });
    // the doors are doors as read: a factor left in the header from another drawing changes nothing
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: 0.5, doors: many(900, 6) })).toEqual({ factor: 1, door: 900 });
    // no door to say: nothing is changed on the header's word alone
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: 0.5, doors: [] })).toEqual({ factor: 1 });
    // a thousandth is the unit the dimensions are shown in, never a scale
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: 0.001, doors: many(1500, 6) }).factor).toBe(1);
  });

  it("doors that are no doors, with nothing in the file to say why, change nothing and raise the doubt", () => {
    // five doors of 1.8 m: at a half they would be 0.9 m
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: null, doors: many(1800, 5) })).toEqual({ factor: 1, doubt: { door: 1800, factor: 0.5 }, door: 1800 });
    // doors of 0.3 m: at three times… no round factor but 2.5 (0.75 m) and 4 (1.2 m): the one nearest a 0.9 m door
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: null, doors: many(300, 5) }).doubt).toEqual({ door: 300, factor: 2.5 });
    // three such doors are too few to doubt a whole drawing
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: null, doors: many(1800, 3) })).toEqual({ factor: 1, door: 1800 });
  });

  it("dimensions and doors that disagree: neither is believed, the engineer is asked", () => {
    // read in feet the doors are 0.91 m; the dimensions say 1.64 times more, which makes them 1.5 m
    const r = drawnScale({ unitScale: 304.8, dimRatios: many(0.5), dimFactor: 0.5, doors: many(914, 5) });
    expect(r.factor).toBe(1);
    expect(r.doubt).toEqual({ door: 914, factor: 1.64 });
  });

  it("takes no word from dimensions that are few or do not agree with one another", () => {
    expect(factorsFromDimensions([0.5, 0.5], 1000)).toEqual([]);
    expect(factorsFromDimensions([0.5, 0.5, 1, 1, 2, 0.25, 0.5, 1], 1000)).toEqual([]);
    // nine in ten agree: the odd one (a dimension the architect typed over) is not the drawing's
    expect(factorsFromDimensions([...many(0.5, 9), 3], 1000)[0]).toBe(0.5);
    expect(drawnScale({ unitScale: 1000, dimRatios: [0.5, 1, 2, 0.25], dimFactor: null, doors: many(900, 6) })).toEqual({ factor: 1, door: 900 });
  });
});

describe("what 357 real drawings showed (P-320)", () => {
  it("dimensions that say the drawing is at its size are believed over doors of 1.4 m: nothing is asked", () => {
    // a real structural file: 3370 dimensions showing what they span, seven wide doors
    expect(drawnScale({ unitScale: 1000, dimRatios: many(1, 50), dimFactor: 1, doors: many(1400, 7), extent: 664 })).toEqual({ factor: 1, door: 1400 });
    // …and with no dimensions the same doors are still asked about
    expect(drawnScale({ unitScale: 1000, dimRatios: [], dimFactor: 1, doors: many(1400, 7), extent: 664 }).doubt).toEqual({ door: 1400, factor: 0.5 });
  });
  it("a sheet of axes with no wall on it, read in mm from its header, is sized by what is drawn: 90 units are 45 m, not 45 mm", () => {
    // its dimensions show half of what they span, as its sister plans' do (drawn at 2:1, in metres)
    const r = drawnScale({ unitScale: 1, dimRatios: many(0.5, 60), dimFactor: 0.5, doors: [], extent: 90 });
    // 1000 mm × 0.5 for a unit read as 1 mm: five hundred times
    expect(r).toEqual({ factor: 500, from: "dimensions" });
    // drawn in cm with a header that says mm: dimensions in mm show ten times the units, 300 units are 3 m
    expect(drawnScale({ unitScale: 1, dimRatios: many(10, 30), dimFactor: 10, doors: [], extent: 300 })).toEqual({ factor: 10, from: "dimensions" });
  });
  it("a drawing in inches whose dimensions show inches is at its size, though a metric unit would fit its extent too", () => {
    expect(drawnScale({ unitScale: 25.4, dimRatios: many(1, 20), dimFactor: 1, doors: many(900, 6), extent: 1200 })).toEqual({ factor: 1, door: 900 });
  });
  it("dimensions and doors that disagree are still put to the engineer, with the size the dimensions give", () => {
    const r = drawnScale({ unitScale: 304.8, dimRatios: many(0.5, 80), dimFactor: 0.5, doors: many(914, 5), extent: 115 });
    expect(r.factor).toBe(1);
    expect(r.doubt).toEqual({ door: 914, factor: 1.64 });
  });
  it("dimensions that would make a sheet smaller than a detail or larger than a site say nothing", () => {
    // five files of the folder keep a factor of a hundred-millionth: no unit makes 300 units of it a drawing
    expect(drawnScale({ unitScale: 10, dimRatios: many(1e-8, 300), dimFactor: 1e-8, doors: [], extent: 300 })).toEqual({ factor: 1 });
  });
});

/** a small DXF: four rooms' walls 0.25 units thick (read as metres), with dimensions that show `shown` × what they span */
function dxf(shown: number | null, dimlfac = "1.0"): string {
  const out: string[] = ["0", "SECTION", "2", "HEADER", "9", "$DIMLFAC", "40", dimlfac, "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  const line = (x1: number, y1: number, x2: number, y2: number) => out.push("0", "LINE", "8", "WALL", "10", String(x1), "20", String(y1), "11", String(x2), "21", String(y2));
  // six walls each way, two faces 0.25 apart
  for (let i = 0; i < 6; i++) { line(0, i * 8, 40, i * 8); line(0, i * 8 + 0.25, 40, i * 8 + 0.25); line(i * 8, 0, i * 8, 40); line(i * 8 + 0.25, 0, i * 8 + 0.25, 40); }
  if (shown !== null) for (let i = 0; i < 5; i++) out.push("0", "DIMENSION", "8", "DIM", "70", "1", "13", String(i * 8), "23", "-2", "14", String(i * 8 + 8), "24", "-2", "42", String(8 * shown));
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n");
}

describe("a file read at the size its own dimensions give (P-319)", () => {
  it("halves a plan whose dimensions show half of what they span, and says so", () => {
    const as = parseDxf(dxf(null)), half = parseDxf(dxf(0.5, "0.5"));
    // as drawn: 40.25 units of metres
    expect(as.unitScale).toBe(1000);
    expect(as.drawnScale).toBeUndefined();
    expect(Math.round(as.bounds.max.x - as.bounds.min.x)).toBe(40250);
    // with its dimensions: every length a half, the walls 125 mm thick
    expect(half.unitScale).toBe(500);
    expect(half.drawnScale).toBe(0.5);
    expect(half.scaleFrom).toBe("dimensions");
    expect(Math.round(half.bounds.max.x - half.bounds.min.x)).toBe(20125);
    expect(half.dims![0].shown).toBe(4);
    expect(Math.round(Math.abs(half.dims![0].b.x - half.dims![0].a.x))).toBe(4000);
  });
  it("leaves a plan whose dimensions show what they span as it is", () => {
    const d = parseDxf(dxf(1));
    expect(d.unitScale).toBe(1000);
    expect(d.drawnScale).toBeUndefined();
    expect(d.scaleDoubt).toBeUndefined();
  });
  it("reads it at the size the engineer gives, and asks the file nothing more", () => {
    const d = parseDxf(dxf(1), { factor: 0.25 });
    expect(d.unitScale).toBe(250);
    expect(d.drawnScale).toBe(0.25);
    expect(d.scaleFrom).toBe("engineer");
    expect(Math.round(d.bounds.max.x - d.bounds.min.x)).toBe(10063);
  });
});
