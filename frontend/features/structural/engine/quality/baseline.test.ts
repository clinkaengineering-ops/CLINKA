// What the engine gave for a set of buildings when it was last accepted, against what it gives now. A change here is not
// always a fault, but it is never silent: baseline.json is written again (UPDATE_BASELINE=1) only with the reason in
// regression-approvals.json, or the check on GitHub stops the change (scripts/regression-guard.mjs).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CASES, differences, rounded, type Row } from "./baselineCases";

const FILE = "features/structural/engine/quality/baseline.json";
const update = process.env.UPDATE_BASELINE === "1";
const kept: Record<string, Row> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};

describe("results already accepted stay as they are", () => {
  const now: Record<string, Row> = {};
  for (const [name, run] of Object.entries(CASES))
    it(`the baseline: ${name}`, () => {
      now[name] = rounded(run());
      if (!update) expect(differences(kept[name] ?? {}, now[name])).toEqual([]);
    });
  it("no building was taken out of the baseline", () => {
    if (update) writeFileSync(FILE, JSON.stringify(now, null, 1) + "\n", "utf8");
    else expect(Object.keys(kept).filter((k) => !(k in CASES))).toEqual([]);
  });
  it("the comparison itself sees a change, a value gone and a new one, and lets rounding pass", () => {
    expect(differences({ a: 100, b: "x", c: 1 }, { a: 100.1, b: "x", c: 1 })).toEqual([]);
    expect(differences({ a: 100, b: "x", c: 1 }, { a: 101, b: "y", d: 2 })).toHaveLength(4);
  });
});
