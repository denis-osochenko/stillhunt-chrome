import { afterEach, describe, expect, it, vi } from "vitest";
import { ASKING_AFTER_MS, createFileAccess } from "./file-access.svelte";

afterEach(() => vi.useRealTimers());

describe("file access", () => {
  it("preloads the handle and asks at once", async () => {
    const files = {
      preload: vi.fn(async () => {}),
      request: vi.fn(async () => true),
    };
    const access = createFileAccess(files, "a");
    expect(files.preload).toHaveBeenCalledWith("a");
    const answer = access.allow();
    expect(files.request).toHaveBeenCalledWith("a");
    await expect(answer).resolves.toBe(true);
    expect(access.asking).toBe(false);
  });

  it("says Chrome is asking once the answer takes long", async () => {
    vi.useFakeTimers();
    let answer: (v: boolean) => void = () => {};
    const access = createFileAccess(
      {
        preload: () => Promise.reject(new Error("no database")),
        request: () => new Promise<boolean>((r) => (answer = r)),
      },
      "a",
    );
    const done = access.allow();
    await vi.advanceTimersByTimeAsync(ASKING_AFTER_MS - 1);
    expect(access.asking).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(access.asking).toBe(true);
    answer(false);
    await expect(done).resolves.toBe(false);
    expect(access.asking).toBe(false);
  });
});
