// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import type { ComponentProps } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import DetailsBand from "./DetailsBand.svelte";

afterEach(() => cleanup());

const details = [
  { name: "Phone", value: "+48 555  010" },
  { name: "LinkedIn", value: "https://l.test/a" },
];

function mount(over: Partial<ComponentProps<typeof DetailsBand>> = {}) {
  const props = {
    band: "edit" as const,
    details,
    outcome: null,
    oncopy: vi.fn(),
    onopen: vi.fn(),
    ...over,
  };
  render(DetailsBand, { props });
  return props;
}
const names = () =>
  screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));

describe("DetailsBand", () => {
  it("shows nothing for the none band", () => {
    mount({ band: "none" });
    expect(screen.queryByText("My details")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("edit: Edit, then one button per detail in order, named and with its value as tooltip", async () => {
    const p = mount();
    expect(screen.getByRole("heading", { name: "My details" })).toBeTruthy();
    expect(names()).toEqual([null, "Copy Phone", "Copy LinkedIn"]);
    const phone = screen.getByRole("button", { name: "Copy Phone" });
    expect(phone.textContent?.trim()).toBe("Phone");
    expect(phone.title).toBe("+48 555  010");
    expect(phone.getAttribute("type")).toBe("button");
    await fireEvent.click(phone);
    expect(p.oncopy).toHaveBeenCalledWith(details[0]);
    await fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(p.onopen).toHaveBeenCalledOnce();
  });

  it("copy: the details without Edit", () => {
    mount({ band: "copy" });
    expect(names()).toEqual(["Copy Phone", "Copy LinkedIn"]);
    expect(screen.queryByText("Edit")).toBeNull();
  });

  it("add: the line and the Add button, no copy buttons", async () => {
    const p = mount({ band: "add", details: [] });
    expect(screen.getByText("My details")).toBeTruthy();
    expect(screen.getByText("Save what you paste often.")).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(p.onopen).toHaveBeenCalledOnce();
  });

  it.each(["edit", "copy"] as const)(
    "%s: the outcome in words takes Edit's place, hidden from screen readers",
    (band) => {
      mount({
        band,
        outcome: { name: "LinkedIn", ok: true, text: "LinkedIn copied" },
      });
      const words = screen.getByText("LinkedIn copied");
      expect(words.getAttribute("aria-hidden")).toBe("true");
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    },
  );

  const icon = (name: string) =>
    screen.getByRole("button", { name }).querySelector("svg");

  it("marks the copied button, with a check for its icon", () => {
    mount({
      outcome: { name: "LinkedIn", ok: true, text: "LinkedIn copied" },
    });
    const on = screen.getByRole("button", { name: "Copy LinkedIn" });
    const off = screen.getByRole("button", { name: "Copy Phone" });
    expect(on.classList.contains("copied")).toBe(true);
    expect(off.classList.contains("copied")).toBe(false);
    expect(icon("Copy LinkedIn")?.dataset.icon).toBe("check");
    expect(icon("Copy Phone")?.dataset.icon).toBe("copy");
  });

  it("marks the failed button, which keeps the copy icon", () => {
    mount({
      outcome: { name: "Phone", ok: false, text: "Couldn't copy Phone" },
    });
    const b = screen.getByRole("button", { name: "Copy Phone" });
    expect(b.classList.contains("failed")).toBe(true);
    expect(b.classList.contains("copied")).toBe(false);
    expect(icon("Copy Phone")?.dataset.icon).toBe("copy");
  });
});

describe("band styles", () => {
  const css = readFileSync("src/ui/popup/DetailsBand.svelte", "utf8");
  const rule = (selector: string) =>
    new RegExp(`\\n  ${selector} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";

  it("keeps its size; the list shows three rows and then scrolls inside", () => {
    expect(rule("\\.details")).toMatch(/flex:\s*none/);
    expect(rule("\\.list")).toMatch(
      /max-height:\s*calc\(\s*3 \* var\(--sh-space-6\) \+ 2 \* var\(--sh-space-2\) \+ 2 \* var\(--sh-space-1\)\s*\)/,
    );
    expect(rule("\\.list")).toMatch(/overflow-y:\s*auto/);
    expect(rule("\\.chip")).toMatch(/height:\s*var\(--sh-space-6\)/);
  });

  it("changes only colours on an outcome, so no button moves", () => {
    for (const s of ["\\.failed", "\\.copied:hover:not\\(:disabled\\)"]) {
      const body = new RegExp(`${s} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
      expect(body).toMatch(/border-color:\s*var\(--sh-paper\)/);
      expect(body).not.toMatch(/width|height|padding|font|border:/);
    }
  });

  it("cuts a long name and keeps the heading row's height", () => {
    expect(rule("\\.name")).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule("\\.head")).toMatch(/height:\s*var\(--sh-space-5\)/);
    expect(rule("\\.outcome")).toMatch(/white-space:\s*nowrap/);
  });
});
