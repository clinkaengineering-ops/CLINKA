// Beam and column details that say what is built (drawings stage 3).
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { buildDrawingSet, columnBarLayout, lapDiameters, type DrawingSheet } from "./drawings";
import { barSchedule } from "./bbs";
import { crossTieAt, crossTies, tieZones } from "./columnDetailing";
import { beamSchedule } from "./schedules";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges = hall.map(seg);
type Item = { k: string; en?: string; layer?: string };
const texts = (s: DrawingSheet) => (s.items as Item[]).filter((i) => i.k === "text").map((i) => i.en ?? "");
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 5 };
const L = applySlabEdges(proposeLayout(hall, [], inputs, { edges }), [], edges, inputs);
const r = designStructure(L, inputs);
const set = buildDrawingSet(L, r, hall, inputs, { project: "t", date: "-" });

describe("the ties of a column's storey", () => {
  it("closer over Lo at both ends: the larger of a sixth of the storey, the long side and 50 cm", () => {
    expect(tieZones(3000, 500, 200)).toMatchObject({ lo: 500, sEnd: 100, s: 200 });
    expect(tieZones(4200, 500, 200).lo).toBe(700);
    expect(tieZones(3000, 900, 150)).toMatchObject({ lo: 900, sEnd: 75 });
  });
  it("more tie sets than one spacing all the way would give", () => {
    const z = tieZones(3000, 500, 200);
    expect(z.total).toBe(z.nEnd + z.nMid);
    expect(z.total).toBeGreaterThan(Math.ceil(3000 / 200) + 2);
  });
  it("a short storey is all end zone, never more than half each", () => {
    expect(tieZones(900, 600, 200).lo).toBe(450);
  });
});

describe("cross-ties", () => {
  it("every other bar between the corners, starting with the first", () => {
    expect(crossTieAt(2)).toEqual([]);
    expect(crossTieAt(3)).toEqual([1]);
    expect(crossTieAt(4)).toEqual([1]);
    expect(crossTieAt(5)).toEqual([1, 3]);
    expect(crossTieAt(6)).toEqual([1, 3]);
    expect(crossTies(5, 3)).toEqual({ long: 2, short: 1 });
    expect(crossTies(2, 2)).toEqual({ long: 0, short: 0 });
  });
});

describe("the columns detail sheet", () => {
  const sheet = set.sheets.find((s) => s.title.en.startsWith("COLUMNS DETAILS"))!;
  it("under each section: its ties with the closer spacing and Lo, and its own lap", () => {
    const l = set.levels[0].levels[0];
    const z = tieZones(3000, Math.max(l.b, l.t), Number(/@\s*(\d+)/.exec(l.ties)![1]));
    expect(texts(sheet)).toContain(`ties ${l.ties}; @${z.sEnd} over ${z.lo / 10} cm at each end`);
    expect(texts(sheet)).toContain(`lap ${Math.ceil((lapDiameters(inputs) * l.bars.dia) / 50) * 5} cm`);
  });
  it("says how a reducing section is handled", () => {
    expect(texts(sheet).some((t) => t.includes("cranked into the smaller one at a slope of 1 in 6"))).toBe(true);
  });
});

describe("the bar schedule and the column details agree", () => {
  const bbs = barSchedule(L, r, inputs, set.levels);
  it("ties are counted by zones, storey by storey", () => {
    const t0 = set.levels[0], l = t0.levels[0];
    const row = bbs.rows.find((k) => k.element === "column" && k.bar === "tie" && k.mark === `${t0.type} (${l.fromFloor}–${l.toFloor})`)!;
    const storeys = l.toFloor - l.fromFloor + 1;
    const z = tieZones(3000, Math.max(l.b, l.t), Number(/@\s*(\d+)/.exec(l.ties)![1]));
    expect(row.perMember).toBe(z.total * storeys);
  });
  it("cross-ties are ordered where the section has bars between its corners, and only there", () => {
    for (const t of set.levels) for (const l of t.levels) {
      const lay = columnBarLayout(l.bars.count, Math.min(l.b, l.t), Math.max(l.b, l.t));
      const want = crossTies(lay.along, lay.across);
      const rows = bbs.rows.filter((k) => k.bar === "cross-tie" && k.mark === `${t.type} (${l.fromFloor}–${l.toFloor})`);
      expect(rows.length).toBe((want.long ? 1 : 0) + (want.short ? 1 : 0));
    }
  });
});

describe("a beam's elevation is drawn with its own ends", () => {
  const sheets = set.sheets.filter((s) => s.title.en.startsWith("BEAMS DETAILS") && !/ROOF/.test(s.title.en));
  const all = sheets.flatMap(texts);
  it("an outer end has its top bars a fifth of the span, a continuous end a quarter", () => {
    const types = beamSchedule(r);
    const ends = types.filter((t) => t.ok).map((t) => {
      const m = r.beams.find((x) => x.type === t.type && x.length === t.maxLength)!;
      const lb = L.beams.find((x) => x.id === m.id)!;
      return [!!lb.contStart, !!lb.contEnd];
    }).flat();
    expect(all.filter((t) => t.startsWith("L/4 = ")).length).toBe(ends.filter(Boolean).length);
    expect(all.filter((t) => t.startsWith("L/5 = ")).length).toBe(ends.filter((e) => !e).length);
    expect(all.filter((t) => t === "outer end").length).toBe(ends.filter((e) => !e).length);
  });
  it("says where the bars may be lapped, and makes no claim about closer stirrups", () => {
    expect(all.some((t) => t.startsWith("hangers lapped here"))).toBe(true);
    expect(all.some((t) => t.includes("the same spacing along the span"))).toBe(true);
    const everything = set.sheets.flatMap(texts);
    expect(everything.some((t) => /closer in the first and last quarter/.test(t))).toBe(false);
  });
});
