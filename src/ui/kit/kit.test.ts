// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findStyleViolations } from "../../../tools/style-rules";
import { must } from "../../../test/helpers/must";
import { toneFromColour } from "../../tracker/tone";
import BrandBar from "./BrandBar.svelte";
import Notice from "./Notice.svelte";
import Section from "./Section.svelte";
import StatusPill from "./StatusPill.svelte";
import StatusSelect from "./StatusSelect.svelte";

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

describe("StatusPill", () => {
  it("passes the tone's light and dark colours as custom properties", () => {
    const tone = must(toneFromColour("#B6D7A8"));
    render(StatusPill, { props: { label: "Interview", tone } });
    const pill = screen.getByText("Interview");
    expect(pill.classList.contains("sh-pill")).toBe(true);
    for (const mode of ["light", "dark"] as const)
      for (const k of ["bg", "ink", "dot"] as const)
        expect(pill.style.getPropertyValue(`--tone-${k}-${mode}`)).toBe(
          tone[mode][k],
        );
  });

  it("sets no custom properties without a tone, so the neutral tokens show", () => {
    render(StatusPill, { props: { label: "Offer", tone: null } });
    const pill = screen.getByText("Offer");
    expect(pill.getAttribute("style")).toBeNull();
    expect(pill.className).toBe("sh-pill");
  });

  it("shows the count only when given, including 0", () => {
    const { unmount } = render(StatusPill, {
      props: { label: "Saved", tone: null },
    });
    expect(document.querySelector(".count")).toBeNull();
    unmount();
    render(StatusPill, { props: { label: "Saved", tone: null, count: 0 } });
    expect(document.querySelector(".count")?.textContent).toBe("0");
    cleanup();
    render(StatusPill, { props: { label: "Saved", tone: null, count: 3 } });
    expect(document.querySelector(".count")?.textContent).toBe("3");
  });
});

describe("StatusPill count", () => {
  it("is separated from the label for screen readers and drawn at full ink", () => {
    render(StatusPill, {
      props: { label: "Applied", tone: null, count: 1 },
    });
    const pill = screen.getByText(/Applied/);
    expect(pill.textContent).toBe("Applied, 1");
    expect(pill.querySelector(".sr-only")?.textContent).toBe(", ");
    const style = readFileSync("src/ui/kit/StatusPill.svelte", "utf8");
    expect(style).not.toContain("opacity");
  });
});

