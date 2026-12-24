import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { convertDwgToDxf, convertDxfToDwg, converterTooOld, dwgVersion, looksLikeDxf } from "./cad.service";

const dwgHeader = (v: string) => Buffer.concat([Buffer.from(v, "latin1"), Buffer.alloc(200)]);

describe("DWG → DXF", () => {
  it("recognises DWG files from R13 to AutoCAD 2018+", () => {
    expect(dwgVersion(dwgHeader("AC1014"))).toBe("AC1014");
    expect(dwgVersion(dwgHeader("AC1032"))).toBe("AC1032");
    expect(dwgVersion(dwgHeader("AC1009"))).toBeNull(); // R11/12: too old
    expect(dwgVersion(Buffer.from("  0\nSECTION\n"))).toBeNull(); // a DXF, not a DWG
  });

  it("refuses empty uploads and files that are not DWG", async () => {
    await expect(convertDwgToDxf(Buffer.alloc(0))).rejects.toMatchObject({ statusCode: 400 });
    await expect(convertDwgToDxf(Buffer.from("%PDF-1.7 not a drawing"))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("says the converter is missing instead of crashing", async () => {
    await expect(convertDwgToDxf(dwgHeader("AC1015"), "/no/such/dwg2dxf")).rejects.toMatchObject({ statusCode: 503 });
  });

  it("does not use a converter older than the one the assistant was tested on", () => {
    expect(converterTooOld("dwg2dxf 0.13.3")).toBe(true);
    expect(converterTooOld("dwg2dxf 0.12.5.5010")).toBe(true);
    expect(converterTooOld("dwg2dxf 0.15.9622")).toBe(false);
    expect(converterTooOld("dwg2dxf 0.16")).toBe(false);
    expect(converterTooOld("dwg2dxf 1.0")).toBe(false);
    // the Windows release prints no version: accepted
    expect(converterTooOld("dwg2dxf ")).toBe(false);
  });

  // Runs only where LibreDWG and a sample drawing are available (developer machine).
  const bin = process.env.DWG2DXF_TEST_BIN;
  // the small sample villa in fixtures/ (made from the platform's own sample plan) unless another file is given
  const sample = process.env.DWG2DXF_TEST_FILE ?? path.join(__dirname, "fixtures", "sample-villa.dwg");
  (bin && sample && existsSync(bin) && existsSync(sample) ? it : it.skip)("converts a real drawing", async () => {
    const dxf = await convertDwgToDxf(readFileSync(sample!), bin);
    const text = dxf.toString("latin1");
    expect(text).toContain("ENTITIES");
    expect(text).toContain("$DWGCODEPAGE");
  }, 120_000);
});

describe("DXF -> DWG (the sheets the assistant makes)", () => {
  // a small DXF with the sections the assistant's own files have: header, line type, layer and text style tables, entities
  const dxf = Buffer.from("0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLTYPE\n70\n1\n0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0\n0\nENDTAB\n0\nTABLE\n2\nLAYER\n70\n1\n0\nLAYER\n2\nBEAM\n70\n0\n62\n5\n6\nCONTINUOUS\n0\nENDTAB\n0\nTABLE\n2\nSTYLE\n70\n1\n0\nSTYLE\n2\nAR\n70\n0\n40\n0\n41\n1\n50\n0\n71\n0\n42\n2.5\n3\narial.ttf\n4\n\n0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nBEAM\n10\n0.0\n20\n0.0\n30\n0\n11\n1000.0\n21\n0.0\n31\n0\n0\nTEXT\n8\nBEAM\n10\n0.0\n20\n100.0\n30\n0\n40\n50.0\n1\nB1\n50\n0\n7\nAR\n0\nENDSEC\n0\nEOF\n");
  it("knows a DXF by how it starts", () => {
    expect(looksLikeDxf(dxf)).toBe(true);
    expect(looksLikeDxf(Buffer.from("  0\r\nSECTION\r\n  2\r\nHEADER"))).toBe(true);
    expect(looksLikeDxf(Buffer.from("AC1032 not a dxf"))).toBe(false);
    expect(looksLikeDxf(Buffer.from("%PDF-1.7"))).toBe(false);
  });
  it("refuses empty bodies and what is not a DXF", async () => {
    await expect(convertDxfToDwg(Buffer.alloc(0))).rejects.toMatchObject({ statusCode: 400 });
    await expect(convertDxfToDwg(Buffer.from("hello"))).rejects.toMatchObject({ statusCode: 400 });
  });
  it("says the writer is missing instead of crashing", async () => {
    await expect(convertDxfToDwg(dxf, "/no/such/dxf2dwg")).rejects.toMatchObject({ statusCode: 503 });
  });
  // Runs only where LibreDWG is available (developer machine): DXF2DWG_TEST_BIN=…\\dxf2dwg.exe
  const bin = process.env.DXF2DWG_TEST_BIN;
  (bin && existsSync(bin) ? it : it.skip)("writes a real DWG", async () => {
    const dwg = await convertDxfToDwg(dxf, bin);
    expect(dwgVersion(dwg)).not.toBeNull();
    expect(dwg.length).toBeGreaterThan(1000);
  });
});
