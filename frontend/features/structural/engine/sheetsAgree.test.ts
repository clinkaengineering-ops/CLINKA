// The sheets, the files and the schedule say the same thing (audit of January 2027: DL-07, 10, 11, 16, 17, 18, 20, 23).
import { describe, expect, it } from "vitest";
import { readme } from "../components/deliverable";
import { MAX_BAR, barSchedule, barScheduleCsv } from "./bbs";
import { columnRect, columnOrientation } from "./orientation";
import { designStructure } from "./design";
import { arLabel, buildDrawingSet } from "./drawings";
import { proposeLayout } from "./layout";
import { revisionOf } from "./quality/versions";
import { buildingSchedulesCsv } from "./schedules";
import type { SlopedBeamDesign } from "./slopedBeams";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult, OtherFloorDesign, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const walls = [...[0, 5000, 10000, 15000, 20000].map((x) => wall(x, 0, x, 15000)), ...[0, 5000, 10000, 15000].map((y) => wall(0, y, 20000, y))];
const make = (more: Partial<DesignInputs>) => {
  const inputs = { ...TEST_INPUTS, floors: 4, soilBearing: 200, ...more } as DesignInputs, layout = proposeLayout(walls, [], inputs), design = designStructure(layout, inputs);
  const set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
  const bbs = barSchedule(layout, design, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft });
  return { inputs, layout, design, set, bbs };
};
type Text = { k: "text"; en: string; ar: string };
const texts = (s: { items: { k: string }[] }) => s.items.filter((i) => i.k === "text") as unknown as Text[];
const solid = make({ system: "solid" }), flat = make({ system: "flat" });
const key = (k: string) => k;

describe("DL-07: a beam is drawn between the faces of its real columns", () => {
  it("the span written is from axis to axis, the clear one is less the columns, and the picture has the clear one's length", () => {
    let met = 0;
    for (const s of solid.set.sheets.filter((q) => q.title.en.startsWith("BEAMS DETAILS"))) for (const t of texts(s)) {
      const m = /^L = ([\d.]+) m between axes, ([\d.]+) m clear$/.exec(t.en);
      if (!m) continue;
      met++;
      // by hand: the beams of that length, each less what its two columns take of it
      const clear = solid.layout.beams.filter((b) => (b.length / 1000).toFixed(2) === m[1]).map((b) => {
        const k = b.axis === "X" ? "x" : "y", [p, q] = [b.a, b.b].sort((u, v) => u[k] - v[k]);
        const face = (at: typeof p, side: 1 | -1) => {
          const c = solid.layout.columns.find((z) => Math.hypot(z.at.x - at.x, z.at.y - at.y) < 400)!, d = solid.design.columns.find((z) => z.id === c.id)!;
          const r = columnRect(c, d.b, d.t, columnOrientation(c, walls));
          return side === 1 ? (k === "x" ? r.maxX : r.maxY) : k === "x" ? r.minX : r.minY;
        };
        return ((face(q, -1) - face(p, 1)) / 1000).toFixed(2);
      });
      expect(clear).toContain(m[2]);
      expect(Number(m[2])).toBeLessThan(Number(m[1]) - 0.2);
      expect(t.ar).toContain("الصافي");
    }
    expect(met).toBeGreaterThan(0);
  });
});

