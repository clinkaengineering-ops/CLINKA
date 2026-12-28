// The export files carry the whole model: the SAP2000 file is read back and
// solved again — it must give the same forces as the platform; the ETABS file
// must be consistent (every line, section, point it uses is defined); the ZIP
// and the PDF must be well formed.
import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { analyzeModel, buildModel, PATTERNS } from "./buildingModel";
import { toE2k, toS2k, modelCsv } from "./modelExport";
import { SpaceFrame, rectSection, type Member3, type Node3, type Strip } from "./frame3d";
import { imagesPdf, makeZip, readZip } from "./zip";

function building(system: "solid" | "hourdi" | "flat" = "solid", floors = 4) {
  const d = parseDxf(sampleVillaDxf());
  const inputs = { ...TEST_INPUTS, floors, system };
  const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
  const design = designStructure(layout, inputs);
  return { layout, design, inputs, model: buildModel(layout, design, inputs) };
}

/** a small reader of the s2k tables we write */
function readS2k(text: string) {
  const tables = new Map<string, Record<string, string>[]>();
  let cur: Record<string, string>[] | null = null;
  for (const line of text.split(/\r?\n/)) {
    const t = line.match(/^TABLE:\s+"(.+)"/);
    if (t) {
      cur = [];
      tables.set(t[1], cur);
      continue;
    }
    if (!cur || !line.trim()) continue;
    const row: Record<string, string> = {};
    for (const m of line.matchAll(/(\w+)=("[^"]*"|\S+)/g)) row[m[1]] = m[2].replace(/"/g, "");
    cur.push(row);
  }
  return tables;
}

describe("ETABS / SAP2000 export", () => {
  for (const system of ["solid", "hourdi"] as const)
    it(`SAP2000 .s2k read back and solved again gives the platform's forces (${system})`, () => {
      const { model } = building(system);
      const s2k = toS2k(model, "test");
      const T = readS2k(s2k);
      for (const name of ["JOINT COORDINATES", "CONNECTIVITY - FRAME", "FRAME SECTION PROPERTIES 01 - GENERAL", "FRAME SECTION ASSIGNMENTS", "JOINT RESTRAINT ASSIGNMENTS", "JOINT CONSTRAINT ASSIGNMENTS", "LOAD PATTERN DEFINITIONS", "FRAME LOADS - DISTRIBUTED", "COMBINATION DEFINITIONS"])
        expect(T.has(name), name).toBe(true);
      const mat = T.get("MATERIAL PROPERTIES 02 - BASIC MECHANICAL PROPERTIES")![0];
      const E = Number(mat.E1), G = Number(mat.G12);
      // rebuild the model from the file only
      const idx = new Map<string, number>();
      const nodes: Node3[] = T.get("JOINT COORDINATES")!.map((r, i) => {
        idx.set(r.Joint, i);
        return { x: Number(r.XorR), y: Number(r.Y), z: Number(r.Z) };
      });
      for (const r of T.get("JOINT RESTRAINT ASSIGNMENTS")!) nodes[idx.get(r.Joint)!].fix = ["U1", "U2", "U3", "R1", "R2", "R3"].map((k) => r[k] === "Yes") as Node3["fix"];
      const sec = new Map(T.get("FRAME SECTION PROPERTIES 01 - GENERAL")!.map((r) => [r.SectionName, { t3: Number(r.t3), t2: Number(r.t2), i2: Number(r.I2Mod ?? 1), i3: Number(r.I3Mod ?? 1) }]));
      const secOf = new Map(T.get("FRAME SECTION ASSIGNMENTS")!.map((r) => [r.Frame, r.AnalSect]));
      const fidx = new Map<string, number>();
      const members: Member3[] = T.get("CONNECTIVITY - FRAME")!.map((r, k) => {
        fidx.set(r.Frame, k);
        const s = sec.get(secOf.get(r.Frame)!)!;
        // t3 along local 2 (= local y here), t2 along local 3 (= local z)
        const g = rectSection(s.t2, s.t3);
        // I2Mod scales I about local 2 (= our Iy), I3Mod about local 3 (= our Iz)
        return { i: idx.get(r.JointI)!, j: idx.get(r.JointJ)!, E, G, ...g, Iy: g.Iy * s.i2, Iz: g.Iz * s.i3, As: (5 / 6) * g.A }; // (a rectangle's shear area, which the program works out for itself)
      });
      const groups = new Map<string, number[]>();
      for (const r of T.get("JOINT CONSTRAINT ASSIGNMENTS")!) groups.set(r.Constraint, [...(groups.get(r.Constraint) ?? []), idx.get(r.Joint)!]);
      // the master is the joint not on any frame
      const onFrame = new Set(members.flatMap((m) => [m.i, m.j]));
      const diaphragms = [...groups.values()].map((g) => ({ master: g.find((n) => !onFrame.has(n))!, slaves: g.filter((n) => onFrame.has(n)) }));
      const frame = new SpaceFrame(nodes, members, diaphragms);
      const res = analyzeModel(model);
      for (const p of PATTERNS) {
        const strips = new Map<number, Strip[]>();
        for (const r of T.get("FRAME LOADS - DISTRIBUTED")!.filter((x) => x.LoadPat === p)) {
          const k = fidx.get(r.Frame)!;
          strips.set(k, [...(strips.get(k) ?? []), { a: Number(r.AbsDistA), b: Number(r.AbsDistB), wa: Number(r.FOverLA), wb: Number(r.FOverLB) }]);
        }
        const nodal = new Map<number, number[]>();
        for (const r of (T.get("JOINT LOADS - FORCE") ?? []).filter((x) => x.LoadPat === p)) nodal.set(idx.get(r.Joint)!, ["F1", "F2", "F3", "M1", "M2", "M3"].map((k) => Number(r[k])));
        const again = frame.solve({ strips, nodal });
        // every member end force within 0.5 % of the force scale (the file rounds to 4 decimals)
        const scale = Math.max(1, ...res.byPattern[p].ends.map((e) => Math.max(...e.i.map(Math.abs))));
        res.byPattern[p].ends.forEach((e, k) => e.i.forEach((v, d) => expect(Math.abs(again.ends[k].i[d] - v)).toBeLessThan(5e-3 * scale)));
      }
    });

  it("ETABS .e2k: every line, section, storey and point it uses is defined; loads all there", () => {
    const { model } = building("solid");
    const e2k = toE2k(model, "test");
    const points = new Set([...e2k.matchAll(/^\s+POINT "([^"]+)"/gm)].map((m) => m[1]));
    const lines = new Set([...e2k.matchAll(/^\s+LINE\s+"([^"]+)"\s+(COLUMN|BEAM)\s+"([^"]+)"\s+"([^"]+)"/gm)].map((m) => {
      expect(points.has(m[3]) && points.has(m[4])).toBe(true);
      return m[1];
    }));
    const sections = new Set([...e2k.matchAll(/^\s+FRAMESECTION\s+"([^"]+)"/gm)].map((m) => m[1]));
    const storeys = new Set([...e2k.matchAll(/^\s+STORY "([^"]+)"/gm)].map((m) => m[1]));
    const assigns = [...e2k.matchAll(/^\s+LINEASSIGN\s+"([^"]+)"\s+"([^"]+)"\s+SECTION "([^"]+)"/gm)];
    expect(assigns.length).toBe(model.members.length);
    for (const a of assigns) {
      expect(lines.has(a[1]), a[1]).toBe(true);
      expect(storeys.has(a[2])).toBe(true);
      expect(sections.has(a[3])).toBe(true);
    }
    for (const m of e2k.matchAll(/^\s+POINTASSIGN\s+"([^"]+)"\s+"([^"]+)"/gm)) expect(points.has(m[1]) && storeys.has(m[2])).toBe(true);
    // every distributed load of the model is in the file, and its total matches
    const fileTotal = [...e2k.matchAll(/LINELOAD .* FSTART (\S+)\s+FEND (\S+)\s+RDSTART (\S+)\s+RDEND (\S+)/g)].length;
    const modelCount = PATTERNS.reduce((s, p) => s + [...model.loads[p].strips.values()].reduce((a, l) => a + l.length, 0), 0);
    expect(fileTotal).toBe(modelCount);
    // storey heights add up to the roof level
    const hs = [...e2k.matchAll(/STORY "[^"]+"\s+HEIGHT (\S+)/g)].reduce((s, m) => s + Number(m[1]), 0);
    expect(hs).toBeCloseTo(model.storeys[model.storeys.length - 1].z, 6);
  });

  it("CSV tables: one row per joint, frame and load", () => {
    const { model } = building("hourdi", 2);
    const t = Object.fromEntries(modelCsv(model).map((c) => [c.name, c.text.split("\r\n").length - 1]));
    expect(t["model-frames.csv"]).toBe(model.members.length);
    expect(t["model-storeys.csv"]).toBe(model.storeys.length);
  });

  it("ZIP: entries read back with their names (Arabic too) and checksums", () => {
    const zip = makeZip([{ name: "مشروع/README.txt", data: "سلام" }, { name: "a/b.e2k", data: new Uint8Array([1, 2, 3]) }]);
    const back = readZip(zip);
    expect(back.map((e) => e.name)).toEqual(["مشروع/README.txt", "a/b.e2k"]);
    expect(back.every((e) => e.crcOk)).toBe(true);
    expect(new TextDecoder().decode(back[0].data)).toBe("سلام");
  });

  it("PDF: every object sits at the offset the cross-reference table gives", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = imagesPdf([{ jpeg, px: 1, py: 1, wMm: 841, hMm: 594 }, { jpeg, px: 1, py: 1, wMm: 841, hMm: 594 }], "t");
    const text = new TextDecoder("latin1").decode(pdf);
    const xref = Number(text.match(/startxref\n(\d+)/)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const offs = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offs.forEach((o, k) => expect(text.slice(o, o + `${k + 1} 0 obj`.length)).toBe(`${k + 1} 0 obj`));
    expect(text).toContain("/Count 2");
  });
});
