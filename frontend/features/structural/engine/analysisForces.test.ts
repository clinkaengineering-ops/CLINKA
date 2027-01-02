// Forces that were put in the wrong place, or nowhere (audit of January 2027: AN-04, AN-05, AN-07, AN-09, AN-10, DS-01),
// each held to statics worked out here.
import { describe, expect, it } from "vitest";
import { markBareSides } from "./bareSides";
import { buildModel } from "./buildingModel";
import { concreteE, fyd, withCode } from "./codes/active";
import { designStructure } from "./design";
import { soilWithQuake, QUAKE_WORKING } from "./footingQuake";
import { designFootings, load } from "./footings";
import { checkGeometry } from "./geometryCheck";
import { hangerStirrups } from "./landingBeam";
import { proposeLayout } from "./layout";
import { irregularities, largestSetBack, storeyStiffness } from "./regularity";
import { designDome } from "./special/dome";
import { stirrupGrade } from "./stirrups";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
/** walls round every bay: nx × ny bays of 5 m from the origin */
const block = (nx: number, ny: number, bay = 5000): Wall[] => [
  ...Array.from({ length: nx + 1 }, (_, i) => wall(i * bay, 0, i * bay, ny * bay)),
  ...Array.from({ length: ny + 1 }, (_, i) => wall(0, i * bay, nx * bay, i * bay)),
];
const inputs = { ...TEST_INPUTS, system: "solid", floors: 6, seismicZone: "3" } as DesignInputs;
const plan = (w: Wall[], inp = inputs) => proposeLayout(w, [], inp);
/** a building of 5 × 3 bays whose upper floors cover `up` bays of it */
const stepped = (up: number, count: number, inp = inputs) => {
  const base = plan(block(5, 3), inp), tower = plan(block(up, 3), inp);
  const ids = Object.fromEntries(tower.columns.flatMap((c) => { const b = base.columns.find((q) => Math.hypot(q.at.x - c.at.x, q.at.y - c.at.y) < 10); return b ? [[c.id, b.id]] : []; }));
  const ended = base.columns.filter((c) => !Object.values(ids).includes(c.id)).map((c) => c.id);
  const others = [{ layout: tower, ids, ended, yards: [], title: "tower", count }];
  return { base, tower, design: designStructure(base, inp, { otherFloors: others as never }) };
};

describe("AN-05: a storey's earthquake acts at its own floor's centre", () => {
  const s = stepped(2, 3), m = buildModel(s.base, s.design, inputs)!;
  it("over the step the force is in the tower, under it in the middle of the base", () => {
    const at = m.diaphragms.map((d, i) => ({ floor: m.storeys[i].floor, x: m.nodes[d.master].x }));
    expect(at.filter((q) => q.floor === 0).length).toBeGreaterThanOrEqual(3);
    for (const q of at) expect(q.x).toBeCloseTo(q.floor === 0 ? 5 : 12.5, 6);
  });
  it("a building whose floors are alike is as it was", () => {
    const lay = plan(block(5, 3)), one = buildModel(lay, designStructure(lay, inputs), inputs)!;
    for (const d of one.diaphragms) { expect(one.nodes[d.master].x).toBeCloseTo(12.5, 6); expect(one.nodes[d.master].y).toBeCloseTo(7.5, 6); }
  });
});

