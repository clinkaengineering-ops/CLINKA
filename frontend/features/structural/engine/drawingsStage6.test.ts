// Members that were shown without a design (drawings stage 6): the stair's landing beam, hanger stirrups where a
// beam rests on a beam, and a balcony with no slab behind its beam (found and said, not designed).
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSheet } from "./drawings";
import { barSchedule } from "./bbs";
import { designLandingBeam, hangerStirrups } from "./landingBeam";
import { designStair, type Stair } from "./stairs";
import { balconyBacked, type Cantilever } from "./cantilevers";
import { stirrupFyd } from "./codes/active";
import { TEST_INPUTS } from "./testInputs";
import type { FreeBeam } from "./freeElements";
import type { DesignInputs, Layout, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges = hall.map(seg);
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 3 };
type Item = { k: string; en?: string };
const texts = (s: DrawingSheet) => (s.items as Item[]).filter((i) => i.k === "text").map((i) => i.en ?? "");

// a dog-leg stair: two flights 1.2 m wide, ten treads of 30 cm, a 20 cm well; the stair is 2.6 m across
const stair: Stair = {
  id: "ST-A", min: { x: 4200, y: 200 }, max: { x: 8400, y: 2800 },
  flights: [
    { dir: "X", min: { x: 4200, y: 200 }, max: { x: 7200, y: 1400 }, treads: 10, going: 300, width: 1200 },
    { dir: "X", min: { x: 4200, y: 1600 }, max: { x: 7200, y: 2800 }, treads: 10, going: 300, width: 1200 },
  ],
};

function build(o: { mutate?: (l: Layout) => Layout; freeBeams?: FreeBeam[] } = {}) {
  const base = applySlabEdges(proposeLayout(hall, [], inputs, { edges, ...(o.freeBeams ? { freeBeams: o.freeBeams } : {}) }), [], edges, inputs);
  const L = o.mutate ? o.mutate(base) : base;
  const r = designStructure(L, inputs);
  return { L, r, set: buildDrawingSet(L, r, hall, inputs, { project: "t", date: "-" }) };
}

describe("the landing beam of a stair", () => {
  const sd = designStair(stair, inputs);
  const lb = sd.landingBeam;
  it("spans across the stair and carries half of the waist slab's load, by hand", () => {
    expect(lb.span).toBe(2600);
    // service loads of the slab on plan × half its span, + the beam's own weight, factored
    const half = sd.span / 2000;
    const own = 0.25 * (lb.h / 1000) * 25;
    const wu = 1.4 * (sd.wd * half + own) + 1.6 * sd.wl * half;
    expect(lb.wu).toBeCloseTo(wu, 0);
    expect(lb.mu).toBeCloseTo((lb.wu * 2.6 * 2.6) / 8, 0);
    expect(lb.vu).toBeCloseTo((lb.wu * 2.6) / 2, 0);
  });
  it("has a section, bars and stirrups of its own, and passes its deflection", () => {
    expect(lb.ok).toBe(true);
    expect(lb.h).toBeGreaterThanOrEqual(500);
    expect(lb.bottom.count).toBeGreaterThanOrEqual(2);
    expect(lb.top.count).toBeGreaterThanOrEqual(2);
    expect(lb.stirrups).toMatch(/Φ\d+\/m/);
    expect(lb.deflection.ok).toBe(true);
  });
  it("a wider stair needs a deeper or heavier beam", () => {
    const a = designLandingBeam({ span: 4200, wd: sd.wd, wl: sd.wl }, 2600, inputs), b = designLandingBeam({ span: 4200, wd: sd.wd, wl: sd.wl }, 6000, inputs);
    expect(b.mu).toBeGreaterThan(a.mu * 4);
    expect(b.h * b.bottom.area).toBeGreaterThan(a.h * a.bottom.area);
  });
  it("is on the stair sheet with its section, steel and end reaction, and in the bar schedule", () => {
    const c = build({ mutate: (l) => ({ ...l, stairs: [stair] }) });
    const sheet = c.set.sheets.find((s) => s.title.en.startsWith("STAIR DETAILS"))!;
    const d = c.r.stairs![0].landingBeam;
    const t = texts(sheet);
    expect(t).toContain(`LANDING BEAM ${d.b / 10}×${d.h / 10}, span ${(d.span / 1000).toFixed(2)} m`);
    expect(t).toContain(`bottom ${d.bottom.label} — top ${d.top.label}`);
    expect(t.some((x) => x.includes(`end reaction ${Math.round(d.vu)} kN`))).toBe(true);
    expect(t.some((x) => x.includes("see the supports below"))).toBe(true);
    const bbs = barSchedule(c.L, c.r, inputs, c.set.levels);
    expect(bbs.rows.filter((r) => r.mark === "ST-A-LB").map((r) => r.bar).sort()).toEqual(["bottom", "stirrup", "top"]);
  });
});

