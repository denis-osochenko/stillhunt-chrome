// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it } from "vitest";
import { findStyleViolations } from "../../../tools/style-rules";
import BrandBar from "./BrandBar.svelte";
import Notice from "./Notice.svelte";
import Section from "./Section.svelte";
import StatusPill from "./StatusPill.svelte";

afterEach(() => {
  cleanup();
});

const snippet = (html: string) =>
  createRawSnippet<[]>(() => ({ render: () => html }));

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
});

describe("StatusPill", () => {
  it("renders the label with its tone class", () => {
    render(StatusPill, { props: { label: "Offer", tone: "offer" } });
    const pill = screen.getByText("Offer");
    expect(pill.classList.contains("sh-pill")).toBe(true);
    expect(pill.classList.contains("sh-tone-offer")).toBe(true);
  });

  it("shows the count only when given, including 0", () => {
    const { unmount } = render(StatusPill, {
      props: { label: "Saved", tone: "quiet" },
    });
    expect(document.querySelector(".count")).toBeNull();
    unmount();
    render(StatusPill, { props: { label: "Saved", tone: "quiet", count: 0 } });
    expect(document.querySelector(".count")?.textContent).toBe("0");
    cleanup();
    render(StatusPill, { props: { label: "Saved", tone: "quiet", count: 3 } });
    expect(document.querySelector(".count")?.textContent).toBe("3");
  });
});

describe("Notice", () => {
  it("renders the title, the children and the given role", () => {
    render(Notice, {
      props: {
        title: "Can't reach Google",
        role: "alert",
        children: snippet("<p>Check the link.</p>"),
      },
    });
    const notice = document.querySelector(".sh-notice");
    expect(notice?.getAttribute("role")).toBe("alert");
    expect(notice?.textContent).toContain("Can't reach Google");
    expect(screen.getByText("Check the link.")).toBeTruthy();
  });

  it("carries no role when none is given", () => {
    render(Notice, {
      props: { title: "Heads up", children: snippet("<span></span>") },
    });
    expect(document.querySelector(".sh-notice")?.hasAttribute("role")).toBe(
      false,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("kit style rules", () => {
  const files = [
    "BrandBar.svelte",
    "Section.svelte",
    "StatusPill.svelte",
    "Notice.svelte",
  ];
  for (const file of files) {
    it(`${file} has no style violations`, () => {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(findStyleViolations(file, source)).toEqual([]);
    });
  }
});
