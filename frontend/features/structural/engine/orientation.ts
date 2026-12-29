// Which way a rectangular column's long side should face: along the wall it
// sits in, so it hides inside the wall.
import type { Column, Wall } from "./types";
import { distToWall } from "./walls";
import { faceShift } from "./columnFace";

export function columnOrientation(c: Column, walls: Wall[]): "X" | "Y" {
  if (c.arch && c.arch.w !== c.arch.h) return c.arch.w > c.arch.h ? "X" : "Y";
  let along = 0;
  let across = 0;
  for (const w of walls) {
    if (distToWall(c.at, w) > Math.max(200, w.thickness)) continue;
    const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    if (w.orientation === "H") along += len;
    else across += len;
  }
  return along >= across ? "X" : "Y";
}

/** the same way for the building's model as on the sheets: every column of the plan told which way it stands */
export const standAlong = <L extends { columns: Column[] }>(l: L, walls: Wall[]): L => ({ ...l, columns: l.columns.map((c) => ({ ...c, along: columnOrientation(c, walls) })) });

/** Rectangle corners of a column (mm), long side `t` along the chosen axis; a façade's column stays inside its outer face (columnFace.ts). */
export function columnRect(c: Column, b: number, t: number, orient: "X" | "Y") {
  const hx = (orient === "X" ? t : b) / 2;
  const hy = (orient === "X" ? b : t) / 2;
  const s = faceShift(c, hx, hy);
  return { minX: c.at.x + s.x - hx, minY: c.at.y + s.y - hy, maxX: c.at.x + s.x + hx, maxY: c.at.y + s.y + hy };
}
