import { describe, expect, it } from "vitest";
import type { Stair } from "./stairs";
import { storeyFromStairs } from "./stairStorey";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs } from "./types";

const flight = (x: number, treads: number) => ({ dir: "Y" as const, min: { x, y: 0 }, max: { x: x + 1200, y: treads * 280 }, treads, going: 280, width: 1200 });
const stair = (treads: number, flights = 2): Stair => ({ id: "ST1", flights: Array.from({ length: flights }, (_, k) => flight(k * 1300, treads)), min: { x: 0, y: 0 }, max: { x: 2500, y: 4000 } });
const at = (floorHeight: number, more: Partial<DesignInputs> = {}) => ({ ...TEST_INPUTS, floors: 3, floorHeight, groundHeight: undefined, ...more }) as DesignInputs;

describe("the storey's height from the steps drawn", () => {
  it("P-176: 24 risers in 3.00 m are 125 mm: a height that suits them is offered, with the range it was taken from", () => {
    expect(storeyFromStairs([stair(11)], at(3000))).toEqual({ height: 3800, min: 3400, max: 4550, risers: 24, riser: 125, fromLevels: false });
  });
  it("what the drawing's own section says is offered before a guess, when the steps suit it", () => {
    expect(storeyFromStairs([stair(11)], at(3000), 3600)).toMatchObject({ height: 3600, fromLevels: true });
    expect(storeyFromStairs([stair(11)], at(3000), 3000)).toMatchObject({ height: 3800, fromLevels: false });
  });
  it("the height offered puts the question to rest", () => {
    const h = storeyFromStairs([stair(11)], at(3000))!.height;
    expect(storeyFromStairs([stair(11)], at(h))).toBeNull();
  });
  it("nothing is offered when the steps suit, one flight only is seen, each storey was given, or no height suits all", () => {
    expect(storeyFromStairs([stair(8)], at(3000))).toBeNull();
    expect(storeyFromStairs([stair(11, 1)], at(3000))).toBeNull();
    expect(storeyFromStairs([stair(11)], at(3000, { storeyHeights: [3000, 3000, 3000] }))).toBeNull();
    expect(storeyFromStairs([stair(11), stair(5)], at(3000))).toBeNull();
    expect(storeyFromStairs([stair(23)], at(3000))).toBeNull();
    expect(storeyFromStairs([stair(6)], at(3000))).toBeNull(); // 14 risers: half of the stair was seen
    expect(storeyFromStairs(undefined, at(3000))).toBeNull();
  });
});
