import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { TEST_INPUTS as DEFAULT_INPUTS } from "./testInputs";
import { isPerimeterBeam, markWetPanels, ribTopBars } from "./systems";
import { validateDesign } from "./validation";
import { sampleVillaDxf } from "./sampleVilla";
import { findArchColumns, findShafts } from "./archColumns";
import { buildDrawingSet, arLabel } from "./drawings";
import type { ParsedDrawing } from "./types";

const d = parseDxf(sampleVillaDxf());
const walls = detectWalls(d);
const layout = proposeLayout(walls, detectDoors(d), { ...DEFAULT_INPUTS, floors: 4 });

describe("hourdi (hollow-block ribbed) system", () => {
  const inputs = { ...DEFAULT_INPUTS, floors: 4, system: "hourdi" as const };
  const r = designStructure(layout, inputs);

  it("uses ribbed slabs 25 cm (20 block + 5 topping) with ribs", () => {
    expect(r.system).toBe("hourdi");
    expect(r.slabThickness).toBeGreaterThanOrEqual(250);
    const ribbed = r.slabs.filter((s) => s.kind === "ribbed");
    expect(ribbed.length).toBe(r.slabs.length);
    for (const s of ribbed) {
      expect(s.rib?.spacing).toBe(500);
      expect(s.rib?.bars).toMatch(/straight \+ 1Φ\d+ bent \/rib/);
    }
  });

  it("puts top bars over the beams in every continuous rib, and the independent check holds them to it", () => {
    let continuous = 0;
    for (const s of r.slabs.filter((q) => q.kind === "ribbed")) {
      const p = layout.slabs.find((q) => q.id === s.id)!;
      const shortIsX = p.max.x - p.min.x <= p.max.y - p.min.y;
      const cont = shortIsX ? p.cont.left || p.cont.right : p.cont.bottom || p.cont.top;
      if (!cont) continue;
      continuous++;
      expect(s.rib?.top).toMatch(/^\+\dΦ\d+ top \/rib$/);
      expect(s.rib!.topBar!.area).toBeGreaterThan(Math.PI * s.bottomShort.dia ** 2 / 4); // more than the bent bar alone
    }
    expect(continuous).toBeGreaterThan(0);
    expect(r.validation!.items.find((i) => i.id === "ribs")?.status).toBe("pass");
    // the old design (bent bar only on top) is caught
    const old = { ...r, slabs: r.slabs.map((s) => (s.rib ? { ...s, rib: { ...s.rib, top: undefined, topBar: undefined } } : s)) };
    expect(validateDesign(layout, old, inputs).items.find((i) => i.id === "ribs")?.status).toBe("fail");
    expect(arLabel("+2Φ12 top /rib")).toBe("+2Φ12 علوي /عصب");
  });

  it("draws the sheets without crashing when no column was found (Saudi villa V29)", () => {
    expect(() => buildDrawingSet(layout, { ...r, columns: [] }, walls, inputs, { project: "x", date: "-" })).not.toThrow();
  });

  it("rib top bars by hand: 4 m continuous rib, 10.2 kN/m² → 8.2 kN·m needs ~150 mm²", () => {
    // the bent Φ10 (79 mm²) is not enough; one more Φ10 makes 157 mm²
    const tb = ribTopBars(150, 10);
    expect(tb.label).toBe("+1Φ10 top /rib");
    expect(tb.area).toBeCloseTo(2 * (Math.PI * 100) / 4, 6);
  });

  it("hides the interior beams in the slab depth and drops the façade beams", () => {
    for (const bm of layout.beams) {
      const bd = r.beams.find((b) => b.id === bm.id)!;
      if (isPerimeterBeam(layout, bm)) {
        expect(bd.hidden).toBe(false);
        expect(bd.h).toBeGreaterThan(r.slabThickness);
      } else {
        expect(bd.hidden).toBe(true);
        expect(bd.h).toBe(r.slabThickness);
        expect(bd.b).toBeGreaterThanOrEqual(400);
      }
    }
  });

  it("makes bathrooms and kitchens solid and lowered", () => {
    const p = layout.slabs[0];
    const wet = markWetPanels(layout, [{ at: { x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2 }, text: "حمام" }]);
    const rw = designStructure(wet, inputs);
    const s = rw.slabs.find((q) => q.id === p.id)!;
    expect(s.kind).toBe("solid");
    expect(s.notes).toContain("wet-lowered");
  });

  it("P-269: a bathroom that is only a part of a bay does not sink the whole bay", () => {
    const p = layout.slabs[0], c = { x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2 };
    const wet = markWetPanels(layout, [{ at: c, text: "حمام" }, { at: { x: c.x + 600, y: c.y }, text: "غرفة نوم" }]), rw = designStructure(wet, inputs);
    expect(wet.slabs.find((q) => q.id === p.id)).toMatchObject({ wet: true, wetPart: true });
    // the slab stays solid with its fill's load: only what the sheet asks to be lowered changes
    expect(rw.slabs.find((q) => q.id === p.id)!.kind).toBe("solid");
    const set = buildDrawingSet(wet, rw, walls, inputs, { project: "x", date: "-" }), slab = set.sheets.find((s) => s.title.en.startsWith("TYPICAL FLOOR SLAB REINFORCEMENT"))!;
    const said = slab.items.flatMap((i) => (i.k === "text" ? [i.en] : []));
    expect(said.some((x) => /only the wet room drops 10 cm/.test(x))).toBe(true);
    expect(said.some((x) => /solid, lowered 10 cm/.test(x))).toBe(false);
  });
  it("draws blocks and hidden beams on the slab sheet", () => {
    const set = buildDrawingSet(layout, r, walls, inputs, { project: "x", date: "-" });
    const slab = set.sheets.find((s) => s.title.en.startsWith("TYPICAL FLOOR SLAB REINFORCEMENT"))!;
    expect(slab.items.filter((i) => i.k === "rect" && i.layer === "SLAB-BOT").length).toBeGreaterThan(50);
    expect(slab.items.some((i) => i.k === "text" && /hidden/.test(i.en))).toBe(true);
    expect(slab.items.some((i) => i.k === "text" && /RIB SECTION/.test(i.en))).toBe(true);
  });
});

