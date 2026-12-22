import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { buildDrawingSet } from "./drawings";
import { capDepthRule, designPiles, pilePattern, PILE_EDGE } from "./piles";
import { barSchedule } from "./bbs";

const d = parseDxf(sampleVillaDxf());
const walls = detectWalls(d);
const inputs = { ...TEST_INPUTS, buildingType: "residential" as const, floors: 8 };
const layout = proposeLayout(walls, detectDoors(d), inputs);
const design = designStructure(layout, inputs);
const meta = { project: "t", date: "-" };

describe("pile groups", () => {
  it("are symmetrical about the column and keep three diameters between piles", () => {
    for (let n = 1; n <= 12; n++) {
      const pts = pilePattern(n, 1800);
      expect(pts).toHaveLength(n);
      // the column sits at the centroid of its piles (no eccentricity)
      expect(Math.abs(pts.reduce((s, p) => s + p.dx, 0)) / n).toBeLessThan(2);
      expect(Math.abs(pts.reduce((s, p) => s + p.dy, 0)) / n).toBeLessThan(2);
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) expect(Math.hypot(pts[i].dx - pts[j].dx, pts[i].dy - pts[j].dy)).toBeGreaterThanOrEqual(1800 - 2);
    }
  });
  it("the usual cap depth for the pile size", () => {
    expect(capDepthRule(400)).toBe(900);
    expect(capDepthRule(600)).toBe(1400);
  });
});

describe("pile foundations", () => {
  const pile = { diameter: 500, capacity: 600 };
  const p = designPiles(layout, design, inputs, pile, () => "X");

  it("every column gets enough piles for its working load plus the cap", () => {
    expect(p.caps).toHaveLength(design.columns.length);
    for (const c of p.caps) {
      expect(c.piles.length * pile.capacity).toBeGreaterThanOrEqual(1.1 * c.pWork - 1);
      // not one pile more than needed
      if (c.piles.length > 1) expect((c.piles.length - 1) * pile.capacity).toBeLessThan(1.1 * c.pWork);
    }
    expect(p.total).toBe(p.caps.reduce((s, c) => s + c.piles.length, 0));
  });

  it("the cap holds its piles with the edge cover, is deep enough, and has steel both ways", () => {
    for (const c of p.caps) {
      for (const q of c.piles) {
        expect(Math.abs(q.dx) + pile.diameter / 2 + PILE_EDGE).toBeLessThanOrEqual(c.L / 2 + 26);
        expect(Math.abs(q.dy) + pile.diameter / 2 + PILE_EDGE).toBeLessThanOrEqual(c.B / 2 + 26);
      }
      expect(c.h).toBeGreaterThanOrEqual(capDepthRule(pile.diameter));
      expect(c.bottomX.area).toBeGreaterThan(0);
      expect(c.bottomY.area).toBeGreaterThan(0);
      expect(c.ok).toBe(true);
    }
    expect(p.pileBars).toMatch(/^\d+Φ\d+$/);
  });

  it("stronger piles mean fewer of them", () => {
    const strong = designPiles(layout, design, inputs, { diameter: 800, capacity: 2500 }, () => "X");
    expect(strong.total).toBeLessThan(p.total);
  });
});

describe("the foundation system the platform proposes", () => {
  it("good soil and a few storeys: isolated footings", () => {
    const low = { ...inputs, floors: 2, soilBearing: 200 };
    const set = buildDrawingSet(layout, designStructure(layout, low), walls, low, meta);
    expect(set.foundation).toBe("isolated");
    expect(set.piles).toBeNull();
  });

  it("weak soil under a tall building: a raft that is not enough says so, and asks for the pile data", () => {
    const weak = { ...inputs, floors: 12, soilBearing: 60 };
    const set = buildDrawingSet(layout, designStructure(layout, weak), walls, weak, meta);
    expect(set.foundation).toBe("raft");
    expect(set.raft!.qWork).toBeGreaterThan(60);
    expect(set.warnings.some((w) => w.startsWith("piles-needed:"))).toBe(true);
    // never piles out of thin air
    expect(set.piles).toBeNull();
  });

  it("with the pile from the soil report the same building stands on piles, drawn and scheduled", () => {
    const weak = { ...inputs, floors: 12, soilBearing: 60, pile: { diameter: 600, capacity: 900 } };
    const res = designStructure(layout, weak);
    const set = buildDrawingSet(layout, res, walls, weak, meta);
    expect(set.foundation).toBe("piles");
    expect(set.raft).toBeNull();
    expect(set.piles!.total).toBeGreaterThan(0);
    expect(set.warnings.some((w) => w.startsWith("piles-designed:"))).toBe(true);
    const sheet = set.sheets.find((s) => s.no === "S-02")!;
    const texts = sheet.items.filter((it) => it.k === "text").map((it) => ("ar" in it ? String(it.ar) : ""));
    expect(texts.some((x) => x.includes("جدول هامات الخوازيق"))).toBe(true);
    // the caps are in the bar schedule as the foundations
    const bbs = barSchedule(layout, res, weak, set.levels, { footings: set.footings, ties: set.ties });
    expect(bbs.rows.some((r) => r.element === "footing")).toBe(true);
  });

  it("the engineer asks for piles: without the pile data none are designed and the sheet says why", () => {
    const ask = { ...inputs, floors: 3, foundation: "piles" as const };
    const set = buildDrawingSet(layout, designStructure(layout, ask), walls, ask, meta);
    expect(set.piles).toBeNull();
    expect(set.warnings).toContain("pile-data-missing");
    const withData = { ...ask, pile: { diameter: 400, capacity: 500 } };
    expect(buildDrawingSet(layout, designStructure(layout, withData), walls, withData, meta).foundation).toBe("piles");
  });

  it("the engineer asks for a raft: a raft it is", () => {
    const ask = { ...inputs, floors: 2, foundation: "raft" as const };
    expect(buildDrawingSet(layout, designStructure(layout, ask), walls, ask, meta).foundation).toBe("raft");
  });
});
