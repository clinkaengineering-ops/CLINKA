import { describe, expect, it } from "vitest";
import { findFence, lessFence, withoutFence } from "./fence";
import type { Wall } from "./types";

const H = (x0: number, x1: number, y: number): Wall => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: 200, orientation: "H" });
const V = (x: number, y0: number, y1: number): Wall => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: 200, orientation: "V" });
/** a house of rooms, 18 × 12 m, its corner at (x, y) */
const house = (x: number, y: number) => [
  H(x, x + 18000, y), H(x, x + 18000, y + 12000), V(x, y, y + 12000), V(x + 18000, y, y + 12000),
  V(x + 6000, y, y + 12000), V(x + 12000, y, y + 12000), H(x, x + 6000, y + 5000), H(x + 6000, x + 12000, y + 7000), H(x + 12000, x + 18000, y + 6000),
];
const plot = (w: number, h: number) => [H(0, w, 0), H(0, w, h), V(0, 0, h), V(w, 0, h)];
const length = (l: Wall[]) => l.reduce((s, w) => s + Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), 0);

describe("the plot's fence", () => {
  it("is told from the building by the setback round it, and leaves the building whole", () => {
    const f = findFence([...plot(24000, 18000), ...house(3000, 3000)])!;
    expect(f.walls).toEqual(house(3000, 3000));
    expect(length(f.fence)).toBe(84000);
  });

  it("keeps the piece an annex is built against, and drops the length between two gates", () => {
    // an annex in the top right corner, 6 × 5 m; the right side broken by two gates with their posts
    const annex = [V(26000, 15000, 20000), H(26000, 32000, 15000)];
    const right = [V(32000, 15000, 20000), V(32000, 5000, 10000), H(31000, 32000, 5000), H(31000, 32000, 10000), V(32000, 0, 2500)];
    const f = findFence([H(0, 32000, 0), H(0, 32000, 20000), V(0, 0, 20000), ...right, ...house(3000, 3000), ...annex])!;
    expect(f.walls).toEqual(expect.arrayContaining([...house(3000, 3000), ...annex, H(26000, 32000, 20000), V(32000, 15000, 20000)]));
    expect(f.walls).toHaveLength(9 + 2 + 2);
  });

  it("is not told where the outer wall may be the building's own", () => {
    // a building alone; a house on the boundary of two sides
    expect(findFence(house(0, 0))).toBeNull();
    expect(findFence([...plot(21000, 15000), ...house(0, 0)])).toBeNull();
    // an open-plan tower: its core far behind the façade
    expect(findFence([...plot(58000, 52000), ...house(20000, 20000)])).toBeNull();
    // a gallery all round, its outer wall on columns
    const cols = [6000, 12000, 18000].flatMap((v) => [{ x: v, y: 0 }, { x: v, y: 18000 }]).concat([4500, 9000, 13500].flatMap((v) => [{ x: 0, y: v }, { x: 24000, y: v }]));
    expect(findFence([...plot(24000, 18000), ...house(3000, 3000)], cols)).toBeNull();
  });

  it("is not told where columns stand in the outer wall, though none was read: gaps of a column's width", () => {
    const cut = (l: number, at: (a: number, b: number) => Wall) => [0, 1, 2, 3].map((k) => at((k * l) / 4 + (k ? 250 : 0), ((k + 1) * l) / 4 - (k < 3 ? 250 : 0)));
    const gallery = [...cut(24000, (a, b) => H(a, b, 0)), ...cut(24000, (a, b) => H(a, b, 18000)), ...cut(18000, (a, b) => V(0, a, b)), ...cut(18000, (a, b) => V(24000, a, b))];
    expect(findFence([...gallery, ...house(3000, 3000)])).toBeNull();
  });

  it("leaves the piers of an entrance alone on the side the plot is open", () => {
    // the plot open below, the house's entrance piers standing on the same line as the fence's ends
    const piers = [H(7000, 8000, 0), V(8000, 0, 2000), H(12000, 13000, 0), V(12000, 0, 2000)];
    const f = findFence([H(0, 24000, 18000), V(0, 0, 18000), V(24000, 0, 18000), ...house(3000, 3000), ...piers])!;
    expect(f.walls).toEqual(expect.arrayContaining([...house(3000, 3000), ...piers]));
    expect(f.fence).toHaveLength(3);
  });

  it("takes its own lines out of the outline, and cuts one that goes on past it", () => {
    const line = (x0: number, x1: number, y: number) => ({ a: { x: x0, y }, b: { x: x1, y }, layer: "WALL" });
    const fence = [H(0, 20000, 0), H(23000, 30000, 0)];
    expect(withoutFence([line(0, 20000, 100), line(3000, 21000, 3000)], fence)).toEqual([line(3000, 21000, 3000)]);
    expect(withoutFence([line(0, 36000, -100)], [H(0, 30000, 0)])).toEqual([line(30300, 36000, -100)]);
    expect(withoutFence([line(19900, 23100, 100)], fence)).toEqual([]); // the gate between two pieces
    expect(withoutFence([line(0, 9000, 0)], [])).toEqual([line(0, 9000, 0)]);
    expect(lessFence({ walls: house(0, 0), edges: [], offAxis: [] }, [])).toBeNull();
  });
});
