import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BackendType } from "@/backends/types";
import { watchFile } from "./watch";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(
  rpc = vi.fn<(m: string) => Promise<unknown>>(async () => undefined),
) {
  const doc = new EventTarget() as EventTarget & {
    visibilityState: DocumentVisibilityState;
  };
  doc.visibilityState = "visible";
  const at: { backend: BackendType | null } = { backend: "excel" };
  const stop = watchFile({
    rpc: rpc as never,
    backend: () => at.backend,
    doc: doc as never,
  });
  const show = (state: DocumentVisibilityState) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };
  const calls = (m: string) => rpc.mock.calls.filter((c) => c[0] === m).length;
  return { rpc, at, stop, show, calls };
}

it("asks the worker once a second, for an Excel tracker only", async () => {
  const { at, calls } = setup();
  await vi.advanceTimersByTimeAsync(3000);
  expect(calls("tracker.poll")).toBe(3);
  at.backend = "google-sheets";
  await vi.advanceTimersByTimeAsync(3000);
  at.backend = null;
  await vi.advanceTimersByTimeAsync(3000);
  expect(calls("tracker.poll")).toBe(3);
});

it("never has two questions open, and goes on after a failure", async () => {
  let release = () => {};
  const rpc = vi
    .fn()
    .mockImplementationOnce(
      () => new Promise((_, no) => (release = () => no(new Error("asleep")))),
    )
    .mockResolvedValue(undefined);
  const { calls } = setup(rpc);
  await vi.advanceTimersByTimeAsync(5000);
  expect(calls("tracker.poll")).toBe(1);
  release();
  await vi.advanceTimersByTimeAsync(1000);
  expect(calls("tracker.poll")).toBe(2);
});

it("reads the file when the page becomes visible, not when it hides", async () => {
  const rpc = vi.fn(async () => {
    throw new Error("x");
  });
  const { at, show, calls } = setup(rpc as never);
  show("hidden");
  expect(calls("tracker.load")).toBe(0);
  show("visible");
  expect(calls("tracker.load")).toBe(1);
  at.backend = "google-sheets";
  show("visible");
  expect(calls("tracker.load")).toBe(1);
  await vi.advanceTimersByTimeAsync(0);
});

it("does nothing once stopped", async () => {
  const { rpc, stop, show } = setup();
  stop();
  show("visible");
  await vi.advanceTimersByTimeAsync(5000);
  expect(rpc).not.toHaveBeenCalled();
});
