// The footing under a core: one rectangle of concrete under all its walls, centred under their weight, for the floors on
// them and for the moment of the earthquake or the wind (footingQuake.ts: the same checks as a column's footing).
import { coreLoads, workingOf, type CoreLoad } from "./coreSupport";
import { flexureSteel } from "./design";
import { faceForces, forStrength, quakeAxial, soilWithQuake, strengthPressure, strengthShare, QUAKE_WORKING, type FootAction } from "./footingQuake";
import type { FootingDesign } from "./footings";
import { shearQcu, slabMinSteel } from "./codes/active";
import { storeyHeights } from "./storeys";
import type { BarSet, DesignInputs, DesignResult, Layout } from "./types";

const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;
/** the least the footing stands out beyond the walls, mm */
const EDGE = 300;
/** past this the footing alone does not do it: a raft, or an engineer's own answer, mm */
const LARGEST = 16_000;
/** the most steel in a metre of it, mm²: Φ25 every 10 cm; past that it is made thicker */
export const CASTABLE = 4900;

/** the moment on a core's footing: none over a basement, as for the columns */
export const coreAction = (k: CoreLoad, inputs: DesignInputs, design?: Pick<DesignResult, "lateral">): FootAction | undefined =>
  !inputs.basement && (k.mx > 0 || k.my > 0) ? { mL: k.mx, mB: k.my, n: 0, storey: storeyHeights(inputs)[0] / 1000, ...(design?.lateral ? { up: strengthShare(design.lateral) } : {}) } : undefined;

/** the widest clear distance the footing spans between a core's walls, m: the shorter way where they close it both ways */
export function clearInside(parts: { dx: number; dy: number; w: number; d: number }[]): number {
  const gap = (list: { v: number; t: number }[]) => { const s = [...list].sort((a, b) => a.v - b.v); return Math.max(0, ...s.slice(1).map((p, i) => p.v - p.t / 2 - s[i].v - s[i].t / 2)) / 1000; };
  const x = gap(parts.filter((p) => p.d > p.w).map((p) => ({ v: p.dx, t: p.w }))), y = gap(parts.filter((p) => p.w >= p.d).map((p) => ({ v: p.dy, t: p.d })));
  return x > 0 && y > 0 ? Math.min(x, y) : Math.max(x, y);
}

/** each core's footing, L along X; its walls are its parts */
export function coreFootings(layout: Layout, design: DesignResult, inputs: DesignInputs, bars: (asPerM: number) => BarSet): FootingDesign[] {
  const q = Math.max(50, inputs.soilBearing);
  return coreLoads(layout, design, inputs).map((k, n) => {
    const { min, max, legs } = k.core, pWork = workingOf(k.pu), act = coreAction(k, inputs, design), own = act && forStrength(act);
    let L = up(2 * (Math.max(k.at.x - min.x, max.x - k.at.x) + EDGE), 50), B = up(2 * (Math.max(k.at.y - min.y, max.y - k.at.y) + EDGE), 50);
    for (let i = 0; i < 400 && (L / 1000) * (B / 1000) < (1.1 * pWork) / q; i++) { L += 50; B += 50; }
    const fit = (h: number) => {
      for (let i = 0; act && i < 600 && Math.max(L, B) < LARGEST; i++) {
        const s = soilWithQuake({ L, B, h }, k.pu, pWork, act, q);
        if (s.ok) return;
        if (s.side === "L") L += 50; else B += 50;
      }
    };
    // along X the footing rests on the walls that run along Y, and the other way round: past the outer ones it is a
    // cantilever, between two neighbours it spans
    const strip = (dir: "X" | "Y") => {
      const c = dir === "X" ? "x" : "y", half = (dir === "X" ? L : B) / 2;
      const at = legs.filter((l) => (Math.abs(l.b.x - l.a.x) >= Math.abs(l.b.y - l.a.y) ? "X" : "Y") !== dir).map((l) => ({ v: l.a[c] - k.at[c], t: l.t })).sort((a, b) => a.v - b.v);
      const out = Math.max(at[0].v - at[0].t / 2 + half, half - at[at.length - 1].v - at[at.length - 1].t / 2, 0) / 1000;
      return { out, span: Math.max(0, ...at.slice(1).map((a, i) => a.v - a.t / 2 - at[i].v - at[i].t / 2)) / 1000 };
    };
    let h = 500, need = { x: 0, y: 0, top: 0 }, asMin = 0;
    for (; h <= 2000; h += 50) {
      fit(h);
      const d = h - 70, A = (L / 1000) * (B / 1000), qu = k.pu / A, x = strip("X"), y = strip("Y");
      const peak = act ? Math.max(qu, soilWithQuake({ L, B, h }, k.pu, pWork, act, q).q * QUAKE_WORKING, strengthPressure({ L, B }, k.pu, act, q)) : qu;
      const face = (m: number, l: number, b: number, reach: number) => (own ? faceForces(quakeAxial(k.pu, own), m, l, b, reach, d / 1000, q) : { m: 0, v: 0 });
      const fx = face(own?.mL ?? 0, L / 1000, B / 1000, x.out), fy = face(own?.mB ?? 0, B / 1000, L / 1000, y.out);
      need = { x: Math.max((qu * x.out ** 2) / 2, fx.m), y: Math.max((qu * y.out ** 2) / 2, fy.m), top: Math.max((peak * x.span ** 2) / 10, (peak * y.span ** 2) / 10) };
      // where walls close it both ways it spans the shorter one
      if (x.span > 0 && y.span > 0) need.top = (peak * Math.min(x.span, y.span) ** 2) / 10;
      const gap = x.span > 0 && y.span > 0 ? Math.min(x.span, y.span) : Math.max(x.span, y.span);
      asMin = Math.max(slabMinSteel(inputs.fy, 1000, d, h, inputs.fcu), 0.0015 * 1000 * h * 0.5);
      const as = [need.x, need.y, need.top].map((m) => (Number.isFinite(m) ? flexureSteel(m, 1000, d, inputs.fcu, inputs.fy) : null));
      const v = Math.max(qu * Math.max(0, x.out - d / 1000), qu * Math.max(0, y.out - d / 1000), fx.v, fy.v, peak * Math.max(0, gap / 2 - d / 1000));
      if (as.every((s) => s !== null && s <= 0.008 * 1000 * d) && v / d <= shearQcu(inputs.fcu, d, Math.max(asMin, ...as.map((s) => s ?? 0)) / (1000 * d))) break;
    }
    h = Math.min(h, 2000);
    const steel = (m: number) => bars(Math.max(flexureSteel(Number.isFinite(m) ? m : 1e9, 1000, h - 70, inputs.fcu, inputs.fy) ?? asMin * 3, asMin));
    return {
      id: k.id, type: `FW${n + 1}`, at: k.at, L, B, h, orient: "X" as const, meshL: steel(need.x), meshB: steel(need.y), top: steel(need.top), pWork, core: k.pu,
      ...(act ? { quake: soilWithQuake({ L, B, h }, k.pu, pWork, act, q) } : {}),
      parts: legs.map((l, i) => {
        const X = Math.abs(l.b.x - l.a.x) >= Math.abs(l.b.y - l.a.y), len = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
        return { id: `${k.id}-${i + 1}`, dx: (l.a.x + l.b.x) / 2 - k.at.x, dy: (l.a.y + l.b.y) / 2 - k.at.y, w: X ? len : l.t, d: X ? l.t : len };
      }),
    };
  });
}
