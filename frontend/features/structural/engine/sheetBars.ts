import type { DrawingSheet } from "./drawings";
import type { Pt } from "./types";

/** Bars (STEEL lines sampled along their length, and dots) that lie outside every concrete outline of a sheet. */
export function barsOutsideConcrete(sheet: DrawingSheet, tol = 0.35): { at: Pt; what: string }[] {
  const polys = sheet.concrete ?? [];
  const inside = (p: Pt) =>
    polys.some((poly) => {
      // inside, or within tol of an edge (bars drawn on a cover line close to the face)
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1)));
        if (Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y))) <= tol) return true;
      }
      return c;
    });
  const out: { at: Pt; what: string }[] = [];
  for (const it of sheet.items) {
    if (it.layer !== "STEEL") continue;
    if (it.k === "circle") {
      if (!inside(it.c)) out.push({ at: it.c, what: "dot" });
    } else if (it.k === "line") {
      const n = Math.max(2, Math.ceil(Math.hypot(it.b.x - it.a.x, it.b.y - it.a.y) / 1.5));
      for (let s = 0; s <= n; s++) {
        const p = { x: it.a.x + ((it.b.x - it.a.x) * s) / n, y: it.a.y + ((it.b.y - it.a.y) * s) / n };
        if (!inside(p)) {
          out.push({ at: p, what: "bar" });
          break;
        }
      }
    } else if (it.k === "rect") {
      for (const p of [{ x: it.x, y: it.y }, { x: it.x + it.w, y: it.y + it.h }]) if (!inside(p)) out.push({ at: p, what: "tie" });
    }
  }
  return out;
}
