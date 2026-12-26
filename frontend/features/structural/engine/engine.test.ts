import { describe, expect, it } from "vitest";
import { parseDxf, DxfError } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { chooseLines, proposeLayout } from "./layout";
import { beamBars, designStructure, flexureSteel, slabBars } from "./design";
import { TEST_INPUTS as DEFAULT_INPUTS } from "./testInputs";
import { sampleVillaDxf } from "./sampleVilla";
import { buildDrawingSet, columnBarLayout, lapDiameters } from "./drawings";
import { drawingSetDxf, monoSvg, printableHtml, sheetSvg } from "./sheetRender";
import { schedulesCsv } from "./schedules";

const inputs = { ...DEFAULT_INPUTS, buildingType: "villa" as const, floors: 3 };

describe("dxf parser", () => {
  it("reads lines, arcs and units", () => {
    const d = parseDxf(sampleVillaDxf());
    expect(d.unitSource).toBe("header");
    expect(d.unitScale).toBe(1);
    expect(d.segments.length).toBeGreaterThan(15);
    expect(d.arcs).toHaveLength(4);
    expect(d.texts[0].text).toBe("LIVING");
    expect(d.layers).toContain("A-WALL");
  });

  it("guesses metres when the header has no units", () => {
    const dxf = "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nW\n10\n0\n20\n0\n11\n12\n21\n0\n0\nENDSEC\n0\nEOF\n";
    const d = parseDxf(dxf);
    expect(d.unitScale).toBe(1000);
    expect(d.bounds.max.x).toBe(12000);
  });

  it("expands block references with their insertion point", () => {
    const dxf =
      "0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nWIN\n10\n0\n20\n0\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1000\n21\n0\n0\nENDBLK\n0\nENDSEC\n" +
      "0\nSECTION\n2\nENTITIES\n0\nINSERT\n8\nA-WIN\n2\nWIN\n10\n5000\n20\n2000\n0\nLINE\n8\nW\n10\n0\n20\n0\n11\n20000\n21\n0\n0\nENDSEC\n0\nEOF\n";
    const d = parseDxf(dxf);
    const win = d.segments.find((s) => s.layer === "A-WIN")!;
    expect(win.a).toEqual({ x: 5000, y: 2000 });
    expect(win.b).toEqual({ x: 6000, y: 2000 });
  });

  it("rejects binary and empty files", () => {
    expect(() => parseDxf("AutoCAD Binary DXF\r\n")).toThrow(DxfError);
    expect(() => parseDxf("0\nEOF\n")).toThrow(DxfError);
  });
});

describe("walls", () => {
  it("finds wall centrelines and thicknesses", () => {
    const walls = detectWalls(parseDxf(sampleVillaDxf()));
    const v5000 = walls.find((w) => w.orientation === "V" && Math.abs(w.a.x - 5000) < 5);
    expect(v5000?.thickness).toBe(250);
    const h4000 = walls.find((w) => w.orientation === "H" && Math.abs(w.a.y - 4000) < 5);
    expect(h4000?.thickness).toBe(120);
  });

  it("finds door swings", () => {
    expect(detectDoors(parseDxf(sampleVillaDxf()))).toHaveLength(4);
  });
});

describe("grid lines", () => {
  it("merges close lines and fills wide gaps", () => {
    const lines = chooseLines(
      [
        { pos: 0, weight: 10 },
        { pos: 1200, weight: 1 },
        { pos: 4000, weight: 5 },
        { pos: 16000, weight: 10 },
      ],
      2500,
      5500,
    );
    expect(lines[0]).toBe(0);
    expect(lines).not.toContain(1200);
    expect(lines).toContain(4000);
    expect(lines[lines.length - 1]).toBe(16000);
    for (let i = 1; i < lines.length; i++) expect(lines[i] - lines[i - 1]).toBeLessThanOrEqual(5500);
  });
});

