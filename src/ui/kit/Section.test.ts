// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { snippet } from "@@/test/helpers/kit";
import Section from "./Section.svelte";

afterEach(() => {
  cleanup();
});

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

  it("shows a note as a paragraph of its own", () => {
    render(Section, {
      props: {
        title: "Privacy",
        description: "What we store",
        note: "Who can read it",
        children: snippet("<span></span>"),
      },
    });
    expect(screen.getByText("Who can read it").tagName).toBe("P");
  });

  it("the heading takes the focus only when an address can lead to it", () => {
    render(Section, {
      props: { title: "Plain", children: snippet("<span></span>") },
    });
    const plain = screen.getByRole("heading", { name: "Plain" });
    expect(plain.hasAttribute("tabindex")).toBe(false);
    cleanup();
    render(Section, {
      props: {
        title: "Addressed",
        addressed: true,
        children: snippet("<span></span>"),
      },
    });
    const heading = screen.getByRole("heading", { name: "Addressed" });
    expect(heading.getAttribute("tabindex")).toBe("-1");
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
});
