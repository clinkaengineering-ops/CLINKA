import { describe, expect, it } from "vitest";
import { floorEnd, sameLanes, stairWell } from "./stairEnds";
import { landingBeamSolid, stairSolids, stairWaists } from "./solids";
import { stairSupports } from "./stairSupports";
import type { Flight, Stair } from "./stairs";
import type { Layout } from "./types";

// a hall 12 m deep with a dog-leg stair whose half-way landing stands against the outer wall at x = 12 m
const lane = (y: number): Flight => ({ dir: "X", min: { x: 8300, y }, max: { x: 10700, y: y + 1100 }, treads: 9, going: 300, width: 1100 });
const stair = (a: number, b: number): Stair => ({ id: "ST1", flights: [lane(a), lane(b)], min: { x: 7200, y: 0 }, max: { x: 11800, y: 2500 } });
const layout = {
  grid: { x: [0, 7000, 12000].map((pos) => ({ pos })), y: [0, 2500, 6000].map((pos) => ({ pos })) }, inside: [[true, true], [true, true]],
  beams: [{ id: "B7", axis: "Y", a: { x: 7000, y: 0 }, b: { x: 7000, y: 2500 } }, { id: "B12", axis: "Y", a: { x: 12000, y: 0 }, b: { x: 12000, y: 2500 } }],
  columns: [{ id: "C1", at: { x: 7000, y: 0 } }, { id: "C2", at: { x: 7000, y: 2500 } }, { id: "C3", at: { x: 12000, y: 0 } }, { id: "C4", at: { x: 12000, y: 2500 } }],
} as unknown as Layout;

describe("the two ends of a dog-leg stair", () => {
  it("P-254: the flights arrive at the floor, not in the air, and the floor's own landing is not cut out", () => {
    const s = stair(0, 1400), end = floorEnd(s, layout);
    expect(end).toBe("lo");
    const well = stairWell(s, end);
    expect([well.min.x, well.max.x]).toEqual([8300, 11800]);
    const steps = stairSolids(s, 160, 0, 3.2, 0, end), first = steps[0], last = steps[steps.length - 1];
    // foot and head both at the floor's end, the half-way landing at the wall
    expect(first.cx).toBeLessThan(8.7);
    expect(last.cx).toBeLessThan(8.7);
    expect(steps.find((q) => q.sy > 2)!.cx).toBeGreaterThan(10.7);
    // a stair in the middle of a wide floor tells nothing: as before
    const middle = { ...s, flights: s.flights.map((f) => ({ ...f, min: { ...f.min, x: f.min.x - 3500 }, max: { ...f.max, x: f.max.x - 3500 } })), min: { x: 3700, y: 0 }, max: { x: 8300, y: 2500 } };
    expect(floorEnd(middle, layout)).toBeNull();
    expect(stairWell(middle, null)).toEqual({ min: middle.min, max: middle.max });
  });
  it("P-254: the foot rests on the floor's beam and the landing beam on the wall's columns, though the wall's beam is nearer", () => {
    const u = stairSupports(stair(0, 1400), { wu: 16, span: 3800 }, layout)!;
    expect(u.floor!.beam).toBe("B7");
    expect(u.ends.map((e) => e.column)).toEqual(["C3", "C4"]);
  });
  it("P-254: every storey is climbed in the same lane, whatever order its plan lists the flights in", () => {
    const all = [stair(0, 1400), stair(1400, 0), stair(1400, 0)];
    expect(all.map((s) => sameLanes(s, all).flights[0].min.y)).toEqual([1400, 1400, 1400]);
  });
  it("P-272: the 3D shows the landing's beam, under the landing on the wall's side", () => {
    const [q] = landingBeamSolid(stair(0, 1400), { b: 250, h: 400 }, 0, 3.2, 0, "lo");
    // the landing is half-way up; the beam hangs under it at the far side: 10.7 + 1.1 m
    expect(q.cx).toBeCloseTo(11.8, 3);
    expect(q.cz + q.sz / 2).toBeCloseTo(1.6, 3);
    expect(q.sy).toBeCloseTo(2.5, 3);
    // which end the stair starts from is not known: nothing is shown in a guessed place
    expect(landingBeamSolid(stair(0, 1400), { b: 250, h: 400 }, 0, 3.2, 0, null)).toEqual([]);
  });
  it("P-277: under every flight a waist climbs with the steps, its top through their inner corners", () => {
    const s = stair(0, 1400), steps = stairSolids(s, 160, 0, 3.2, 0, "lo").filter((q) => q.sx < 1), waists = stairWaists(s, 160, 0, 3.2, 0, "lo");
    expect(waists).toHaveLength(2);
    // the two flights climb opposite ways, at the slope of 9 risers of 0.16 m over 2.4 m
    expect(waists.map((q) => q.rise!.axis)).toEqual(["x", "x"]);
    expect(waists[0].rise!.angle).toBeCloseTo(-waists[1].rise!.angle, 9);
    expect(Math.abs(Math.tan(waists[0].rise!.angle))).toBeCloseTo((9 * 0.16) / 2.4, 9);
    for (const q of waists) {
      const a = q.rise!.angle, w = q.sz, mine = steps.filter((p) => Math.abs(p.cy - q.cy) < 1e-9);
      expect(mine.length).toBe(9);
      // the height of its top plane over a point of the plan
      const top = (x: number) => q.cz + ((x - q.cx + (w / 2) * Math.sin(a)) / Math.cos(a)) * Math.sin(a) + (w / 2) * Math.cos(a);
      for (const p of mine) {
        const rise = p.sz - w, low = p.cx - (Math.sign(a) * p.sx) / 2;
        expect(top(low)).toBeCloseTo(p.cz + p.sz / 2 - rise, 6);
      }
    }
    // a stair whose flights turn is left as it was
    const turn = { ...s, flights: [s.flights[0], { ...s.flights[1], dir: "Y" as const }] };
    expect(stairWaists(turn, 160, 0, 3.2, 0, "lo")).toEqual([]);
  });
});
