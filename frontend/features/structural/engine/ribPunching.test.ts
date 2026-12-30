// P-307: punching round a column that stands inside a hollow-block panel.
import { describe, expect, it } from "vitest";
import { withCode } from "./codes/active";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { headsInBlocks, RIB_SPACING, RIB_W, solidShare, type RibHead } from "./hourdi";
import { barSchedule } from "./bbs";
import { columnLevels } from "./levels";
import { flexureSteel } from "./design";
import { ribGridOf, settleRibs, solveRibs, type RibLine } from "./grillage";
import { headBarCut, punchInRibs, type InsideColumn, type InsideFloor } from "./ribPunching";
import { ribSolids } from "./solids";
import { TEST_INPUTS } from "./testInputs";
import type { BeamDesign, Layout, SlabDesign, SlabPanel } from "./types";

const inputs = { ...TEST_INPUTS, system: "hourdi" as const, floors: 3, liveLoad: 3 };

/** 3 × 3 bays of 4 × 4 m, the four about C11 one panel (P00) with no beam to the column in its middle */
function floor(bay = 4000): Layout {
  const xs = [0, 1, 2, 3].map((k) => k * bay), n = 3, columns = [], slabs = [], beams = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) columns.push({ id: `C${i}${j}`, xi: i, yi: j, at: { x: xs[i], y: xs[j] }, inRoom: false });
  const one = (i: number, j: number) => i < 2 && j < 2;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (one(i, j) && (i || j)) continue;
    const i2 = one(i, j) ? 2 : i + 1, j2 = one(i, j) ? 2 : j + 1;
    slabs.push({ id: `P${i}${j}`, xi: i, yi: j, xi2: i2, yi2: j2, min: { x: xs[i], y: xs[j] }, max: { x: xs[i2], y: xs[j2] }, cont: { left: i > 0, right: i2 < n, bottom: j > 0, top: j2 < n } });
  }
  const wall = { carriesWall: false, wallThickness: 0 };
  for (let l = 0; l <= n; l++) for (let k = 0; k < n; k++) {
    if (l === 1 && k < 2) continue;
    const ends = { from: k, to: k + 1, length: bay, line: l, ...wall, contStart: k > 0, contEnd: k < n - 1 };
    beams.push({ id: `BX${k}${l}`, a: { x: xs[k], y: xs[l] }, b: { x: xs[k + 1], y: xs[l] }, axis: "X" as const, ...ends });
    beams.push({ id: `BY${l}${k}`, a: { x: xs[l], y: xs[k] }, b: { x: xs[l], y: xs[k + 1] }, axis: "Y" as const, ...ends });
  }
  return { grid: { x: xs.map((pos, i) => ({ id: `${i + 1}`, axis: "X" as const, pos })), y: xs.map((pos, i) => ({ id: "ABCD"[i], axis: "Y" as const, pos })) }, inside: [0, 1, 2].map(() => [true, true, true]), columns, beams, slabs, warnings: [] } as unknown as Layout;
}

/** a panel 8 × 8 m on its own, 30 cm, a column 40 × 40 in its middle */
const panel: SlabPanel = { id: "S1", xi: 0, yi: 0, xi2: 1, yi2: 1, min: { x: 0, y: 0 }, max: { x: 8000, y: 8000 }, cont: { left: true, right: true, bottom: true, top: true } } as unknown as SlabPanel;
const slab = { id: "S1", thickness: 300, wu: 15, kind: "ribbed", rib: { dir: "both", blockH: 250, spacing: 500, width: 100, bars: "", solidStrip: 300 } } as unknown as SlabDesign;
const bare = (beams: { id: string; to: { x: number; y: number }; b: number; h: number }[] = []): InsideFloor => ({
  layout: { columns: [], openings: [], stairs: [], slabs: [panel], beams: beams.map((q) => ({ id: q.id, a: { x: 4000, y: 4000 }, b: q.to })) } as unknown as Layout,
  panels: [{ panel, slab }], beams: beams.map(({ id, b, h }) => ({ id, b, h }) as BeamDesign),
});
const column = (r: number, more: Partial<InsideColumn["load"]> = {}): InsideColumn => ({ id: "C9", at: { x: 4000, y: 4000 }, w: 400, h: 400, load: { at: { x: 4000, y: 4000 }, r, slab: r, mx: 0, my: 0, ...more } });
const check = (f: InsideFloor, c: InsideColumn) => withCode("EG", () => punchInRibs(f, c, { ...inputs, fcu: 30 }))!;

