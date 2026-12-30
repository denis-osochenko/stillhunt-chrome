// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import DetailsBand from "./DetailsBand.svelte";
import type { Band, CopyOutcome } from "./details-band.svelte";

const DETAILS = [
  { name: "LinkedIn", value: "https://www.linkedin.com/in/ann" },
  { name: "GitHub", value: "gh/ann" },
];
const list = (edit = true): Band => ({ kind: "list", details: DETAILS, edit });

function show(band: Band, outcome: CopyOutcome | null = null) {
  const props = { band, outcome, oncopy: vi.fn(), onedit: vi.fn() };
  const view = render(DetailsBand, { props });
  return { ...props, ...view };
}
const button = (name: string) => screen.getByRole("button", { name });
const icon = (name: string) => must(button(name).querySelector("svg"));

describe("DetailsBand", () => {
  it("has a button per detail in order, named for what it does, with the value as its tooltip", async () => {
    const t = show(list());
    const band = screen.getByRole("region", { name: "My details" });
    expect(
      within(band)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label") ?? b.textContent),
    ).toEqual(["Edit", "Copy LinkedIn", "Copy GitHub"]);
    expect(button("Copy LinkedIn").title).toBe(must(DETAILS[0]).value);
    expect(button("Copy LinkedIn").textContent.trim()).toBe("LinkedIn");
    expect(icon("Copy LinkedIn").getAttribute("aria-hidden")).toBe("true");
    await fireEvent.click(icon("Copy GitHub"));
    expect(t.oncopy).toHaveBeenCalledExactlyOnceWith(DETAILS[1]);
    await fireEvent.click(button("Edit"));
    expect(t.onedit).toHaveBeenCalledOnce();
  });

  it("without the right to edit has no Edit", () => {
    show(list(false));
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    button("Copy GitHub");
  });

  it("copied: words in place of Edit, a check and the copied look on that button alone", async () => {
    const t = show(list());
    const rest = icon("Copy GitHub").innerHTML;
    await t.rerender({ outcome: { name: "LinkedIn", ok: true } });
    const text = screen.getByText("LinkedIn copied");
    expect(text.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(button("Copy LinkedIn").classList.contains("copied")).toBe(true);
    expect(icon("Copy LinkedIn").innerHTML).not.toBe(rest);
    expect(button("Copy GitHub").classList.contains("copied")).toBe(false);
    expect(icon("Copy GitHub").innerHTML).toBe(rest);
    await t.rerender({ outcome: null });
    button("Edit");
  });

  it("failed: other words, the failed look and no check", () => {
    show(list(), { name: "GitHub", ok: false });
    screen.getByText("Couldn't copy GitHub");
    expect(button("Copy GitHub").classList.contains("failed")).toBe(true);
    expect(icon("Copy GitHub").innerHTML).toBe(icon("Copy LinkedIn").innerHTML);
  });

  it("with nothing filled in says what it is for and offers Add", async () => {
    const t = show({ kind: "empty" });
    screen.getByRole("heading", { name: "My details" });
    screen.getByText("Save what you paste often.");
    expect(screen.queryByRole("list")).toBeNull();
    await fireEvent.click(button("Add"));
    expect(t.onedit).toHaveBeenCalledOnce();
  });

  it("hidden draws nothing", () => {
    show({ kind: "hidden" });
    expect(screen.queryByRole("region")).toBeNull();
  });
});
