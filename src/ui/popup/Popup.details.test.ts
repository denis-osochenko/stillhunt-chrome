// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { mountPopup, snap } from "@@/test/helpers/popup";
import { until } from "@@/test/helpers/until";

/** Visible text only: the hidden live region repeats every outcome. */
const inMain = () => within(document.querySelector("main") as HTMLElement);
const live = () => screen.getByRole("status");

describe("Popup details band", () => {
  const DETAILS = [
    { name: "Full name", value: "Alex  Morgan" },
    { name: "Email", value: "" },
    { name: "LinkedIn", value: "https://l.test/a" },
  ];
  const withDetails = (over: Partial<TrackerSnapshot> = {}) =>
    snap({ details: DETAILS, ...over });
  const button = (name: string) => screen.findByRole("button", { name });
  const band = () =>
    document.querySelector("main > :last-child") as HTMLElement;

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it("is the last child of main, after the footer in tab order; Company keeps the focus", async () => {
    mountPopup(withDetails());
    const company = await screen.findByLabelText(/^Company/);
    expect(document.activeElement).toBe(company);
    expect(within(band()).getByText("My details")).toBeTruthy();
    const order = [...document.querySelectorAll("input, select, button")];
    const add = screen.getByRole("button", { name: "Add to tracker" });
    expect(order.slice(order.indexOf(add) + 1)).toEqual([
      ...band().querySelectorAll("button"),
    ]);
  });

  it("copies the stored value, stays open, and leaves form and draft alone", async () => {
    const s = mountPopup(withDetails());
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await until(() => expect(s.drafts.write).toHaveBeenCalled());
    vi.mocked(s.drafts.write).mockClear();
    const chip = await button("Copy Full name");
    chip.focus();
    await fireEvent.click(chip);
    expect(s.copy).toHaveBeenCalledWith("Alex  Morgan");
    expect(await inMain().findByText("Full name copied")).toBeTruthy();
    expect(document.activeElement).toBe(chip);
    expect((company as HTMLInputElement).value).toBe("Acme");
    expect(s.drafts.write).not.toHaveBeenCalled();
    expect(s.rpc).not.toHaveBeenCalled();
    expect(s.close).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Copy Email" })).toBeNull();
  });

  it("announces the outcome in the one live region, then empties it", async () => {
    mountPopup(withDetails());
    const chip = await button("Copy LinkedIn");
    vi.useFakeTimers();
    await fireEvent.click(chip);
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(live().textContent).toBe("LinkedIn copied");
    await vi.advanceTimersByTimeAsync(2000);
    expect(live().textContent).toBe("");
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("says so when the copy fails", async () => {
    mountPopup(withDetails(), {
      copy: vi.fn(async () => {
        throw new Error("denied");
      }),
    });
    await fireEvent.click(await button("Copy LinkedIn"));
    expect(await inMain().findByText("Couldn't copy LinkedIn")).toBeTruthy();
    expect(live().textContent).toBe("Couldn't copy LinkedIn");
  });

  it("does not announce the form's message again after a copy, only when it changes", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "ReadOnly", message: "Nope." },
    }));
    mountPopup(withDetails(), { rpc: rpc as never });
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    const add = screen.getByRole("button", { name: "Add to tracker" });
    await fireEvent.click(add);
    await until(() => expect(live().textContent).toBe("Nope."));
    vi.useFakeTimers();
    const chip = screen.getByRole("button", { name: "Copy LinkedIn" });
    await fireEvent.click(chip);
    await vi.advanceTimersByTimeAsync(0);
    expect(live().textContent).toBe("LinkedIn copied");
    await vi.advanceTimersByTimeAsync(2000);
    expect(live().textContent).toBe("");
    // The next failure is a new message, even with the same words.
    await fireEvent.click(add);
    await vi.advanceTimersByTimeAsync(0);
    expect(live().textContent).toBe("Nope.");
  });

  it("announces a form message that arrived during a copy, once the outcome ends", async () => {
    let answer: (v: unknown) => void = () => {};
    const rpc = vi.fn(() => new Promise((r) => (answer = r)));
    mountPopup(withDetails(), { rpc: rpc as never });
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    vi.useFakeTimers();
    const chip = screen.getByRole("button", { name: "Copy LinkedIn" });
    await fireEvent.click(chip);
    await vi.advanceTimersByTimeAsync(0);
    answer({ status: "failed", error: { code: "ReadOnly", message: "Nope." } });
    await vi.advanceTimersByTimeAsync(500);
    await fireEvent.click(chip);
    await vi.advanceTimersByTimeAsync(0);
    expect(live().textContent).toBe("LinkedIn copied");
    await vi.advanceTimersByTimeAsync(2000);
    expect(live().textContent).toBe("Nope.");
  });

  it("Edit opens the My details section, then closes the popup", async () => {
    const s = mountPopup(withDetails());
    await fireEvent.click(await button("Edit"));
    expect(s.openDetails).toHaveBeenCalledOnce();
    await until(() => expect(s.close).toHaveBeenCalled());
  });

  it("offers Add when no detail has a value, also when never read", async () => {
    const s = mountPopup(snap());
    await fireEvent.click(await button("Add"));
    expect(s.openDetails).toHaveBeenCalledOnce();
  });

  it("stays below the confirmation, with Edit", async () => {
    mountPopup(withDetails());
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.keyDown(company, { key: "Enter" });
    await screen.findByRole("button", { name: "Add another" });
    expect(within(band()).getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it.each([
    ["sign-in", { error: { code: "AuthExpired" as const, message: "x" } }],
    ["read-only", { readOnly: true }],
  ])("%s: copies without Edit; no band without a value", async (_, over) => {
    const s = mountPopup(withDetails(over));
    await fireEvent.click(await button("Copy LinkedIn"));
    expect(s.copy).toHaveBeenCalledWith("https://l.test/a");
    expect(await inMain().findByText("LinkedIn copied")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    cleanup();
    mountPopup(snap(over));
    await until(() => expect(inMain().queryByRole("button")).not.toBeNull());
    expect(screen.queryByText("My details")).toBeNull();
  });

  it("is not shown without a tracker", async () => {
    mountPopup(withDetails({ backend: null }));
    await button("Set up tracker");
    expect(screen.queryByText("My details")).toBeNull();
  });
});
