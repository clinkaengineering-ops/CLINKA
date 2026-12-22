import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { convertDwgToDxf, converterTooOld, dwgVersion } from "./cad.service";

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
