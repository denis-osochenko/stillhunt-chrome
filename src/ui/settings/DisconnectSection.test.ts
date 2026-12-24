// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { renderSection } from "@@/test/helpers/services";
import { untilTrue } from "@@/test/helpers/until";
import DisconnectSection from "./DisconnectSection.svelte";

const button = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Disconnect" });

describe("Disconnect", () => {
  it("says what happens to the file, then forgets it without touching Google", async () => {
    const snapshot = { source: null };
    const rpc = vi.fn(async () => snapshot);
    const signOut = vi.fn();
    const onDisconnected = vi.fn();
    renderSection(DisconnectSection as never, { rpc, signOut, onDisconnected });
    expect(
      screen.getByText(
        `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
      ).id,
    ).toBe(button().getAttribute("aria-describedby"));
    await fireEvent.click(button());
    await untilTrue(() => onDisconnected.mock.calls.length === 1);
    expect(rpc.mock.calls).toEqual([["tracker.disconnect", undefined]]);
    expect(onDisconnected).toHaveBeenCalledWith(snapshot);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("a failure is shown and can be tried again", async () => {
    const rpc = vi.fn(() => Promise.reject(new TrackerError("Unknown", "x")));
    renderSection(DisconnectSection as never, { rpc });
    await fireEvent.click(button());
    await untilTrue(() => screen.getByRole("alert").textContent !== "");
    expect(button().disabled).toBe(false);
  });
});