describe("sample villa end-to-end", () => {
  const d = parseDxf(sampleVillaDxf());
  const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);

  it("puts grid lines on the main walls", () => {
    const xs = layout.grid.x.map((g) => g.pos);
    const ys = layout.grid.y.map((g) => g.pos);
    for (const x of [0, 5000, 10000, 15000]) expect(xs.some((p) => Math.abs(p - x) < 50)).toBe(true);
    for (const y of [0, 7000, 12000]) expect(ys.some((p) => Math.abs(p - y) < 50)).toBe(true);
    expect(layout.grid.x[0].id).toBe("A");
    expect(layout.grid.y[0].id).toBe("1");
  });

  it("proposes columns, beams and slabs inside the building", () => {
    expect(layout.columns.length).toBeGreaterThanOrEqual(12);
    expect(layout.beams.length).toBeGreaterThan(10);
    expect(layout.slabs.length).toBeGreaterThanOrEqual(6);
    // every column sits on the building footprint
    for (const c of layout.columns) {
      expect(c.at.x).toBeGreaterThanOrEqual(0);
      expect(c.at.x).toBeLessThanOrEqual(15000);
    }
  });

  it("designs every member", () => {
    const r = designStructure(layout, inputs);
    expect(r.slabThickness).toBeGreaterThanOrEqual(120);
    expect(r.slabThickness).toBeLessThanOrEqual(180);
    expect(r.slabs.every((s) => s.ok)).toBe(true);
    expect(r.beams.every((b) => b.ok)).toBe(true);
    expect(r.columns.every((c) => c.t >= 400 && c.b >= 250)).toBe(true);
    expect(r.columns[0].type).toMatch(/^C\d+$/);
    expect(r.beams[0].type).toMatch(/^B\d+$/);
    expect(r.quantities.concrete).toBeGreaterThan(10);
    expect(r.quantities.steel).toBeGreaterThan(0.5);
  });

  it("lets the engineer remove a column", () => {
    const c = layout.columns[0];
    const edited = proposeLayout(detectWalls(d), detectDoors(d), inputs, {
      gridX: layout.grid.x.map((g) => g.pos),
      gridY: layout.grid.y.map((g) => g.pos),
      columnOverrides: { [`${c.xi},${c.yi}`]: false },
    });
    expect(edited.columns.length).toBe(layout.columns.length - 1);
    expect(edited.warnings.some((w) => w.startsWith("edge-without-column:"))).toBe(true);
    expect(layout.warnings.some((w) => w.startsWith("edge-without-column:"))).toBe(false);
  });

  it("writes schedules as CSV for Excel", () => {
    const csv = schedulesCsv(designStructure(layout, inputs), (k) => k);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("st.sch.columns");
    // column width can grow above 250 mm when the frames need it for drift
    expect(csv).toMatch(/C1,\d{3}x\d+/);
  });
});

