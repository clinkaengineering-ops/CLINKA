import { describe, expect, it } from "vitest";
import { quarterTurn, scanLines, skewOf, turnBack, whiten, type Gray } from "./scanImage";
import { backdropOf, catchPoint, columnUnder, planWalls, scanProjectKey, tracedDrawing, wallUnder, withScale, type ScanSource, type TracedWall } from "./scanTrace";
import { readPlan } from "./planLayout";

const MM = 12.5; // 1:100 at about 200 dpi
/** a page with a building of 12 × 9 m on it: outer walls 250, one inner wall 120, a column 300 × 600 — drawn turned by `deg` under uneven light */
function page(deg = 0, dirty = false): Gray {
  const w = 1240, h = 1000, px = new Uint8Array(w * h);
  const lines: [number, number, number, number][] = [];
  const box = (x0: number, y0: number, x1: number, y1: number) => lines.push([x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]);
  box(130, 130, 1110, 870); box(150, 150, 1090, 850); // faces 20 px = 250 mm apart
  lines.push([600, 150, 600, 850], [609.6, 150, 609.6, 850]); // 120 mm
  box(300, 400, 324, 448); // 300 × 600
  box(800, 600, 856, 616); lines.push([780, 100, 780, 900], [828, 60, 828, 940], [100, 608, 1140, 608]); // 700 × 200 with its axes through it
  box(200, 700, 270, 716); lines.push([100, 713, 1140, 713], [204, 60, 204, 940]); // 875 × 200 with axes almost on two faces
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // the pixel on the straight drawing
    const dx = x - w / 2, dy = y - h / 2, u = dx * c + dy * s + w / 2, v = -dx * s + dy * c + h / 2;
    let d = 9;
    for (const [ax, ay, bx, by] of lines) {
      const lo = ax === bx ? Math.min(ay, by) : Math.min(ax, bx), hi = ax === bx ? Math.max(ay, by) : Math.max(ax, bx), along = ax === bx ? v : u;
      if (along >= lo - 1 && along <= hi + 1) d = Math.min(d, Math.abs(ax === bx ? u - ax : v - ay));
    }
    const paper = dirty ? 150 + (90 * x) / w : 255, ink = d < 0.6 ? 1 : d < 1.6 ? 1.6 - d : 0;
    px[y * w + x] = Math.max(0, Math.min(255, paper * (1 - ink * (dirty ? 0.65 : 1)) + (dirty ? (rnd() - 0.5) * 24 : 0)));
  }
  return { w, h, px };
}
const has = (ls: ReturnType<typeof scanLines>, o: "H" | "V", c: number, tol = 1.2) => ls.some((l) => l.o === o && Math.abs(l.c - c) <= tol && l.hi - l.lo > 600);

describe("a scanned sheet made straight", () => {
  it("takes out the turn of the page under uneven light, to a few hundredths of a degree", () => {
    for (const deg of [1.7, -2.4]) {
      const g = whiten(page(deg, true)), k = skewOf(g);
      expect(Math.abs(k - deg)).toBeLessThan(0.05);
      const ls = scanLines(turnBack(g, k));
      // the four faces of the two long walls, as far apart as drawn
      const ys = ls.filter((l) => l.o === "H" && l.hi - l.lo > 800).map((l) => l.c).sort((a, b) => a - b);
      expect(ys.length).toBeGreaterThanOrEqual(4);
      expect(ys[ys.length - 1] - ys[0]).toBeCloseTo(740, -0.5);
    }
  });
  it("leaves a straight page and an empty one alone", () => {
    expect(skewOf(page(0))).toBe(0);
    expect(skewOf({ w: 200, h: 200, px: new Uint8Array(40000).fill(255) })).toBe(0);
  });
  it("finds the faces of the walls where they are, and turns a page a quarter", () => {
    const ls = scanLines(page(0));
    for (const c of [130, 150, 850, 870]) expect(has(ls, "H", c + 0.5), `H ${c}`).toBe(true);
    for (const c of [130, 150, 600, 1090, 1110]) expect(has(ls, "V", c + 0.5), `V ${c}`).toBe(true);
    const q = quarterTurn(page(0));
    expect([q.w, q.h]).toEqual([1000, 1240]);
    expect(has(scanLines(q), "H", 130.5)).toBe(true);
  });
});

