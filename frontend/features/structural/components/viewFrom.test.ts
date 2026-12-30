import { describe, expect, it } from "vitest";
import type { Solid } from "../engine/solids";
import { COLOR, viewFrom } from "./viewFrom";

/** eight floors of 15 × 16 m, 3.2 m each, on a raft */
const box = (storey: number, cz: number, sz: number): Solid => ({ kind: storey < 0 ? "footing" : "slab", cx: 7.5, cy: 8, cz, sx: 15, sy: 16, sz, rot: 0, storey, label: `S ${storey}` });
const tower = [box(-1, -0.4, 0.8), ...Array.from({ length: 8 }, (_, k) => box(k, 3.2 * (k + 1) - 0.15, 0.3))];
/** how much of the picture's height 16 m take, at the view's angle of 42° */
const share = (away: number) => 16 / (2 * away * Math.tan((21 * Math.PI) / 180));

describe("P-304: one floor is looked at by itself", () => {
  it("P-304: from below, one floor fills the picture and is wholly in it; the whole building is seen from where it was", () => {
    const one = viewFrom("bottom", tower, 5), floor = 3.2 * 6 - 0.3, all = viewFrom("bottom", tower, null);
    expect(one.at[1]).toBeLessThan(floor);
    expect(share(floor - one.at[1])).toBeGreaterThan(0.7);
    expect(share(floor - one.at[1])).toBeLessThan(1);
    expect(one.to[1]).toBeCloseTo(3.2 * 6 - 0.15, 6);
    // the whole building: under its raft, looking at its middle, as before
    expect(all.at[1]).toBeCloseTo(-0.8 - 1.1 * 25.6 * 1.2, 6);
    expect(all.to[1]).toBeCloseTo(12.8, 6);
    const iso = viewFrom("iso", tower, null).at, d = 1.1 * 25.6;
    [d * 0.85, 25.6 * 0.6 + d * 0.55, d * 0.95].forEach((v, k) => expect(iso[k]).toBeCloseTo(v, 6));
  });

  it("P-304: the ribs stand out from the topping over them", () => {
    const light = (c: number) => 0.299 * (c >> 16) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255);
    expect(light(COLOR.slab) - light(COLOR.rib)).toBeGreaterThan(50); // (it was 13 of 255)
  });
});
