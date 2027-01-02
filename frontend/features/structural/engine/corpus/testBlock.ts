// A small block of flats (20 × 12 m, four bays by three, with partitions and doors) written as a DXF in code, drawn
// wherever it is asked to be: for the tests of the corpus tools, and for the tests that a drawing read in another
// place, or in another unit, is read the same.

interface W { x1: number; y1: number; x2: number; y2: number; t: number }
const WALLS: W[] = [
  // the outer walls and the walls on the axes
  ...[0, 5000, 10000, 15000, 20000].map((x): W => ({ x1: x, y1: 0, x2: x, y2: 12000, t: 250 })),
  ...[0, 4000, 8000, 12000].map((y): W => ({ x1: 0, y1: y, x2: 20000, y2: y, t: 250 })),
  // partitions
  { x1: 2500, y1: 0, x2: 2500, y2: 4000, t: 120 },
  { x1: 12500, y1: 8000, x2: 12500, y2: 12000, t: 120 },
  { x1: 15000, y1: 6000, x2: 20000, y2: 6000, t: 120 },
];
const DOORS = [
  { x: 1000, y: 4000, r: 900, start: 0, end: 90 },
  { x: 6000, y: 4000, r: 900, start: 0, end: 90 },
  { x: 11000, y: 8000, r: 900, start: 0, end: 90 },
  { x: 16000, y: 8000, r: 900, start: 0, end: 90 },
  { x: 5000, y: 9000, r: 900, start: 90, end: 180 },
  { x: 10000, y: 2000, r: 900, start: 90, end: 180 },
];

export interface BlockOptions {
  /** where the block's corner is drawn, in mm of the building */
  at?: { x: number; y: number };
  /** the drawing's unit: mm (the default), cm or m — the numbers written are divided, and the header says which */
  unit?: "mm" | "cm" | "m";
  /** drawn turned by this angle, degrees */
  turn?: number;
}

export function testBlockDxf(o: BlockOptions = {}): string {
  const ox = o.at?.x ?? 0, oy = o.at?.y ?? 0, k = o.unit === "m" ? 1000 : o.unit === "cm" ? 10 : 1, code = o.unit === "m" ? 6 : o.unit === "cm" ? 5 : 4;
  const n = (v: number) => String(Math.round((v / k) * 1e6) / 1e6);
  const r = ((o.turn ?? 0) * Math.PI) / 180, X = (x: number, y: number) => n(x * Math.cos(r) - y * Math.sin(r) + ox), Y = (x: number, y: number) => n(x * Math.sin(r) + y * Math.cos(r) + oy);
  const line = (x1: number, y1: number, x2: number, y2: number, layer: string) => `0\nLINE\n8\n${layer}\n10\n${X(x1, y1)}\n20\n${Y(x1, y1)}\n30\n0\n11\n${X(x2, y2)}\n21\n${Y(x2, y2)}\n31\n0\n`;
  let ents = "";
  for (const w of WALLS) {
    const h = w.t / 2;
    if (w.y1 === w.y2) ents += line(w.x1 - h, w.y1 - h, w.x2 + h, w.y2 - h, "A-WALL") + line(w.x1 - h, w.y1 + h, w.x2 + h, w.y2 + h, "A-WALL");
    else ents += line(w.x1 - h, w.y1 - h, w.x2 - h, w.y2 + h, "A-WALL") + line(w.x1 + h, w.y1 - h, w.x2 + h, w.y2 + h, "A-WALL");
  }
  for (const d of DOORS) ents += `0\nARC\n8\nA-DOOR\n10\n${X(d.x, d.y)}\n20\n${Y(d.x, d.y)}\n30\n0\n40\n${n(d.r)}\n50\n${d.start + (o.turn ?? 0)}\n51\n${d.end + (o.turn ?? 0)}\n`;
  return `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${code}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`;
}
