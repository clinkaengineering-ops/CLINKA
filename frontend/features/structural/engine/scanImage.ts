// A scanned sheet as a picture to draw over: its paper made white, its turn taken out, and its straight lines found so
// that the pointer can catch them.
//
// The platform does NOT read walls out of a scan by itself: on 68 plans made to look scanned, a third of the walls were
// missed and 4 in 10 of those found were no walls. What works well is the turn (0.01° on a scan) and the place of a
// line (half of them within 6 mm at 1:100): so the engineer says where a wall is, and the picture says exactly where
// its two faces are.
//
// Everything is in pixels of the straightened picture, y down.

export interface Gray { w: number; h: number; px: Uint8Array }
/** a straight line along X or along Y: its place across, and where it starts and ends */
export interface ScanLine { o: "H" | "V"; c: number; lo: number; hi: number }

/** The paper made white whatever the light on it: each pixel against the paper round it. */
export function whiten(g: Gray, tile = 32): Gray {
  const nx = Math.max(1, Math.ceil(g.w / tile)), ny = Math.max(1, Math.ceil(g.h / tile));
  const bg = new Float32Array(nx * ny);
  const hist = new Uint32Array(256);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    hist.fill(0);
    let n = 0;
    for (let y = j * tile; y < Math.min(g.h, (j + 1) * tile); y += 2) for (let x = i * tile; x < Math.min(g.w, (i + 1) * tile); x += 2) { hist[g.px[y * g.w + x]]++; n++; }
    let v = 255, left = n * 0.2;
    while (v > 0 && left > 0) left -= hist[v--];
    bg[j * nx + i] = Math.max(40, v);
  }
  // a tile that is mostly ink (a filled wall) takes the paper of its neighbours
  const wide = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let m = 0;
    for (let q = Math.max(0, j - 2); q <= Math.min(ny - 1, j + 2); q++) for (let p = Math.max(0, i - 2); p <= Math.min(nx - 1, i + 2); p++) m = Math.max(m, bg[q * nx + p]);
    wide[j * nx + i] = m;
  }
  const out = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) {
    const fy = Math.min(ny - 1, Math.max(0, (y + 0.5) / tile - 0.5)), j0 = Math.floor(fy), j1 = Math.min(ny - 1, j0 + 1), ty = fy - j0;
    for (let x = 0; x < g.w; x++) {
      const fx = Math.min(nx - 1, Math.max(0, (x + 0.5) / tile - 0.5)), i0 = Math.floor(fx), i1 = Math.min(nx - 1, i0 + 1), tx = fx - i0;
      const b = (wide[j0 * nx + i0] * (1 - tx) + wide[j0 * nx + i1] * tx) * (1 - ty) + (wide[j1 * nx + i0] * (1 - tx) + wide[j1 * nx + i1] * tx) * ty;
      const v = (g.px[y * g.w + x] / b) * 255;
      out[y * g.w + x] = v >= 232 ? 255 : v;
    }
  }
  return { w: g.w, h: g.h, px: out };
}

/** ink of a whitened picture */
export const INK = 196;

/** The turn of the drawing on its page, degrees (clockwise on the screen), within ±`most`: the one at which rows and columns are sharpest. */
export function skewOf(g: Gray, most = 5): number {
  let n = 0;
  for (let i = 0; i < g.px.length; i++) if (g.px[i] < INK) n++;
  if (n < 500) return 0;
  const every = Math.max(1, Math.floor(n / 250_000)), xs: number[] = [], ys: number[] = [];
  let k = 0;
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (g.px[y * g.w + x] < INK && k++ % every === 0) { xs.push(x); ys.push(y); }
  const size = Math.ceil(Math.hypot(g.w, g.h)) * 2 + 4, bins = new Uint32Array(size), mid = size >> 1;
  const score = (deg: number) => {
    const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
    let v = 0;
    for (const across of [true, false]) {
      bins.fill(0);
      for (let i = 0; i < xs.length; i++) bins[mid + Math.round(across ? ys[i] * c - xs[i] * s : xs[i] * c + ys[i] * s)]++;
      for (let i = 0; i < size; i++) v += bins[i] * bins[i];
    }
    return v;
  };
  let best = 0, top = score(0);
  const flat: number[] = [];
  for (let a = -most; a <= most + 1e-9; a += 0.25) { const v = score(a); flat.push(v); if (v > top) { top = v; best = a; } }
  for (const step of [0.05, 0.01]) for (let i = -5, at = best; i <= 5; i++) { const v = score(at + i * step); if (v > top) { top = v; best = at + i * step; } }
  // no angle stands out (a photograph, a sketch): left as it is
  flat.sort((p, q) => p - q);
  return top < 1.1 * flat[flat.length >> 1] ? 0 : Math.round(best * 100) / 100;
}

