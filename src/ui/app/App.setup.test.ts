// @vitest-environment happy-dom
// Leaving set-up that was opened by its address, such as "Set up again" in the popup.
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { snap } from "@@/test/helpers/board";
import { fakeServices } from "@@/test/helpers/services";
import App from "./App.svelte";

afterEach(() => {
  cleanup();
  location.hash = "";
});

function mount(over: Partial<TrackerSnapshot>) {
  const s = snap([], over);
  const onOnboardingFinished = vi.fn();
  const services = fakeServices({
    rpc: vi.fn(async () => s) as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
  });
  render(App, {
    services,
    forceOnboarding: true,
    onOnboardingFinished,
  } as never);
  return onOnboardingFinished;
}
const chooser = () =>
  screen.findByRole("heading", { name: "Where should your tracker live?" });

describe("App set-up", () => {
  it("can be left while a tracker is connected", async () => {
    const left = mount({});
    await chooser();
    await fireEvent.click(
      await screen.findByRole("button", { name: "Cancel" }),
    );
    await screen.findByRole("heading", { name: "Tracker" });
    expect(left).toHaveBeenCalledTimes(1);
  });

  it("has no Cancel without a tracker", async () => {
    mount({
      backend: null,
      source: null,
      error: { code: "NotConfigured", message: "" },
    } as never);
    await chooser();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});
