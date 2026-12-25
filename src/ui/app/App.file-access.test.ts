// @vitest-environment happy-dom
// The shell's one file access: it starts with the page and stops with it (Excel HLD §5).
import { cleanup, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { snap } from "@@/test/helpers/board";
import { fakeFileServices, fakeServices } from "@@/test/helpers/services";
import App from "./App.svelte";

afterEach(() => {
  cleanup();
  location.hash = "";
  vi.useRealTimers();
});

function mount(over: Parameters<typeof snap>[1]) {
  vi.useFakeTimers();
  const s = snap([], over);
  const rpc = vi.fn(async () => s);
  const files = fakeFileServices({ stamp: vi.fn(async () => "B") });
  const view = render(App, {
    services: fakeServices({
      rpc: rpc as never,
      files,
      snapshots: { read: async () => s, subscribe: () => () => {} },
    }),
    forceOnboarding: false,
  } as never);
  const refreshes = () =>
    rpc.mock.calls.filter((c: unknown[]) => c[0] === "tracker.refresh").length;
  return { view, files, refreshes };
}
const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);
const excel = {
  backend: "excel" as const,
  source: { name: "Jobs.xlsx", id: "f1" },
  fileStamp: "A",
};

describe("App file access", () => {
  it("reads again when the file changed, and stops with the page", async () => {
    const m = mount(excel);
    await seconds(3);
    expect(m.files.stamp).toHaveBeenCalledWith("f1");
    expect(m.refreshes()).toBe(1);
    m.view.unmount();
    const asked = vi.mocked(m.files.stamp).mock.calls.length;
    await seconds(3);
    expect(vi.mocked(m.files.stamp).mock.calls.length).toBe(asked);
  });

  it("leaves a Google Sheets tracker alone", async () => {
    const m = mount({});
    await seconds(3);
    expect(m.files.stamp).not.toHaveBeenCalled();
    expect(m.refreshes()).toBe(0);
  });
});