const d = 270, side = 670, b0 = 4 * side, root = Math.sqrt(30 / 1.5), qcup = 0.316 * root; // N/mm²

describe("P-307: punching round a column inside a hollow-block panel", () => {
  it("with no beam: the reaction at d/2 from the faces, 15 % more for its moment, against Eq. 4-46", () => {
    const { row, head } = check(bare(), column(400)), v = 400 - 15 * 0.67 ** 2;
    expect(row.kind).toBe("interior");
    expect(row.ribs!.column).toBeCloseTo((1.15 * v * 1000) / (b0 * d) / qcup, 2);
    // the solid part goes out until the ribs that cross its edge carry what is left
    const e = row.ribs!.past, a = 400 + 2 * e, rib = (0.16 * root * 1.1 * RIB_W * d) / 1000;
    expect(head).toEqual({ id: "C9", x0: 3800 - e, x1: 4200 + e, y0: 3800 - e, y1: 4200 + e });
    expect(row.ribs!.edge).toBeLessThanOrEqual(1);
    expect(row.ribs!.edge).toBeCloseTo((1.15 * (400 - (15 * a * a) / 1e6)) / (((4 * a) / RIB_SPACING) * rib), 1);
    expect(row.ok).toBe(true);
  });

  it("the moment the column takes from the floor counts where it is more than the 15 % (Eq. 6-23)", () => {
    const { row } = check(bare(), column(400, { mx: 80 })), v = 400 - 15 * 0.67 ** 2;
    const J = (2 * d * side ** 3) / 12 + (2 * side * d ** 3) / 12 + 2 * d * side * (side / 2) ** 2, gamma = 1 - 1 / (1 + 2 / 3);
    expect(row.ribs!.column).toBeCloseTo(((v * 1000) / (b0 * d) + (gamma * 80e6 * (side / 2)) / J) / qcup, 2);
  });

  it("beams on two sides that pull up: the slab brings more than the reaction, on what the beams leave of the section", () => {
    const f = bare([{ id: "B1", to: { x: 5800, y: 4000 }, b: 400, h: 300 }, { id: "B2", to: { x: 4000, y: 2000 }, b: 400, h: 300 }]);
    const { row } = check(f, column(174, { slab: 238 })), bs = b0 - 800, w = 15 * 0.67 ** 2;
    expect(row.ribs!.column).toBeCloseTo((1.15 * (238 - (w * bs) / b0) * 1000) / (bs * d) / Math.min(qcup, 0.8 * ((4 * d) / bs + 0.2) * root), 2);
    expect(row.v).toBe(238);
    // a deep beam takes its own part: only the slab's is asked of the slab
    const deep = bare([{ id: "B1", to: { x: 5800, y: 4000 }, b: 400, h: 700 }]);
    expect(check(deep, column(900, { slab: 100 })).row.ribs!.column).toBeLessThan(0.3);
    expect(check(f, column(900, { slab: 100 })).row.ribs!.column).toBeGreaterThan(0.9);
  });

  it("where concrete is not enough the stirrups carry it, inside the solid part; past what they can, it fails", () => {
    const more = check(bare(), column(1000)).row;
    expect(more.ribs!.column).toBeLessThanOrEqual(1);
    expect(more.stirrups).toBeDefined();
    for (const a of more.stirrups!.arms) expect(a.reach + d / 2).toBeLessThanOrEqual(200 + more.ribs!.past);
    const far = check(bare(), column(3000)).row;
    expect(far.ok).toBe(false);
    expect(far.ratio).toBeGreaterThan(1);
    expect(far.stirrups).toBeUndefined();
  });

  it("the solid part is counted in the panel's weight, stands in the 3-D model, and takes the place of blocks only", () => {
    const h: RibHead = { id: "C9", x0: 3000, x1: 5000, y0: 3000, y1: 5000 }, z = { left: 300, right: 300, bottom: 300, top: 300 };
    expect(headsInBlocks(panel, [h], () => 300)).toBe(4e6);
    expect(headsInBlocks(panel, [{ ...h, x0: -500, x1: 1300 }], () => 300)).toBe(2e6);
    expect(solidShare(panel, 300, z, [h]) - solidShare(panel, 300, z)).toBeCloseTo(4 / 7.6 ** 2, 6);
    const at = (rib: object) => ribSolids(panel, { ...slab.rib!, ...rib }, 300, 3, 0).filter((s) => s.label.includes("solid") && Math.abs(s.cx - 4) < 0.01 && Math.abs(s.cy - 4) < 0.01);
    expect(at({})).toHaveLength(0);
    expect(at({ heads: [h] })).toMatchObject([{ sx: 2, sy: 2 }]);
  });

  it("a whole building: every floor's column is checked, the solid part is in the design and on the sheet", () => {
    const lay = floor(), r = designStructure(lay, inputs);
    for (const f of [r, r.roof!]) {
      const row = f.punching!.find((p) => p.id === "C11")!, s = f.slabs.find((q) => q.id === "P00")!;
      expect(f.punching).toHaveLength(1);
      expect(row.ok, JSON.stringify(row)).toBe(true);
      const h = s.rib!.heads!.find((q) => q.id === "C11")!, q = row.ribs!.head;
      expect(h.x0 <= q.x0 && h.x1 >= q.x1 && h.y0 <= q.y0 && h.y1 >= q.y1).toBe(true);
    }
    // the shear beside the column is the solid part's: it does not widen the zones along the beams (they met in the middle, and the panel was solid)
    expect(r.slabs.find((q) => q.id === "P00")!.rib!.solidShare!).toBeLessThan(0.6);
    expect(r.warnings).toContain("rib-column-head:C11 (P00)");
    expect(r.warnings.some((w) => w.startsWith("rib-column-inside") || w.startsWith("rib-punching-failed"))).toBe(false);
    expect(r.validation!.items.find((q) => q.id === "punching")?.status).toBe("pass");
    expect(r.records!.some((q) => q.subject.en.includes("column C11 inside the hollow-block slab P00"))).toBe(true);
    // the columns' loads close the floor's
    const g = solveRibs(ribGridOf(lay, r, r.slabs, inputs, { t: r.slabThickness, panelWu: (p) => r.slabs.find((s) => s.id === p.id)!.wu }));
    if ("why" in g) throw new Error(g.why);
    expect(g.posts.reduce((s, p) => s + p.r, 0)).toBeGreaterThanOrEqual(g.load * 0.999);
    const mid = g.posts.find((p) => p.at.x === 4000 && p.at.y === 4000)!;
    expect(mid.slab).toBeCloseTo(mid.r, 6); // no beam at it
    // on the sheet: the outline's name, the table
    const sheet = JSON.stringify(buildDrawingSet(lay, r, [], inputs, { project: "t", date: "-" }).sheets.filter((s) => /SLAB/.test(s.title.en)));
    expect(sheet).toContain("SOLID ROUND C11");
    expect(sheet).toContain("PUNCHING ROUND COLUMNS INSIDE HOLLOW-BLOCK PANELS");
  }, 60000);

  it("a column that cannot be made safe is named, and the validation fails", () => {
    // the same design under ten times its live load, and nothing changed when it is asked to be
    const lay = floor(), r = designStructure(lay, inputs), bad = settleRibs(lay, { ...inputs, liveLoad: 30 }, () => r);
    expect(bad.warnings.some((w) => w.startsWith("rib-punching-failed:") && w.includes("C11 (P00)"))).toBe(true);
    expect(bad.punching!.find((p) => p.id === "C11")!.ok).toBe(false);
  }, 60000);
});

