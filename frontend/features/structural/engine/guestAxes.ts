// Guest axes: the axes a column the engineer drew brings with it.
//
// The model is a grid, so a column drawn off the axes gets one through it each way (freeElements.ts). Such an axis ran
// across the whole building and was treated like any other: it cut cells in two everywhere along it, so what was read
// cell by cell — is this floor, does a wall run here, where does the sloped edge pass — came out differently metres away
// from the column. On a mosque, one column drawn in a side room left five beam ends in the air on the far side.
//
// A guest axis is there for its column and for the keys of the edits. The floor, the walls and the edges are read on
// the building's own axes (the hosts), and every cell a guest axis cuts takes what its host cell was read to be.
import type { Layout } from "./types";

export interface Guests { x: number[]; y: number[] }

export interface HostLines {
  /** the building's own lines, mm */
  pos: number[];
  /** the number of each of them on the whole grid */
  at: number[];
  /** the host cell each cell of the whole grid lies in */
  of: number[];
  guest: (k: number) => boolean;
}

/** the lines of one direction told apart (the first and the last are always the building's own) */
export function hostLines(lines: number[], guests: number[] | undefined): HostLines {
  const is = lines.map((p, k) => k > 0 && k < lines.length - 1 && !!guests?.some((g) => Math.abs(g - p) < 1));
  const at = lines.flatMap((_, k) => (is[k] ? [] : [k]));
  const of: number[] = [];
  let h = -1;
  for (let k = 0; k + 1 < lines.length; k++) { if (!is[k]) h++; of.push(h); }
  return { pos: at.map((k) => lines[k]), at, of, guest: (k) => !!is[k] };
}

/** the layout as it is on the building's own axes; null when it has no guest axis */
export function onHostGrid(l: Layout): { layout: Layout; x: HostLines; y: HostLines } | null {
  if (!l.guests) return null;
  const x = hostLines(l.grid.x.map((g) => g.pos), l.guests.x), y = hostLines(l.grid.y.map((g) => g.pos), l.guests.y);
  if (x.at.length === l.grid.x.length && y.at.length === l.grid.y.length) return null;
  const lo = (h: HostLines, k: number) => (k < h.of.length ? h.of[k] : h.pos.length - 1);
  const hi = (h: HostLines, k: number) => (k > 0 ? h.of[k - 1] + 1 : 0);
  return {
    x, y,
    layout: {
      ...l,
      grid: { x: x.at.map((k) => l.grid.x[k]), y: y.at.map((k) => l.grid.y[k]) },
      inside: x.at.slice(0, -1).map((i) => y.at.slice(0, -1).map((j) => !!l.inside[i]?.[j])),
      slabs: l.slabs.map((p) => ({ ...p, xi: lo(x, p.xi), xi2: hi(x, p.xi2), yi: lo(y, p.yi), yi2: hi(y, p.yi2) })),
      beams: l.beams.flatMap((b) => {
        const line = b.axis === "X" ? y : x, along = b.axis === "X" ? x : y;
        return line.guest(b.line) ? [] : [{ ...b, line: line.at.indexOf(b.line), from: lo(along, b.from), to: hi(along, b.to) }];
      }),
    },
  };
}
