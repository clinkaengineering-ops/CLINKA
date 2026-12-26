// The guard that stops a change from taking away protection: each loss it is there for is found, and passes only when approved.
import { describe, expect, it } from "vitest";
import { losses, testTitles, unapproved } from "./regression-guard.mjs";

const Q = "frontend/features/structural/engine/quality/";
const base = {
  "frontend/a.test.ts": `it("one", () => {}); it("two", () => {}); it.each([1, 2])("three %i", () => {});`,
  [`${Q}knownDefects.ts`]: `  fixed("P-001", "x"),\n  open("P-002", "y"),`,
  [`${Q}independent.ts`]: `{ id: "plan-fit" }, { id: "stair-well" }`,
  [`${Q}baseline.json`]: `{"villa":{"columns":20}}`,
  "regression-approvals.json": "[]",
};
const kinds = (head: object) => losses(base, { ...base, ...head }).map((l: { kind: string; what: string }) => `${l.kind}: ${l.what}`);

describe("the regression guard", () => {
  it("reads the titles of tests, tables of cases too", () => expect(testTitles(base["frontend/a.test.ts"])).toEqual(["one", "two", "three %i"]));
  it("lets through what only adds, and a test moved to another file", () => {
    expect(kinds({ "frontend/b.test.ts": `it("four", () => {})`, [`${Q}baseline.json`]: `{"villa":{"columns":20},"hall":{"columns":9}}` })).toEqual([]);
    expect(kinds({ "frontend/a.test.ts": `it("one", () => {}); it.each([1])("three %i", () => {});`, "frontend/b.test.ts": `it("two", () => {})` })).toEqual([]);
  });
  it("finds a test removed, a test switched off, a defect dropped or opened again, a check removed and a result changed", () => {
    expect(kinds({ "frontend/a.test.ts": `it("one", () => {}); it.each([1, 2])("three %i", () => {});` })).toEqual(["test-removed: two"]);
    expect(kinds({ "frontend/a.test.ts": base["frontend/a.test.ts"] + ["\ndescribe", "skip('all', () => {})"].join(".") })).toEqual(["test-switched-off: frontend/a.test.ts"]);
    expect(kinds({ [`${Q}knownDefects.ts`]: `  open("P-001", "x"),` })).toEqual(["defect-dropped: P-001", "defect-dropped: P-002"]);
    expect(kinds({ [`${Q}independent.ts`]: `{ id: "plan-fit" }` })).toEqual(["check-removed: stair-well"]);
    expect(kinds({ [`${Q}baseline.json`]: `{"villa":{"columns":19}}` })).toEqual(["baseline-changed: villa"]);
  });
  it("takes an approval only when it is complete and made for this change", () => {
    const lost = [{ kind: "baseline-changed", what: "villa" }], entry = { date: "2026-12-26", kind: "baseline-changed", what: "villa", reason: "wall weight", approvedBy: "owner" };
    const has = (list: object[]) => ({ ...base, "regression-approvals.json": JSON.stringify(list) });
    expect(unapproved(lost, base, has([entry]))).toEqual([]);
    expect(unapproved(lost, base, has([{ ...entry, reason: "" }]))).toEqual(lost);
    expect(unapproved(lost, has([entry]), has([entry]))).toEqual(lost); // approved an earlier change, not this one
  });
});