describe("P-308: the top steel over a column inside a hollow-block panel", () => {
  /** ribs every 50 cm both ways over 8 m, hogging `m` kN·m each over the column, straight down to nothing 1.5 m from it (then sagging) */
  const cone = (m: (off: number) => number): RibLine[] => (["X", "Y"] as const).flatMap((dir) => Array.from({ length: 15 }, (_, k): RibLine => {
    const at = 500 * (k + 1), x = Array.from({ length: 17 }, (_, j) => 500 * j);
    return { panel: "S1", dir, at, half: [0, 0], n: x.slice(1).map(() => 1), v: x.slice(1).map(() => 0), m: x.map((q) => ({ x: q, v: -m(Math.abs(at - 4000)) * (1 - Math.abs(q - 4000) / 1500) })) };
  }));
  const own = { ...slab, top: { count: 5, dia: 10, label: "", area: 393 } } as SlabDesign;
  const over = (m: (off: number) => number, c = column(400)) => check({ ...bare(), panels: [{ panel, slab: own }], lines: cone(m) }, c).row;

  it("carries the moment at the column's faces, an anchorage past them and past the end of the hogging", () => {
    const row = over(() => 20), top = row.ribs!.top!, face = 20 * (1 - 200 / 1500) * 2; // kN·m a metre: two ribs
    for (const b of [top.x, top.y]) {
      expect(b.m).toBeCloseTo(face, 1);
      expect(b.bars.area).toBeGreaterThanOrEqual(withCode("EG", () => flexureSteel(face, 1000, d - 10, 30, inputs.fy))!);
      expect(b.use).toBeLessThanOrEqual(1);
      expect(b.bent).toBe(0);
    }
    // to where the hogging ends (1.5 m) and the depth more, both sides
    expect(top.x.x1 - 4000).toBeGreaterThanOrEqual(1500 + d);
    expect(4000 - top.x.x0).toBeGreaterThanOrEqual(1500 + d);
    // over the whole solid part at least
    expect(top.x.y0).toBeLessThanOrEqual(row.ribs!.head.y0);
    expect(top.x.y1).toBeGreaterThanOrEqual(row.ribs!.head.y1);
    const cut = headBarCut(top.x, "x", 300);
    expect(cut.length).toBe(top.x.x1 - top.x.x0);
    expect(cut.count).toBeGreaterThanOrEqual((top.x.bars.count * (top.x.y1 - top.x.y0)) / 1000);
  });

  it("a peak at the column is not spread over the whole solid part, and ribs beside it that hog are covered too", () => {
    const wide = over((off) => (off < 100 ? 60 : 2)).ribs!.top!.x, near = 0.2 + 1.5 * 0.3; // m, half the strip by the column
    expect(near * 1000).toBeLessThan(700);
    expect(wide.m).toBeCloseTo(((60 + 2 * 2) * (1 - 200 / 1500)) / 1.5, 0); // three ribs, 1.5 m
    // hogging that goes far to the sides: the bars go with it, further than for the peak alone
    const far = over(() => 25).ribs!.top!.x;
    expect(far.y1 - far.y0).toBeGreaterThan(wide.y1 - wide.y0 + 900);
  });

  it("more than the ribs' webs can take where the solid part ends makes it go further; more than the slab can, fails", () => {
    expect(over(() => 60).ribs!.past).toBeGreaterThan(over(() => 10).ribs!.past);
    const row = over(() => 400);
    expect(row.ok).toBe(false);
    expect(row.ratio).toBeGreaterThan(1);
  });

  it("a whole building: the bars are in the design, on the sheet, in the bar schedule and in the calculations", () => {
    const lay = floor(), r = designStructure(lay, inputs), top = r.punching!.find((p) => p.id === "C11")!.ribs!.top!;
    for (const b of [top.x, top.y]) { expect(b.m).toBeGreaterThan(5); expect(b.use).toBeLessThanOrEqual(1); }
    const rows = barSchedule(lay, r, inputs, columnLevels(lay, r, inputs)).rows.filter((q) => q.mark.includes("TH-C11"));
    expect(new Set(rows.map((q) => q.bar))).toEqual(new Set(["top-x", "top-y"]));
    expect(r.records!.filter((q) => /C11 .*top steel along/.test(q.subject.en) && q.check?.ok).length).toBeGreaterThanOrEqual(2);
    const sheet = JSON.stringify(buildDrawingSet(lay, r, [], inputs, { project: "t", date: "-" }).sheets.filter((s) => /SLAB/.test(s.title.en)));
    expect(sheet).toContain(`TOP ${top.x.bars.label} L=`);
  }, 60000);
});
