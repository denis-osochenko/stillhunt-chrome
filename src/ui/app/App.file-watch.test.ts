// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import App from "./App.svelte";

afterEach(cleanup);

/** The page's rpc calls, with the snapshot served for every call. */
function page(snap: TrackerSnapshot) {
  const rpc = vi.fn(async (method: string) =>
    method === "tracker.check" ? undefined : snap,
  );
  render(App, {
    services: fakeServices({
      rpc: rpc as never,
      snapshots: { read: async () => snap, subscribe: () => () => {} },
    }),
    forceOnboarding: false,
  } as never);
  return rpc;
}

const checks = (rpc: ReturnType<typeof page>) =>
  rpc.mock.calls.filter(([method]) => method === "tracker.check").length;

describe("Options shell checks an Excel file", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("calls tracker.check every second while the Excel tracker is shown", async () => {
    const rpc = page({ ...settingsSnap(), backend: "excel-file" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(checks(rpc)).toBe(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(checks(rpc)).toBe(3);
  });

  it("does not call tracker.check for a Google Sheet", async () => {
    const rpc = page(settingsSnap());
    await vi.advanceTimersByTimeAsync(3_000);
    expect(checks(rpc)).toBe(0);
  });

  it("stops checking when the page unmounts", async () => {
    const rpc = page({ ...settingsSnap(), backend: "excel-file" });
    await vi.advanceTimersByTimeAsync(1_000);
    cleanup();
    const before = checks(rpc);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(checks(rpc)).toBe(before);
  });
});
