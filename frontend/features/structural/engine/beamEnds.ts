// Every beam end on something.
//
// When the architect drew the columns, an inside beam is put where a wall stands (layout.ts), and it stopped where the
// wall stopped: in the middle of a slab, or at a corner of the floor with no column in it. The design then took that end
// as held by a support that is not there, and what the end carries reached no column. Seen in 35 of 49 office plans.
//
// What an engineer does, in this order:
//   1. a short piece of beam past its last support is dropped: the wall over it stands on the slab (and loads it);
//   2. the beam is run on, over floor, to the next column or the next beam running across;
//   3. failing that, the whole piece past the last support is dropped, where it is inside the floor;
//   4. at a corner of the floor — both beams are the floor's edge and neither can go — a short overhang past a column
//      near the corner carries the other beam;
//   5. and only where no column is near, a column is proposed in the corner, for the engineer to agree with the architect.
//
// Works on the grid's edges, before the beams are made of them. It changes `beamX` and `beamY` in place.

export interface EndsInput {
  xs: number[];
  ys: number[];
  /** [j][i]: a beam on Y line j between X lines i and i+1 */
  beamX: boolean[][];
  /** [i][j]: a beam on X line i between Y lines j and j+1 */
  beamY: boolean[][];
  cellIn: (i: number, j: number) => boolean;
  column: (i: number, j: number) => boolean;
  /** axes that are there only for a column the engineer drew: nothing is decided by them */
  guestX: (i: number) => boolean;
  guestY: (j: number) => boolean;
  /** the beam along `axis` is split at this crossing and rests there on the one across it */
  rests: (axis: "X" | "Y", i: number, j: number) => boolean;
  /** a corner of the grid a sloped wall cuts off: the beams there are cut at that wall afterwards (slabEdges.ts) */
  cutOff: (i: number, j: number) => boolean;
  /** the longest beam, mm */
  maxBeam: number;
}
/** a corner of the floor with no column: the beam along `holds` overhangs its column and carries the other at its tip */
export interface Corner { i: number; j: number; holds: "X" | "Y" }

/** mm: a piece of beam this short past its last support is not worth running on */
export const SHORT_TAIL = 1000;
/** mm: the longest overhang past a column to a corner of the floor; farther, the corner needs its own column */
export const MAX_OVERHANG = 1250;

type Axis = "X" | "Y";
interface End { axis: Axis; line: number; k: number; out: 1 | -1 }

