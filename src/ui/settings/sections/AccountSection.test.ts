// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import type { BackendType } from "@/backends/types";
import { PRODUCT_NAME } from "@/config";
import AccountSection from "./AccountSection.svelte";

function account(over: Record<string, unknown> = {}) {
  const props = {
    snapshot: settingsSnap(),
    onDisconnected: vi.fn(),
    rpc: vi.fn(async () => settingsSnap()),
    signOut: vi.fn(async () => undefined),
    ...over,
  };
  renderSection(AccountSection, props);
  return props;
}

describe("AccountSection", () => {
  it("sits under its own heading and has the sign-out button", () => {
    account();
    expect(screen.getByRole("heading", { name: "Account" })).toBeTruthy();
    expect(screen.getByText("Signed in with Google.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Sign out and disconnect$/ }),
    ).toBeTruthy();
  });

  it("AuthExpired: says signed out of Google", () => {
    account({
      snapshot: settingsSnap({
        error: { code: "AuthExpired", message: "x" } as never,
      }),
    });
    expect(screen.getByText("Signed out of Google.")).toBeTruthy();
    expect(screen.queryByText("Signed in with Google.")).toBeNull();
  });

  it("another backend: no Google wording", () => {
    // Only Google Sheets ships; a forged type stands in for a future backend.
    const other = "other-backend" as BackendType;
    account({ snapshot: settingsSnap({ backend: other }) });
    expect(screen.queryByText(/Google\.$/)).toBeNull();
    expect(screen.getByText("Connected to a tracker.")).toBeTruthy();
  });

  it("disabled prop disables Sign out and disconnect", () => {
    account({ disabled: true });
    expect(
      (
        screen.getByRole("button", {
          name: /^Sign out and disconnect$/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("renders nothing without a tracker", () => {
    account({ snapshot: settingsSnap({ backend: null }) });
    expect(screen.queryByRole("heading", { name: "Account" })).toBeNull();
  });

  it("Sign out and disconnect (Sheets): signOut, then tracker.disconnect, then onDisconnected", async () => {
    const order: string[] = [];
    const rpc = vi.fn(async (m: string) => {
      order.push(m);
      return settingsSnap({ backend: null });
    });
    const signOut = vi.fn(async () => {
      order.push("signOut");
    });
    const p = account({ rpc, signOut, onDisconnected: vi.fn() });
    await clickButton(/^Sign out and disconnect$/);
    await until(() => expect(p.onDisconnected).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["signOut", "tracker.disconnect"]);
  });

  it("a non-Sheets backend skips signOut", async () => {
    const signOut = vi.fn();
    const rpc = vi.fn(async () => settingsSnap({ backend: null }));
    const p = account({
      snapshot: settingsSnap({ backend: "other" as never }),
      rpc,
      signOut,
      onDisconnected: vi.fn(),
    });
    await clickButton(/^Sign out and disconnect$/);
    await until(() => expect(p.onDisconnected).toHaveBeenCalledTimes(1));
    expect(signOut).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
  });

  it("the button is described by the note", () => {
    account();
    const btn = screen.getByRole("button", {
      name: /^Sign out and disconnect$/,
    });
    const note = document.getElementById(
      btn.getAttribute("aria-describedby") ?? "",
    );
    expect(note?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Signs you out of Google and forgets the tracker in this browser. Your spreadsheet is not changed.",
    );
  });

  it("a failed sign-out shows the error and neither disconnects nor tells the worker", async () => {
    const rpc = vi.fn();
    const onDisconnected = vi.fn();
    account({
      rpc,
      onDisconnected,
      signOut: vi.fn(async () => {
        throw new Error("Revoke failed");
      }),
    });
    await clickButton(/^Sign out and disconnect$/);
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Revoke failed");
    expect(rpc).not.toHaveBeenCalled();
    expect(onDisconnected).not.toHaveBeenCalled();
  });

  it("a failed disconnect after sign-out shows the error and sends auth.changed", async () => {
    const rpc = vi.fn(async (m: string) => {
      if (m === "tracker.disconnect") throw new Error("worker asleep");
      return undefined;
    });
    const onDisconnected = vi.fn();
    account({ rpc, onDisconnected });
    await clickButton(/^Sign out and disconnect$/);
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Something went wrong/,
    );
    expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: false });
    expect(onDisconnected).not.toHaveBeenCalled();
  });
});

describe("AccountSection on the Excel file (PRD §6)", () => {
  const excel = () =>
    settingsSnap({
      backend: "excel-file",
      source: { name: "Job tracker 2026-12.xlsx", id: "file-1" },
    });

  it("the button is Disconnect and the note says the file itself is not changed", () => {
    account({ snapshot: excel() });
    expect(screen.getByRole("button", { name: /^Disconnect$/ })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /^Sign out and disconnect$/ }),
    ).toBeNull();
    expect(screen.queryByText(/Signed in with Google\./)).toBeNull();
    const btn = screen.getByRole("button", { name: /^Disconnect$/ });
    const note = document.getElementById(
      btn.getAttribute("aria-describedby") ?? "",
    );
    expect(note?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
    );
  });

  it("Disconnect skips the Google sign-out and only tells the worker", async () => {
    const signOut = vi.fn();
    const rpc = vi.fn(async () =>
      settingsSnap({ backend: null, source: null }),
    );
    const onDisconnected = vi.fn();
    account({ snapshot: excel(), rpc, signOut, onDisconnected });
    await clickButton(/^Disconnect$/);
    await until(() => expect(onDisconnected).toHaveBeenCalledTimes(1));
    expect(signOut).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
  });
});
