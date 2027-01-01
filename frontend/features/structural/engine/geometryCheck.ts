// The geometry of the model, checked before it is analysed.
//
// The layout BUILDS the model: it picks axes, decides which grid cells are
// floor, joins them into panels, cuts the panels a sloped wall crosses, puts
// columns and beams on the axes. This file does not build anything. It takes
// the finished model as a set of shapes in the drawing's coordinates — polygons,
// segments, points — and asks of them what a reviewing engineer asks of a
// drawing, by its own means:
//
//   · is every slab's outline a sound closed polygon, and is its stated area the outline's?
//   · do two slabs lie on each other? is one drawn twice?
//   · is the floor covered? Points are laid over the plan every 25 cm; each is
//     looked up in the slabs' polygons and in the floor inside the walls (the
//     raster of outside.ts). A point of floor under no slab is a gap; a slab
//     over a point outside the walls lies outside the floor. Sums of areas can
//     agree while both are wrong — this cannot.
//   · what is left of each slab after its wells and shafts;
//   · does every beam end stand on a column or on a beam running through, does every frame of beams
//     stand on a column at all, and does each beam border a slab?
//   · is a column drawn twice, away from every beam, outside the floor?
//   · do the columns of the other floors stand over the columns of this one?
//   · storey heights; units, scale and coordinates.
//
// The layout finds its way by grid indices; nothing here reads them.
//
// Three verdicts, as a reviewer gives them:
//   pass    sound
//   review  the engineer must look: unusual, or not known for certain
//   fail    a geometric error that makes the analysis unreliable — the model
//           is not passed to the 3-D analysis until it is put right: an unsound or
//           mis-measured slab outline, slabs on each other, a beam or a column drawn
//           twice, floors not laid over each other, an impossible height, a wrong unit.
//           Gaps, slabs outside the walls and unsupported beam ends are for review:
//           what they are measured against (the walls) or what the model does with
//           them (it leaves a floating beam out and says so) does not justify a stop.
// Nothing is repaired here and no shape is invented: what is wrong is named,
// with the elements and where they are.
import { storeyHeights, storeyHeightsGiven } from "./storeys";
import { beamsWithoutSlab } from "./beamsWithoutSlab";
import { onBalcony } from "./cantilevers";
import type { DesignInputs, Layout, Pt, Segment, SlabPanel } from "./types";
import { outsideMap } from "./outside";
import { clipRect, overlapArea, pointInPolygon, polygonArea, polygonIssues, type Region } from "./polygon";

export type GeometryStatus = "pass" | "review" | "fail";

export interface GeometryItem {
  id: string;
  title: { en: string; ar: string };
  status: GeometryStatus;
  /** numbers behind the verdict (language-neutral) */
  detail: string;
  /** ids of the elements concerned (slabs S…, beams B…, columns C…) */
  elements: string[];
  /** where to look on the plan, drawing coordinates (mm) */
  at: Pt[];
  /** what the engineer can do about it */
  fix?: { en: string; ar: string };
  /** slab-gaps: the share under no slab of the floor that carries the slabs (what stands apart with none is `floor-apart`), 0…1 */
  share?: number;
}

export interface GeometryReport {
  items: GeometryItem[];
  counts: Record<GeometryStatus, number>;
  /** no failure: the model may be analysed */
  ok: boolean;
  /** checks that could not be made, and why (never a silent pass) */
  notChecked: string[];
}

export interface GeometryContext {
  inputs?: DesignInputs;
  /** the other floors of the building, on this floor's coordinates */
  floors?: { title: string; layout: Layout }[];
  /** the plans of the building's other slabs as they are built (the roof's own too), with their beams off the grid */
  built?: { layout: Layout; sloped: { id: string; a: Pt; b: Pt }[] }[];
  /** the beams off the grid (under sloped walls, drawn by the engineer) and what each of their supports is */
  sloped?: { id: string; supports: { at: Pt; kind: string }[] }[];
}

// tolerances (mm unless said) — each is a drawing tolerance, not a structural one
const TOUCH = 100; // two things this near are at the same point
const SAMPLE = 250; // the coverage raster
const MAX_SAMPLES = 60_000;
const EDGE_CLEAR = 450; // a point this near the floor's edge is neither clearly in nor clearly out (the floor raster is 20 cm)
const OVERLAP_NOISE = 0.05; // m²: smaller is rounding
const SHARE_PASS = 0.03; // of the floor: a gap or a slab outside it, beyond which the engineer must look
const worst = (a: GeometryStatus, b: GeometryStatus): GeometryStatus => (a === "fail" || b === "fail" ? "fail" : a === "review" || b === "review" ? "review" : "pass");
const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const r1 = (v: number) => Math.round(v * 10) / 10;
function distToSeg(p: Pt, a: Pt, b: Pt): { d: number; t: number } {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return { d: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)), t };
}
const rectOf = (p: SlabPanel): Pt[] => [{ x: p.min.x, y: p.min.y }, { x: p.max.x, y: p.min.y }, { x: p.max.x, y: p.max.y }, { x: p.min.x, y: p.max.y }];
const few = (ids: string[], n = 8) => (ids.length > n ? `${ids.slice(0, n).join(",")} +${ids.length - n}` : ids.join(","));