describe("flat slab system", () => {
  const inputs = { ...DEFAULT_INPUTS, floors: 4, system: "flat" as const };
  const r = designStructure(layout, inputs);

  it("keeps only edge beams and checks punching at every column", () => {
    expect(r.system).toBe("flat");
    expect(r.beams.length).toBe(layout.beams.filter((b) => isPerimeterBeam(layout, b)).length);
    expect(r.punching).toHaveLength(r.columns.length);
    expect(r.slabThickness).toBeGreaterThanOrEqual(160);
    expect(r.slabs.every((s) => s.kind === "flat" && s.strips)).toBe(true);
  });
});

describe("what the architect's drawing tells us", () => {
  // a 1.5 m shaft and a round column drawn on the column layer
  const rect = (x: number, y: number, w: number, h: number) =>
    [[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]].map(([x1, y1, x2, y2]) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer: "COL" }));
  const drawing: ParsedDrawing = {
    segments: [...rect(0, 0, 300, 700), ...rect(5000, 0, 300, 700), ...rect(2000, 3000, 1500, 1500)],
    arcs: [{ c: { x: 8000, y: 0 }, r: 275, start: 0, end: 360, layer: "COL" }],
    texts: [],
    layers: ["COL"],
    unitScale: 1,
    unitSource: "header",
    bounds: { min: { x: 0, y: 0 }, max: { x: 8300, y: 4500 } },
  };

  it("does not take an elevator shaft for a column", () => {
    const cols = findArchColumns(drawing);
    expect(cols.some((c) => c.w >= 1200)).toBe(false);
    expect(findShafts(drawing)).toHaveLength(1);
  });

  it("reads round columns", () => {
    const round = findArchColumns(drawing).filter((c) => c.round);
    expect(round).toHaveLength(1);
    expect(round[0].w).toBe(550);
  });

  it("writes the new labels in Arabic", () => {
    expect(arLabel("1Φ16 straight + 1Φ16 bent /rib")).toBe("1Φ16 عدل + 1Φ16 مكسح /عصب");
    expect(arLabel("B7 (80×25) hidden")).toBe("ك7 (80×25) مخفية");
  });
});

describe("wet rooms when the room names cannot be read", () => {
  it("a small panel beside a light well is lowered, flagged as a guess", () => {
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), DEFAULT_INPUTS);
    const small = [...layout.slabs].sort((a, b) => (a.max.x - a.min.x) * (a.max.y - a.min.y) - (b.max.x - b.min.x) * (b.max.y - b.min.y))[0];
    // a 1 × 1 m light well just outside the panel's edge
    const well = { at: { x: small.max.x + 300, y: (small.min.y + small.max.y) / 2 }, w: 1000, h: 1000, kind: "well" as const };
    const marked = markWetPanels({ ...layout, openings: [well] }, []);
    expect(marked.slabs.find((p) => p.id === small.id)?.wet).toBe(true);
    expect(marked.warnings.some((w) => w.startsWith("wet-guessed"))).toBe(true);
    // with readable room names the guess is not made
    const named = markWetPanels({ ...layout, openings: [well] }, [{ at: { x: 0, y: 0 }, text: "نوم" }]);
    expect(named.slabs.some((p) => p.wet)).toBe(false);
    // and a solid slab design lowers it
    const r = designStructure(marked, { ...DEFAULT_INPUTS, system: "solid" });
    expect(r.slabs.find((s) => s.id === small.id)?.notes).toContain("wet-lowered");
  });
});
describe("hourdi ribs short in shear: a wider solid zone, drawn and checked", () => {
  it("under a heavy load the blocks stop further from the beams and the ribs check passes", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...DEFAULT_INPUTS, system: "hourdi" as const, liveLoad: 10 };
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const r = designStructure(layout, inputs);
    const strips = r.slabs.filter((s) => s.rib).map((s) => s.rib!.solidStrip ?? 0);
    expect(Math.max(...strips)).toBeGreaterThan(300);
    expect(strips.every((v) => v >= 300 && v % 100 === 0)).toBe(true);
    const ribs = validateDesign(layout, r, inputs).items.find((i) => i.id === "ribs");
    expect(ribs?.status).toBe("pass");
    const set = buildDrawingSet(layout, r, detectWalls(d), inputs, { project: "t", date: "-" });
    const texts = set.sheets.flatMap((sh) => sh.items).filter((it) => it.k === "text").map((it) => ("ar" in it ? String(it.ar) : ""));
    expect(texts.some((tx) => tx.includes("سم من الكمرات"))).toBe(true);
  });
});