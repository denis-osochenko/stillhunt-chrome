// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import DetailsBand from "./DetailsBand.svelte";

afterEach(cleanup);

const details = [
  { name: "Phone", value: "+48 555" },
  { name: "LinkedIn", value: "https://example.test/in/a" },
];
const props = {
  model: { kind: "copy" as const, details, editable: true },
  outcome: null,
  oncopy: vi.fn(),
  onedit: vi.fn(),
};
const button = (name: string) => screen.getByRole("button", { name });

describe("DetailsBand", () => {
  it("has a copy button per detail, in order, with the value as its tooltip", async () => {
    const oncopy = vi.fn();
    render(DetailsBand, { props: { ...props, oncopy } });
    expect(screen.getByRole("heading", { name: "My details" })).toBeTruthy();
    const names = screen
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
    expect(names).toEqual(["Edit", "Copy Phone", "Copy LinkedIn"]);
    expect(button("Copy Phone").title).toBe("+48 555");
    await fireEvent.click(button("Copy LinkedIn"));
    expect(oncopy).toHaveBeenCalledWith(details[1]);
  });

  it.each([
    [true, "Phone copied", "copied"],
    [false, "Couldn't copy Phone", "failed"],
  ])("marks the button and replaces Edit (ok: %s)", (ok, text, mark) => {
    render(DetailsBand, {
      props: { ...props, outcome: { name: "Phone", ok } },
    });
    const shown = screen.getByText(text);
    // The popup's live region says it; this copy of the words is for the eye.
    expect(shown.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(button("Copy Phone").classList.contains(mark)).toBe(true);
    expect(button("Copy LinkedIn").classList.contains(mark)).toBe(false);
  });

  it("has no Edit when not editable", () => {
    render(DetailsBand, {
      props: { ...props, model: { ...props.model, editable: false } },
    });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("invites to add when nothing is filled in", async () => {
    const onedit = vi.fn();
    render(DetailsBand, {
      props: { ...props, model: { kind: "empty" }, onedit },
    });
    expect(screen.getByText("Save what you paste often.")).toBeTruthy();
    await fireEvent.click(button("Add"));
    expect(onedit).toHaveBeenCalledOnce();
  });
});