describe("what is drawn over it", () => {
  const sheet = page(0), lines = scanLines(sheet);
  it("a wall clicked roughly takes its place and thickness from its two faces", () => {
    const outer = wallUnder(lines, { x: 140, y: 136 }, { x: 1100, y: 144 }, MM)!;
    expect(outer.a.y).toBeCloseTo(140.5, 0);
    expect(Math.abs(outer.t * MM - 250)).toBeLessThan(10);
    const inner = wallUnder(lines, { x: 607, y: 150 }, { x: 603, y: 850 }, MM)!;
    expect(Math.abs(inner.t * MM - 120)).toBeLessThan(12);
  });
  it("no pair of faces under the clicks: no wall is made up", () => {
    expect(wallUnder(lines, { x: 200, y: 300 }, { x: 550, y: 300 }, MM)).toBeNull();
    expect(wallUnder(lines, { x: 200, y: 200 }, { x: 550, y: 500 }, MM)).toBeNull();
  });
  it("a column with its axes through it is the whole column, not a quarter of it", () => {
    for (const p of [{ x: 829, y: 609 }, { x: 806, y: 604 }]) {
      const c = columnUnder(sheet, p, MM)!;
      expect([Math.round((c.w * MM) / 50) * 50, Math.round((c.h * MM) / 50) * 50]).toEqual([700, 200]);
    }
    const c = columnUnder(sheet, { x: 240, y: 707 }, MM)!;
    expect(Math.abs(c.w * MM - 875)).toBeLessThan(26);
    expect(Math.abs(c.h * MM - 200)).toBeLessThan(26);
  });
  it("a column is the rectangle round the click; a room is not a column", () => {
    const c = columnUnder(sheet, { x: 310, y: 420 }, MM)!;
    expect(Math.round((c.w * MM) / 50) * 50).toBe(300);
    expect(Math.round((c.h * MM) / 50) * 50).toBe(600);
    expect(columnUnder(sheet, { x: 700, y: 300 }, MM)).toBeNull();
  });
  it("the pointer catches the end of a drawn wall before the picture, a crossing before a line, and nothing far off", () => {
    const wall: TracedWall = { a: { x: 128, y: 133 }, b: { x: 128, y: 500 }, t: 20, seen: true };
    expect(catchPoint(lines, [wall], { x: 131, y: 131 }, 12).p).toEqual(wall.a);
    const cross = catchPoint(lines, [], { x: 133, y: 127 }, 12).p;
    expect(Math.hypot(cross.x - 130.5, cross.y - 130.5)).toBeLessThan(1.5);
    expect(catchPoint(lines, [], { x: 450, y: 300 }, 12)).toEqual({ p: { x: 450, y: 300 }, on: false });
  });

  const corners = [{ x: 140, y: 140 }, { x: 1100, y: 140 }, { x: 1100, y: 860 }, { x: 140, y: 860 }];
  const walls: TracedWall[] = [
    ...corners.map((a, i) => wallUnder(lines, a, corners[(i + 1) % 4], MM)!),
    // the inner wall stops at the faces of the outer ones, as it is drawn
    wallUnder(lines, { x: 605, y: 151 }, { x: 605, y: 849 }, MM)!,
  ];
  it("walls that stop at another wall's face reach its centre line", () => {
    const w = planWalls(walls, MM);
    const top = w[0].a.y, bottom = w[2].a.y;
    expect([w[4].a.y, w[4].b.y]).toEqual([top, bottom]);
    expect(top - bottom).toBeCloseTo(9000, -2);
  });
  it("the platform reads back exactly the walls and columns that were drawn", () => {
    const columns = [[200, 200], [500, 200], [200, 700], [500, 700], [800, 700]].map(([x, y]) => ({ at: { x, y }, w: 24, h: 48, seen: true }));
    const d = tracedDrawing({ mm: MM, walls, columns })!;
    const plan = readPlan("scan.png", "", d);
    expect(plan.walls).toHaveLength(5);
    expect(plan.walls.map((w) => w.thickness).sort((a, b) => a - b)).toEqual([120, 250, 250, 250, 250]);
    expect(plan.offAxis).toHaveLength(0);
    expect(plan.archColumns).toHaveLength(5);
    expect(plan.archColumns[0]).toMatchObject({ w: 300, h: 600 });
  });
  it("a wall drawn at an angle is read as a sloped wall", () => {
    const d = tracedDrawing({ mm: MM, walls: [...walls, { a: { x: 700, y: 300 }, b: { x: 1000, y: 600 }, t: 20, seen: false }], columns: [] })!;
    const plan = readPlan("scan.png", "", d);
    expect(plan.walls).toHaveLength(5);
    expect(plan.offAxis.length).toBeGreaterThan(0);
    expect(plan.offAxis[0].thickness).toBeCloseTo(250, -1);
  });

  const source: ScanSource = { name: "Plan.JPG", hash: "ab12", href: "data:,", w: 1240, h: 1000, turned: 0, lines, mm: MM, walls, columns: [] };
  it("the picture lies under the drawing: a face of a wall is on a line of the picture", () => {
    const b = backdropOf(source)!, d = tracedDrawing(source)!;
    const y = Math.max(...d.segments.map((s) => s.a.y));
    expect(b.lines.some((l) => Math.abs(l.a.y - y) < 15 && Math.abs(l.b.y - y) < 15)).toBe(true);
    expect(backdropOf({ ...source, mm: null })).toBeNull();
    expect(tracedDrawing({ ...source, mm: null })).toBeNull();
  });
  it("a corrected scale: a typed thickness stays, a thickness seen on the picture follows", () => {
    const s = withScale({ ...source, walls: [{ ...walls[0], t: 20, seen: true }, { ...walls[1], t: 20, seen: false }] }, 25);
    expect(s.walls.map((w) => w.t * s.mm!)).toEqual([500, 250]);
  });
  it("the project: an inner wall more is the same one; another building over the same picture is not", () => {
    const key = (w: TracedWall[]) => scanProjectKey(source, tracedDrawing({ ...source, walls: w })!);
    expect(key(walls.slice(0, 4))).toBe(key(walls));
    // counted: the outer wall corrected by 30 cm is still it, another building over the picture is not
    const counted = { ...source, counted: { key: "K", walls, mm: MM } };
    const moved = walls.map((w) => (w.a.x > 1000 && w.b.x > 1000 ? { ...w, a: { ...w.a, x: w.a.x + 24 }, b: { ...w.b, x: w.b.x + 24 } } : w));
    const keyed = (w: TracedWall[], mm = MM) => scanProjectKey({ ...counted, walls: w, mm }, tracedDrawing({ ...counted, walls: w, mm })!);
    expect(key(moved)).not.toBe(key(walls));
    expect(keyed(moved)).toBe("K");
    expect(keyed(walls.map((w) => ({ ...w, a: { x: w.a.x * 0.6, y: w.a.y }, b: { x: w.b.x * 0.6, y: w.b.y } })))).not.toBe("K");
    expect(keyed(walls, MM * 2)).not.toBe("K");
    expect(key(walls.map((w) => ({ ...w, a: { x: w.a.x * 0.6, y: w.a.y }, b: { x: w.b.x * 0.6, y: w.b.y } })))).not.toBe(key(walls));
    expect(scanProjectKey({ ...source, hash: "cd34" }, tracedDrawing(source)!)).not.toBe(key(walls));
  });
});
