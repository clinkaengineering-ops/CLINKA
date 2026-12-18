// Writes the proposed structure as an AutoCAD R12 DXF (opens in any CAD):
// grid with bubbles, columns (filled) with types, beams (two edges + label),
// slab reinforcement per panel, the architectural plan as a reference layer,
// and the schedules as text tables.
import type { DesignResult, Layout, ParsedDrawing, Wall } from "./types";
import { columnOrientation, columnRect } from "./orientation";

const LAYERS: [string, number][] = [
  ["ARCH-REF", 8],
  ["S-GRID", 1],
  ["S-COLUMNS", 4],
  ["S-BEAMS", 3],
  ["S-SLAB-REINF", 2],
  ["S-TEXT", 7],
];

class Dxf {
  private out: string[] = [];
  line(x1: number, y1: number, x2: number, y2: number, layer: string) {
    this.out.push(`0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n30\n0\n11\n${x2}\n21\n${y2}\n31\n0`);
  }
  rect(x1: number, y1: number, x2: number, y2: number, layer: string) {
    this.line(x1, y1, x2, y1, layer);
    this.line(x2, y1, x2, y2, layer);
    this.line(x2, y2, x1, y2, layer);
    this.line(x1, y2, x1, y1, layer);
  }
  solid(x1: number, y1: number, x2: number, y2: number, layer: string) {
    // SOLID vertex order: 1,2,4,3 makes a rectangle
    this.out.push(
      `0\nSOLID\n8\n${layer}\n10\n${x1}\n20\n${y1}\n30\n0\n11\n${x2}\n21\n${y1}\n31\n0\n12\n${x1}\n22\n${y2}\n32\n0\n13\n${x2}\n23\n${y2}\n33\n0`,
    );
  }
  circle(x: number, y: number, r: number, layer: string) {
    this.out.push(`0\nCIRCLE\n8\n${layer}\n10\n${x}\n20\n${y}\n30\n0\n40\n${r}`);
  }
  text(x: number, y: number, h: number, s: string, layer: string, rot = 0, center = false) {
    const safe = s.replace(/Φ/g, "%%c"); // AutoCAD diameter symbol
    const align = center ? `\n72\n1\n73\n2\n11\n${x}\n21\n${y}\n31\n0` : "";
    this.out.push(`0\nTEXT\n8\n${layer}\n10\n${x}\n20\n${y}\n30\n0\n40\n${h}\n1\n${safe}\n50\n${rot}${align}`);
  }
  toString() {
    const layerTable = LAYERS.map(([n, c]) => `0\nLAYER\n2\n${n}\n70\n0\n62\n${c}\n6\nCONTINUOUS`).join("\n");
    return [
      "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n4\n0\nENDSEC",
      `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n${LAYERS.length}\n${layerTable}\n0\nENDTAB\n0\nENDSEC`,
      "0\nSECTION\n2\nENTITIES",
      ...this.out,
      "0\nENDSEC\n0\nEOF\n",
    ].join("\n");
  }
}

