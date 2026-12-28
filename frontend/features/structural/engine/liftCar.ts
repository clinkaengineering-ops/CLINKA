// A lift drawn by its machinery and not by its shaft: the car, a square of a metre or two, and beside it the counterweight,
// a strip as long as the car's side. No X crosses it, nothing is written in it and no column stands round it, so it was
// read as nothing and the slab ran through it (P-224). What is read is a hole in the floor: whether the walls round it
// are concrete the drawing does not say, so none of them carries the earthquake.
import type { ParsedDrawing, Pt, Segment } from "./types";

const NOT_A_LIFT = /furn|fur$|fixt|san|text|dim|hatch|hat$|axis|title|frame|schedule|door|win|column|^col/i;
const CAR: [number, number] = [900, 2300], WEIGHT: [number, number] = [100, 400], GAP: [number, number] = [20, 350];
const ROOM = 600; // mm: the shaft's wall is no farther than this from the car or the weight

interface Box { min: Pt; max: Pt; layer: string }
const size = (b: Box) => ({ w: b.max.x - b.min.x, h: b.max.y - b.min.y });

/** closed upright rectangles of a car's or a counterweight's size, layer by layer */
function boxes(segments: Segment[]): Box[] {
  const out: Box[] = [], byLayer = new Map<string, Segment[]>();
  for (const s of segments) {
    if (NOT_A_LIFT.test(s.layer)) continue;
    const dx = Math.abs(s.a.x - s.b.x), dy = Math.abs(s.a.y - s.b.y);
    if (Math.min(dx, dy) > 2 || Math.max(dx, dy) < WEIGHT[0] || Math.max(dx, dy) > CAR[1]) continue;
    (byLayer.get(s.layer) ?? byLayer.set(s.layer, []).get(s.layer)!).push(s);
  }
  for (const [layer, list] of byLayer) {
    const key = (x: number, y: number) => `${Math.round(x / 10)},${Math.round(y / 10)}`;
    const vert = new Map<string, number[]>(), flat = new Set<string>();
    const hor = list.filter((s) => Math.abs(s.a.y - s.b.y) <= 2);
    for (const s of hor) flat.add(`${key(Math.min(s.a.x, s.b.x), s.a.y)}>${Math.round(Math.max(s.a.x, s.b.x) / 10)}`);
    for (const s of list) if (Math.abs(s.a.x - s.b.x) <= 2) { const y0 = Math.min(s.a.y, s.b.y), k = key(s.a.x, y0); vert.set(k, [...(vert.get(k) ?? []), Math.max(s.a.y, s.b.y)]); }
    for (const s of hor) {
      const x0 = Math.min(s.a.x, s.b.x), x1 = Math.max(s.a.x, s.b.x), y0 = s.a.y;
      for (const y1 of vert.get(key(x0, y0)) ?? []) {
        if (!(vert.get(key(x1, y0)) ?? []).some((v) => Math.abs(v - y1) <= 10) || !flat.has(`${key(x0, y1)}>${Math.round(x1 / 10)}`)) continue;
        if (!out.some((o) => o.layer === layer && Math.abs(o.min.x - x0) < 20 && Math.abs(o.min.y - y0) < 20 && Math.abs(o.max.x - x1) < 20 && Math.abs(o.max.y - y1) < 20)) out.push({ min: { x: x0, y: y0 }, max: { x: x1, y: y1 }, layer });
      }
    }
  }
  return out;
}

/** the lifts of the plan, each as the opening between the walls round it */
export function findLiftCars(d: ParsedDrawing): { at: Pt; w: number; h: number }[] {
  const all = boxes(d.segments), within = (v: number, r: [number, number]) => v >= r[0] && v <= r[1];
  const cars = all.filter((b) => { const { w, h } = size(b); return within(w, CAR) && within(h, CAR) && Math.max(w, h) <= 1.8 * Math.min(w, h); });
  const out: { at: Pt; w: number; h: number }[] = [];
  for (const car of cars) {
    const c = size(car);
    const weight = all.find((b) => {
      if (b.layer !== car.layer) return false;
      const s = size(b), alongY = s.h > s.w, long = alongY ? s.h : s.w, side = alongY ? c.h : c.w;
      if (!within(Math.min(s.w, s.h), WEIGHT) || Math.abs(long - side) > 0.15 * side) return false;
      const gap = alongY ? Math.max(b.min.x - car.max.x, car.min.x - b.max.x) : Math.max(b.min.y - car.max.y, car.min.y - b.max.y);
      return within(gap, GAP) && (alongY ? Math.abs(b.min.y - car.min.y) : Math.abs(b.min.x - car.min.x)) <= 0.15 * side;
    });
    if (!weight) continue;
    const x0 = Math.min(car.min.x, weight.min.x), x1 = Math.max(car.max.x, weight.max.x), y0 = Math.min(car.min.y, weight.min.y), y1 = Math.max(car.max.y, weight.max.y);
    /** the nearest wall's face beyond a side, that runs along half of it at least */
    const face = (vertical: boolean, at: number, out: 1 | -1, lo: number, hi: number): number | null => {
      let best: number | null = null;
      for (const s of d.segments) {
        if (s.layer === car.layer || NOT_A_LIFT.test(s.layer)) continue;
        const [p, q, u, v] = vertical ? [s.a.x, s.b.x, s.a.y, s.b.y] : [s.a.y, s.b.y, s.a.x, s.b.x];
        const far = (p - at) * out;
        if (Math.abs(p - q) > 5 || far < -5 || far > ROOM || Math.min(hi, Math.max(u, v)) - Math.max(lo, Math.min(u, v)) < 0.5 * (hi - lo)) continue;
        if (best === null || far < (best - at) * out) best = p;
      }
      return best;
    };
    const left = face(true, x0, -1, y0, y1), right = face(true, x1, 1, y0, y1), low = face(false, y0, -1, x0, x1), high = face(false, y1, 1, x0, x1);
    // three walls round it (the fourth has the door): a wardrobe with its shelf stands against one or two
    if ([left, right, low, high].filter((v) => v !== null).length < 3) continue;
    const X0 = left ?? x0, X1 = right ?? x1, Y0 = low ?? y0, Y1 = high ?? y1, at = { x: (X0 + X1) / 2, y: (Y0 + Y1) / 2 };
    if (!out.some((o) => Math.hypot(o.at.x - at.x, o.at.y - at.y) < 500)) out.push({ at, w: Math.round(X1 - X0), h: Math.round(Y1 - Y0) });
  }
  return out;
}