describe("final drawing set", () => {
  const d = parseDxf(sampleVillaDxf());
  const walls = detectWalls(d);
  const layout = proposeLayout(walls, detectDoors(d), inputs);
  const r = designStructure(layout, inputs);
  const set = buildDrawingSet(layout, r, walls, inputs, { project: "فيلا", date: "2026-12-18" });

  it("has the sheets of an Egyptian structural set", () => {
    const titles = set.sheets.map((s) => s.title.en);
    expect(titles[0]).toMatch(/AXES & COLUMNS/);
    expect(titles[1]).toMatch(/FOUNDATION/);
    expect(titles[2]).toMatch(/FOOTINGS & TIE BEAMS/);
    expect(titles[3]).toMatch(/COLUMNS DETAILS/);
    // then every floor of the building, bottom to top: the floor slabs, and the roof last — each with its beams' details
    const slabs = titles.filter((x) => /SLAB REINFORCEMENT/.test(x));
    expect(slabs[0]).toMatch(/OVER THE GROUND FLOOR/);
    expect(slabs[slabs.length - 1]).toMatch(/^ROOF SLAB/);
    expect(titles.some((x) => /BEAMS DETAILS — ROOF/.test(x))).toBe(true);
    expect(titles.some((x) => /BEAMS DETAILS/.test(x))).toBe(true);
    expect(titles[titles.length - 1]).toMatch(/NOTES/);
    expect(set.sheets.map((s) => s.no)).toEqual(set.sheets.map((_, i) => `S-${String(i + 1).padStart(2, "0")}`));
  });

  it("ties the footings with tie beams designed for the wall and a tie force", () => {
    expect(set.ties.length).toBeGreaterThan(0);
    for (const t of set.ties) {
      expect(t.b).toBeGreaterThanOrEqual(250);
      expect(t.h).toBeGreaterThanOrEqual(500);
      expect(t.ok).toBe(true);
      // by hand: M = wu L² / 10
      expect(t.mu).toBeCloseTo((t.wu * (t.length / 1000) ** 2) / 10, 0);
      // tie force 10 % of the larger end column
      const pus = r.columns.map((c) => c.pu);
      expect(t.tie).toBeLessThanOrEqual(0.1 * Math.max(...pus) + 1);
    }
    const sheet = set.sheets.find((s) => s.title.en === "FOOTINGS & TIE BEAMS DETAILS")!;
    const svg = sheetSvg(sheet, "en");
    expect(svg).toContain("TIE BEAMS SCHEDULE");
    expect(svg).toContain(set.footings[0].meshL.label);
  });

  it("details every column type at every group of floors", () => {
    const tall = { ...inputs, floors: 12, floorsPerGroup: 4 };
    const r3 = designStructure(layout, tall);
    const s3 = buildDrawingSet(layout, r3, walls, tall, { project: "x", date: "-" });
    const sheets = s3.sheets.filter((s) => s.title.en.startsWith("COLUMNS DETAILS"));
    expect(sheets.length).toBe(Math.ceil(s3.levels.length / 6));
    const svg = sheetSvg(sheets[0], "en");
    for (const l of s3.levels[0].levels) expect(svg).toContain(l.bars.label);
    expect(svg).toContain("TYPICAL ELEVATION");
    // bars round the section: corners + the rest, the long faces getting more
    expect(columnBarLayout(4, 250, 500)).toEqual({ along: 2, across: 2 });
    expect(columnBarLayout(8, 250, 600)).toEqual({ along: 4, across: 2 }); // narrow: long faces only
    const wide = columnBarLayout(12, 400, 800);
    expect(2 * wide.along + 2 * (wide.across - 2)).toBe(12);
    expect(wide.along).toBeGreaterThan(wide.across);
  });

  it("details each beam type with its curtailment and two sections", () => {
    const beamsSheets = set.sheets.filter((s) => s.title.en.startsWith("BEAMS DETAILS") && !/ROOF/.test(s.title.en));
    const roofSheets = set.sheets.filter((s) => /^BEAMS DETAILS — ROOF/.test(s.title.en));
    expect(roofSheets.length).toBe(Math.ceil(new Set(r.roof!.beams.map((b) => b.type)).size / 4));
    expect(beamsSheets.length).toBe(Math.ceil(new Set(r.beams.map((b) => b.type)).size / 4));
    const svg = sheetSvg(beamsSheets[0], "en");
    expect(svg).toContain("A-A");
    expect(svg).toContain("B-B");
    expect(svg).toContain("L/4 = ");
  });

  it("prints black and white with the bars heavier than the concrete", () => {
    const sheet = set.sheets.find((s) => s.title.en.startsWith("BEAMS DETAILS"))!;
    const mono = monoSvg(sheetSvg(sheet, "ar"));
    expect(mono.match(/#(?!000000|ffffff)[0-9a-fA-F]{6}\b/gi)).toBeNull(); // no colour left
    expect(mono).toContain('stroke-width="0.70"'); // the bars: 0.35 → 0.70
    expect(printableHtml(set.sheets, "ar", "x", { mono: true })).not.toContain("#b91c1c");
  });

  it("designs a footing under every column", () => {
    expect(set.footings).toHaveLength(r.columns.length);
    expect(set.raft).toBeNull();
    for (const f of set.footings) {
      expect(f.L).toBeGreaterThanOrEqual(1000);
      expect(f.h).toBeGreaterThanOrEqual(500);
      // working load over the footing stays within the soil's allowable pressure
      expect((1.1 * f.pWork) / ((f.L / 1000) * (f.B / 1000))).toBeLessThanOrEqual(inputs.soilBearing + 1);
    }
    expect(new Set(set.footings.map((f) => f.type)).size).toBeLessThanOrEqual(5);
  });

  it("renders Arabic SVG and an AutoCAD file our reader opens again", () => {
    const svg = sheetSvg(set.sheets[0], "ar");
    expect(svg).toContain("لوحة المحاور");
    expect(svg).toContain('direction="rtl"');
    const en = drawingSetDxf(set.sheets, { lang: "en" });
    expect(en).toContain("COLUMNS SCHEDULE");
    const dxf = drawingSetDxf(set.sheets); // Arabic by default
    expect(dxf).toContain("\\U+062C"); // ج of جدول الأعمدة, as an AutoCAD escape
    expect(dxf).toContain("\\U+03A6"); // Φ
    expect(dxf).toContain("arial.ttf");
    expect(dxf).not.toMatch(/[^\x00-\x7F]/); // the file itself stays plain ASCII
    const back = parseDxf(dxf);
    expect(back.layers).toEqual(expect.arrayContaining(["GRID", "COLUMN", "SLAB-BOT", "FOOTING"]));
  });

  it("draws the roof slab and the basement wall on their own sheets", () => {
    const multi = { ...inputs, floors: 4, basement: { height: 3000, groundLive: 2, water: false } };
    const rm = designStructure(layout, multi);
    const sm = buildDrawingSet(layout, rm, walls, multi, { project: "x", date: "-" });
    const titles = sm.sheets.map((s) => s.title.en);
    expect(titles).toContain("ROOF SLAB REINFORCEMENT");
    expect(titles).toContain("BASEMENT RETAINING WALL");
    expect(sm.sheets.map((s) => s.no)).toEqual(sm.sheets.map((_, i) => `S-${String(i + 1).padStart(2, "0")}`));
    const wallSvg = sheetSvg(sm.sheets.find((s) => s.title.en === "BASEMENT RETAINING WALL")!, "ar");
    expect(wallSvg).toContain("رأسي خارجي");
    expect(sheetSvg(sm.sheets.find((s) => s.title.en === "BASEMENT RETAINING WALL")!, "en")).toContain(rm.basement!.wall.outside.label);
    // single-storey, no basement: neither sheet
    expect(set.sheets.map((s) => s.title.en)).not.toContain("BASEMENT RETAINING WALL");
  });

  it("draws a stair sheet only when the plan has stairs", () => {
    expect(set.sheets.map((s) => s.title.en)).not.toContain("STAIR DETAILS");
    const withStair = {
      ...r,
      stairs: [{ id: "ST1", span: 4000, t: 150, risers: 20, riser: 165, going: 300, width: 1200, wu: 15, mu: 30, main: { dia: 12, count: 7, spacing: 140, area: 792, label: "7Φ12/m'" }, distribution: { dia: 8, count: 5, spacing: 200, area: 251, label: "5Φ8/m'" }, top: { dia: 10, count: 5, spacing: 200, area: 393, label: "5Φ10/m'" }, ok: true, notes: [] }],
    } as typeof r;
    const s2 = buildDrawingSet(layout, withStair, walls, inputs, { project: "x", date: "-" });
    const sheet = s2.sheets.find((s) => s.title.en === "STAIR DETAILS")!;
    expect(sheet).toBeDefined();
    const svg = sheetSvg(sheet, "en");
    expect(svg).toContain("7Φ12/m'");
    expect(svg).toContain("STAIR SCHEDULE");
    expect(s2.sheets.map((s) => s.no)).toEqual(s2.sheets.map((_, i) => `S-${String(i + 1).padStart(2, "0")}`));
  });

  it("asks for a raft when footings would run into each other", { timeout: 20_000 }, () => {
    const heavy = { ...inputs, floors: 20, soilBearing: 60 };
    const r2 = designStructure(layout, heavy);
    const s2 = buildDrawingSet(layout, r2, walls, heavy, { project: "x", date: "-" });
    expect(s2.warnings).toContain("raft-recommended");
    expect(s2.raft?.h).toBeGreaterThanOrEqual(600);
  });

  it("steps column sections down the building", () => {
    const tall = { ...inputs, floors: 12, floorsPerGroup: 4 };
    const r3 = designStructure(layout, tall);
    const s3 = buildDrawingSet(layout, r3, walls, tall, { project: "x", date: "-" });
    for (const row of s3.levels) {
      // three ranges of four storeys — and the top storey on its own when its roof moments need other steel
      expect([3, 4]).toContain(row.levels.length);
      if (row.levels.length === 4) expect([row.levels[3].fromFloor, row.levels[3].toFloor]).toEqual([12, 12]);
      const areas = row.levels.map((l) => l.b * l.t);
      for (let k = 1; k < areas.length; k++) expect(areas[k]).toBeLessThanOrEqual(areas[k - 1]);
    }
    expect(lapDiameters(inputs)).toBe(65); // matches Egyptian practice (fcu 25, fy 360)
  });
});

describe("design helpers", () => {
  it("flexure steel grows with moment and fails when the section is too small", () => {
    const a1 = flexureSteel(20, 1000, 100, 25, 360)!;
    const a2 = flexureSteel(30, 1000, 100, 25, 360)!;
    expect(a2).toBeGreaterThan(a1);
    expect(flexureSteel(500, 250, 300, 25, 360)).toBeNull();
    expect(flexureSteel(0, 250, 300, 25, 360)).toBe(0);
  });

  it("chooses practical bars", () => {
    expect(slabBars(300).count).toBeGreaterThanOrEqual(5);
    expect(slabBars(300).label).toMatch(/Φ10\/m'/);
    const b = beamBars(1200, 250);
    expect(b.area).toBeGreaterThanOrEqual(1200);
    expect(b.count).toBeGreaterThanOrEqual(2);
  });
});

describe("walls as the engineer sees them", () => {
  it("stair treads are not walls", async () => {
    const { dropLadders } = await import("./walls");
    const treads = Array.from({ length: 10 }, (_, k) => ({ c: 1000 + k * 280, lo: 0, hi: 1200 }));
    const wall = [{ c: 0, lo: -500, hi: 4000 }, { c: 200, lo: -500, hi: 4000 }];
    expect(dropLadders([...treads, ...wall])).toEqual(wall);
    // three equal lines (a wall and a skirting, say) stay
    expect(dropLadders(treads.slice(0, 3))).toHaveLength(3);
  });
  it("a façade with a door and a window is one run", async () => {
    const { wallRuns } = await import("./walls");
    const H = (x0: number, x1: number, y = 0, t = 250) => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: t, orientation: "H" as const });
    const runs = wallRuns([H(0, 2000), H(2900, 5000), H(6500, 9000), H(0, 3000, 4000, 120)]);
    expect(runs).toHaveLength(2);
    expect(runs.find((r) => r.a.y === 0)).toMatchObject({ a: { x: 0 }, b: { x: 9000 }, pieces: 3 });
    // a 4 m gap is two rooms apart, not an opening
    expect(wallRuns([H(0, 2000), H(6000, 8000)])).toHaveLength(2);
  });
});