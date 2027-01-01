import { fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { PreCheckCard } from "./PreCheckCard";
import { UPLOAD_REQUIREMENTS, UploadRequirements } from "./UploadRequirements";
import { preCheck, type PreCheckFacts } from "../engine/preCheck";
import type { Wall } from "../engine/types";

vi.mock("@/i18n", () => ({ useI18n: () => ({ lang: "ar", t: (k: string, v?: object) => (v ? `${k} ${JSON.stringify(v)}` : k) }) }));

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const facts = (more: Partial<PreCheckFacts> = {}): PreCheckFacts => ({
  title: "الدور المتكرر", walls: [wall(0, 0, 15000, 0), wall(0, 12000, 15000, 12000), wall(0, 0, 0, 12000), wall(15000, 0, 15000, 12000), wall(5000, 0, 5000, 12000)],
  doors: [{ x: 2000, y: 7000 }, { x: 7000, y: 7000 }, { x: 5000, y: 3000 }], archColumns: [{ x: 0, y: 0 }], axes: 4, stairs: 1, windows: 0,
  drawing: { unitScale: 1, unitSource: "header" }, doubt: null, levelsKnown: true, ...more,
});

it("a clean file: the counts that were understood, no remark, and a button to go on", () => {
  const go = vi.fn();
  render(<PreCheckCard check={preCheck(facts())} onContinue={go} />);
  expect(screen.getByTestId("precheck-card").getAttribute("data-level")).toBe("ok");
  expect(screen.getByTestId("precheck-verdict").textContent).toBe("st.pre.verdict.ok");
  expect(screen.getByTestId("precheck-count-walls").textContent).toContain("5");
  expect(screen.getByTestId("precheck-count-doors").textContent).toContain("3");
  expect(screen.getByTestId("precheck-count-size").textContent).toContain("15 × 12");
  expect(screen.getByTestId("precheck-count-unit").textContent).toContain("mm");
  expect(screen.queryAllByRole("listitem")).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "st.pre.continue" }));
  expect(go).toHaveBeenCalledTimes(1);
});

it("warnings are listed with their text, stay reachable after continuing, and the unit's guess is said", () => {
  const check = preCheck(facts({ drawing: { unitScale: 1, unitSource: "guessed", scaleDoubt: { door: 1800, factor: 0.5 } }, axes: 0, archColumns: [] }));
  render(<PreCheckCard check={check} />);
  expect(screen.getByTestId("precheck-card").getAttribute("data-level")).toBe("warn");
  expect(screen.getByTestId("precheck-verdict").textContent).toContain('"n":2');
  expect(screen.getByTestId("precheck-unit-guessed").textContent).toContain(check.findings.find((f) => f.code === "unit-guessed")!.message);
  expect(screen.getByTestId("precheck-scale-doubt").getAttribute("data-level")).toBe("warn");
  expect(screen.getByTestId("precheck-no-axes-no-columns").getAttribute("data-level")).toBe("ok");
  expect(screen.getByTestId("precheck-count-unit").textContent).toContain("st.read.guessed");
  fireEvent.click(screen.getByRole("button", { name: "st.pre.continue.warn" }));
  // read and folded: the verdict still says how many, and the remarks open again
  expect(screen.queryByTestId("precheck-unit-guessed")).toBeNull();
  expect(screen.getByTestId("precheck-verdict").textContent).toContain('"n":2');
  fireEvent.click(screen.getByRole("button", { name: /st\.pre\.again/ }));
  expect(screen.getByTestId("precheck-unit-guessed")).toBeTruthy();
});

it("a sheet that is no plan: no continue button, the way to another sheet and to the page's own confirmation", () => {
  const change = vi.fn();
  render(<PreCheckCard check={preCheck(facts({ doubt: "structural" }))} onChangeSheet={change} />);
  expect(screen.getByTestId("precheck-card").getAttribute("data-level")).toBe("stop");
  expect(screen.getByTestId("precheck-not-architectural").getAttribute("data-level")).toBe("stop");
  expect(screen.queryByRole("button", { name: /st\.pre\.continue/ })).toBeNull();
  expect(screen.getByRole("link", { name: "st.pre.toConfirm" }).getAttribute("href")).toBe("#plan-doubt");
  fireEvent.click(screen.getByRole("button", { name: "st.auto.change" }));
  expect(change).toHaveBeenCalledTimes(1);
});

it("the upload requirements: seven of them, said before a file is chosen, and the list folds", () => {
  render(<UploadRequirements />);
  expect(screen.getAllByRole("listitem").map((x) => x.textContent)).toEqual(UPLOAD_REQUIREMENTS.map((n) => `st.req.${n}`));
  expect(screen.getByText("st.req.accepted")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { expanded: true }));
  expect(screen.queryAllByRole("listitem")).toEqual([]);
  fireEvent.click(screen.getByRole("button", { expanded: false }));
  expect(screen.getAllByRole("listitem")).toHaveLength(7);
});

it("every text the two cards show is in both languages", () => {
  const ar = JSON.parse(readFileSync("i18n/ar.json", "utf8")), en = JSON.parse(readFileSync("i18n/en.json", "utf8"));
  const keys = [
    "st.req.title", "st.req.subtitle", "st.req.show", "st.req.hide", "st.req.accepted", ...UPLOAD_REQUIREMENTS.map((n) => `st.req.${n}`),
    "st.pre.title", "st.pre.verdict.ok", "st.pre.verdict.warn", "st.pre.verdict.stop", "st.pre.understood", "st.pre.continue", "st.pre.continue.warn", "st.pre.toConfirm", "st.pre.note", "st.pre.again",
    ...["walls", "doors", "archColumns", "axes", "stairs", "windows", "size", "unit", "sheets"].map((k) => `st.pre.count.${k}`), "st.auto.change", "st.read.guessed",
  ];
  for (const k of keys) {
    expect(ar[k], k).toMatch(/[\u0600-\u06FF]/);
    expect(typeof en[k], k).toBe("string");
  }
  // the panel says a file that does not follow the list is still taken
  expect(ar["st.req.accepted"]).toContain("يُقبل");
});
