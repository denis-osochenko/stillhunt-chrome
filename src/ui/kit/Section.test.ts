// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { snippet } from "@@/test/helpers/kit";
import Section from "./Section.svelte";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const props = (extra: { focus?: boolean; onfocused?: () => void }) => ({
  title: "My details",
  children: snippet("<span></span>"),
  ...extra,
});
const heading = () => screen.getByRole("heading", { name: "My details" });
const spyScroll = () =>
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockReturnValue();

describe("Section", () => {
  it("renders an h2 that labels the section", () => {
    render(Section, {
      props: { title: "Fresh posts", children: snippet("<p>body</p>") },
    });
    const heading = screen.getByRole("heading", { name: "Fresh posts" });
    expect(heading.tagName).toBe("H2");
    expect(heading.id).toBe("section-fresh-posts");
    const section = document.querySelector("section.section");
    expect(section?.getAttribute("aria-labelledby")).toBe(heading.id);
  });

  it("uses the given id for the heading", () => {
    render(Section, {
      props: {
        title: "Default status",
        id: "default-status",
        children: snippet("<span></span>"),
      },
    });
    expect(screen.getByRole("heading", { name: "Default status" }).id).toBe(
      "default-status",
    );
  });

  it("shows the description only when given", () => {
    render(Section, {
      props: { title: "Privacy", children: snippet("<span></span>") },
    });
    expect(screen.queryByText("What we store")).toBeNull();
    cleanup();
    render(Section, {
      props: {
        title: "Privacy",
        description: "What we store",
        children: snippet("<span></span>"),
      },
    });
    expect(screen.getByText("What we store")).toBeTruthy();
  });

  it("renders the aside inside the section only when given", () => {
    render(Section, {
      props: { title: "Tracker", children: snippet("<span></span>") },
    });
    expect(document.querySelector(".aside")).toBeNull();
    cleanup();
    render(Section, {
      props: {
        title: "Tracker",
        aside: snippet("<button>X</button>"),
        children: snippet("<span></span>"),
      },
    });
    const aside = must(document.querySelector("section.section > .aside"));
    expect(aside.textContent).toBe("X");
  });

  it("focuses its heading and calls onfocused once when focus is true", async () => {
    const scroll = spyScroll();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const onfocused = vi.fn();
    const { rerender } = render(Section, {
      props: props({ focus: true, onfocused }),
    });
    await tick();
    expect(document.activeElement).toBe(heading());
    expect(heading().getAttribute("tabindex")).toBe("-1");
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    expect(scroll.mock.contexts[0]).toBe(heading());
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    // Neither a new callback nor another prop focuses again.
    const next = vi.fn();
    await rerender({ onfocused: next, description: "More" });
    expect(onfocused).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("does the same when focus turns true after mount", async () => {
    const scroll = spyScroll();
    const onfocused = vi.fn();
    const { rerender } = render(Section, {
      props: props({ focus: false, onfocused }),
    });
    await tick();
    expect(onfocused).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(heading());
    await rerender({ focus: true });
    expect(document.activeElement).toBe(heading());
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    expect(onfocused).toHaveBeenCalledTimes(1);
    // The parent resets the flag; the next request works again.
    await rerender({ focus: false });
    heading().blur();
    await rerender({ focus: true });
    expect(document.activeElement).toBe(heading());
    expect(onfocused).toHaveBeenCalledTimes(2);
  });

  it("has no tabindex on the heading without the focus prop", () => {
    render(Section, { props: props({}) });
    expect(heading().hasAttribute("tabindex")).toBe(false);
  });
});
