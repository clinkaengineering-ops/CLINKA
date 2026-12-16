import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Reveal } from "./Reveal";

type IOCallback = (entries: { isIntersecting: boolean }[]) => void;

describe("Reveal", () => {
  const original = globalThis.IntersectionObserver;

  afterEach(() => {
    globalThis.IntersectionObserver = original;
    vi.useRealTimers();
  });

  it("shows content at once when IntersectionObserver is not available", () => {
    // @ts-expect-error simulate an old browser
    delete globalThis.IntersectionObserver;
    render(<Reveal>hello</Reveal>);
    expect(screen.getByText("hello").closest("[data-shown]")).toHaveAttribute("data-shown", "true");
  });

  it("stays hidden until it scrolls into view, then shows", () => {
    let fire: IOCallback = () => {};
    const disconnect = vi.fn();
    globalThis.IntersectionObserver = class {
      constructor(cb: IOCallback) {
        fire = cb;
      }
      observe() {}
      disconnect() {
        disconnect();
      }
    } as unknown as typeof IntersectionObserver;

    render(
      <Reveal as="section" delay={120} className="extra">
        content
      </Reveal>,
    );
    const el = screen.getByText("content").closest("section")!;
    expect(el).toHaveAttribute("data-shown", "false");
    expect(el).toHaveClass("reveal", "extra");
    expect(el.style.transitionDelay).toBe("120ms");

    act(() => fire([{ isIntersecting: false }]));
    expect(el).toHaveAttribute("data-shown", "false");

    act(() => fire([{ isIntersecting: true }]));
    expect(el).toHaveAttribute("data-shown", "true");
    expect(disconnect).toHaveBeenCalled();
  });

  it("falls back to showing content if the observer never fires", () => {
    vi.useFakeTimers();
    globalThis.IntersectionObserver = class {
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;

    render(<Reveal>later</Reveal>);
    const el = screen.getByText("later").closest("[data-shown]")!;
    expect(el).toHaveAttribute("data-shown", "false");
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(el).toHaveAttribute("data-shown", "true");
  });
});
