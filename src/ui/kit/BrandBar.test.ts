// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { snippet } from "@@/test/helpers/kit";
import BrandBar from "./BrandBar.svelte";

afterEach(() => {
  cleanup();
});

describe("BrandBar", () => {
  it("renders the title in a popup bar", () => {
    render(BrandBar, { props: { title: "StillHunt", size: "popup" } });
    const title = screen.getByRole("heading", { level: 1, name: "StillHunt" });
    expect(title.classList.contains("title")).toBe(true);
    const bar = document.querySelector("header.bar");
    expect(bar?.classList.contains("popup")).toBe(true);
    expect(bar?.classList.contains("page")).toBe(false);
  });

  it("the page size gets its own class", () => {
    render(BrandBar, { props: { title: "StillHunt", size: "page" } });
    const bar = document.querySelector("header.bar");
    expect(bar?.classList.contains("page")).toBe(true);
  });

  it("narrow adds the narrow class and is off by default", () => {
    render(BrandBar, { props: { title: "StillHunt", size: "page" } });
    expect(
      document.querySelector("header.bar")?.classList.contains("narrow"),
    ).toBe(false);
    cleanup();
    render(BrandBar, {
      props: { title: "StillHunt", size: "page", narrow: true },
    });
    expect(
      document.querySelector("header.bar")?.classList.contains("narrow"),
    ).toBe(true);
  });

  it("renders subtitle and actions when given, and not otherwise", () => {
    render(BrandBar, {
      props: {
        title: "StillHunt",
        size: "page",
        subtitle: snippet("<span>LinkedIn</span>"),
        actions: snippet("<button>Settings</button>"),
      },
    });
    expect(screen.getByText("LinkedIn")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Settings" });
    expect(button.parentElement?.classList.contains("bar-actions")).toBe(true);
    expect(button.parentElement?.classList.contains("actions")).toBe(false);
    cleanup();
    render(BrandBar, { props: { title: "StillHunt", size: "popup" } });
    expect(screen.queryByText("LinkedIn")).toBeNull();
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
  });

  it("draws three aria-hidden ripples centred on the mark", () => {
    render(BrandBar, { props: { title: "StillHunt", size: "popup" } });
    const ripples = [
      ...document.querySelectorAll<HTMLSpanElement>(".bar .ripple"),
    ];
    expect(ripples).toHaveLength(3);
    for (const r of ripples) {
      expect(r.getAttribute("aria-hidden")).toBe("true");
      expect(r.closest(".mark-wrap")).toBeTruthy();
    }
    expect(
      ripples.map((r) =>
        ["r1", "r2", "r3"].filter((c) => r.classList.contains(c)),
      ),
    ).toEqual([["r1"], ["r2"], ["r3"]]);
  });
});
