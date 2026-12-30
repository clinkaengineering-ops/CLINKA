// P-284: the reinforcement tables of the sheets name each element's rows in the bar bending schedule
import { describe, expect, it } from "vitest";
import { barSchedule, type BbsRow } from "./bbs";
import { BAR_MARK_HEAD, barMarks, barTag, floorBarTag, markRanges, onFloor, withBarSchedule, withMarks } from "./barMarks";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSheet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs } from "./types";
import { detectDoors, detectWalls } from "./walls";

const build = (more: Partial<DesignInputs>) => {
  const d = parseDxf(sampleVillaDxf()), inputs = { ...TEST_INPUTS, ...more } as DesignInputs, walls = detectWalls(d);
  const layout = proposeLayout(walls, detectDoors(d), inputs), design = designStructure(layout, inputs);
  const set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
  const bbs = barSchedule(layout, design, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft });
  return { design, set, bbs };
};
type Text = { k: string; en: string; at: { x: number; y: number } };
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
/** the cells under every «BBS No.» head of a sheet: what the row begins with, and the numbers written */
const marked = (s: DrawingSheet) => {
  const texts = (s.items as Text[]).filter((i) => i.k === "text");
  return texts.filter((h) => h.en === BAR_MARK_HEAD.en).flatMap((h) => {
    const out: { first: string; marks: string }[] = [];
    for (let k = 1; ; k++) {
      const cell = texts.find((t) => same(t.at.x, h.at.x) && same(t.at.y, h.at.y - 8 * k));
      if (!cell || cell.en === BAR_MARK_HEAD.en) break;
      const row = texts.filter((t) => same(t.at.y, cell.at.y) && t.at.x < cell.at.x).sort((a, b) => a.at.x - b.at.x);
      out.push({ first: row[0]?.en ?? "", marks: cell.en });
    }
    return out;
  });
};
/** ("—": the schedule has no such bar; blank: the raft's table is in two halves, and an odd count leaves the last one empty) */
const numbers = (marks: string) => (marks === "—" || marks === "" ? [] : marks.split(", ").flatMap((p) => { const [a, b = a] = p.split("–").map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); }));
const named = (sheets: DrawingSheet[]) => new Set(sheets.flatMap((s) => marked(s).flatMap((c) => numbers(c.marks))));
/** the elements whose tables are on the sheets (a slab's bars are found by its panel's mark on the plan; the raft's chairs have no table) */
const tabled = (r: BbsRow) => ["beam", "column", "footing", "tie-beam", "core-wall", "stair", "wall"].includes(r.element) && r.bar !== "chair";

const villa = build({ buildingType: "villa", floors: 3 });
const tall = build({ buildingType: "residential", floors: 8 });

