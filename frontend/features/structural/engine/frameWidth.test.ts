// DS-21: a hidden beam wider than its column can hold is named, where the frames alone carry the earthquake.
import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { frameBeamWidth, wideOnColumns } from "./frameWidth";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const bays = (s: number) => [0, 1, 2, 3].flatMap((k) => [wall(0, k * s, 3 * s, k * s), wall(k * s, 0, k * s, 3 * s)]);
const build = (o: Partial<DesignInputs>, s = 5000) => {
  const inputs = { ...TEST_INPUTS, floors: 4, seismicZone: "3", ...o } as DesignInputs, L = proposeLayout(bays(s), [], inputs);
  return { L, r: designStructure(L, inputs) };
};
const said = (w: string[]) => w.find((x) => x.startsWith("frame-wide-beams:"))?.split(":")[1].split("، ") ?? [];

describe("DS-21: beams too wide for the columns of an earthquake frame", () => {
  it("the limit by hand: column 300, beam 250 deep → 550; column 200, beam 600 deep → 400", () => {
    expect(frameBeamWidth(300, 250)).toBe(550);
    expect(frameBeamWidth(200, 600)).toBe(400);
  });
  it("a hollow-block building with no concrete walls names every such beam, and only them", () => {
    const { L, r } = build({ system: "hourdi" });
    const ids = said(r.warnings);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toEqual(wideOnColumns(L, r));
    for (const id of ids) expect(r.beams.find((b) => b.id === id)!.b).toBeGreaterThan(550);
  });
  it("dropped beams as wide as the wall are not named", () => {
    expect(said(build({ system: "solid" }).r.warnings)).toEqual([]);
  });
});
