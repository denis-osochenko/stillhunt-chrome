// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { fakeFileServices } from "@@/test/helpers/file-services";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { createFileGrant, watchFile } from "./file-access";

const snap = (
  backend: "excel" | "google-sheets" = "excel",
  id = "f1",
): TrackerSnapshot =>
  ({ backend, source: { id, name: "a.xlsx" } }) as TrackerSnapshot;

describe("createFileGrant", () => {
  async function setup() {
    const files = fakeFileServices();
    const handle = new FakeFileHandle("a.xlsx");
    handle.permission = "prompt";
    await files.handles.put("f1", handle.asHandle());
    return { files, handle, grant: createFileGrant(files) };
  }

  it("asks for the preloaded handle without awaiting first", async () => {
    const { files, grant } = await setup();
    await grant.preload(snap());
    const asked = grant.allow();
    expect(files.ask).toHaveBeenCalledTimes(1);
    expect(await asked).toBe(true);
  });

  it("loads the handle once per tracker", async () => {
    const { files, grant } = await setup();
    const get = vi.spyOn(files.handles, "get");
    await grant.preload(snap());
    await grant.preload(snap());
    expect(get).toHaveBeenCalledTimes(1);
    await grant.preload(snap("excel", "other"));
    expect(get).toHaveBeenCalledTimes(2);
    expect(await grant.allow()).toBe(false);
  });

  it.each([
    ["before anything is loaded", null],
    ["for a Google Sheet", snap("google-sheets")],
  ])("asks nothing %s", async (_, s) => {
    const { files, grant } = await setup();
    await grant.preload(s);
    expect(await grant.allow()).toBe(false);
    expect(files.ask).not.toHaveBeenCalled();
  });

  it("treats an unreadable store as no handle", async () => {
    const { files, grant } = await setup();
    vi.spyOn(files.handles, "get").mockRejectedValue(new Error("no database"));
    await grant.preload(snap());
    expect(await grant.allow()).toBe(false);
  });
});

describe("watchFile", () => {
  let visibility: DocumentVisibilityState = "visible";
  const show = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility,
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const methods = (rpc: ReturnType<typeof vi.fn>) =>
    rpc.mock.calls.map(([m]) => m);

  it("checks every second, hidden or not, one at a time", async () => {
    let finish = () => {};
    const rpc = vi.fn(
      () => new Promise<void>((resolve) => (finish = () => resolve())),
    );
    const stop = watchFile(rpc as never, () => snap());
    show("hidden");
    await vi.advanceTimersByTimeAsync(3000);
    expect(methods(rpc)).toEqual(["tracker.check"]);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(methods(rpc)).toEqual(["tracker.check", "tracker.check"]);
    stop();
    finish();
    await vi.advanceTimersByTimeAsync(3000);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("loads again when the page becomes visible", async () => {
    const rpc = vi.fn(async () => {});
    const stop = watchFile(rpc as never, () => snap());
    show("hidden");
    expect(rpc).not.toHaveBeenCalled();
    show("visible");
    expect(methods(rpc)).toEqual(["tracker.load"]);
    stop();
    show("visible");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("leaves a Google Sheets tracker alone and survives failures", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("worker gone");
    });
    let current = snap("google-sheets");
    const stop = watchFile(rpc as never, () => current);
    await vi.advanceTimersByTimeAsync(2000);
    show("visible");
    expect(rpc).not.toHaveBeenCalled();
    current = snap();
    await vi.advanceTimersByTimeAsync(2000);
    expect(rpc).toHaveBeenCalledTimes(2);
    stop();
  });
});