describe("P-284: bar marks tie the sheets to the bar bending schedule", () => {
  it("numbers are written as ranges", () => {
    expect(markRanges([5, 3, 4, 9])).toBe("3–5, 9");
    expect(markRanges([7])).toBe("7");
    expect(markRanges([2, 2, 3, 11, 12])).toBe("2–3, 11–12");
    expect(markRanges([])).toBe("");
  });

  it("every number on a sheet is a row of the schedule", () => {
    for (const b of [villa, tall]) {
      const all = named(b.set.sheets);
      expect(all.size).toBeGreaterThan(10);
      expect([...all].filter((n) => !b.bbs.rows.some((r) => r.no === n))).toEqual([]);
    }
  });

  it("every bar of the beams, columns, foundations, stairs and walls is named on some sheet", () => {
    for (const b of [villa, tall]) {
      const all = named(b.set.sheets);
      expect(b.bbs.rows.filter((r) => tabled(r) && !all.has(r.no!)).map((r) => `${r.no} ${r.element} ${r.mark} ${r.bar}`)).toEqual([]);
    }
  });

  it("a beam type's row on its sheet gives that type's rows, of that floor, and no other's", () => {
    const beams = villa.set.sheets.filter((s) => s.title.en.startsWith("BEAMS DETAILS"));
    expect(beams.length).toBeGreaterThan(0);
    for (const prefix of ["", "R-"]) {
      let checked = 0;
      const sheets = beams.filter((s) => s.title.en.includes("ROOF") === (prefix === "R-"));
      for (const c of sheets.flatMap(marked)) {
        const type = c.first.replace(" ⚠", ""), own = villa.bbs.rows.filter((r) => r.element === "beam" && r.mark === prefix + type).map((r) => r.no!);
        expect(own.length, prefix + type).toBeGreaterThan(0);
        expect(numbers(c.marks), prefix + type).toEqual(own);
        // the rows of a type follow one another in the schedule: one range on the sheet
        expect(c.marks, prefix + type).toBe(`${own[0]}–${own[own.length - 1]}`);
        checked++;
      }
      expect(checked, `floor "${prefix}"`).toBeGreaterThan(0);
    }
  });

  it("a column type's row gives its bars and ties of every storey and its starter bars", () => {
    const cells = marked(villa.set.sheets[0]);
    expect(cells.length).toBe(villa.set.levels.length);
    for (const c of cells) {
      const rows = numbers(c.marks).map((n) => villa.bbs.rows.find((r) => r.no === n)!);
      expect(rows.length, c.first).toBeGreaterThan(1);
      expect(rows.filter((r) => !(r.element === "column" ? r.mark.startsWith(`${c.first} (`) : r.bar === "starter" && r.mark === c.first)).map((r) => r.mark), c.first).toEqual([]);
      expect(rows.some((r) => r.bar === "vertical") && rows.some((r) => r.bar === "tie") && rows.some((r) => r.bar === "starter"), c.first).toBe(true);
    }
  });

  it("the raft's two meshes are named, and the footings and tie beams by their types", () => {
    expect(tall.set.raft).not.toBeNull();
    const raft = tall.set.sheets.flatMap(marked).filter((c) => c.first === "Bottom" || c.first === "Top");
    expect(raft.map((c) => numbers(c.marks).map((n) => tall.bbs.rows.find((r) => r.no === n)!.bar).sort().join())).toEqual(["bottom-x,bottom-y", "top-x,top-y"]);
    const types = new Set(villa.set.footings.map((f) => f.type));
    const cells = marked(villa.set.sheets[1]).filter((c) => types.has(c.first));
    expect(cells.length).toBe(types.size);
    for (const c of cells) expect(numbers(c.marks).map((n) => villa.bbs.rows.find((r) => r.no === n)!).every((r) => r.element === "footing" && r.mark === c.first)).toBe(true);
  });

  it("the numbers on the sheets are the schedule's own: what the engineer downloads has the same rows", () => {
    expect(villa.bbs.rows.map((r) => r.no)).toEqual(villa.bbs.rows.map((_, i) => i + 1));
  });

  it("a table keeps its width, and is left as it was when there is no schedule", () => {
    const cols = [30, 50, 20], head = ["a", "b", "c"], body = [["1", "2", "3"]];
    expect(withMarks(cols, head, body, ["4–9"])).toEqual([cols, head, body]);
    const row = { no: 4, element: "beam", mark: "B1" } as BbsRow;
    withBarSchedule([row], () => {
      const [c, h, b] = withMarks(cols, head, body, [barMarks((r) => r.mark === "B1")]);
      expect(c.reduce((s, v) => s + v, 0)).toBeCloseTo(100, 6);
      expect(h[3]).toBe(BAR_MARK_HEAD);
      expect(b[0][3]).toBe("4");
      expect(withMarks(cols, head, body, [barMarks((r) => r.mark === "B9")])[2][0][3]).toBe("—");
      // a column of long words keeps its width when the others are told to give the room
      const kept = withMarks(cols, head, body, ["4"], [0, 1])[0];
      expect(kept[2]).toBe(20);
      expect(kept.reduce((s, v) => s + v, 0)).toBeCloseTo(100, 6);
    });
    expect(barMarks(() => true)).toBe("");
  });
});