export function holdBeamEnds(p: EndsInput): { columns: string[]; corners: Corner[] } {
  const { xs, ys, beamX, beamY } = p;
  const pos = (a: Axis) => (a === "X" ? xs : ys);
  const other = (a: Axis): Axis => (a === "X" ? "Y" : "X");
  const edge = (a: Axis, line: number, k: number) => (a === "X" ? !!beamX[line]?.[k] : !!beamY[line]?.[k]);
  const set = (a: Axis, line: number, k: number, v: boolean) => { if (a === "X") beamX[line][k] = v; else beamY[line][k] = v; };
  const node = (a: Axis, line: number, k: number): [number, number] => (a === "X" ? [k, line] : [line, k]);
  const guest = (a: Axis, k: number) => (a === "X" ? p.guestY(k) : p.guestX(k)); // is LINE k of beams along a a guest axis
  /** how many of the two cells beside this grid edge are floor */
  const floorBeside = (a: Axis, line: number, k: number) =>
    a === "X" ? Number(p.cellIn(k, line - 1)) + Number(p.cellIn(k, line)) : Number(p.cellIn(line - 1, k)) + Number(p.cellIn(line, k));
  /** a beam runs across the line there, in one piece */
  const crossed = (a: Axis, line: number, k: number) => {
    const b = other(a), [i, j] = node(a, line, k);
    return !guest(b, k) && edge(b, k, line - 1) && edge(b, k, line) && !p.rests(b, i, j);
  };
  const held = (a: Axis, line: number, k: number) => p.column(...node(a, line, k)) || crossed(a, line, k);

  const dropped = new Set<string>(), run_on = new Set<string>(); // decided once: a piece dropped is not run on again, nor the other way
  const id = (a: Axis, line: number, k: number) => `${a}:${line},${k}`;
  const looseEnds = (): End[] => {
    const out: End[] = [];
    for (const axis of ["X", "Y"] as const) {
      const lines = axis === "X" ? ys.length : xs.length, n = pos(axis).length;
      for (let line = 0; line < lines; line++) {
        if (guest(axis, line)) continue;
        for (let k = 0; k < n; k++) {
          const before = edge(axis, line, k - 1), after = edge(axis, line, k);
          if (before === after || held(axis, line, k) || p.cutOff(...node(axis, line, k))) continue;
          out.push({ axis, line, k, out: before ? 1 : -1 });
        }
      }
    }
    return out;
  };
  /** the grid edges from the end back to its last support, and that support (or the beam's other end) */
  const tail = (e: End) => {
    const edges: number[] = [];
    let k = e.k;
    do { const q = e.out > 0 ? k - 1 : k; edges.push(q); k -= e.out; } while (!held(e.axis, e.line, k) && edge(e.axis, e.line, e.out > 0 ? k - 1 : k));
    return { edges, to: k, length: Math.abs(pos(e.axis)[e.k] - pos(e.axis)[k]), onSupport: held(e.axis, e.line, k) };
  };
  /** the grid edges to add to reach the next support, over floor all the way */
  const onward = (e: End): { edges: number[]; added: number; to: number } | null => {
    const at = pos(e.axis), edges: number[] = [];
    let k = e.k, added = 0;
    for (;;) {
      const q = e.out > 0 ? k : k - 1;
      if (q < 0 || q >= at.length - 1) return null;
      if (!edge(e.axis, e.line, q)) {
        if (!floorBeside(e.axis, e.line, q) || dropped.has(id(e.axis, e.line, q))) return null;
        edges.push(q);
        added += at[q + 1] - at[q];
      }
      k += e.out;
      if (held(e.axis, e.line, k)) return { edges, added, to: k };
    }
  };
  const canDrop = (e: End, edges: number[]) => edges.every((q) => floorBeside(e.axis, e.line, q) === 2 && !run_on.has(id(e.axis, e.line, q)));
  const drop = (e: End, edges: number[]) => edges.forEach((q) => { set(e.axis, e.line, q, false); dropped.add(id(e.axis, e.line, q)); });

  // one change at a time, the smallest first: a beam run on may hold the end of another
  for (let guard = 0; guard < 4 * xs.length * ys.length; guard++) {
    const ends = looseEnds();
    if (!ends.length) break;
    const short = ends.map((e) => ({ e, t: tail(e) })).filter(({ e, t }) => t.length <= SHORT_TAIL && canDrop(e, t.edges)).sort((a, b) => a.t.length - b.t.length)[0];
    if (short) { drop(short.e, short.t.edges); continue; }
    const on = ends
      .map((e) => ({ e, o: onward(e), t: tail(e) }))
      .filter((q) => q.o && Math.abs(pos(q.e.axis)[q.o.to] - pos(q.e.axis)[q.t.to]) <= p.maxBeam)
      .sort((a, b) => a.o!.added - b.o!.added)[0];
    if (on) { on.o!.edges.forEach((q) => { set(on.e.axis, on.e.line, q, true); run_on.add(id(on.e.axis, on.e.line, q)); }); continue; }
    const back = ends.map((e) => ({ e, t: tail(e) })).filter(({ e, t }) => canDrop(e, t.edges)).sort((a, b) => a.t.length - b.t.length)[0];
    if (back) { drop(back.e, back.t.edges); continue; }
    break;
  }

  const columns: string[] = [], corners: Corner[] = [];
  const at = new Map<string, End[]>();
  for (const e of looseEnds()) { const key = node(e.axis, e.line, e.k).join(","); at.set(key, [...(at.get(key) ?? []), e]); }
  for (const [key, ends] of at) {
    const [i, j] = key.split(",").map(Number);
    // the overhang: one piece of beam, from a column straight to the corner
    const over = ends.length === 2 && ends[0].axis !== ends[1].axis
      ? ends.map((e) => ({ e, t: tail(e) })).filter(({ e, t }) => t.length <= MAX_OVERHANG && p.column(...node(e.axis, e.line, t.to))).sort((a, b) => a.t.length - b.t.length)[0]
      : undefined;
    if (over) corners.push({ i, j, holds: over.e.axis });
    else columns.push(key);
  }
  return { columns, corners };
}
