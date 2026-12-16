import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n";
import { LangToggle } from "./LangToggle";
import { BlueprintBackground, HeroLogoMark } from "./BlueprintBackground";

describe("LangToggle", () => {
  it("in Arabic offers English, and switches language + URL + cookie", () => {
    window.history.replaceState(null, "", "/ar/projects?x=1");
    render(
      <I18nProvider serverLocale="ar">
        <LangToggle />
      </I18nProvider>,
    );
    const btn = screen.getByRole("button");
    expect(btn).toHaveTextContent("English");

    fireEvent.click(btn);
    expect(window.location.pathname).toBe("/en/projects");
    expect(window.location.search).toBe("?x=1");
    expect(document.cookie).toContain("clinka.lang=en");
    expect(screen.getByRole("button")).toHaveTextContent("العربية");
  });

  it("compact mode shows a short label", () => {
    window.history.replaceState(null, "", "/en");
    render(
      <I18nProvider serverLocale="en">
        <LangToggle compact />
      </I18nProvider>,
    );
    const btn = screen.getByRole("button");
    expect(btn).toHaveTextContent("ع");
    fireEvent.click(btn);
    expect(window.location.pathname).toBe("/ar");
    expect(screen.getByRole("button")).toHaveTextContent("EN");
  });

  it("adds a locale to a path that has none", () => {
    window.history.replaceState(null, "", "/about");
    render(
      <I18nProvider serverLocale="ar">
        <LangToggle />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(window.location.pathname).toBe("/en/about");
  });
});

describe("BlueprintBackground", () => {
  it("renders the decorative grid and plan, hidden from screen readers", () => {
    const { container } = render(<BlueprintBackground className="x" />);
    const root = container.firstElementChild!;
    expect(root).toHaveAttribute("aria-hidden", "true");
    expect(root).toHaveClass("x");
    expect(container.querySelectorAll("path.bp-draw-loop").length).toBeGreaterThan(3);
  });

  it("renders both halves of the CLINKA mark", () => {
    const { container } = render(<HeroLogoMark className="m" />);
    expect(container.querySelector(".bp-link-start")).not.toBeNull();
    expect(container.querySelector(".bp-link-end")).not.toBeNull();
    expect(container.firstElementChild).toHaveClass("m");
  });
});
