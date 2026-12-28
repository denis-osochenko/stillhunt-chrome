import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFileAccess } from "./access.svelte";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

it("asks for the file inside the click", () => {
  const ask = vi.fn(async () => true);
  void createFileAccess({ ask }).ask("f1");
  expect(ask).toHaveBeenCalledWith("f1");
});

it("is asking only once Chrome takes its time", async () => {
  const answer = later<boolean>();
  const access = createFileAccess({ ask: () => answer.promise });
  const asked = access.ask("f1");
  await vi.advanceTimersByTimeAsync(299);
  expect(access.asking).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(access.asking).toBe(true);
  answer.resolve(true);
  expect(await asked).toBe(true);
  expect(access.asking).toBe(false);
});

it("a quick answer never shows as asking", async () => {
  const access = createFileAccess({ ask: async () => false });
  expect(await access.ask("f1")).toBe(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(access.asking).toBe(false);
});

it("a failure is a no, and a second click waits for the same answer", async () => {
  const ask = vi.fn().mockRejectedValueOnce(new Error("x"));
  const access = createFileAccess({ ask });
  expect(await Promise.all([access.ask("f1"), access.ask("f1")])).toEqual([
    false,
    false,
  ]);
  expect(ask).toHaveBeenCalledTimes(1);
  ask.mockResolvedValueOnce(true);
  expect(await access.ask("f1")).toBe(true);
});
