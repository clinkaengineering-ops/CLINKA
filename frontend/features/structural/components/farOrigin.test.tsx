// A drawing placed far from its origin is shown like any other (farOrigin.ts).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { designStructure } from "../engine/design";
import { TEST_INPUTS } from "../engine/testInputs";
import { proposeLayout } from "../engine/layout";
import type { ParsedDrawing, Segment, Wall } from "../engine/types";
import { brought, farOffset, nearBox, nearPath } from "./farOrigin";
import { PlanCanvas } from "./PlanCanvas";

const AWAY = { x: -3_739_000, y: -207_636_000 };

describe("a drawing far from its origin", () => {
  it("an ordinary drawing is handed over as it is", () => {
    const o = farOffset({ x: -4000, y: -2_000_000 }), el = <g><line x1={5} /></g>;
    expect(o).toEqual({ x: 0, y: 0 });
    expect(brought(el, o)).toBe(el);
    expect(nearBox({ x: 1, y: 2, w: 3, h: 4 }, o)).toBe("1 2 3 4");
  });
  it("moves what is absolute and leaves lengths, relative steps and angles", () => {
    const o = { x: 1000, y: 2000 };
    expect(nearPath("M1100 2200 l5 6 h-7 z", o)).toBe("M100 200l5 6 h-7 z");
    expect(nearPath("M1100 2200H1300V2300A50 60 0 0 1 1400 2500", o)).toBe("M100 200H300V300A50 60 0 0 1 400 500");
    expect(nearPath("m1100 2200 5 6", o)).toBe("m100 200 5 6");
    expect(renderToStaticMarkup(<svg>{brought(<><rect x={1100} y={2200} width={30} height={40} rx={5} transform="rotate(-90 1110 2210)" />{[1, 2].map((k) => <polygon key={k} points={`${1000 + k},2001 1005,2006`} />)}<text x={1001} y={2002}>C1 1100</text></>, o)}</svg>))
      .toBe('<svg><rect x="100" y="200" width="30" height="40" rx="5" transform="rotate(-90 110 210)"></rect><polygon points="1,1 5,6"></polygon><polygon points="2,1 5,6"></polygon><text x="1" y="2">C1 1100</text></svg>');
  });
  it("P-167: the plan is drawn within the browser's reach, every element where it is on the same plan near its origin", () => {
    const show = (dx: number, dy: number) => {
      const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0 + dx, y: y0 + dy }, b: { x: x1 + dx, y: y1 + dy }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
      const walls = [0, 4500, 9000].map((y) => wall(0, y, 8000, y)).concat([0, 4000, 8000].map((x) => wall(x, 0, x, 9000)));
      const segments: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "A" }));
      const drawing = { segments, arcs: [], texts: [], layers: ["A"], unitScale: 1, unitSource: "header", bounds: { min: { x: dx, y: dy }, max: { x: dx + 8000, y: dy + 9000 } } } as unknown as ParsedDrawing;
      const layout = proposeLayout(walls, [], TEST_INPUTS), design = designStructure(layout, TEST_INPUTS);
      const svg = renderToStaticMarkup(<PlanCanvas {...({ drawing, walls, layout, design, mode: "layout", tool: "select", showArch: true } as unknown as React.ComponentProps<typeof PlanCanvas>)} />);
      const of = (k: string) => [...svg.matchAll(new RegExp(` ${k}="(-?[\\d.e-]+)"`, "g"))].map((m) => Number(m[1]));
      return { x: [...of("x"), ...of("x1"), ...of("x2"), ...of("cx")], y: [...of("y"), ...of("y1"), ...of("y2"), ...of("cy")], w: of("width"), all: (svg.match(/-?\d+\.?\d*/g) ?? []).map(Number) };
    };
    const near = show(0, 0), far = show(AWAY.x, AWAY.y);
    expect(near.x.length).toBeGreaterThan(60);
    expect(far.x).toHaveLength(near.x.length);
    expect(far.all.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThan(1_000_000);
    for (const k of ["x", "y"] as const) { const by = far[k][0] - near[k][0]; for (let i = 0; i < near[k].length; i++) expect(Math.abs(far[k][i] - near[k][i] - by)).toBeLessThan(0.01); }
    expect(far.w.map(Math.round)).toEqual(near.w.map(Math.round));
  });
});
