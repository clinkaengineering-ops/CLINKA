// A small sample villa ground floor (15 × 12 m) written as an AutoCAD DXF,
// the way architects draw it: two lines per wall on a wall layer, door swings
// as arcs on a door layer. Used for the "try a sample" button and the tests.

interface W {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  t: number;
}

const WALLS: W[] = [
  // outer walls 250
  { x1: 0, y1: 0, x2: 15000, y2: 0, t: 250 },
  { x1: 0, y1: 12000, x2: 15000, y2: 12000, t: 250 },
  { x1: 0, y1: 0, x2: 0, y2: 12000, t: 250 },
  { x1: 15000, y1: 0, x2: 15000, y2: 12000, t: 250 },
  // interior walls
  { x1: 5000, y1: 0, x2: 5000, y2: 12000, t: 250 },
  { x1: 10000, y1: 0, x2: 10000, y2: 7000, t: 120 },
  { x1: 0, y1: 7000, x2: 15000, y2: 7000, t: 250 },
  { x1: 10000, y1: 4000, x2: 15000, y2: 4000, t: 120 },
  { x1: 5000, y1: 9500, x2: 15000, y2: 9500, t: 120 },
];

const DOORS = [
  { x: 2000, y: 7000, r: 900, start: 0, end: 90 },
  { x: 7000, y: 7000, r: 900, start: 0, end: 90 },
  { x: 11000, y: 4000, r: 800, start: 0, end: 90 },
  { x: 5000, y: 3000, r: 900, start: 90, end: 180 },
];

function line(x1: number, y1: number, x2: number, y2: number, layer: string) {
  return `0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n30\n0\n11\n${x2}\n21\n${y2}\n31\n0\n`;
}

export function sampleVillaDxf(): string {
  let ents = "";
  for (const w of WALLS) {
    const h = w.t / 2;
    if (w.y1 === w.y2) {
      ents += line(w.x1 - h, w.y1 - h, w.x2 + h, w.y2 - h, "A-WALL");
      ents += line(w.x1 - h, w.y1 + h, w.x2 + h, w.y2 + h, "A-WALL");
    } else {
      ents += line(w.x1 - h, w.y1 - h, w.x2 - h, w.y2 + h, "A-WALL");
      ents += line(w.x1 + h, w.y1 - h, w.x2 + h, w.y2 + h, "A-WALL");
    }
  }
  for (const d of DOORS) {
    ents += `0\nARC\n8\nA-DOOR\n10\n${d.x}\n20\n${d.y}\n30\n0\n40\n${d.r}\n50\n${d.start}\n51\n${d.end}\n`;
  }
  ents += `0\nTEXT\n8\nA-TEXT\n10\n2000\n20\n9500\n30\n0\n40\n250\n1\nLIVING\n`;
  return (
    `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n` +
    `0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`
  );
}