describe("P-296: a bar's number stands beside it in the sections", () => {
  /** every label with a number: "3Φ16 [12]" → what is before the brackets, and the numbers */
  const tags = (s: DrawingSheet) => (s.items as (Text & { ar: string })[]).filter((i) => i.k === "text").flatMap((i) =>
    [...i.en.matchAll(/(\S+) \[(\d[\d–, ]*)\]/g)].map((m) => ({ label: m[1], nos: numbers(m[2]), en: i.en, ar: i.ar })));
  /** the same for the numbers written as a text of their own after the label, on its line */
  const after = (s: DrawingSheet) => {
    const texts = (s.items as (Text & { ar: string })[]).filter((i) => i.k === "text");
    return texts.filter((t) => /^\[\d/.test(t.en)).map((t) => {
      const label = texts.filter((q) => q !== t && same(q.at.y, t.at.y) && q.at.x < t.at.x).sort((a, b) => b.at.x - a.at.x)[0];
      return { label: label.en, nos: numbers(/^\[([^\]]+)\]/.exec(t.en)![1]), ties: numbers(/ties \[([^\]]+)\]/.exec(t.en)?.[1] ?? "—"), ar: t.ar, en: t.en };
    });
  };
  const row = (b: typeof villa, n: number) => b.bbs.rows.find((r) => r.no === n)!;
  const dia = (label: string) => Number(/Φ(\d+)/.exec(label)?.[1]);

  it("on the beams', the columns' and the foundations' sheets, each number is a row of that element with that bar's diameter", () => {
    const of = { "BEAMS DETAILS": "beam", "COLUMNS DETAILS": "column", "FOOTINGS & TIE BEAMS": "footing", "RAFT DETAILS": "footing" } as Record<string, string>;
    const seen = new Set<string>();
    for (const b of [villa, tall]) for (const s of b.set.sheets) {
      const head = Object.keys(of).find((h) => s.title.en.startsWith(h));
      if (!head) continue;
      for (const t of after(s)) {
        seen.add(head);
        for (const n of t.nos) { expect(row(b, n).element, t.label).toBe(of[head]); expect(row(b, n).dia, t.label).toBe(dia(t.label)); }
        for (const n of t.ties) expect(row(b, n).bar, t.label).toBe("tie");
      }
      for (const t of tags(s)) {
        seen.add(head);
        for (const n of t.nos) {
          expect(row(b, n).element, t.en).toBe(of[head]);
          if (dia(t.label)) expect(row(b, n).dia, t.en).toBe(dia(t.label));
        }
        // the Arabic label has the same numbers
        for (const m of t.en.match(/\[\d[^\]]*\]/g)!) expect(t.ar, t.en).toContain(m);
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(of).sort());
  });

  it("the bottom bars of a beam have the bottom row's number, its top bars the top row's", () => {
    const sheet = villa.set.sheets.find((s) => s.title.en.startsWith("BEAMS DETAILS") && !s.title.en.includes("ROOF"))!, kinds = { bottom: 0, top: 0 };
    for (const t of tags(sheet)) for (const k of ["bottom", "top"] as const)
      if (t.en.startsWith(`${k} `) && t.en.indexOf(t.label) === k.length + 1) for (const n of t.nos) {
        const r = row(villa, n), longest = Math.max(...villa.bbs.rows.filter((q) => q.mark === r.mark && q.run).map((q) => q.run!.L));
        expect(r.bar, t.en).toBe(k === "top" && !t.en.includes("+") ? "hanger" : k);
        expect(r.mark.startsWith("R-"), t.en).toBe(false);
        // the beam drawn is the longest of its type
        expect(r.run!.L, t.en).toBeCloseTo(longest, 1);
        kinds[k]++;
      }
    expect(kinds.bottom).toBeGreaterThan(0);
    expect(kinds.top).toBeGreaterThan(0);
  });

  it("numbers of the floor being drawn only; none without a schedule, none when they are too many for a label", () => {
    const rows = [4, 6, 8, 10, 12, 14, 16].map((no) => ({ no, element: "beam", mark: no === 4 ? "B1" : no === 6 ? "R-B1" : "B2", bar: "bottom" }) as BbsRow);
    expect(barTag(() => true)).toBe("");
    withBarSchedule(rows, () => {
      expect(floorBarTag("beam", "B1", "bottom")).toBe(" [4]");
      onFloor("R-", () => expect(floorBarTag("beam", "B1", "bottom")).toBe(" [6]"));
      expect(floorBarTag("beam", "B1", "top")).toBe("");
      expect(floorBarTag("beam", "B2", "bottom")).toBe("");
    });
  });
});