describe("AN-04: the static method is not said to be allowed for a building that is not regular", () => {
  const reasons = (l: Layout, more: Partial<DesignInputs> = {}) => designStructure(l, { ...inputs, ...more }).lateral!.reasons;
  it("a plain rectangle stays allowed", () => {
    expect(reasons(plan(block(5, 3)))).toEqual([]);
    expect(largestSetBack(plan(block(5, 3)))).toBe(0);
  });
  it("an L-shaped plan, its missing corner measured", () => {
    // 4 × 4 bays less 2 × 2: 300 m² of floor; the tight outline cuts the corner off by half of its 10 × 10 m
    const L = plan([...block(4, 2), ...block(2, 4)]);
    expect(largestSetBack(L)).toBeCloseTo(50 / 300, 1);
    expect(reasons(L)).toContain("plan-shape");
  });
  it("upper floors over two bays of five", () => expect(stepped(2, 3).design.lateral!.reasons).toContain("set-back"));
  it("a tall open ground storey", () => {
    expect(reasons(plan(block(5, 3)), { groundHeight: 6000 } as Partial<DesignInputs>)).toContain("soft-storey");
  });
  it("a planted column, a heavy storey and a long plan", () => {
    const l = plan(block(5, 3)), two = { floors: [l, l], weights: [1000, 1000], planted: false };
    expect(irregularities(two)).toEqual([]);
    expect(irregularities({ ...two, planted: true })).toEqual(["planted"]);
    expect(irregularities({ ...two, weights: [1000, 1600] })).toEqual(["mass-jump"]);
    expect(irregularities({ ...two, floors: [plan(block(9, 2)), plan(block(9, 2))] })).toEqual(["plan-long"]);
  });
  it("a storey's stiffness is that of its columns bending between very stiff beams: 12 E I / h³", () => {
    const k = storeyStiffness([{ columns: 0.01, beams: 1e6, height: 3 }, { columns: 0.01, beams: 1e6, height: 3 }], 25), by = (12 * concreteE(25) * 1000 * 0.01) / 27;
    for (const v of [...k.own, k.ground]) expect(v / by).toBeCloseTo(1, 4);
    expect(storeyStiffness([{ columns: 0.01, beams: 1e6, height: 6 }], 25).own[0] / by).toBeCloseTo(1 / 8, 4);
  });
  it("a plain frame is not called soft by the fixity of its feet, at any height", () => {
    for (const floors of [2, 4, 10]) expect(reasons(plan(block(5, 3)), { floors })).not.toContain("soft-storey");
  });
});