export function exportStructuralDxf(
  drawing: ParsedDrawing,
  walls: Wall[],
  layout: Layout,
  design: DesignResult,
  title: string,
): string {
  const dxf = new Dxf();
  const xs = layout.grid.x.map((g) => g.pos);
  const ys = layout.grid.y.map((g) => g.pos);
  const minX = xs[0], maxX = xs[xs.length - 1], minY = ys[0], maxY = ys[ys.length - 1];
  const ext = 1500;
  const bubble = 400;

  // Architectural plan for reference
  for (const s of drawing.segments) dxf.line(s.a.x, s.a.y, s.b.x, s.b.y, "ARCH-REF");

  // Grid
  for (const g of layout.grid.x) {
    dxf.line(g.pos, minY - ext, g.pos, maxY + ext, "S-GRID");
    dxf.circle(g.pos, maxY + ext + bubble, bubble, "S-GRID");
    dxf.text(g.pos, maxY + ext + bubble, 350, g.id, "S-GRID", 0, true);
  }
  for (const g of layout.grid.y) {
    dxf.line(minX - ext, g.pos, maxX + ext, g.pos, "S-GRID");
    dxf.circle(minX - ext - bubble, g.pos, bubble, "S-GRID");
    dxf.text(minX - ext - bubble, g.pos, 350, g.id, "S-GRID", 0, true);
  }
  // Grid dimensions
  for (let i = 1; i < xs.length; i++) {
    dxf.text((xs[i - 1] + xs[i]) / 2, maxY + ext - 300, 220, `${((xs[i] - xs[i - 1]) / 1000).toFixed(2)}`, "S-TEXT", 0, true);
  }
  for (let j = 1; j < ys.length; j++) {
    dxf.text(minX - ext + 300, (ys[j - 1] + ys[j]) / 2, 220, `${((ys[j] - ys[j - 1]) / 1000).toFixed(2)}`, "S-TEXT", 90, true);
  }

  // Beams: two edges + label
  const beamById = new Map(design.beams.map((b) => [b.id, b]));
  for (const bm of layout.beams) {
    const d = beamById.get(bm.id);
    const hw = (d?.b ?? 250) / 2;
    if (bm.axis === "X") {
      dxf.line(bm.a.x, bm.a.y - hw, bm.b.x, bm.b.y - hw, "S-BEAMS");
      dxf.line(bm.a.x, bm.a.y + hw, bm.b.x, bm.b.y + hw, "S-BEAMS");
      dxf.text((bm.a.x + bm.b.x) / 2, bm.a.y + hw + 120, 180, `${d?.type ?? bm.id} (${d?.b}x${d?.h})`, "S-TEXT", 0, true);
    } else {
      dxf.line(bm.a.x - hw, bm.a.y, bm.b.x - hw, bm.b.y, "S-BEAMS");
      dxf.line(bm.a.x + hw, bm.a.y, bm.b.x + hw, bm.b.y, "S-BEAMS");
      dxf.text(bm.a.x - hw - 120, (bm.a.y + bm.b.y) / 2, 180, `${d?.type ?? bm.id} (${d?.b}x${d?.h})`, "S-TEXT", 90, true);
    }
  }

  // Columns
  const colById = new Map(design.columns.map((c) => [c.id, c]));
  for (const c of layout.columns) {
    const d = colById.get(c.id);
    if (!d) continue;
    const r = columnRect(c, d.b, d.t, columnOrientation(c, walls));
    dxf.solid(r.minX, r.minY, r.maxX, r.maxY, "S-COLUMNS");
    dxf.rect(r.minX, r.minY, r.maxX, r.maxY, "S-COLUMNS");
    dxf.text(r.maxX + 80, r.maxY + 80, 180, d.type, "S-TEXT");
  }

  // Slab reinforcement: bars drawn in each panel with their labels
  const slabById = new Map(design.slabs.map((s) => [s.id, s]));
  for (const p of layout.slabs) {
    const s = slabById.get(p.id);
    if (!s) continue;
    const cx = (p.min.x + p.max.x) / 2;
    const cy = (p.min.y + p.max.y) / 2;
    const wx = p.max.x - p.min.x;
    const shortIsX = wx <= p.max.y - p.min.y;
    const [lx, ly] = shortIsX ? [s.bottomShort.label, s.bottomLong.label] : [s.bottomLong.label, s.bottomShort.label];
    dxf.line(p.min.x + 150, cy - 250, p.max.x - 150, cy - 250, "S-SLAB-REINF");
    dxf.text(cx, cy - 150, 160, lx, "S-SLAB-REINF", 0, true);
    dxf.line(cx + 250, p.min.y + 150, cx + 250, p.max.y - 150, "S-SLAB-REINF");
    dxf.text(cx + 400, cy + 600, 160, ly, "S-SLAB-REINF", 90, true);
    dxf.text(cx - 600, cy + 350, 200, `${p.id}  t=${s.thickness}`, "S-TEXT", 0, true);
    dxf.text(cx - 600, cy + 650, 140, `top: ${s.top.label}`, "S-SLAB-REINF", 0, true);
  }

  // Schedules to the right of the plan
  let ty = maxY;
  const tx = maxX + ext + 2500;
  const row = (s: string, h = 200) => {
    dxf.text(tx, ty, h, s, "S-TEXT");
    ty -= h * 1.8;
  };
  row(title, 350);
  row("PRELIMINARY DESIGN - TO BE REVIEWED AND APPROVED BY A LICENSED ENGINEER", 160);
  ty -= 300;
  row("COLUMNS SCHEDULE", 260);
  const colTypes = new Map<string, (typeof design.columns)[number] & { n: number }>();
  for (const c of design.columns) {
    const e = colTypes.get(c.type);
    if (e) e.n++;
    else colTypes.set(c.type, { ...c, n: 1 });
  }
  for (const c of [...colTypes.values()].sort((a, b) => a.type.localeCompare(b.type, "en", { numeric: true }))) {
    row(`${c.type}  ${c.b}x${c.t}  ${c.bars.label}  ties ${c.ties}  (x${c.n})`);
  }
  ty -= 300;
  row("BEAMS SCHEDULE", 260);
  const beamTypes = new Map<string, (typeof design.beams)[number] & { n: number }>();
  for (const b of design.beams) {
    const e = beamTypes.get(b.type);
    if (e) e.n++;
    else beamTypes.set(b.type, { ...b, n: 1 });
  }
  for (const b of [...beamTypes.values()].sort((a, c) => a.type.localeCompare(c.type, "en", { numeric: true }))) {
    row(`${b.type}  ${b.b}x${b.h}  bottom ${b.bottom.label}  top ${b.top.label}  stirrups ${b.stirrups}  (x${b.n})`);
  }
  ty -= 300;
  row(`SLAB t = ${design.slabThickness} mm`, 260);
  row(`Concrete ${design.quantities.concrete} m3 / floor   Steel ${design.quantities.steel} t / floor`);

  return dxf.toString();
}
