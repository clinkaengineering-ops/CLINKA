import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BuildingConfirmCard } from "./BuildingConfirmCard";
import { buildingQuestions, type BuildingRead } from "../engine/buildingConfirm";
import type { StoreyMap, StoreyPlan } from "../engine/storeyMap";
import { TEST_INPUTS } from "../engine/testInputs";
import type { DesignInputs } from "../engine/types";

vi.mock("@/i18n", () => ({ useI18n: () => ({ lang: "en", t: (k: string, v?: object) => (v ? `${k} ${JSON.stringify(v)}` : k) }) }));

const plan = (sheet: number, title: string, kind: StoreyPlan["kind"], named: number | null, level: number | null, more: Partial<StoreyPlan> = {}): StoreyPlan => ({ sheet, title, kind, named, level, written: 1, proof: "title-and-level", ...more });
const MAP: StoreyMap = {
  plans: [plan(7, "BASEMENT", "basement", -1, -2.45), plan(6, "GROUND", "ground", 0, 0.9), plan(5, "", "unknown", null, 0.9, { repeats: 6, proof: "level" }), plan(3, "FIRST", "upper", 1, 7.3, { proof: "title" }), plan(4, "SECOND", "upper", 2, 4.1, { proof: "title" }), plan(0, "ROOF", "roof", 99, 16.8)],
  swapped: [{ below: "FIRST", above: "SECOND", levels: [7.3, 4.1] }], unmarked: [], unplanned: [], twice: [{ title: "", of: "GROUND", level: 0.9 }],
  basement: { storeys: 1, titles: ["BASEMENT"], level: -2.45 }, roofRooms: 19.5, askOrder: true,
};
const READ: BuildingRead = { map: MAP, groundApart: true, pool: { lx: 5000, ly: 4000 } };

/** the card with inputs that change as the engineer answers, as the page holds them */
function shown(start: DesignInputs = { ...TEST_INPUTS, floors: 5 }) {
  let inputs = start;
  const from = vi.fn();
  const draw = () => <BuildingConfirmCard read={READ} open={buildingQuestions(READ, inputs)} asked={false} inputs={inputs} setInputs={(f) => { inputs = f(inputs); view.rerender(draw()); }} onStartFrom={from} designKind="upper" />;
  const view = render(draw());
  return { now: () => inputs, from };
}

it("P-316: shows what was read, asks what the plans do not settle, and each answer is the engineer's own", () => {
  const { now, from } = shown();
  // the storey drawn twice is said to be no storey, and the rooms on the roof no full one
  expect(screen.getByText(/st\.bc\.twice.*GROUND/)).toBeTruthy();
  expect(screen.getByText(/st\.bc\.roofRooms/)).toBeTruthy();
  // nothing is answered for the engineer: neither order, neither basement answer, no pool
  expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);
  expect(buildingQuestions(READ, now())).toEqual(["storey-order", "basement", "pool"]);

  fireEvent.click(within(screen.getByTestId("bc-order")).getByRole("button", { name: "st.bc.order.levels" }));
  expect(now().storeyOrder).toBe("levels");

  fireEvent.click(within(screen.getByTestId("bc-basement")).getByRole("button", { name: "st.bc.basement.yes" }));
  // +0.90 over −2.45: a basement of 3.35 m, from the two levels written
  expect(now().basement).toEqual({ height: 3350, groundLive: 4, water: false });
  expect(now().basementSaid).toBe(true);
  // …and the slab over it comes from the ground floor's own plan: said, and nothing more is asked for it (P-317)
  expect(buildingQuestions(READ, now())).toEqual(["pool"]);
  expect(screen.getByTestId("bc-ground-own").textContent).toBe("st.bc.ground.own");
  expect(from).not.toHaveBeenCalled();

  // the pool: a depth no pool has is refused, a real one is taken as the engineer's
  const pool = within(screen.getByTestId("bc-pool"));
  fireEvent.change(pool.getByRole("spinbutton"), { target: { value: "9" } });
  fireEvent.click(pool.getByRole("button", { name: "st.bc.pool.in" }));
  expect(now().poolSaid).toBeUndefined();
  fireEvent.change(pool.getByRole("spinbutton"), { target: { value: "1.5" } });
  fireEvent.click(pool.getByRole("button", { name: "st.bc.pool.in" }));
  expect(now().poolSaid).toEqual({ depth: 1500 });
});

it("P-319: one plan with doors of 1.5 m: the size is shown, asked about, and read again at the size the engineer picks", () => {
  const said = vi.fn(), scale = { w: 44000, h: 34000, door: 1500, doubt: { door: 1500, factor: 0.5 }, said: false, can: true };
  const read: BuildingRead = { map: null, groundApart: false, pool: null, scale: { doubt: true, said: false } };
  render(<BuildingConfirmCard read={read} open={buildingQuestions(read, { ...TEST_INPUTS, floors: 5 })} asked inputs={{ ...TEST_INPUTS, floors: 5 }} setInputs={() => undefined} onStartFrom={() => undefined} designKind={null} scale={scale} onScale={said} />);
  const box = within(screen.getByTestId("bc-scale"));
  // the building's size and its door, as read: 44 × 34 m, doors of 1.50 m
  expect(screen.getByTestId("bc-scale").textContent).toContain('"w":"44.00","h":"34.00"');
  expect(screen.getByTestId("bc-scale").textContent).toContain('st.bc.scale.q {"d":"1.50"}');
  // the offer: doors of 0.75 m, a building of 22 × 17 m (hand: half of each)
  fireEvent.click(box.getByRole("button", { name: 'st.bc.scale.use {"d":"0.75","w":"22.00","h":"17.00"}' }));
  expect(said).toHaveBeenLastCalledWith(0.5);
  fireEvent.click(box.getByRole("button", { name: 'st.bc.scale.asIs {"d":"1.50"}' }));
  expect(said).toHaveBeenLastCalledWith("as-is");
  // a factor of his own; one no drawing has is refused
  fireEvent.change(box.getByRole("spinbutton"), { target: { value: "0" } });
  fireEvent.click(box.getByRole("button", { name: "st.bc.scale.apply" }));
  expect(said).toHaveBeenCalledTimes(2);
  fireEvent.change(box.getByRole("spinbutton"), { target: { value: "0.4" } });
  fireEvent.click(box.getByRole("button", { name: "st.bc.scale.apply" }));
  expect(said).toHaveBeenLastCalledWith(0.4);
});

it("P-316: \"no basement\" and \"no pool\" are answers too, and can be taken back", () => {
  const { now } = shown();
  fireEvent.click(within(screen.getByTestId("bc-basement")).getByRole("button", { name: "st.bc.basement.no" }));
  expect(now().basement).toBeUndefined();
  expect(now().basementSaid).toBe(true);
  fireEvent.click(within(screen.getByTestId("bc-pool")).getByRole("button", { name: "st.bc.pool.none" }));
  expect(now().poolSaid).toBe("none");
  expect(buildingQuestions(READ, now())).toEqual(["storey-order"]);
  fireEvent.click(within(screen.getByTestId("bc-pool")).getByRole("button", { name: "st.bc.change" }));
  expect(now().poolSaid).toBeUndefined();
  expect(buildingQuestions(READ, now())).toContain("pool");
});
