import { describe, expect, it } from "vitest";
import { inferUnitScale } from "./dxfParser";
import type { Arc } from "./types";

const arc = (r: number, layer = "4"): Arc => ({ c: { x: 0, y: 0 }, r, start: 0, end: 90, layer });

describe("drawing units from the content", () => {
  // project 11: drawn in metres; four bay curves of r 2.1 look like feet doors,
  // two real doors of 0.95 m; room names 0.17 m tall
  const arcs = [arc(2.1), arc(2.1), arc(2.1), arc(2.1), arc(0.95), arc(0.99)];
  const texts = Array.from({ length: 20 }, () => ({ height: 0.17 }));

  it("door-like arcs alone would say feet", () => {
    expect(inferUnitScale([], arcs)).toBe(304.8);
  });

  it("the room names' height settles it: metres", () => {
    expect(inferUnitScale([], arcs, texts)).toBe(1000);
  });

  it("many clear doors still win over the texts", () => {
    const doors = Array.from({ length: 12 }, () => arc(0.9));
    expect(inferUnitScale([], doors, Array.from({ length: 20 }, () => ({ height: 2.5 })))).toBe(1000); // texts in cm-ish would disagree
  });
});
