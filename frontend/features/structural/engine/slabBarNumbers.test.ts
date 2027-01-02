// DL-12 (audit of January 2027): each bar of the slab sheet has its own number in the bar bending schedule beside it. The
// panel's mark alone left two rows to choose from for a bar over a beam, which belongs to two panels.
import { describe, expect, it } from "vitest";
import { BAR_TAG_NOTE } from "./barMarks";
import { barSchedule, type BbsRow } from "./bbs";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, Wall } from "./types";
import { detectDoors, detectWalls } from "./walls";

const d = parseDxf(sampleVillaDxf()), inputs = { ...TEST_INPUTS, floors: 3, slabSystem: "solid" } as DesignInputs, walls = detectWalls(d);
const layout = proposeLayout(walls, detectDoors(d), inputs), design = designStructure(layout, inputs);
const set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
const bbs = barSchedule(layout, design, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft });
const sheets = set.sheets.filter((s) => /SLAB REINFORCEMENT/.test(s.title.en));
type Text = { k: string; en: string; layer: string; at: { x: number; y: number }; h: number; rot?: number };
const texts = sheets.flatMap((s) => (s.items as Text[]).filter((i) => i.k === "text"));
const numbers = texts.filter((t) => /^SLAB-/.test(t.layer) && /^\[[\d–, ]+\]$/.test(t.en));
const nos = new Set(numbers.flatMap((t) => t.en.slice(1, -1).split(", ").flatMap((p) => { const [a, b = a] = p.split("–").map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); })));
const row = (no: number): BbsRow | undefined => bbs.rows.find((r) => r.no === no);

describe("DL-12: the slab bars are numbered on their sheet", () => {
  it("every bar of a solid panel in the schedule is named beside a bar on the sheet", () => {
    const solid = new Set(design.slabs.filter((s) => s.kind === "solid").map((s) => s.id));
    const rows = bbs.rows.filter((r) => r.element === "slab" && solid.has(r.mark.replace(/^.*-/, "")) && /^(bottom-[xy]|top-edges|top-outer)$/.test(r.bar));
    expect(rows.length).toBeGreaterThan(8);
    expect(rows.filter((r) => !nos.has(r.no!)).map((r) => `${r.no} ${r.mark} ${r.bar}`)).toEqual([]);
  });
  it("a number is a slab's row of the same diameter as the label it stands beside", () => {
    expect([...nos].filter((n) => row(n)?.element !== "slab")).toEqual([]);
    for (const s of sheets) {
      const all = (s.items as Text[]).filter((i) => i.k === "text");
      all.forEach((t, i) => {
        if (!numbers.includes(t)) return;
        const dia = Number(/Φ(\d+)/.exec(all[i - 1].en)![1]);
        expect(row(Number(/\d+/.exec(t.en)![0]))!.dia).toBe(dia);
      });
    }
  });
  it("a bar over a beam has one number: its own row, as long as the label says", () => {
    let seen = 0;
    for (const s of sheets) {
      const all = (s.items as Text[]).filter((i) => i.k === "text");
      all.forEach((t, i) => {
        const L = /TOP (?:EXTRA|EDGE) L=([\d.]+)/.exec(t.en), tag = all[i + 1];
        if (!L || !tag || !numbers.includes(tag)) return;
        seen++;
        expect(tag.en).toMatch(/^\[\d+\]$/);
        const r = row(Number(tag.en.slice(1, -1)))!;
        expect(Math.abs(r.length - Number(L[1]) - (2 * 10 * r.dia) / 1000)).toBeLessThan(0.02); // two hooks of 10 diameters
      });
    }
    expect(seen).toBeGreaterThan(4);
  });
  it("the sheet says what the brackets are", () => {
    expect(sheets.every((s) => (s.items as Text[]).some((i) => i.en === BAR_TAG_NOTE.en))).toBe(true);
  });
});
// The same for the other bars a slab sheet shows: a flat slab's meshes and strips, its drops, the ribs of a hollow-block
// slab and the mesh over them, the balconies, and the bars round an opening.
describe("DL-12: every slab system's bars are numbered on their sheet", () => {
  const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
  const bays = (n: number, m: number, L: number): Wall[] => [...Array.from({ length: n + 1 }, (_, i) => wall(i * L, 0, i * L, m * L)), ...Array.from({ length: m + 1 }, (_, i) => wall(0, i * L, n * L, i * L))];
  const made = (system: "flat" | "hourdi" | "solid", L: number, more: Partial<DesignInputs> = {}, hole = { at: { x: 1.5 * L, y: 1.5 * L }, w: 1200, h: 1200 }) => {
    const inp = { ...TEST_INPUTS, floors: 2, system, ...more } as DesignInputs, ws = bays(3, 3, L), base = proposeLayout(ws, [], inp);
    const lay: Layout = { ...base, openings: [{ ...hole, kind: "well" }], cantilevers: [{ id: "K1", beamId: base.beams.find((q) => q.axis === "Y" && q.a.x > 2.9 * L)?.id, side: "+X", min: { x: 3 * L, y: 0 }, max: { x: 3 * L + 1200, y: L }, projection: 1200, length: L } as NonNullable<Layout["cantilevers"]>[number]] };
    const des = designStructure(lay, inp), drawn = buildDrawingSet(lay, des, ws, inp, { project: "t", date: "-" });
    const rows = barSchedule(lay, des, inp, drawn.levels, { footings: drawn.raft ? [] : drawn.footings, ties: drawn.ties, raft: drawn.raft }).rows.filter((r) => ["slab", "rib", "cantilever"].includes(r.element));
    const on = drawn.sheets.filter((s) => /SLAB REINFORCEMENT/.test(s.title.en)).flatMap((s) => (s.items as Text[]).filter((i) => i.k === "text"));
    const has = new Set(on.flatMap((i) => [...i.en.matchAll(/\[(\d[\d–, ]*)\]/g)].flatMap((g) => g[1].split(", ").flatMap((p) => { const [a, b = a] = p.split("–").map(Number); return Array.from({ length: b - a + 1 }, (_, k) => a + k); }))));
    return { des, rows, left: rows.filter((r) => !has.has(r.no!)).map((r) => `${r.no} ${r.mark} ${r.bar}`), strange: [...has].filter((n) => !rows.some((r) => r.no === n)) };
  };
  it("a flat slab: meshes, column strips, drops, balcony and opening", () => {
    const b = made("flat", 8000, { liveLoad: 5, columnsFromModel: false, maxSpan: 9000 }, { at: { x: 8000, y: 9010 }, w: 2400, h: 1500 });
    expect(b.des.punching!.some((p) => p.panel)).toBe(true);
    for (const bar of ["strip-top", "strip-bottom", "trimmer"]) expect(b.rows.some((r) => r.bar === bar), bar).toBe(true);
    expect(b.rows.some((r) => r.element === "cantilever")).toBe(true);
    expect(b.left).toEqual([]);
    expect(b.strange).toEqual([]);
  });
  it("a hollow-block slab: the ribs, their top bars and the mesh over the blocks", () => {
    const b = made("hourdi", 5500);
    for (const bar of ["rib", "top", "top-edges"]) expect(b.rows.some((r) => r.element === "rib" && r.bar === bar), bar).toBe(true);
    expect(b.left).toEqual([]);
    expect(b.strange).toEqual([]);
  });
  it("a solid slab with an opening and a balcony", () => {
    const b = made("solid", 5000);
    expect(b.left).toEqual([]);
    expect(b.strange).toEqual([]);
  });
});