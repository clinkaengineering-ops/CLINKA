/**
 * Points that lie near one another, found the same way wherever the drawing sits.
 *
 * Sorting points into fixed cells and calling two points "the same" when they share a cell depends on where
 * the cell borders fall: move the whole drawing and a pair that shared a cell is split by a border (P-327).
 * Here the cells only find the candidates; the distance between the two points decides.
 */

export interface XY { x: number; y: number }

/** Slack for the last binary digits of a coordinate, mm. */
const EPS = 1e-6;

/**
 * For each point: the number of the cluster it belongs to. Two points within `tol` of one another along both
 * axes are one cluster, and so is a chain of them. (Clusters are numbered by their first point.)
 */
export function clustersNear(pts: readonly XY[], tol: number): number[] {
  const up = pts.map((_, i) => i);
  const find = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  const cells = new Map<string, number[]>(), reach = tol + EPS;
  pts.forEach((p, i) => {
    const cx = Math.floor(p.x / tol), cy = Math.floor(p.y / tol);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const j of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
        if (Math.abs(pts[j].x - p.x) <= reach && Math.abs(pts[j].y - p.y) <= reach) {
          const a = find(i), b = find(j);
          if (a !== b) up[Math.max(a, b)] = Math.min(a, b);
        }
      }
    }
    const k = `${cx},${cy}`, list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  });
  return pts.map((_, i) => find(i));
}

/** For each point: how many of the points, itself included, lie within `tol` of it along both axes. */
export function countNear(pts: readonly XY[], tol: number): number[] {
  const cells = new Map<string, number[]>();
  const cx = pts.map((p) => Math.floor(p.x / tol)), cy = pts.map((p) => Math.floor(p.y / tol));
  for (let i = 0; i < pts.length; i++) {
    const k = `${cx[i]},${cy[i]}`, list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  }
  const reach = tol + EPS;
  return pts.map((p, i) => {
    let n = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const j of cells.get(`${cx[i] + dx},${cy[i] + dy}`) ?? []) {
        if (Math.abs(pts[j].x - p.x) <= reach && Math.abs(pts[j].y - p.y) <= reach) n++;
      }
    }
    return n;
  });
}
