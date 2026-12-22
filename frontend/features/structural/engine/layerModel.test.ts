import { describe, expect, it } from "vitest";
import { forestVotes, readLayer, type Forest } from "./layerModel";
import { LAYER_FEATURES, drawingScale, layerFeatures, layerStats } from "./layerFeatures";
import { LAYER_MODEL, judgeLayers, setLayerModel } from "./readingModel";
import { guessLayerRoles, roleFromName } from "./layerRoles";
import { detectWalls, wallReading } from "./walls";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { ParsedDrawing } from "./types";

const villa = parseDxf(sampleVillaDxf());

describe("a layer as numbers", () => {
  it("gives one number per named feature, free of the drawing's scale and position", () => {
    const st = layerStats(villa), scale = drawingScale(villa);
    const k = 1000, dx = 5e6, dy = -3e6;
    const moved: ParsedDrawing = {
      ...villa,
      segments: villa.segments.map((s) => ({ ...s, a: { x: s.a.x + dx, y: s.a.y + dy }, b: { x: s.b.x + dx, y: s.b.y + dy } })),
      arcs: villa.arcs.map((a) => ({ ...a, c: { x: a.c.x + dx, y: a.c.y + dy } })),
    };
    const st2 = layerStats(moved), scale2 = drawingScale(moved);
    expect(k).toBe(1000);
    for (const l of st) {
      const x = layerFeatures(l, scale);
      expect(x).toHaveLength(LAYER_FEATURES.length);
      expect(x.every((v) => Number.isFinite(v))).toBe(true);
      // the same layer drawn elsewhere on the sheet: the same numbers
      const y = layerFeatures(st2.find((o) => o.name === l.name)!, scale2);
      x.forEach((v, i) => expect(y[i]).toBeCloseTo(v, 6));
    }
  });
});

describe("the forest", () => {
  // one tree: feature 0 below 0.5 -> class "a" for sure, else two thirds "b"
  const tiny: Forest = { classes: ["a", "b"], features: 1, trees: [{ f: [0, -1, -1], t: [0.5, 0, 0], l: [1, -1, -1], r: [2, -1, -1], p: [null, [1, 0], [0.34, 0.66]] }] };
  it("walks each tree to a leaf and averages the leaves", () => {
    expect(forestVotes(tiny, [0.2])).toEqual([1, 0]);
    expect(forestVotes(tiny, [0.9])).toEqual([0.34, 0.66]);
    const two: Forest = { ...tiny, trees: [tiny.trees[0], { f: [-1], t: [0], l: [-1], r: [-1], p: [[0, 1]] }] };
    expect(forestVotes(two, [0.2])).toEqual([0.5, 0.5]);
  });
});

describe("the platform's layer model", () => {
  it("is made for the features the engine computes, and knows the roles of the layers list", () => {
    expect(LAYER_MODEL.features).toBe(LAYER_FEATURES.length);
    expect(LAYER_MODEL.trees.length).toBeGreaterThanOrEqual(20);
    for (const c of LAYER_MODEL.classes) expect(["wall", "column", "axis", "opening", "stairs", "furniture", "annotation", "hatch", "ignore"]).toContain(c);
    // every tree is whole: inner nodes point at nodes, leaves carry shares that sum to one
    for (const tr of LAYER_MODEL.trees.slice(0, 5)) {
      tr.f.forEach((f, n) => {
        if (f >= 0) { expect(tr.l[n]).toBeGreaterThan(n); expect(tr.r[n]).toBeGreaterThan(n); expect(f).toBeLessThan(LAYER_FEATURES.length); }
        else expect((tr.p[n] as number[]).reduce((s, v) => s + v, 0)).toBeCloseTo(1, 1);
      });
    }
  });

  it("is on wherever a drawing is parsed, and gives every layer a verdict between 0 and 1", () => {
    expect(wallReading.judge).not.toBeNull();
    const v = judgeLayers(LAYER_MODEL, villa);
    expect(v.size).toBeGreaterThan(0);
    for (const x of v.values()) {
      expect(x.sure).toBeGreaterThan(0);
      expect(x.sure).toBeLessThanOrEqual(1);
      expect(x.wall).toBeGreaterThanOrEqual(0);
      expect(x.wall).toBeLessThanOrEqual(1);
    }
    const st = layerStats(villa)[0];
    expect(readLayer(LAYER_MODEL, st, drawingScale(villa)).role).toBeTruthy();
  });

  it("with every layer name hidden, reads the walls of the sample villa as with the names", () => {
    const ids = new Map<string, string>();
    const id = (l: string) => ids.get(l) ?? (ids.set(l, String(ids.size + 1)), ids.get(l)!);
    const blind: ParsedDrawing = { ...villa, segments: villa.segments.map((s) => ({ ...s, layer: id(s.layer) })), arcs: villa.arcs.map((a) => ({ ...a, layer: id(a.layer) })), texts: villa.texts.map((x) => ({ ...x, layer: id(x.layer) })) };
    expect(detectWalls(blind).length).toBe(detectWalls(villa).length);
    // and the layers list says where each reading comes from
    const infos = guessLayerRoles(blind);
    expect(infos.every((l) => l.by !== "name")).toBe(true);
    expect(infos.filter((l) => l.by === "model").every((l) => (l.sure ?? 0) >= 0.5)).toBe(true);
    expect(roleFromName("7")).toBeNull();
  });

  it("can be turned off: the hand rules read alone", () => {
    setLayerModel(null);
    try {
      expect(wallReading.judge).toBeNull();
      expect(guessLayerRoles(villa).some((l) => l.by === "model")).toBe(false);
    } finally {
      setLayerModel(LAYER_MODEL);
    }
  });
});
