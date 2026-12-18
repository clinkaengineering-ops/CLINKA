// Proposes a structural grid, columns, beams and slab panels from the walls.
import type { Beam, Column, DesignInputs, GridLine, Layout, Pt, SlabPanel, Wall } from "./types";
import { distToWall, type Door } from "./walls";

const CLUSTER_TOL = 350; // mm: wall faces closer than this share a grid line

interface Cand {
  pos: number;
  weight: number;
}

function cluster(values: Cand[]): Cand[] {
  const sorted = [...values].sort((a, b) => a.pos - b.pos);
  const out: Cand[] = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last && v.pos - last.pos <= CLUSTER_TOL) {
      const w = last.weight + v.weight;
      last.pos = (last.pos * last.weight + v.pos * v.weight) / w;
      last.weight = w;
    } else {
      out.push({ ...v });
    }
  }
  return out;
}

/** Keeps strong wall lines at least minSpan apart, fills gaps wider than maxSpan. */
export function chooseLines(cands: Cand[], minSpan: number, maxSpan: number): number[] {
  if (cands.length === 0) return [];
  const c = cluster(cands);
  const first = c[0];
  const last = c[c.length - 1];
  const kept: Cand[] = [first];
  for (const v of c.slice(1, -1)) {
    const prev = kept[kept.length - 1];
    if (v.pos - prev.pos >= minSpan) {
      kept.push(v);
    } else if (kept.length > 1 && v.weight > prev.weight && v.pos - kept[kept.length - 2].pos >= minSpan) {
      kept[kept.length - 1] = v; // a stronger wall line nearby wins
    }
  }
  if (last !== first) {
    while (kept.length > 1 && last.pos - kept[kept.length - 1].pos < minSpan * 0.6) kept.pop();
    kept.push(last);
  }
  // Fill gaps that are too wide, preferring real wall lines near the ideal spot.
  const lines: number[] = [kept[0].pos];
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1].pos;
    const b = kept[i].pos;
    const gap = b - a;
    if (gap > maxSpan) {
      const n = Math.ceil(gap / maxSpan);
      for (let k = 1; k < n; k++) {
        const ideal = a + (gap * k) / n;
        const near = c.find((q) => Math.abs(q.pos - ideal) < 600 && q.pos > a + 1000 && q.pos < b - 1000);
        lines.push(near ? near.pos : ideal);
      }
    }
    lines.push(b);
  }
  return lines.map((p) => Math.round(p / 5) * 5);
}

const letters = (i: number): string =>
  i < 26 ? String.fromCharCode(65 + i) : letters(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26));

/** Is the point enclosed by walls in all four directions? */
function enclosed(p: Pt, walls: Wall[]): boolean {
  const tol = 100;
  let r = false, l = false, u = false, dn = false;
  for (const w of walls) {
    if (w.orientation === "V") {
      const lo = Math.min(w.a.y, w.b.y) - tol;
      const hi = Math.max(w.a.y, w.b.y) + tol;
      if (p.y >= lo && p.y <= hi) {
        if (w.a.x > p.x) r = true;
        else l = true;
      }
    } else {
      const lo = Math.min(w.a.x, w.b.x) - tol;
      const hi = Math.max(w.a.x, w.b.x) + tol;
      if (p.x >= lo && p.x <= hi) {
        if (w.a.y > p.y) u = true;
        else dn = true;
      }
    }
    if (r && l && u && dn) return true;
  }
  return false;
}

export interface LayoutOptions {
  /** engineer-edited grid positions (mm); replaces the automatic grid */
  gridX?: number[];
  gridY?: number[];
  /** engineer toggled columns: key "xi,yi" → present? */
  columnOverrides?: Record<string, boolean>;
}