describe("DL-11: one mark for an element on the Arabic sheets", () => {
  it("no Latin mark of a column, a beam, a footing, a tie beam or a wall", () => {
    const left = [solid, flat].flatMap((b) => b.set.sheets.flatMap((s) => texts(s).filter((t) => /(^|[\s(])(?:CF|FW|TB|[CBFW])\d+\b/.test(t.ar)).map((t) => `${s.no}: ${t.ar}`)));
    expect(left).toEqual([]);
  });
  it("the Arabic schedule files write both marks, the English one its own", () => {
    const ar = barScheduleCsv(solid.bbs, key, 4, undefined, { arMark: arLabel }), en = barScheduleCsv(solid.bbs, key, 4);
    expect(ar).toContain("B1 = ك1");
    expect(ar).toContain("F1 = ق1");
    expect(en).not.toContain("ك1");
    expect(buildingSchedulesCsv(solid.layout, solid.design, solid.inputs, solid.set.levels, key, "ar")).toContain("C1 = ع1");
  });
});

describe("DL-16: the bar schedule file says what is not in it", () => {
  it("the piles of a building on piles, by their number; nothing on footings", () => {
    const b = make({ system: "solid", floors: 8, foundation: "piles", pile: { diameter: 600, capacity: 900 } } as Partial<DesignInputs>), n = b.set.piles!.caps.reduce((q, c) => q + c.piles.length, 0);
    expect(n).toBeGreaterThan(0);
    const csv = barScheduleCsv(b.bbs, key, 8, undefined, { piles: b.set.piles });
    expect(csv).toContain(`the steel of the ${n} piles`);
    expect(csv).toContain(`الخوازيق وعددها ${n}`);
    expect(barScheduleCsv(solid.bbs, key, 4, undefined, { piles: solid.set.piles })).not.toContain("piles");
  });
});

describe("DL-17: the schedules file of a flat slab names its four steels", () => {
  it("two meshes and the column strips' extra bars, and no short or long direction", () => {
    const csv = buildingSchedulesCsv(flat.layout, flat.design, flat.inputs, flat.set.levels, key, "en"), s = flat.design.slabs.find((q) => q.strips)!;
    expect(csv).toContain("bottom mesh,top mesh,\"column strip, extra bottom\",\"column strip, extra top\"");
    expect(csv).toContain([s.strips!.msBot, s.strips!.msTop, s.strips!.csBot, s.strips!.csTop].map((q) => q.label).join(","));
    expect(csv).not.toContain("st.col.short");
  });
});

describe("DL-20: no note says what the table beside it does not", () => {
  it("one spacing along the span, or only the first six footings", () => {
    const all = [solid, flat].flatMap((b) => b.set.sheets.flatMap((s) => texts(s).map((t) => t.en)));
    expect(all.filter((t) => /one spacing along the span|first 6 footing/.test(t))).toEqual([]);
  });
});

describe("DL-23: a beam the engineer draws is made of bars that can be bought", () => {
  it("none over 12 m in a 20 m beam, and the laps are in them", () => {
    const bar = (count: number, dia: number) => ({ count, dia, label: `${count}Φ${dia}`, area: 500 });
    const sb = { id: "SB1", b0: 250, h: 600, length: 20000, ok: true, supports: [], bottom: bar(4, 16), top: bar(4, 12), stirrups: "5Φ8/m'" } as unknown as SlopedBeamDesign;
    const rows = barSchedule(solid.layout, { ...solid.design, slopedBeams: [sb] } as DesignResult, solid.inputs, solid.set.levels).rows.filter((r) => r.mark === "SB1" && r.bar !== "stirrup");
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) {
      expect(r.length, r.bar).toBeLessThanOrEqual(MAX_BAR);
      expect(r.length * r.members, r.bar).toBeGreaterThan(20 + 0.3);
    }
  });
});

describe("DL-10: the number of a design", () => {
  it("another when a bar changes on another floor alone", () => {
    const other = (d: DesignResult, n: number) => ({ ...d, otherFloors: [{ title: "A", count: 1, slabThickness: 150, beams: d.beams.map((b, i) => (i ? b : { ...b, bottom: { ...b.bottom, count: b.bottom.count + n } })), slabs: d.slabs } as unknown as OtherFloorDesign] });
    const rev = (n: number) => revisionOf({ inputs: solid.inputs, layout: solid.layout, design: other(solid.design, n) });
    expect(rev(0)).toBe(rev(0));
    expect(rev(1)).not.toBe(rev(0));
  });
  it("the package's read-me has it, every file with its size, and a DWG that is not there", () => {
    const p = { title: "t", design: solid.design, revision: "R-ABC" }, files = [{ name: "x/a-R-ABC.dxf", size: 204800 }];
    const none = readme(p, "x/", files), both = readme(p, "x/", [...files, { name: "x/a-R-ABC.dwg", size: 1024 }]);
    expect(none.match(/R-ABC/g)!.length).toBeGreaterThan(2);
    expect(none).toContain("a-R-ABC.dxf  (200 KB)");
    expect(none).toContain("NO DWG this time");
    expect(none).toContain("لم يتيسر إعداد ملف DWG");
    expect(both).not.toContain("NO DWG");
    // the analysis file has no slab in it: nobody is sent to SAFE through it
    expect(none).not.toMatch(/Export > Story as SAFE/);
  });
});
