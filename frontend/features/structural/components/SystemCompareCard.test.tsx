import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SystemCompareCard } from "./SystemCompareCard";
import type { SlabSystem } from "../engine/types";
import type { SystemResult } from "../engine/systemCompare";

vi.mock("@/i18n", () => ({ useI18n: () => ({ lang: "en", t: (k: string, v?: object) => (v ? `${k} ${JSON.stringify(v)}` : k) }) }));

const need: Record<string, [number, number]> = { auto: [90, 10], solid: [100, 9], hourdi: [80, 12], hidden: [140, 14], flat: [70, 5] };
const made = (system: SlabSystem): SystemResult => ({
  system, made: true, rc: need[system][0], steel: need[system][1], formwork: 500, blocks: 0,
  fails: system === "flat" ? [{ id: "x", title: { en: "Punching", ar: "اختراق" }, detail: "1.2", elements: ["C1"] }] : [],
});

beforeEach(() => localStorage.clear());

it("designs nothing until asked, then every system; proposes one only when the prices settle it", async () => {
  const tried = vi.fn(made), choose = vi.fn();
  render(<SystemCompareCard current="solid" onTry={tried} onChoose={choose} ownSlabs={0} />);
  expect(tried).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "st.cmp.start" }));
  // the auto system needs less concrete, the solid one less steel: it depends on prices
  expect((await screen.findByTestId("cmp-verdict", {}, { timeout: 5000 })).textContent).toBe("st.cmp.noBest.prices");
  expect(tried.mock.calls.map((c) => c[0])).toEqual(["auto", "solid", "hourdi", "hidden", "flat"]);
  const [rc, steel, formwork] = screen.getAllByRole("spinbutton");
  fireEvent.change(rc, { target: { value: "1" } });
  fireEvent.change(steel, { target: { value: "100" } });
  fireEvent.change(formwork, { target: { value: "1" } });
  // the flat slab is the cheapest and fails a check: never proposed
  expect(screen.getByTestId("cmp-verdict").textContent).toContain("st.sys.solid");
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("button", { name: "st.cmp.use" })[0]);
  expect(choose).toHaveBeenCalledWith("auto");
});
