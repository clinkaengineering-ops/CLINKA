import { describe, expect, it } from "vitest";
import { decodeDxfBytes, isXrefOnly, parseDxf } from "./dxfParser";

const dxf = (codepage: string, text: string) =>
  `  0\nSECTION\n  2\nHEADER\n  9\n$DWGCODEPAGE\n  3\n${codepage}\n  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n  0\nTEXT\n  8\nT\n 10\n0\n 20\n0\n 40\n1\n  1\n${text}\n  0\nLINE\n  8\nW\n 10\n0\n 20\n0\n 11\n10\n 21\n0\n  0\nENDSEC\n  0\nEOF\n`;

/** Encodes ASCII plus single high bytes given as \xNN. */
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

describe("reading old DXF files (code pages)", () => {
  it("keeps UTF-8 files as they are", () => {
    const text = dxf("ANSI_1256", "حمام");
    expect(decodeDxfBytes(new TextEncoder().encode(text))).toBe(text);
  });

  it("decodes Arabic Windows-1256 bytes (LibreDWG / AutoCAD R14 output)", () => {
    // 0xC7 0xE1 = "ال" in windows-1256; 0xE8 = "è", used as Φ by old Arabic fonts
    const raw = bytes(dxf("ANSI_1256", "\xC7\xE1 1 \xE8 16"));
    const d = parseDxf(decodeDxfBytes(raw));
    expect(d.texts[0].text).toBe("ال 1 è 16");
  });

  it("turns \\U+XXXX escapes into characters", () => {
    const d = parseDxf(dxf("ANSI_1256", "7 \\U+00DE 10 \\U+0627"));
    expect(d.texts[0].text).toBe("7 Þ 10 ا");
  });

  it("spots plot sheets that only link to other DWG files", () => {
    expect(isXrefOnly(`  0\nBLOCK\n  1\nE:\\proj\\rc\\Rcpl1.dwg\n`)).toBe(true);
    expect(isXrefOnly(dxf("ANSI_1256", "plan"))).toBe(false);
  });
});