describe("StatusSelect", () => {
  const options = [
    { value: "", label: "None", tone: null },
    { value: "Applied", label: "Applied", tone: null },
    { value: "Offer", label: "Offer", tone: toneFromColour("#2f855a") },
  ];

  it("marks the field tinted only when asked", () => {
    const props = { id: "s", value: "Offer", options, onchange: () => {} };
    render(StatusSelect, { props: { ...props, tinted: true } });
    expect(document.querySelector(".sel")?.classList.contains("tinted")).toBe(
      true,
    );
    cleanup();
    render(StatusSelect, { props });
    expect(document.querySelector(".sel")?.classList.contains("tinted")).toBe(
      false,
    );
  });

  it("labels the select, shows the tone dot of the value, a neutral dot for a value without a tone and none for the empty choice", () => {
    render(StatusSelect, {
      props: {
        id: "s",
        label: "Status",
        value: "Offer",
        options,
        onchange: () => {},
      },
    });
    const select = screen.getByLabelText("Status") as HTMLSelectElement;
    expect(select.value).toBe("Offer");
    const dotOf = (v: string) =>
      document.querySelector(`option[value="${v}"] [data-testid="status-dot"]`);
    const dot = dotOf("Offer");
    expect(dot?.classList.contains("sh-dot")).toBe(true);
    expect(dot?.getAttribute("style")).toContain(
      `--tone-dot-light: ${must(toneFromColour("#2f855a")).light.dot}`,
    );
    cleanup();
    render(StatusSelect, {
      props: { id: "s", value: "Applied", options, onchange: () => {} },
    });
    const neutral = dotOf("Applied");
    expect(neutral?.classList.contains("sh-dot")).toBe(true);
    expect(neutral?.getAttribute("style")).toBeNull();
    cleanup();
    render(StatusSelect, {
      props: { id: "s", value: "", options, onchange: () => {} },
    });
    expect(dotOf("")).toBeNull();
    expect(document.querySelector("label")).toBeNull();
  });

  it("lists ungrouped options first, then one optgroup per group in first-appearance order", () => {
    render(StatusSelect, {
      props: {
        id: "s",
        value: "",
        options: [
          { value: "a", label: "A", tone: null, group: "Zeta" },
          { value: "", label: "None", tone: null },
          { value: "b", label: "B", tone: null, group: "Alpha" },
          { value: "c", label: "C", tone: null, group: "Zeta" },
          { value: "d", label: "D", tone: null },
        ],
        onchange: () => {},
      },
    });
    const select = document.querySelector("select") as HTMLSelectElement;
    const kids = Array.from(select.children).filter(
      (el) => el.tagName !== "BUTTON",
    );
    expect(
      kids.map((el) =>
        el.tagName === "OPTGROUP"
          ? [
              el.getAttribute("label"),
              Array.from(el.querySelectorAll("option")).map((o) => o.value),
            ]
          : (el as HTMLOptionElement).value,
      ),
    ).toEqual(["", "d", ["Zeta", ["a", "c"]], ["Alpha", ["b"]]]);
  });

  it("paints the tone on the field only when tinted and the value is not empty", () => {
    const props = { id: "s", value: "Offer", options, onchange: () => {} };
    render(StatusSelect, { props: { ...props, tinted: true } });
    expect(document.querySelector(".sel")?.getAttribute("style")).toContain(
      `--tone-bg-light: ${must(toneFromColour("#2f855a")).light.bg}`,
    );
    cleanup();
    render(StatusSelect, { props });
    expect(document.querySelector(".sel")?.getAttribute("style")).toBeNull();
    cleanup();
    render(StatusSelect, { props: { ...props, value: "", tinted: true } });
    expect(document.querySelector(".sel")?.getAttribute("style")).toBeNull();
  });

  it("draws the closed field and the open list with the customizable select", () => {
    const css = readFileSync("src/ui/kit/StatusSelect.svelte", "utf8");
    expect(css).toMatch(
      /select,\s*select::picker\(select\)\s*{\s*appearance: base-select;/,
    );
    expect(css).toContain("<selectedcontent>");
  });

  it("reports the chosen value, passes disabled and describedby through", async () => {
    const onchange = vi.fn();
    render(StatusSelect, {
      props: {
        id: "s",
        label: "Status",
        value: "",
        options,
        describedby: "hint",
        onchange,
      },
    });
    const select = screen.getByLabelText("Status") as HTMLSelectElement;
    expect(select.getAttribute("aria-describedby")).toBe("hint");
    expect(select.disabled).toBe(false);
    await fireEvent.change(select, { target: { value: "Applied" } });
    expect(onchange).toHaveBeenCalledWith("Applied");
    cleanup();
    render(StatusSelect, {
      props: {
        id: "s",
        label: "Status",
        value: "",
        options,
        disabled: true,
        onchange,
      },
    });
    expect(
      (screen.getByLabelText("Status") as HTMLSelectElement).disabled,
    ).toBe(true);
  });

  describe("Esc", () => {
    const outer = vi.fn();
    function setup() {
      outer.mockClear();
      document.body.addEventListener("keydown", outer);
      render(StatusSelect, {
        props: { id: "s", value: "", options, onchange: () => {} },
      });
      const select = must(document.querySelector("select"));
      return { select, outer };
    }
    afterEach(() => {
      document.body.removeEventListener("keydown", outer);
      vi.restoreAllMocks();
    });

    it("stays inside the select while its picker is open", async () => {
      const { select, outer } = setup();
      vi.spyOn(select, "matches").mockImplementation((q) => q === ":open");
      await fireEvent.keyDown(select, { key: "Escape" });
      expect(outer).not.toHaveBeenCalled();
    });

    it("bubbles when the picker is closed, or when the DOM cannot tell (the selector throws)", async () => {
      const { select, outer } = setup();
      await fireEvent.keyDown(select, { key: "Escape" });
      expect(outer).toHaveBeenCalledTimes(1);
      vi.spyOn(select, "matches").mockImplementation(() => {
        throw new SyntaxError(":open");
      });
      await fireEvent.keyDown(select, { key: "Escape" });
      expect(outer).toHaveBeenCalledTimes(2);
    });

    it("lets other keys through while the picker is open", async () => {
      const { select, outer } = setup();
      vi.spyOn(select, "matches").mockImplementation((q) => q === ":open");
      await fireEvent.keyDown(select, { key: "ArrowDown" });
      expect(outer).toHaveBeenCalledTimes(1);
    });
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
    "StatusSelect.svelte",
  ];
  for (const file of files) {
    it(`${file} has no style violations`, () => {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(findStyleViolations(file, source)).toEqual([]);
    });
  }
});
