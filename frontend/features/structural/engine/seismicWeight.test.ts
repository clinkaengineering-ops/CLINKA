// The weight the earthquake's force is taken from is the building's: what the 3-D model carries on each floor (P-312).
import { describe, expect, it } from "vitest";
import { buildModel, type BuildingModel } from "./buildingModel";
import { cantileverWeight } from "./seismicWeight";
import { designStructure } from "./design";
import { designLateral } from "./lateral";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Cantilever } from "./cantilevers";
import type { DesignInputs, DesignResult, Layout, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const xs = [0, 5000, 10000, 15000], ys = [0, 5000, 10000];
const walls: Wall[] = [...ys.map((y) => wall(0, y, 15000, y)), ...xs.map((x) => wall(x, 0, x, 10000))];
const inputs = { ...TEST_INPUTS, floors: 5, floorHeight: 3000, buildingType: "residential", system: "solid", profile: "EG" } as DesignInputs;
const plain = proposeLayout(walls, [], inputs, { gridX: xs, gridY: ys });
/** a balcony along the whole of every outer beam at the bottom */
const balconies: Cantilever[] = plain.beams
  .filter((b) => b.a.y < 100 && b.b.y < 100)
  .map((b, k) => ({ id: `K${k + 1}`, beamId: b.id, side: "-Y", min: { x: Math.min(b.a.x, b.b.x), y: -1400 }, max: { x: Math.max(b.a.x, b.b.x), y: 0 }, projection: 1400, length: b.length })) as Cantilever[];
const withBalconies: Layout = { ...plain, cantilevers: balconies };
const withLift: Layout = { ...plain, openings: [{ at: { x: 7500, y: 7500 }, w: 2000, h: 2000, kind: "lift" }] } as Layout;

/** kN a storey of the model weighs, with a quarter of the live load */
function storeyOf(model: BuildingModel, i: number): number {
  let w = 0;
  for (const p of ["DEAD", "SDL", "LIVE"] as const) model.loads[p].strips.forEach((list, k) => { if (model.members[k].storey === i) for (const s of list) w += ((s.wa + s.wb) / 2) * (s.b - s.a) * (p === "LIVE" ? 0.25 : 1); });
  return w;
}
const storeys = (d: DesignResult) => d.lateral!.storeys.map((s) => s.w);

describe("the building's weight in the earthquake", () => {
  const base = designStructure(plain, inputs), balc = designStructure(withBalconies, inputs), lift = designStructure(withLift, inputs);

  it.each([["a plain building", plain, base], ["one with balconies", withBalconies, balc], ["one with a lift's concrete walls", withLift, lift]] as [string, Layout, DesignResult][])("%s: every typical floor weighs what the 3-D model carries there", (_, l, d) => {
    const model = buildModel(l, d, inputs);
    for (let i = 0; i < inputs.floors - 1; i++) expect(storeys(d)[i] / storeyOf(model, i)).toBeGreaterThan(0.97);
    for (let i = 0; i < inputs.floors - 1; i++) expect(storeys(d)[i] / storeyOf(model, i)).toBeLessThan(1.06);
  });

  it("the balconies are in it on every floor but the roof, and raise the force", () => {
    expect(balconies.length).toBeGreaterThan(0);
    const one = balconies.reduce((s, c) => s + cantileverWeight(c, balc.slabThickness, inputs, 0.25), 0);
    expect(one).toBeGreaterThan(100);
    expect(storeys(balc)[1] - storeys(base)[1]).toBeGreaterThan(0.9 * one);
    expect(balc.lateral!.baseShearSeismic).toBeGreaterThan(base.lateral!.baseShearSeismic);
  });

  it("the lift's concrete walls are in it", () => {
    expect(lift.lateral!.walls.length).toBe(4);
    const t = 0.25, one = 4 * 2.5 * t * 3 * 25;
    // (the same columns and beams: with the walls the building needs smaller ones)
    const opts = { zone: 3 as const, soil: "C" as const, windSpeed: 33 }, w = (l: Layout) => designLateral(l, base, inputs, opts).storeys[1].w;
    expect(w(withLift) - w(plain)).toBeGreaterThan(0.6 * one);
  });

  it("columns that grew after the floor was counted weigh what they are", () => {
    const opts = { zone: 3 as const, soil: "C" as const, windSpeed: 33 };
    const bigger = { ...base, columns: base.columns.map((c) => ({ ...c, t: c.t + 400 })) };
    const more = base.columns.reduce((s, c) => s + (c.b / 1000) * 0.4 * 3 * 25, 0);
    expect(designLateral(plain, bigger, inputs, opts).storeys[0].w - designLateral(plain, base, inputs, opts).storeys[0].w).toBeGreaterThan(0.95 * more);
  });

  it("a pool stands on the terrace, a storey below the ceiling of rooms on the roof", () => {
    const opts = { zone: 3 as const, soil: "C" as const, windSpeed: 33 }, last = inputs.floors - 1;
    const w = (I: DesignInputs, pool?: number) => designLateral(plain, base, I, { ...opts, pool }).storeys.map((s) => s.w);
    const rooms = { ...inputs, site: { rooms: true } } as unknown as DesignInputs;
    expect(w(inputs, 700)[last] - w(inputs)[last]).toBeCloseTo(700, -1);
    expect(w(rooms, 700)[last] - w(rooms)[last]).toBeCloseTo(0, 0);
    expect(w(rooms, 700)[last - 1] - w(rooms)[last - 1]).toBeCloseTo(700, -1);
  });
});