export function proposeLayout(
  walls: Wall[],
  doors: Door[],
  inputs: DesignInputs,
  opts: LayoutOptions = {},
): Layout {
  const warnings: string[] = [];
  const vWalls = walls.filter((w) => w.orientation === "V");
  const hWalls = walls.filter((w) => w.orientation === "H");
  const len = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

  const xs =
    opts.gridX && opts.gridX.length >= 2
      ? [...opts.gridX].sort((a, b) => a - b)
      : chooseLines(vWalls.map((w) => ({ pos: w.a.x, weight: len(w) })), inputs.minSpan, inputs.maxSpan);
  const ys =
    opts.gridY && opts.gridY.length >= 2
      ? [...opts.gridY].sort((a, b) => a - b)
      : chooseLines(hWalls.map((w) => ({ pos: w.a.y, weight: len(w) })), inputs.minSpan, inputs.maxSpan);

  const grid = {
    x: xs.map((pos, i): GridLine => ({ id: letters(i), axis: "X", pos })),
    y: ys.map((pos, i): GridLine => ({ id: String(i + 1), axis: "Y", pos })),
  };
  const nx = xs.length;
  const ny = ys.length;
  if (nx < 2 || ny < 2) {
    return { grid, inside: [], columns: [], beams: [], slabs: [], warnings: ["no-grid"] };
  }

  // Which grid cells are inside the building?
  const inside: boolean[][] = [];
  for (let i = 0; i < nx - 1; i++) {
    inside[i] = [];
    for (let j = 0; j < ny - 1; j++) {
      const c = { x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 };
      inside[i][j] = enclosed(c, walls);
    }
  }
  const cellIn = (i: number, j: number) => i >= 0 && j >= 0 && i < nx - 1 && j < ny - 1 && inside[i][j];

  // Candidate columns at intersections touching the building.
  const present: boolean[][] = [];
  const inRoom: boolean[][] = [];
  for (let i = 0; i < nx; i++) {
    present[i] = [];
    inRoom[i] = [];
    for (let j = 0; j < ny; j++) {
      const around = [cellIn(i - 1, j - 1), cellIn(i, j - 1), cellIn(i - 1, j), cellIn(i, j)];
      const touches = around.some(Boolean);
      const perimeter = touches && !around.every(Boolean);
      const p = { x: xs[i], y: ys[j] };
      const nearWall = walls.some((w) => distToWall(p, w) <= Math.max(300, w.thickness));
      present[i][j] = touches;
      inRoom[i][j] = touches && !perimeter && !nearWall;
    }
  }

  // Drop columns standing in the middle of a room when spans allow it.
  const maxBeam = inputs.maxSpan * 1.35;
  const spanOk = (i: number, j: number) => {
    let l = i - 1, r = i + 1, d = j - 1, u = j + 1;
    while (l >= 0 && !present[l][j]) l--;
    while (r < nx && !present[r][j]) r++;
    while (d >= 0 && !present[i][d]) d--;
    while (u < ny && !present[i][u]) u++;
    const sx = l >= 0 && r < nx ? xs[r] - xs[l] : 0;
    const sy = d >= 0 && u < ny ? ys[u] - ys[d] : 0;
    return sx <= maxBeam && sy <= maxBeam;
  };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      if (present[i][j] && inRoom[i][j]) {
        present[i][j] = false;
        if (!spanOk(i, j)) present[i][j] = true; // must stay — flag for review
      }
    }
  }

  // Engineer overrides.
  for (const [key, on] of Object.entries(opts.columnOverrides ?? {})) {
    const [i, j] = key.split(",").map(Number);
    if (i >= 0 && j >= 0 && i < nx && j < ny) present[i][j] = on;
  }

  // A building corner/edge left without a column turns the beams there into
  // cantilevers, which this preliminary design does not handle.
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const around = [cellIn(i - 1, j - 1), cellIn(i, j - 1), cellIn(i - 1, j), cellIn(i, j)];
      if (around.some(Boolean) && !around.every(Boolean) && !present[i][j]) {
        warnings.push(`edge-without-column:${grid.x[i].id}${grid.y[j].id}`);
      }
    }
  }

  const columns: Column[] = [];
  const colAt: (Column | undefined)[][] = [];
  let cn = 1;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      colAt[i] ??= [];
      if (!present[i][j]) continue;
      const at = { x: xs[i], y: ys[j] };
      const col: Column = {
        id: `C${cn++}`,
        xi: i,
        yi: j,
        at,
        inRoom: inRoom[i][j],
        manual: opts.columnOverrides?.[`${i},${j}`] !== undefined,
      };
      if (col.inRoom) warnings.push(`column-in-room:${grid.x[i].id}${grid.y[j].id}`);
      if (doors.some((d) => Math.hypot(d.c.x - at.x, d.c.y - at.y) < d.r * 0.85 && Math.hypot(d.c.x - at.x, d.c.y - at.y) > 250)) {
        warnings.push(`column-near-door:${grid.x[i].id}${grid.y[j].id}`);
      }
      columns.push(col);
      colAt[i][j] = col;
    }
  }

  // Beams: along every grid edge that borders an inside cell, split at columns.
  const beams: Beam[] = [];
  let bn = 1;
  const wallOn = (axis: "X" | "Y", pos: number, lo: number, hi: number) => {
    let covered = 0;
    let t = 0;
    for (const w of axis === "X" ? hWalls : vWalls) {
      const c = axis === "X" ? w.a.y : w.a.x;
      if (Math.abs(c - pos) > 200) continue;
      const a = axis === "X" ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y);
      const b = axis === "X" ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y);
      const ov = Math.min(b, hi) - Math.max(a, lo);
      if (ov > 0) {
        covered += ov;
        t = Math.max(t, w.thickness);
      }
    }
    return { carries: covered >= 0.5 * (hi - lo), thickness: t };
  };

  // Horizontal beams (along X) on each Y line.
  for (let j = 0; j < ny; j++) {
    let run: number[] = []; // x indices of edges in the current run
    const flush = () => {
      if (run.length === 0) return;
      const pts = [run[0], ...run.map((i) => i + 1)];
      const supports = pts.filter((i, k) => k === 0 || k === pts.length - 1 || colAt[i][j]);
      for (let k = 0; k + 1 < supports.length; k++) {
        const i0 = supports[k];
        const i1 = supports[k + 1];
        const w = wallOn("X", ys[j], xs[i0], xs[i1]);
        beams.push({
          id: `B${bn++}`,
          a: { x: xs[i0], y: ys[j] },
          b: { x: xs[i1], y: ys[j] },
          axis: "X",
          line: j,
          from: i0,
          to: i1,
          length: xs[i1] - xs[i0],
          carriesWall: w.carries,
          wallThickness: w.thickness,
          contStart: k > 0,
          contEnd: k + 2 < supports.length,
        });
      }
      run = [];
    };
    for (let i = 0; i < nx - 1; i++) {
      if (cellIn(i, j - 1) || cellIn(i, j)) run.push(i);
      else flush();
    }
    flush();
  }
  // Vertical beams (along Y) on each X line.
  for (let i = 0; i < nx; i++) {
    let run: number[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const pts = [run[0], ...run.map((j) => j + 1)];
      const supports = pts.filter((j, k) => k === 0 || k === pts.length - 1 || colAt[i][j]);
      for (let k = 0; k + 1 < supports.length; k++) {
        const j0 = supports[k];
        const j1 = supports[k + 1];
        const w = wallOn("Y", xs[i], ys[j0], ys[j1]);
        beams.push({
          id: `B${bn++}`,
          a: { x: xs[i], y: ys[j0] },
          b: { x: xs[i], y: ys[j1] },
          axis: "Y",
          line: i,
          from: j0,
          to: j1,
          length: ys[j1] - ys[j0],
          carriesWall: w.carries,
          wallThickness: w.thickness,
          contStart: k > 0,
          contEnd: k + 2 < supports.length,
        });
      }
      run = [];
    };
    for (let j = 0; j < ny - 1; j++) {
      if (cellIn(i - 1, j) || cellIn(i, j)) run.push(j);
      else flush();
    }
    flush();
  }

  // Slabs: one panel per inside cell.
  const slabs: SlabPanel[] = [];
  let sn = 1;
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      if (!inside[i][j]) continue;
      slabs.push({
        id: `S${sn++}`,
        xi: i,
        yi: j,
        min: { x: xs[i], y: ys[j] },
        max: { x: xs[i + 1], y: ys[j + 1] },
        cont: { left: cellIn(i - 1, j), right: cellIn(i + 1, j), bottom: cellIn(i, j - 1), top: cellIn(i, j + 1) },
      });
    }
  }
  if (slabs.length === 0) warnings.push("no-slabs");

  return { grid, inside, columns, beams, slabs, warnings };
}