/** the slab as a shape, and whether that shape is known or only its bounding rectangle */
function regionOf(p: SlabPanel): { region: Region; known: boolean } {
  if (p.poly && p.poly.length >= 3) return { region: { outer: p.poly }, known: true };
  // no outline: a plain rectangular panel is its rectangle; an L-shaped or a cut one is known by its area only
  return { region: { outer: rectOf(p) }, known: p.cutFactor === undefined && !p.irregular };
}

export function checkGeometry(layout: Layout, ctx: GeometryContext = {}): GeometryReport {
  const items: GeometryItem[] = [];
  const notChecked: string[] = [];
  const add = (id: string, en: string, ar: string, status: GeometryStatus, detail: string, elements: string[] = [], at: Pt[] = [], fix?: GeometryItem["fix"]) =>
    items.push({ id, title: { en, ar }, status, detail, elements, at: at.slice(0, 6), ...(fix && status !== "pass" ? { fix } : {}) });
  const slabs = layout.slabs.map((p) => ({ p, ...regionOf(p) }));
  const bbox = (r: Region) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const q of r.outer) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } return { x0, y0, x1, y1 }; };
  const boxes = slabs.map((s) => bbox(s.region));
  const areaOf = (s: (typeof slabs)[number]) => polygonArea(s.region.outer) / 1e6 - (s.region.holes ?? []).reduce((a, h) => a + polygonArea(h) / 1e6, 0);

  // ---- 1. every slab's outline: a sound closed polygon whose area is the area the design uses
  {
    const bad: string[] = [], off: string[] = [], unknown: string[] = [], at: Pt[] = [];
    for (const s of slabs) {
      const issues = polygonIssues(s.region.outer, 1e4);
      if (issues.length || (s.region.holes ?? []).some((h) => polygonIssues(h, 1e4).length)) { bad.push(`${s.p.id}(${issues.join("+") || "hole"})`); at.push(mid(s.p.min, s.p.max)); continue; }
      if (!s.known) { unknown.push(s.p.id); at.push(mid(s.p.min, s.p.max)); continue; }
      const stated = s.p.area ?? ((s.p.max.x - s.p.min.x) * (s.p.max.y - s.p.min.y)) / 1e6;
      if (Math.abs(areaOf(s) - stated) > Math.max(0.05, 0.02 * stated)) { off.push(`${s.p.id}(${r1(areaOf(s))} vs ${r1(stated)} m²)`); at.push(mid(s.p.min, s.p.max)); }
    }
    add(
      "slab-outlines", "Slab outlines: closed, sound polygons with the stated area", "حدود البلاطات: مضلعات مغلقة سليمة بالمساحة المعتمدة",
      bad.length || off.length ? "fail" : unknown.length ? "review" : "pass",
      `${slabs.length} slabs; unsound ${bad.length}${bad.length ? ` [${few(bad)}]` : ""}; area differs from outline ${off.length}${off.length ? ` [${few(off)}]` : ""}; outline not known (area only) ${unknown.length}${unknown.length ? ` [${few(unknown)}]` : ""}`,
      [...bad, ...off, ...unknown].map((x) => x.split("(")[0]), at,
      { en: "Redraw the outline of the named slabs (move the axes so the edge falls on one line), or confirm their area by hand", ar: "أعد ضبط حدود البلاطات المذكورة (حرّك المحاور ليقع الحد على خط واحد) أو أكّد مساحتها يدوياً" },
    );
  }

  // ---- 2. slabs lying on each other, and a slab drawn twice
  {
    const pairs: string[] = [], twice: string[] = [], at: Pt[] = [];
    let total = 0, big = false;
    for (let i = 0; i < slabs.length; i++)
      for (let j = i + 1; j < slabs.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (!slabs[i].known || !slabs[j].known) continue; // a slab known by its area only has no shape to test (said under the outlines)
        if (a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0) continue;
        const ov = overlapArea(slabs[i].region, slabs[j].region) / 1e6;
        if (ov <= OVERLAP_NOISE) continue;
        total += ov;
        const smaller = Math.min(areaOf(slabs[i]), areaOf(slabs[j]));
        const name = `${slabs[i].p.id}/${slabs[j].p.id}(${r1(ov)} m²)`;
        if (smaller > 0 && ov >= 0.9 * smaller) twice.push(name); else pairs.push(name);
        if (ov > 0.5) big = true;
        at.push({ x: (Math.max(a.x0, b.x0) + Math.min(a.x1, b.x1)) / 2, y: (Math.max(a.y0, b.y0) + Math.min(a.y1, b.y1)) / 2 });
      }
    add(
      "slab-overlaps", "Slabs do not overlap, and none is repeated", "لا تداخل بين البلاطات ولا بلاطة مكررة",
      twice.length || big ? "fail" : pairs.length ? "review" : "pass",
      `overlapping pairs ${pairs.length}${pairs.length ? ` [${few(pairs)}]` : ""}; repeated ${twice.length}${twice.length ? ` [${few(twice)}]` : ""}; shared area ${r1(total)} m²`,
      [...twice, ...pairs].flatMap((x) => x.split("(")[0].split("/")), at,
      { en: "Remove the repeated slab, or move the beam or axis between the two so each has its own area", ar: "احذف البلاطة المكررة، أو حرّك الكمرة أو المحور بين البلاطتين ليأخذ كلٌّ منهما مساحته" },
    );
  }

  // ---- 3. coverage, point by point: floor under no slab (a gap), slab over no floor (outside the building)
  const floor = layout.floorLines?.length ? outsideMap(layout.floorLines as Segment[]) : null;
  if (!floor) notChecked.push("coverage: the outer walls do not close round the plan");
  if (floor && slabs.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const b of boxes) { x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
    // the whole floor is looked at, not only where the slabs are: a part of the building with no slab at all is the gap that matters most
    for (const s of layout.floorLines ?? []) for (const q of [s.a, s.b]) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    x0 -= 1000; y0 -= 1000; x1 += 1000; y1 += 1000;
    let step = SAMPLE;
    while (((x1 - x0) / step) * ((y1 - y0) / step) > MAX_SAMPLES) step *= 1.25;
    const clear = (p: Pt, want: boolean) => [[0, 0], [EDGE_CLEAR, 0], [-EDGE_CLEAR, 0], [0, EDGE_CLEAR], [0, -EDGE_CLEAR]].every(([dx, dy]) => floor.inside({ x: p.x + dx, y: p.y + dy }) === want);
    // what is floor but rightly carries no slab panel: wells and shafts, stairs, balconies (designed apart)
    const noSlab = (p: Pt) =>
      (layout.openings ?? []).some((o) => Math.abs(p.x - o.at.x) <= o.w / 2 + 100 && Math.abs(p.y - o.at.y) <= o.h / 2 + 100) ||
      (layout.stairs ?? []).some((s) => p.x >= s.min.x - 100 && p.x <= s.max.x + 100 && p.y >= s.min.y - 100 && p.y <= s.max.y + 100) ||
      (layout.roundStairs ?? []).some((s) => dist(p, s.c) <= s.outer + 100) ||
      (layout.cantilevers ?? []).some((k) => onBalcony(k, p)) ||
      // what the engineer cut out of a slab: he said there is no slab there
      (layout.slabCuts ?? []).some((c) => !layout.slabCutsOff?.includes(c.uid) && pointInPolygon(p, c.poly)) ||
      (layout.freeSlabVoids ?? []).some((v) => pointInPolygon(p, v));
    // a slab the engineer drew is where he says floor is, whatever the walls say
    const drawn = (p: Pt) => (layout.freeSlabs ?? []).some((s) => pointInPolygon(p, s.poly));
    const cell = (step * step) / 1e6;
    let out = 0, slabArea = 0, twice = 0;
    const outAt: Pt[] = [];
    const far = (list: Pt[], p: Pt) => list.length < 6 && list.every((q) => dist(p, q) > 3000);
    // every sample of the floor, kept in its place: 1 under a slab, 2 rightly without one, 3 a gap
    const W = Math.ceil((x1 - x0) / step) + 1, H = Math.ceil((y1 - y0) / step) + 1, kind = new Uint8Array(W * H), places: (Pt | undefined)[] = [];
    for (let y = y0 + step / 2, j = 0; y < y1; y += step, j++)
      for (let x = x0 + step / 2, i = 0; x < x1; x += step, i++) {
        const p = { x, y };
        let n = 0;
        for (let k = 0; k < slabs.length && n < 2; k++) {
          const b = boxes[k];
          if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue;
          if (pointInPolygon(p, slabs[k].region)) n++;
        }
        if (n) slabArea += cell;
        if (n > 1) twice += cell;
        if (clear(p, true)) {
          kind[j * W + i] = n ? 1 : noSlab(p) ? 2 : 3;
          places[j * W + i] = p;
        } else if (n && clear(p, false) && !drawn(p)) { out += cell; if (far(outAt, p)) outAt.push(p); }
      }
    // The lines enclose more than the building: a schedule, a legend, a detail, another small drawing beside the plan are
    // closed shapes too, metres away, and were counted as floor under no slab (on real sheets: 62 of 71 m² of "gap", 128 of
    // 159). The floor the slabs are held against is the pieces of it that carry a slab; a piece standing apart with none is
    // said on its own, below — never dropped. (No piece carries one: nothing tells the building, and all of it is measured.)
    const pieces: { area: number; slab: boolean; gap: number; first: Pt; cells: number[] }[] = [], seen = new Uint8Array(W * H);
    for (let s = 0; s < W * H; s++) {
      if (!kind[s] || seen[s]) continue;
      const piece = { area: 0, slab: false, gap: 0, first: places[s]!, cells: [s] };
      seen[s] = 1;
      for (let k = 0; k < piece.cells.length; k++) {
        const q = piece.cells[k], i = q % W;
        piece.area += cell;
        if (kind[q] === 1) piece.slab = true;
        if (kind[q] === 3) piece.gap += cell;
        for (const t of [i > 0 ? q - 1 : -1, i < W - 1 ? q + 1 : -1, q - W, q + W]) if (t >= 0 && t < W * H && kind[t] && !seen[t]) { seen[t] = 1; piece.cells.push(t); }
      }
      pieces.push(piece);
    }
    const told = pieces.some((c) => c.slab), own = pieces.filter((c) => c.slab || !told), apart = pieces.filter((c) => !c.slab && told).sort((a, b) => b.area - a.area);
    const floorIn = own.reduce((s, c) => s + c.area, 0), gap = own.reduce((s, c) => s + c.gap, 0), apartArea = apart.reduce((s, c) => s + c.area, 0);
    const gapAt: Pt[] = [], mine = new Uint8Array(W * H);
    for (const c of own) for (const q of c.cells) mine[q] = 1;
    for (let s = 0; s < W * H; s++) if (mine[s] && kind[s] === 3 && far(gapAt, places[s]!)) gapAt.push(places[s]!);
    const gapShare = floorIn > 0 ? gap / floorIn : 0, outShare = slabArea > 0 ? out / slabArea : 0, apartShare = floorIn > 0 ? apartArea / floorIn : 0;
    // Never a failure: the floor these are measured against is the inside of the WALLS, and a wall is not always
    // the building's — on the offices' projects a villa's fence closed the whole plot, and half of it was "floor
    // under no slab". The engineer is shown where; the analysis is not stopped on a reference that can be wrong.
    const verdict = (s: number): GeometryStatus => (s <= SHARE_PASS ? "pass" : "review");
    add(
      "slab-gaps", "The floor inside the walls is covered by slabs (no unintended gap)", "الدور داخل الحوائط مغطى بالبلاطات (لا فجوات غير مقصودة)",
      verdict(gapShare),
      `floor ${Math.round(floorIn)} m² (clear of its edges); under no slab ${r1(gap)} m² = ${Math.round(gapShare * 1000) / 10}% (pass to ${SHARE_PASS * 100}%); wells, shafts, stairs and balconies not counted`,
      [], gapAt,
      { en: "Look at the marked places: add an axis so the area becomes a slab, or mark it as an opening if it is one", ar: "راجع الأماكن المحددة: أضف محوراً لتصبح المساحة بلاطة، أو عرّفها كفتحة إن كانت فتحة" },
    );
    items[items.length - 1].share = gapShare; // (a large one waits for the engineer's word: anomalies.ts)
    add(
      "slab-inside-floor", "The slabs lie inside the floor's boundary", "البلاطات داخل حدود الدور",
      verdict(outShare),
      `slabs ${Math.round(slabArea)} m²; clearly outside the walls ${r1(out)} m² = ${Math.round(outShare * 1000) / 10}% (pass to ${SHARE_PASS * 100}%); covered twice ${r1(twice)} m²`,
      [], outAt,
      { en: "Look at the marked places: the slab there is beyond the walls — remove the axis or the columns that reach out of the building", ar: "راجع الأماكن المحددة: البلاطة هناك خارج الحوائط — احذف المحور أو الأعمدة الخارجة عن المبنى" },
    );
    // what the lines enclose apart from the floor that carries the slabs: named, with where — the engineer says what it is
    add(
      "floor-apart", "Nothing enclosed stands apart from the building's floor without a slab", "لا توجد مساحة مغلقة منفصلة عن دور المبنى بلا بلاطة",
      verdict(apartShare),
      `enclosed apart from the floor that carries the slabs ${r1(apartArea)} m² in ${apart.length} places = ${Math.round(apartShare * 1000) / 10}% of that floor (pass to ${SHARE_PASS * 100}%); not counted as floor under no slab`,
      [], apart.map((c) => c.first),
      { en: "Look at the marked places: a schedule, a detail or another drawing on the sheet needs nothing; if it is a part of the building, add its axes so that it gets its slabs", ar: "راجع الأماكن المحددة: إن كانت جدولاً أو تفصيلة أو رسماً آخر في اللوحة فلا يلزم شيء، وإن كانت جزءاً من المبنى فأضف محاوره ليأخذ بلاطاته" },
    );
  }

  // ---- 4. net areas: each slab less its wells and shafts
  {
    const openings = layout.openings ?? [];
    let gross = 0, cutOut = 0;
    const heavy: string[] = [], gone: string[] = [], at: Pt[] = [];
    for (const s of slabs) {
      const a = areaOf(s);
      let o = 0;
      for (const op of openings) {
        const c = clipRect(s.region.outer, { x: op.at.x - op.w / 2, y: op.at.y - op.h / 2 }, { x: op.at.x + op.w / 2, y: op.at.y + op.h / 2 });
        if (c.length >= 3) o += polygonArea(c) / 1e6;
      }
      gross += a; cutOut += o;
      if (a - o <= 0.01) { gone.push(s.p.id); at.push(mid(s.p.min, s.p.max)); }
      else if (o >= 0.5 * a) { heavy.push(`${s.p.id}(${Math.round((100 * o) / a)}%)`); at.push(mid(s.p.min, s.p.max)); }
    }
    const share = gross > 0 ? cutOut / gross : 0;
    add(
      "slab-net-area", "Net slab areas after wells and openings", "المساحات الصافية للبلاطات بعد خصم المناور والفتحات",
      gone.length ? "fail" : heavy.length || share > 0.05 ? "review" : "pass",
      `gross ${Math.round(gross)} m², openings inside slabs ${r1(cutOut)} m² (${Math.round(share * 1000) / 10}%), net ${Math.round(gross - cutOut)} m²; openings ${openings.length}; slabs half or more open ${heavy.length}${heavy.length ? ` [${few(heavy)}]` : ""}; slabs wholly open ${gone.length}${gone.length ? ` [${few(gone)}]` : ""}; the design does not deduct openings left inside a slab`,
      [...gone, ...heavy.map((x) => x.split("(")[0])], at,
      { en: "A slab that is mostly opening should be split by beams round the opening, or removed", ar: "البلاطة التي معظمها فتحة تُقسَّم بكمرات حول الفتحة أو تُحذف" },
    );
  }

  // ---- 5. beams: real length, none repeated, each end on a column or on a beam running through, each beside a slab
  const cols = layout.columns, beams = layout.beams;
  {
    const zero: string[] = [], twice: string[] = [], floating: string[] = [], oneEnd: string[] = [], bothEnds: string[] = [], noSlab: string[] = [], at: Pt[] = [];
    // Beams that touch are one frame; a frame with no column under any of its beams stands on nothing.
    // (Found by the beams' coordinates: which beam touches which, and which has a column on its line.)
    const frame = beams.map((_, i) => i);
    const root = (i: number): number => (frame[i] === i ? i : (frame[i] = root(frame[i])));
    for (let i = 0; i < beams.length; i++)
      for (let j = i + 1; j < beams.length; j++) {
        const a = beams[i], b = beams[j];
        if ([a.a, a.b].some((q) => distToSeg(q, b.a, b.b).d <= TOUCH) || [b.a, b.b].some((q) => distToSeg(q, a.a, a.b).d <= TOUCH)) frame[root(i)] = root(j);
      }
    const grounded = new Set<number>();
    beams.forEach((b, i) => { if (cols.some((c) => distToSeg(c.at, b.a, b.b).d <= TOUCH)) grounded.add(root(i)); });
    const onColumn = (p: Pt) => cols.some((c) => dist(c.at, p) <= TOUCH);
    // a beam running through the point (not merely ending there), or — in a hall's beam grid — another grid beam meeting it
    const onBeam = (p: Pt, self: (typeof beams)[number]) =>
      beams.some((o) => {
        if (o === self) return false;
        const q = distToSeg(p, o.a, o.b);
        if (q.d > TOUCH) return false;
        const L = dist(o.a, o.b) || 1, inner = q.t * L > TOUCH && (1 - q.t) * L > TOUCH;
        return inner || (!!self.grid && !!o.grid);
      });
    for (let i = 0; i < beams.length; i++) {
      const b = beams[i], L = dist(b.a, b.b);
      if (!(L >= TOUCH) || !Number.isFinite(L)) { zero.push(b.id); at.push(b.a); continue; }
      if (beams.slice(0, i).some((o) => (dist(o.a, b.a) <= TOUCH && dist(o.b, b.b) <= TOUCH) || (dist(o.a, b.b) <= TOUCH && dist(o.b, b.a) <= TOUCH))) { twice.push(b.id); at.push(mid(b.a, b.b)); }
      const ends = [b.a, b.b].filter((p, e) => !onColumn(p) && !onBeam(p, b) && !b.onSloped?.[e ? "b" : "a"] && !b.corner?.[e ? "b" : "a"]); // (an end on the beam under a sloped wall is held, or is a bracket's tip)
      if (!grounded.has(root(i))) { floating.push(b.id); at.push(mid(b.a, b.b)); }
      else if (ends.length === 2) { bothEnds.push(b.id); at.push(mid(b.a, b.b)); }
      else if (ends.length === 1) { oneEnd.push(b.id); at.push(ends[0]); }
      // a slab on at least one side of it, 30 cm off its line
      const nx = (-(b.b.y - b.a.y) / L) * 300, ny = ((b.b.x - b.a.x) / L) * 300, m = mid(b.a, b.b);
      const beside = (p: Pt) => slabs.some((s, k) => p.x >= boxes[k].x0 - 1 && p.x <= boxes[k].x1 + 1 && p.y >= boxes[k].y0 - 1 && p.y <= boxes[k].y1 + 1 && pointInPolygon(p, s.region));
      const stairOrBalcony = (p: Pt) => (layout.cantilevers ?? []).some((k) => p.x >= k.min.x - 300 && p.x <= k.max.x + 300 && p.y >= k.min.y - 300 && p.y <= k.max.y + 300);
      if (slabs.length && !beside({ x: m.x + nx, y: m.y + ny }) && !beside({ x: m.x - nx, y: m.y - ny }) && !stairOrBalcony(m)) noSlab.push(b.id);
    }
    add(
      "beam-supports", "Beams: each end on a column or on a beam, each beside a slab, none repeated", "الكمرات: كل طرف على عمود أو كمرة، وكل كمرة بجوار بلاطة، ولا تكرار",
      // a frame on no column is left out of the 3-D model by the model itself, which says so (buildingModel.ts):
      // the rest of the building is still analysed — so it is for the engineer, not a stop
      zero.length || twice.length ? "fail" : floating.length || oneEnd.length || bothEnds.length || noSlab.length ? "review" : "pass",
      `${beams.length} beams; no length ${zero.length}${zero.length ? ` [${few(zero)}]` : ""}; repeated ${twice.length}${twice.length ? ` [${few(twice)}]` : ""}; in a frame standing on no column ${floating.length}${floating.length ? ` [${few(floating)}]` : ""}; neither end on a column or a through beam ${bothEnds.length}${bothEnds.length ? ` [${few(bothEnds)}]` : ""}; one end unsupported ${oneEnd.length}${oneEnd.length ? ` [${few(oneEnd)}]` : ""}; beside no slab ${noSlab.length}${noSlab.length ? ` [${few(noSlab)}]` : ""}`,
      [...zero, ...twice, ...floating, ...bothEnds, ...oneEnd, ...noSlab], at,
      { en: "Put a column under the free end, or run a beam through it, or remove the beam. Beams in a frame standing on no column are left out of the 3-D analysis", ar: "ضع عموداً تحت الطرف الحر، أو مدّ كمرة تمر به، أو احذف الكمرة. والكمرات التي في إطار لا يقف على أي عمود تُستبعد من التحليل ثلاثي الأبعاد" },
    );
  }

  // ---- 5b. the same on every other slab of the building: only the design floor was looked at, and a mosque's mezzanine
  // went out with beams over the rooms beside it and no slab on them
  if (ctx.built?.length) {
    const bare = ctx.built.flatMap((f, k) => beamsWithoutSlab(f.layout, f.sloped).map((id) => `F${k + 1}-${id}`));
    add(
      "floors-beam-slab", "Every beam of the other floors and their roof is beside a slab", "كل كمرة في الأدوار الأخرى وسطحها بجوار بلاطة",
      bare.length ? "review" : "pass",
      `${ctx.built.length} other floors; beside no slab ${bare.length}${bare.length ? ` [${few(bare)}]` : ""}`,
      bare, [],
      { en: "A slab is missing beside these beams, or the beams are not needed: compare the floor's plan with the one below it", ar: "بلاطة ناقصة بجوار هذه الكمرات، أو كمرات لا حاجة إليها: قارن مسقط الدور بالدور الذي تحته" },
    );
  }

  // ---- 6. columns: none repeated, each framed by a beam (where the floor has beams), each inside the floor
  {
    const twice: string[] = [], alone: string[] = [], outside: string[] = [], at: Pt[] = [];
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      if (cols.slice(0, i).some((o) => dist(o.at, c.at) <= 150)) { twice.push(c.id); at.push(c.at); }
      if (beams.length && !beams.some((b) => distToSeg(c.at, b.a, b.b).d <= 150)) { alone.push(c.id); at.push(c.at); }
      if (floor && [[0, 0], [600, 0], [-600, 0], [0, 600], [0, -600]].every(([dx, dy]) => !floor.inside({ x: c.at.x + dx, y: c.at.y + dy }))) { outside.push(c.id); at.push(c.at); }
    }
    add(
      "column-places", floor ? "Columns: none repeated, each framed by a beam, each within the floor" : "Columns: none repeated, each framed by a beam (within the floor or not: not checked)",
      floor ? "الأعمدة: لا تكرار، وكل عمود متصل بكمرة وداخل حدود الدور" : "الأعمدة: لا تكرار، وكل عمود متصل بكمرة (وقوعها داخل حدود الدور لم يُفحص)",
      twice.length ? "fail" : alone.length || outside.length ? "review" : "pass",
      `${cols.length} columns; repeated ${twice.length}${twice.length ? ` [${few(twice)}]` : ""}; touching no beam ${alone.length}${alone.length ? ` [${few(alone)}]` : ""}; outside the walls ${outside.length}${outside.length ? ` [${few(outside)}]` : ""}${floor ? "" : " (not checked: floor unknown)"}`,
      [...twice, ...alone, ...outside], at,
      { en: "Remove the repeated column; a column outside the walls or framed by no beam is to be confirmed or removed", ar: "احذف العمود المكرر؛ والعمود الخارج عن الحوائط أو غير المتصل بكمرة يُؤكَّد أو يُحذف" },
    );
  }

  if (!floor) notChecked.push("columns within the floor: the outer walls do not close round the plan");

  // ---- 7. columns up the building: the other floors' columns over this floor's, by their coordinates
  if (ctx.floors?.length) {
    const planted: string[] = [], ended: string[] = [], at: Pt[] = [];
    let misaligned = false;
    for (const f of ctx.floors) {
      const theirs = f.layout.columns;
      const noneUnder = theirs.filter((c) => !cols.some((o) => dist(o.at, c.at) <= 150));
      const stops = cols.filter((o) => !o.roofPost && !theirs.some((c) => dist(o.at, c.at) <= 150));
      if (noneUnder.length) { planted.push(`${f.title}: ${noneUnder.length} of ${theirs.length}`); at.push(...noneUnder.slice(0, 2).map((c) => c.at)); }
      if (stops.length) { ended.push(`${f.title}: ${stops.length} of ${cols.length}`); at.push(...stops.slice(0, 2).map((c) => c.at)); }
      if (theirs.length >= 4 && noneUnder.length > 0.5 * theirs.length) misaligned = true;
    }
    add(
      "column-continuity", "Columns continue up the building", "استمرار الأعمدة رأسياً بين الأدوار",
      misaligned ? "fail" : planted.length || ended.length ? "review" : "pass",
      `${ctx.floors.length} other floors; with columns over no column of this floor [${planted.join(" | ") || "none"}]; where columns of this floor do not continue [${ended.join(" | ") || "none"}]`,
      [], at,
      { en: "A column with none under it needs a transfer beam designed for it; if most do not line up, the floors are not laid over each other correctly — check the floors' alignment", ar: "العمود الذي لا عمود تحته يحتاج كمرة تحويل تُصمَّم له؛ وإن كانت الأغلبية غير متطابقة فالأدوار غير متراكبة صحيحاً — راجع مطابقة الأدوار" },
    );
  } else notChecked.push("column continuity: one floor only was given");

  // ---- 8. levels
  if (ctx.inputs) {
    const each = storeyHeightsGiven(ctx.inputs);
    const hs: [string, number | undefined][] = each
      ? [...storeyHeights(ctx.inputs).map((v, k): [string, number] => [`storey ${k + 1}`, v]), ["basement", ctx.inputs.basement?.height]]
      : [["typical", ctx.inputs.floorHeight], ["ground", ctx.inputs.groundHeight], ["basement", ctx.inputs.basement?.height]];
    // a list that does not fit the number of floors was not used: said, never silently dropped
    const misfit = !!ctx.inputs.storeyHeights && !each;
    const bad = hs.filter(([, h]) => h !== undefined && (!(h > 0) || !Number.isFinite(h) || h > 15000)).map(([n, h]) => `${n} ${h}`);
    const odd = hs.filter(([, h]) => h !== undefined && h > 0 && h <= 15000 && (h < 2400 || h > 6500)).map(([n, h]) => `${n} ${h}`);
    add(
      "levels", "Storey heights and levels", "ارتفاعات الأدوار والمناسيب",
      bad.length ? "fail" : odd.length || misfit ? "review" : "pass",
      `${misfit ? `the list of storey heights (${ctx.inputs.storeyHeights!.length}) does not fit ${ctx.inputs.floors} floors and was not used; ` : ""}heights (mm): ${hs.filter(([, h]) => h !== undefined).map(([n, h]) => `${n} ${h}`).join(", ")}; ${ctx.inputs.floors} floors; impossible ${bad.length}${bad.length ? ` [${bad.join(", ")}]` : ""}; unusual ${odd.length}${odd.length ? ` [${odd.join(", ")}]` : ""}; one level per floor: split levels and sloped slabs are not modelled`,
      [], [],
      { en: "Check the storey heights against the section drawing; a floor with two levels must be modelled by the engineer", ar: "راجع ارتفاعات الأدوار من القطاع؛ والدور ذو المنسوبين ينمذجه المهندس" },
    );
  } else notChecked.push("levels: no design data given");

  // ---- 9. units, scale and coordinates
  {
    const pts: Pt[] = [...cols.map((c) => c.at), ...beams.flatMap((b) => [b.a, b.b]), ...slabs.flatMap((s) => s.region.outer)];
    const finite = pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const w = (x1 - x0) / 1000, h = (y1 - y0) / 1000, size = Math.max(w, h);
    const lens = beams.map((b) => dist(b.a, b.b)).sort((a, b) => a - b), span = lens.length ? lens[lens.length >> 1] / 1000 : 0;
    const walls = beams.filter((b) => b.carriesWall && b.wallThickness > 0).map((b) => b.wallThickness).sort((a, b) => a - b), wall = walls.length ? walls[walls.length >> 1] : 0;
    const farOff = pts.length ? Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1)) : 0;
    const why: string[] = [];
    let st: GeometryStatus = "pass";
    if (!pts.length) { st = "fail"; why.push("the model is empty"); }
    else if (!finite) { st = "fail"; why.push("a coordinate is not a number"); }
    else {
      if (size < 2 || size > 1000) { st = "fail"; why.push(`building ${r1(w)} × ${r1(h)} m is not a building's size: the drawing's unit is wrong`); }
      else if (size > 200) { st = worst(st, "review"); why.push(`building ${r1(w)} × ${r1(h)} m is very large: more than one building on the sheet?`); }
      if (span && (span < 1.5 || span > 12)) { st = worst(st, "review"); why.push(`median beam ${r1(span)} m is not a usual span`); }
      if (wall && (wall < 80 || wall > 600)) { st = worst(st, "review"); why.push(`median wall ${wall} mm is not a usual wall`); }
      if (farOff > 1e8) { st = worst(st, "review"); why.push("the drawing lies over 100 km from its origin: coordinates lose accuracy"); }
      if (layout.drawingUnits?.source === "guessed") { st = worst(st, "review"); why.push("the drawing's unit was guessed from its size (no unit in the file, none read from its doors and walls)"); }
    }
    add(
      "units-scale", "Units, scale and coordinates", "الوحدات ومقياس الرسم ونظام الإحداثيات",
      st,
      `extent ${r1(w)} × ${r1(h)} m; median beam ${r1(span)} m; median wall ${wall || "-"} mm; unit ${layout.drawingUnits ? `${layout.drawingUnits.source} ×${layout.drawingUnits.scale}` : "not given"}${why.length ? `; ${why.join("; ")}` : ""}`,
      [], [],
      { en: "Measure a known length on the plan (a door, a wall) and correct the drawing's unit before designing", ar: "قِس طولاً معروفاً على المسقط (باب، حائط) وصحّح وحدة الرسم قبل التصميم" },
    );
  }

  // The beams off the grid: every support of each must be a column or a beam. An end that rests on nothing is a
  // cantilever nobody designed — said here with its place. It is "review", not "fail": a failure stops the whole
  // building's 3-D analysis, and this is one beam; the engineer's approval is what it stops (the review states).
  if (ctx.sloped?.length) {
    const open = ctx.sloped.flatMap((b) => b.supports.filter((s) => s.kind === "new").map((s) => ({ id: b.id, at: s.at })));
    add(
      "sloped-ends",
      "Beams off the grid rest on a column or a beam at every support",
      "الكمرات المائلة ترتكز على عمود أو كمرة عند كل ركيزة",
      open.length ? "review" : "pass",
      open.length
        ? `${open.length} support(s) with nothing under them: ${open.map((o) => `${o.id} at (${r1(o.at.x / 1000)}, ${r1(o.at.y / 1000)}) m`).join("; ")}`
        : `${ctx.sloped.length} beam(s), every support on a column or a beam`,
      [...new Set(open.map((o) => o.id))],
      open.map((o) => o.at),
      { en: "Put a column under the free end, or run the beam on to a column or a beam.", ar: "ضع عموداً تحت الطرف الحر، أو مُدّ الكمرة إلى عمود أو كمرة." },
    );
  }

  const counts: Record<GeometryStatus, number> = { pass: 0, review: 0, fail: 0 };
  for (const i of items) counts[i.status]++;
  return { items, counts, ok: counts.fail === 0, notChecked };
}