describe("AN-07: a side of a slab with no beam under it", () => {
  const whole = plan(block(3, 3)), gone = whole.beams.find((b) => b.axis === "X" && b.a.y === 0 && Math.min(b.a.x, b.b.x) === 5000)!;
  const cut: Layout = { ...whole, beams: whole.beams.filter((b) => b !== gone) }, marked = markBareSides(cut, "solid");
  const bare = marked.slabs.find((p) => p.edgeFree?.some(Boolean))!;
  /** the slabs' own load in the model, over what stands on the floors: kN of DEAD + SDL + LIVE of the strips that are not a member's own */
  const slabs = (l: Layout) => { const m = buildModel(l, designStructure(l, inputs), inputs)!; let t = 0; for (const p of ["DEAD", "SDL", "LIVE"] as const) m.loads[p].strips.forEach((ss) => ss.forEach((q) => { if (!q.direct) t += ((q.wa + q.wb) / 2) * (q.b - q.a); })); return { t, m }; };
  it("is found, and only that one; a floor with all its beams is left as it is", () => {
    expect(markBareSides(whole, "solid")).toBe(whole);
    expect(marked.slabs.filter((p) => p.edgeFree?.some(Boolean))).toHaveLength(1);
    expect(bare.edgeFree!.filter(Boolean)).toHaveLength(1);
  });
  it("its load is all in the model; left as it was, the model says whose load is missing", () => {
    const was = slabs(cut), now = slabs(marked), full = slabs(whole);
    expect(was.m.unplaced!.slabs).toContain(bare.id);
    expect(was.t / full.t).toBeLessThan(0.98);
    expect(now.m.unplaced).toBeUndefined();
    expect(now.t / full.t).toBeCloseTo(1, 2);
  });
  it("its steel is the plate's, not that of a slab held on four sides", () => {
    const of = (l: Layout) => { const d = designStructure(l, inputs).slabs.find((q) => q.id === bare.id)!; return { plate: !!d.plate, as: Math.max(d.bottomShort.area, d.bottomLong.area), d }; };
    const was = of(cut), now = of(marked);
    expect(was.plate).toBe(false);
    expect(now.plate).toBe(true);
    // along the bare side the slab spans like a strip between its two neighbours
    expect(Math.max(now.d.plate!.mX, now.d.plate!.mY)).toBeGreaterThan(0);
    expect(now.as).toBeGreaterThan(was.as);
  });
  it("a cut slab known by its area only is not given its box for an outline", () => {
    const half: Layout = { ...cut, slabs: cut.slabs.map((p) => (p.id === bare.id ? { ...p, cutFactor: 0.4, area: (((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6) * 0.4 } : p)) };
    expect(markBareSides(half, "solid").slabs.find((p) => p.id === bare.id)!.poly).toBeUndefined();
    expect(checkGeometry(markBareSides(half, "solid")).items.find((q) => q.id === "slab-outlines")!.status).not.toBe("fail");
  });
  it("the validation fails where load is missing", () => {
    const v = designStructure(cut, inputs).validation!.items.find((q) => q.id === "model-3d")!;
    expect(v.status).toBe("fail");
    expect(designStructure(marked, inputs).validation!.items.find((q) => q.id === "model-3d")!.status).not.toBe("fail");
  });
});

describe("AN-09: two columns on one footing, one lifted by the earthquake and one pressed", () => {
  it("their couple is in the footing's moment", () => {
    const inp = { ...inputs, soilBearing: 150 } as DesignInputs;
    const walls = [...[0, 2200, 7200, 12200].map((x) => wall(x, 0, x, 12000)), ...[0, 6000, 12000].map((y) => wall(0, y, 12200, y))];
    const lay = plan(walls, inp), design = designStructure(lay, inp), set = designFootings(lay, design, inp, () => "X", { keepIsolated: true });
    let met = 0;
    for (const f of set.footings.filter((q) => (q.parts?.length ?? 0) > 1 && q.quake)) {
      const mine = design.columns.filter((c) => { const at = lay.columns.find((q) => q.id === c.id)!.at; return Math.abs(at.x - f.at.x) < f.L / 2 && Math.abs(at.y - f.at.y) < f.B / 2; });
      if (mine.length < 2 || mine.some((c) => !c.quakeSigned)) continue;
      met++;
      const at = (id: string) => lay.columns.find((q) => q.id === id)!.at, w = mine.reduce((s, c) => s + load(c), 0);
      const couple = Math.abs(mine.reduce((s, c) => s + (c.quakeSigned!.x[0] * (at(c.id).x - f.at.x)) / 1000, 0));
      expect(couple).toBeGreaterThan(0);
      // the couple alone, without the columns' own moments, presses no harder than what the footing was checked for
      const alone = soilWithQuake(f, w, f.pWork, { mL: couple, mB: 0, n: 0, storey: 1e9 }, inp.soilBearing);
      expect(f.quake!.q).toBeGreaterThanOrEqual(alone.q * 0.999);
      expect(f.quake!.ok).toBe(true);
    }
    expect(met).toBeGreaterThan(0);
    expect(QUAKE_WORKING).toBeGreaterThan(1);
  });
});

describe("AN-10: the ring beam of a dome on columns bends between them", () => {
  it.each([[12000, 3500, 8], [16000, 4500, 8], [18000, 9000, 12]])("a dome %i mm wide, %i high, on %i columns: each face carries the bending and half the tension", (span, rise, supports) => {
    const d = designDome({ span, rise, finishes: 1.5, live: 0.5, fcu: 25, fy: 400, supports });
    const [, n, dia] = /(\d+)Φ(\d+)/.exec(d.ring.face!)!.map(Number), T = ((n * Math.PI * dia * dia) / 4) * 400 / 1.15; // N
    const left = T - (d.ring.T * 1000) / 2, a = left / (((0.67 * 25) / 1.5) * d.ring.b);
    expect((left * (d.ring.h - 50 - a / 2)) / 1e6).toBeGreaterThanOrEqual(d.ring.bending * 0.98);
    expect(d.notes).toContain("dome-ring-shear");
  });
  it("on a wall all round it is as it was", () => {
    const d = designDome({ span: 12000, rise: 3500, finishes: 1.5, live: 0.5, fcu: 25, fy: 400, supports: 0 });
    expect(d.ring.face).toBeUndefined();
    expect(d.ring.bars).toMatch(/^\d+Φ16$/);
  });
});

describe("DS-01: the hanger stirrups carry the whole reaction at the steel's own stress", () => {
  it.each(["EG", "SA", "US", "UK"] as const)("%s", (profile) => {
    withCode({ ...inputs, profile } as DesignInputs, () => {
      for (const R of [120, 250, 400]) {
        const h = hangerStirrups(R);
        expect((R * 1000) / (2 * h.count * ((Math.PI * h.dia ** 2) / 4) * fyd(stirrupGrade()))).toBeLessThanOrEqual(1);
      }
    });
  });
});
