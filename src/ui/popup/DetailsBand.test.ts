// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Band } from "./controller.svelte";
import DetailsBand from "./DetailsBand.svelte";

afterEach(() => cleanup());

const DETAILS = [
  { name: "Full name", value: "Alex Morgan" },
  { name: "LinkedIn", value: "https://linkedin.com/in/alex" },
];

function mount(
  band: Band,
  over: { outcome?: { name: string; ok: boolean }; text?: string } = {},
) {
  const props = {
    band,
    outcome: over.outcome ?? null,
    text: over.text ?? "",
    oncopy: vi.fn(),
    onopen: vi.fn(),
  };
  render(DetailsBand, { props });
  return props;
}

const copy = (name: string) =>
  screen.getByRole("button", { name: `Copy ${name}` });
const classes = (name: string) => [...copy(name).classList];

describe("DetailsBand", () => {
  it("lists one button per detail in order, the value as its tooltip", () => {
    mount({ details: DETAILS, action: "edit" });
    expect(
      screen.getByRole("heading", { level: 2, name: "My details" }),
    ).toBeTruthy();
    expect(
      screen
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim()),
    ).toEqual(["Edit", "Copy Full name", "Copy LinkedIn"]);
    expect(copy("LinkedIn").getAttribute("title")).toBe(
      "https://linkedin.com/in/alex",
    );
    expect(copy("LinkedIn").textContent?.trim()).toBe("LinkedIn");
  });

  it("hands the clicked detail over, from the icon too", async () => {
    const p = mount({ details: DETAILS, action: "edit" });
    await fireEvent.click(copy("LinkedIn").querySelector("svg") as Element);
    expect(p.oncopy).toHaveBeenCalledWith(DETAILS[1]);
    expect(p.onopen).not.toHaveBeenCalled();
  });

  it("Edit opens Settings", async () => {
    const p = mount({ details: DETAILS, action: "edit" });
    await fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(p.onopen).toHaveBeenCalled();
  });

  it("has no Edit without an action", () => {
    mount({ details: DETAILS, action: null });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("with nothing filled in offers Add", async () => {
    const p = mount({ details: [], action: "add" });
    expect(screen.getByRole("heading", { name: "My details" })).toBeTruthy();
    expect(screen.getByText("Save what you paste often.")).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(p.onopen).toHaveBeenCalled();
  });

  it("at rest shows the copy icon and no outcome", () => {
    mount({ details: DETAILS, action: "edit" });
    expect(copy("LinkedIn").querySelector("rect")).not.toBeNull();
    expect(classes("LinkedIn")).not.toContain("copied");
    expect(classes("LinkedIn")).not.toContain("failed");
  });

  it.each([
    ["Edit", "edit" as const],
    ["nothing", null],
  ])("a copy is said in place of %s and ticks its button", (_, action) => {
    mount(
      { details: DETAILS, action },
      { outcome: { name: "LinkedIn", ok: true }, text: "LinkedIn copied" },
    );
    expect(screen.getByText("LinkedIn copied")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(classes("LinkedIn")).toContain("copied");
    expect(copy("LinkedIn").querySelector("rect")).toBeNull();
    expect(classes("Full name")).not.toContain("copied");
    expect(copy("Full name").querySelector("rect")).not.toBeNull();
  });

  it("a failure keeps the copy icon and marks the button", () => {
    mount(
      { details: DETAILS, action: "edit" },
      {
        outcome: { name: "LinkedIn", ok: false },
        text: "Couldn't copy LinkedIn",
      },
    );
    expect(screen.getByText("Couldn't copy LinkedIn")).toBeTruthy();
    expect(classes("LinkedIn")).toContain("failed");
    expect(classes("LinkedIn")).not.toContain("copied");
    expect(copy("LinkedIn").querySelector("rect")).not.toBeNull();
  });

  it("is no live region of its own", () => {
    mount(
      { details: DETAILS, action: "edit" },
      { outcome: { name: "LinkedIn", ok: true }, text: "LinkedIn copied" },
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
