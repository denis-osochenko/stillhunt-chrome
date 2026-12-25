// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFileServices } from "@@/test/helpers/services";
import { createFileAccess, type FileAccess } from "./file-access.svelte";

const snap = (over: Partial<TrackerSnapshot> = {}) =>
  ({
    backend: "excel",
    source: { id: "f1", name: "Jobs.xlsx" },
    fileStamp: "A",
    loadedAt: 1,
    ...over,
  }) as TrackerSnapshot;

describe("createFileAccess", () => {
  let access: FileAccess;
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    access.stop();
    vi.useRealTimers();
  });

  function setup(shown: TrackerSnapshot | null = snap()) {
    const state = { snapshot: shown, stamp: "A" };
    const files = fakeFileServices({ stamp: vi.fn(async () => state.stamp) });
    const refresh = vi.fn(async () => {});
    access = createFileAccess({
      files,
      snapshot: () => state.snapshot,
      refresh,
    });
    access.start();
    return { state, files, refresh };
  }
  const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

  it("reads again once when the file changed, within 2 s", async () => {
    const { state, refresh } = setup();
    await seconds(3);
    expect(refresh).not.toHaveBeenCalled();
    state.stamp = "B";
    await seconds(1.5);
    expect(refresh).toHaveBeenCalledTimes(1);
    await seconds(5);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a state that stays, such as withdrawn access, is read once", async () => {
    const { state, refresh } = setup();
    state.stamp = "!prompt";
    await seconds(4);
    expect(refresh).toHaveBeenCalledTimes(1);
    state.snapshot = snap({
      error: { code: "AccessNeeded", message: "" },
    });
    state.stamp = "A"; // access is back, the file is the same
    await seconds(2);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("looks again when the worker did not answer", async () => {
    const { state, refresh } = setup();
    refresh.mockRejectedValueOnce(new Error("no worker"));
    state.stamp = "B";
    await seconds(2.5);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("reads when the page becomes visible, and nothing after stop", async () => {
    const { state, refresh } = setup();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(1);
    access.stop();
    state.stamp = "B";
    document.dispatchEvent(new Event("visibilitychange"));
    await seconds(3);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does nothing for Google Sheets", async () => {
    const { files, refresh } = setup(snap({ backend: "google-sheets" }));
    document.dispatchEvent(new Event("visibilitychange"));
    await seconds(3);
    expect(files.stamp).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(await access.ensure()).toBe(true);
    expect(files.requestAccess).not.toHaveBeenCalled();
  });

  it("Allow asks, then reads; refused reads nothing", async () => {
    const { files, refresh } = setup();
    vi.mocked(files.requestAccess).mockResolvedValueOnce(false);
    await access.allow();
    expect(refresh).not.toHaveBeenCalled();
    await access.allow();
    expect(files.requestAccess).toHaveBeenCalledWith("f1");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says that Chrome is asking only when the answer takes a moment", async () => {
    const { files } = setup(
      snap({ error: { code: "AccessNeeded", message: "" } }),
    );
    let answer: (v: boolean) => void = () => {};
    vi.mocked(files.requestAccess).mockReturnValueOnce(
      new Promise((r) => (answer = r)),
    );
    const asking = access.ensure();
    expect(access.notice?.text).not.toContain("every visit");
    await vi.advanceTimersByTimeAsync(400);
    expect(access.asked).toBe(true);
    expect(access.notice?.text).toContain("every visit");
    answer(true);
    expect(await asking).toBe(true);
    expect(access.asked).toBe(false);
  });

  it("keeps the reason of a failed save when the file is as last read", async () => {
    const { state, refresh } = setup();
    await seconds(1.5);
    state.stamp = "B"; // written by this page, not yet looked at
    state.snapshot = snap({
      fileStamp: "B",
      error: { code: "FileProblem", message: "Nothing was changed." },
    });
    await seconds(4);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a refusal is forgotten once access came back another way", async () => {
    const lost = snap({ error: { code: "AccessNeeded", message: "" } });
    const { state, files } = setup(lost);
    vi.mocked(files.requestAccess).mockResolvedValueOnce(false);
    await access.allow();
    state.snapshot = snap();
    await seconds(1.5);
    state.snapshot = lost;
    expect(access.notice?.text).not.toContain("didn't give access");
  });

  it("a refused Allow is said in the notice, until the next try", async () => {
    const { files } = setup(
      snap({ error: { code: "AccessNeeded", message: "" } }),
    );
    vi.mocked(files.requestAccess).mockResolvedValueOnce(false);
    expect(access.notice?.text).not.toContain("didn't give access");
    await access.allow();
    expect(access.notice?.text).toContain("Chrome didn't give access.");
    await access.allow();
    expect(access.notice?.text).not.toContain("didn't give access");
  });
});
