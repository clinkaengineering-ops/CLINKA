import { describe, expect, it } from "vitest";
import { plainText, parseDxf } from "./dxfParser";
import { decodeArabic } from "./arabicText";
import { sheetProjects } from "./projects";
import type { DrawingText, ParsedDrawing, Segment } from "./types";

describe("a text as typed, without MTEXT's formatting", () => {
  it("a formatted group loses its code and braces, a new line becomes a space", () => {
    expect(plainText("{\\fArial|b0|i0|c0|p34;GROUND FLOOR}")).toBe("GROUND FLOOR");
    expect(plainText("FIRST\\PFLOOR")).toBe("FIRST FLOOR");
    expect(plainText("{\\fArial;A} and {\\fTimes;B}")).toBe("A and B");
    expect(plainText("{plain group}")).toBe("plain group");
  });
  it("a brace on its own is a letter of the old Arabic fonts and stays", () => {
    // "}" is د and "{" is ج: الدور، جدول، المسجد
    expect(plainText("Hg}<V")).toBe("Hg}<V");
    expect(plainText("hgls[}")).toBe("hgls[}");
    expect(plainText("{vh[")).toBe("{vh[");
    expect(decodeArabic(plainText("Hg}<V HBVqD"), true)).toBe("الدور الأرضي");
    expect(decodeArabic(plainText("[}<G klh~{"), true)).toBe("جدول نماذج");
  });
  it("the parser keeps them: a title typed with these fonts is read whole", () => {
    const dxf = ["0", "SECTION", "2", "ENTITIES", "0", "LINE", "8", "W", "10", "0", "20", "0", "11", "5000", "21", "0",
      "0", "TEXT", "8", "T", "10", "100", "20", "100", "40", "250", "1", "lsr' Hg}<V HBVqD", "0", "ENDSEC", "0", "EOF"].join("\n");
    expect(decodeArabic(parseDxf(dxf).texts[0].text, true)).toBe("مسقط الدور الأرضي");
  });
});

describe("old-Arabic key codes", () => {
  it("T at the end of a word is ف (سقف); elsewhere it is the ligature لإ (الإنشائية)", () => {
    expect(decodeArabic("srT hg},v", true)).toBe("سقف الدور");
    expect(decodeArabic("gsrT hgHvqD", true)).toBe("لسقف الارضي");
    expect(decodeArabic("Tkahx hglfkn", true).startsWith("لإ")).toBe(true);
    expect(decodeArabic("hTkahzdm", true)).toBe("الإنشائية");
  });
  it("a lone backslash between letters is a spacing trick, like a run of them", () => {
    expect(decodeArabic("hgjs\\gdP", true)).toBe("التسليح");
    expect(decodeArabic("lu\\\\\\\\lhVD", true)).toBe("معماري");
  });
});

// ---- a file of sheets: frames side by side, each with its title block
const frame = (x: number, y: number, w = 40000, h = 30000): Segment[] => [
  { a: { x, y }, b: { x: x + w, y }, layer: "FRAME" }, { a: { x: x + w, y }, b: { x: x + w, y: y + h }, layer: "FRAME" },
  { a: { x: x + w, y: y + h }, b: { x, y: y + h }, layer: "FRAME" }, { a: { x, y: y + h }, b: { x, y }, layer: "FRAME" },
  // something drawn inside
  { a: { x: x + 5000, y: y + 8000 }, b: { x: x + 25000, y: y + 8000 }, layer: "WALL" }, { a: { x: x + 5000, y: y + 8250 }, b: { x: x + 25000, y: y + 8250 }, layer: "WALL" },
  { a: { x: x + 5000, y: y + 8000 }, b: { x: x + 5000, y: y + 22000 }, layer: "WALL" }, { a: { x: x + 5250, y: y + 8000 }, b: { x: x + 5250, y: y + 22000 }, layer: "WALL" },
];
const text = (x: number, y: number, s: string, height = 300): DrawingText => ({ at: { x, y }, text: s, height, layer: "TEXT" });
function file(sheets: { x: number; y: number; title: string; project?: string; extra?: DrawingText[] }[]): ParsedDrawing {
  const segments = sheets.flatMap((s) => frame(s.x, s.y));
  const texts = sheets.flatMap((s) => [text(s.x + 15000, s.y + 3000, s.title, 350), ...(s.project ? [text(s.x + 34000, s.y + 27000, s.project, 420)] : []), ...(s.extra ?? [])]);
  const xs = segments.flatMap((g) => [g.a.x, g.b.x]), ys = segments.flatMap((g) => [g.a.y, g.b.y]);
  return { segments, arcs: [], texts, layers: ["FRAME", "WALL", "TEXT"], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } } as ParsedDrawing;
}

describe("the projects of one file", () => {
  const house = "منزل السيد وليد البكري", mosque = "مسجد الرئيسية";
  const SPECS: Parameters<typeof file>[0] = [
    { x: 0, y: 0, title: "مسقط الدور الأرضي", project: house }, { x: 45000, y: 0, title: "مسقط الدور المتكرر", project: house }, { x: 90000, y: 0, title: "الأساسات", project: house },
    { x: 0, y: 120000, title: "معماري الدور الأرضي", project: mosque, extra: [text(8000, 140000, "مصلى جانبي للسيدات")] }, { x: 45000, y: 120000, title: "معماري الدور الميزانين", project: mosque, extra: [text(53000, 140000, "مصلى جانبي للسيدات")] },
    { x: 90000, y: 120000, title: "جدول الأعمدة" }, // no name in its title block: beside the mosque's sheets
    { x: 0, y: 300000, title: "مسقط أفقي" }, { x: 45000, y: 300000, title: "واجهة" }, // far from both, unnamed
  ];
  const d = file(SPECS);
  const sheets = SPECS.map((s, id) => ({ id, min: { x: s.x, y: s.y }, max: { x: s.x + 40000, y: s.y + 30000 }, title: s.title, segments: 8, plan: true }));
  const groups = sheetProjects(d, sheets);
  const titlesOf = (name: string) => groups.find((g) => g.name === name)!.sheets.map((i) => sheets[i].title).sort();

  it("sheets sharing a title block's name are one project, by that name", () => {
    expect(groups.map((g) => g.name)).toEqual(expect.arrayContaining([house, mosque]));
    expect(titlesOf(house)).toEqual(["الأساسات", "مسقط الدور الأرضي", "مسقط الدور المتكرر"]);
  });
  it("a sheet with no name joins the project beside it; a room's name shared by two plans is not a project", () => {
    expect(titlesOf(mosque)).toEqual(["جدول الأعمدة", "معماري الدور الأرضي", "معماري الدور الميزانين"]);
    expect(groups.some((g) => g.name.includes("مصلى"))).toBe(false);
  });
  it("sheets standing apart with no name are a group of their own, not thrown in with a project", () => {
    const loose = groups.filter((g) => g.name === "");
    expect(loose).toHaveLength(1);
    expect(loose[0].sheets).toHaveLength(2);
    expect(groups.reduce((s, g) => s + g.sheets.length, 0)).toBe(sheets.length); // every sheet in exactly one group
  });
  it("a file of one project is not split", () => {
    const specs = [0, 1, 2, 3, 4].map((k) => ({ x: k * 45000, y: 0, title: `مسقط الدور ${k}`, project: house }));
    const one = file(specs);
    expect(sheetProjects(one, specs.map((s, id) => ({ id, min: { x: s.x, y: s.y }, max: { x: s.x + 40000, y: s.y + 30000 }, title: s.title, segments: 8, plan: true }))).length).toBeLessThanOrEqual(1);
  });
});