/** The picture turned back by `deg`, on a page large enough to lose nothing. */
export function turnBack(g: Gray, deg: number): Gray {
  if (Math.abs(deg) < 0.005) return g;
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  const w = Math.ceil(g.w * c + g.h * Math.abs(s)), h = Math.ceil(g.h * c + g.w * Math.abs(s));
  const out = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - w / 2, dy = y - h / 2, u = dx * c - dy * s + g.w / 2, v = dx * s + dy * c + g.h / 2;
    const i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i >= g.w - 1 || j >= g.h - 1) continue;
    const a = u - i, b = v - j, k = j * g.w + i;
    out[y * w + x] = (g.px[k] * (1 - a) + g.px[k + 1] * a) * (1 - b) + (g.px[k + g.w] * (1 - a) + g.px[k + g.w + 1] * a) * b;
  }
  return { w, h, px: out };
}

/** The picture turned a quarter, clockwise (a sheet scanned on its side). */
export function quarterTurn(g: Gray): Gray {
  const out = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) out[x * g.h + (g.h - 1 - y)] = g.px[y * g.w + x];
  return { w: g.h, h: g.w, px: out };
}

/** lines along the rows of a picture given by its columns (`t[x * h + y]`), each followed column by column */
function follow(t: Uint8Array, w: number, h: number, least: number): Omit<ScanLine, "o">[] {
  const out: Omit<ScanLine, "o">[] = [];
  interface Track { from: number; to: number; first: number; last: number; sum: number; n: number }
  let live: Track[] = [];
  const end = (k: Track) => {
    const len = k.to - k.from + 1;
    // a line that climbs is a sloped one, seen here as steps
    if (len >= least && Math.abs(k.last - k.first) <= 2 + 0.008 * len) out.push({ c: k.sum / k.n + 0.5, lo: k.from, hi: k.to + 1 });
  };
  for (let x = 0; x < w; x++) {
    const at: number[] = [];
    for (let y = 0; y < h; y++) {
      if (!t[x * h + y]) continue;
      const top = y;
      while (y < h && t[x * h + y]) y++;
      // one pen stroke is one line; a filled band (a hatched or solid wall) is its two edges
      if (y - top <= 8) at.push((top + y - 1) / 2); else at.push(top + 1, y - 2);
    }
    const next: Track[] = [];
    let i = 0;
    for (const y of at) {
      while (i < live.length && live[i].last < y - 1.3) { if (x - live[i].to > 2) end(live[i]); else next.push(live[i]); i++; }
      if (i < live.length && Math.abs(live[i].last - y) <= 1.3) { const k = live[i++]; k.to = x; k.last = y; k.sum += y; k.n++; next.push(k); }
      else next.push({ from: x, to: x, first: y, last: y, sum: y, n: 1 });
    }
    for (; i < live.length; i++) if (x - live[i].to > 2) end(live[i]); else next.push(live[i]);
    live = next.sort((p, q) => p.last - q.last);
  }
  live.forEach(end);
  // the pieces of one line put together again (a crossing line, faded ink)
  out.sort((p, q) => p.lo - q.lo);
  const done: Omit<ScanLine, "o">[] = [], rows = new Map<number, number[]>();
  for (const q of out) {
    const r = Math.round(q.c);
    let hit = -1;
    for (let d = -2; d <= 2; d++) for (const k of rows.get(r + d) ?? []) if (Math.abs(done[k].c - q.c) <= 1.5 && q.lo - done[k].hi <= 10 && q.lo >= done[k].lo) hit = k;
    if (hit < 0) { done.push({ ...q }); (rows.get(r) ?? rows.set(r, []).get(r)!).push(done.length - 1); }
    else { const a = done[hit], la = a.hi - a.lo, lq = q.hi - q.lo; a.c = (a.c * la + q.c * lq) / (la + lq); a.hi = Math.max(a.hi, q.hi); }
  }
  return done;
}

/** only ink that runs at least `least` pixels along the row (a break of 2 is bridged), as columns */
function runsAlong(ink: Uint8Array, w: number, h: number, least: number): Uint8Array {
  const t = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!ink[y * w + x]) continue;
    const from = x;
    let to = x;
    while (x < w && x - to <= 3) { if (ink[y * w + x]) to = x; x++; }
    if (to - from + 1 >= least) for (let q = from; q <= to; q++) t[q * h + y] = 1;
  }
  return t;
}

/** The straight lines of a whitened, straightened picture, along X and along Y, at least `least` pixels long. */
export function scanLines(g: Gray, least = 24): ScanLine[] {
  const ink = new Uint8Array(g.w * g.h), side = new Uint8Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (g.px[y * g.w + x] < INK) { ink[y * g.w + x] = 1; side[x * g.h + y] = 1; }
  return [
    ...follow(runsAlong(ink, g.w, g.h, least), g.w, g.h, least).map((l) => ({ o: "H" as const, ...l })),
    ...follow(runsAlong(side, g.h, g.w, least), g.h, g.w, least).map((l) => ({ o: "V" as const, ...l })),
  ];
}
