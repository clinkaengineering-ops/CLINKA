import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StairStoreyNote } from "./StairStoreyNote";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (k: string, v?: object) => `${k} ${JSON.stringify(v ?? {})}` }) }));

it("offers the height, and changes nothing until it is asked to", () => {
  const use = vi.fn();
  render(<StairStoreyNote hint={{ height: 3800, min: 3400, max: 4550, risers: 24, riser: 125, fromLevels: false }} onUse={use} />);
  expect(screen.getByText(/"n":24,"r":"12.5"/)).toBeTruthy();
  expect(use).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /3\.80/ }));
  expect(use).toHaveBeenCalledWith(3800);
});