describe("hanger stirrups where a beam rests on a beam", () => {
  it("their legs carry the whole reaction at the stirrup steel's design stress", () => {
    for (const R of [20, 80, 150, 400]) {
      const h = hangerStirrups(R);
      const legs = 2 * h.count * (Math.PI * h.dia * h.dia) / 4;
      expect(legs * stirrupFyd(240)).toBeGreaterThanOrEqual(R * 1000);
      expect(h.count).toBeGreaterThanOrEqual(2);
    }
    // a small reaction still gets two
    expect(hangerStirrups(1)).toMatchObject({ count: 2 });
  });
  it("a drawn beam ending on a grid beam has them, written in its schedule and ordered", () => {
    // across a bay, between two beams and away from their columns: both ends rest on beams
    const drawn: FreeBeam = { uid: "fb-1", a: { x: 4000, y: 2000 }, b: { x: 8000, y: 2000 } };
    const c = build({ freeBeams: [drawn] });
    const sb = c.r.slopedBeams![0];
    const onBeam = sb.supports.filter((s) => s.kind === "beam");
    expect(onBeam.length).toBeGreaterThan(0);
    for (const s of onBeam) expect(s.hangers).toEqual(hangerStirrups(s.reaction));
    const sheet = c.set.sheets.find((s) => s.title.en.startsWith("BEAMS UNDER SLOPED WALLS"))!;
    expect(texts(sheet).some((x) => x.includes(`hangers ${onBeam[0].hangers!.label}`))).toBe(true);
    const bbs = barSchedule(c.L, c.r, inputs, c.set.levels);
    expect(bbs.rows.filter((r) => r.bar === "hanger-stirrup").length).toBe(onBeam.length);
  });
  it("a support on a column has none", () => {
    const drawn: FreeBeam = { uid: "fb-2", a: { x: 0, y: 0 }, b: { x: 4000, y: 8000 } };
    const sb = build({ freeBeams: [drawn] }).r.slopedBeams![0];
    for (const s of sb.supports.filter((x) => x.kind === "column")) expect(s.hangers).toBeUndefined();
  });
});

describe("a balcony and the slab behind its beam", () => {
  const plain = build();
  const beam = plain.L.beams.find((b) => b.axis === "X" && b.a.y === 8000 && Math.min(b.a.x, b.b.x) === 4000)!;
  const balcony: Cantilever = { id: "K1", beamId: beam.id, side: "+Y", min: { x: 4000, y: 8000 }, max: { x: 8000, y: 9200 }, projection: 1200, length: 4000 };
  it("with the floor slab behind it: balanced, nothing said", () => {
    expect(balconyBacked(balcony, plain.L)).toBe(true);
    const c = build({ mutate: (l) => ({ ...l, cantilevers: [balcony] }) });
    expect(c.r.cantilevers![0].backed).toBe(true);
    expect(c.r.warnings.some((w) => w.startsWith("balcony-torsion:"))).toBe(false);
  });
  it("with a stair behind the beam: the beam is in torsion — said in the warnings and on the sheet, and designed for it", () => {
    const behind: Stair = { ...stair, min: { x: 4200, y: 5000 }, max: { x: 7800, y: 7900 }, flights: stair.flights.map((f) => ({ ...f, min: { x: 4200, y: f.min.y + 4900 }, max: { x: 7200, y: f.max.y + 4900 } })) };
    const c = build({ mutate: (l) => ({ ...l, cantilevers: [balcony], stairs: [behind] }) });
    expect(c.r.cantilevers![0].backed).toBe(false);
    expect(c.r.warnings).toContain(`balcony-torsion-designed:K1 (${beam.id})`);
    const slab = c.set.sheets.find((s) => s.title.en.startsWith("TYPICAL FLOOR SLAB"))!;
    expect(texts(slab)).toContain("NO SLAB BEHIND: BEAM DESIGNED FOR TORSION — CLOSED STIRRUPS");
  });
  it("where the torsion cannot be designed — an end of the beam on no column — the warning and the sheet still say NOT DESIGNED", () => {
    const behind: Stair = { ...stair, min: { x: 4200, y: 5000 }, max: { x: 7800, y: 7900 }, flights: stair.flights.map((f) => ({ ...f, min: { x: 4200, y: f.min.y + 4900 }, max: { x: 7200, y: f.max.y + 4900 } })) };
    const c = build({ mutate: (l) => ({ ...l, cantilevers: [balcony], stairs: [behind], columns: l.columns.filter((k) => k.at.x !== 4000 || k.at.y !== 8000) }) });
    expect(c.r.cantilevers![0].twisted).toBeUndefined();
    expect(c.r.warnings).toContain(`balcony-torsion:K1 (${beam.id})`);
    expect(c.r.warnings.some((w) => w.startsWith("balcony-torsion-designed:"))).toBe(false);
    const said = texts(c.set.sheets.find((s) => s.title.en.startsWith("TYPICAL FLOOR SLAB"))!);
    expect(said).toContain("NO SLAB BEHIND: BEAM IN TORSION — NOT DESIGNED");
    expect(said).not.toContain("NO SLAB BEHIND: BEAM DESIGNED FOR TORSION — CLOSED STIRRUPS");
  });
  it("with an opening behind the beam: the same", () => {
    const withHole: Layout = { ...plain.L, openings: [{ at: { x: 6000, y: 7000 }, w: 3800, h: 1800, kind: "well" }] };
    expect(balconyBacked(balcony, withHole)).toBe(false);
  });
});
