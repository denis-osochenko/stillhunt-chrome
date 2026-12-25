import { describe, expect, it, vi } from "vitest";
import { memoryHandles } from "@@/test/helpers/file-handle";
import { browserFiles, stampOfFile, type LocalFileHandle } from "./local-file";

const abort = () => Object.assign(new Error("closed"), { name: "AbortError" });

function handle(name = "Jobs.xlsx", over: Partial<LocalFileHandle> = {}) {
  return {
    name,
    getFile: vi.fn(async () => ({ lastModified: 5, size: 10 }) as File),
    createWritable: vi.fn(),
    queryPermission: vi.fn(async () => "granted" as PermissionState),
    requestPermission: vi.fn(async () => "granted" as PermissionState),
    ...over,
  } satisfies LocalFileHandle;
}

describe("browserFiles", () => {
  it("is supported only while both dialogs exist, looked up each time", () => {
    const win: Record<string, unknown> = {};
    const files = browserFiles(memoryHandles(), () => win);
    expect(files.supported()).toBe(false);
    win["showSaveFilePicker"] = vi.fn();
    expect(files.supported()).toBe(false);
    win["showOpenFilePicker"] = vi.fn();
    expect(files.supported()).toBe(true);
  });

  it("pickNew suggests a safe name and stores the handle under a new id", async () => {
    const store = memoryHandles();
    const h = handle();
    const showSaveFilePicker = vi.fn(async () => h);
    const files = browserFiles(store, () => ({ showSaveFilePicker }));
    const picked = await files.pickNew("Jobs 12/2026.xlsx");
    expect(showSaveFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({
        suggestedName: "Jobs 12-2026.xlsx",
      }),
    );
    expect(picked).toEqual({ id: expect.any(String), name: "Jobs.xlsx" });
    expect(store.map.get(picked?.id ?? "")).toBe(h);
  });

  it("a closed dialog is null; any other failure is thrown", async () => {
    const files = browserFiles(memoryHandles(), () => ({
      showSaveFilePicker: async () => Promise.reject(abort()),
      showOpenFilePicker: async () => Promise.reject(new TypeError("no")),
    }));
    expect(await files.pickNew("a.xlsx")).toBeNull();
    await expect(files.pickExisting()).rejects.toThrow("no");
  });

  it("pickExisting gives a new id each time and leaves the known file alone until adopt", async () => {
    const old = handle();
    const picked = handle();
    const store = memoryHandles({ known: old });
    const files = browserFiles(store, () => ({
      showOpenFilePicker: async () => [picked],
    }));
    const one = await files.pickExisting();
    const two = await files.pickExisting();
    expect(one?.id).not.toBe(two?.id);
    expect(store.map.get("known")).toBe(old);
    await files.adopt(one?.id ?? "", "known");
    expect(store.map.get("known")).toBe(picked);
    await files.stamp("known");
    expect(picked.getFile).toHaveBeenCalled();
    expect(old.getFile).not.toHaveBeenCalled();
  });

  it("adopt changes nothing when the picked file is gone", async () => {
    const old = handle();
    const store = memoryHandles({ known: old });
    await browserFiles(store).adopt("gone", "known");
    expect(store.map.get("known")).toBe(old);
  });

  it("requestAccess asks only when access is missing", async () => {
    const granted = handle();
    const asks = handle("b", { queryPermission: async () => "prompt" });
    const denied = handle("c", {
      queryPermission: async () => "prompt",
      requestPermission: async () => "denied",
    });
    const throws = handle("d", {
      queryPermission: async () => "prompt",
      requestPermission: async () => Promise.reject(new Error("no click")),
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const files = browserFiles(
      memoryHandles({ granted, asks, denied, throws }),
    );
    expect(await files.requestAccess("granted")).toBe(true);
    expect(granted.requestPermission).not.toHaveBeenCalled();
    expect(await files.requestAccess("asks")).toBe(true);
    expect(asks.requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(await files.requestAccess("denied")).toBe(false);
    expect(await files.requestAccess("throws")).toBe(false);
    expect(await files.requestAccess("gone")).toBe(false);
    vi.restoreAllMocks();
  });

  it("stamp names the file's version, or why there is none", async () => {
    const files = browserFiles(
      memoryHandles({
        ok: handle(),
        asks: handle("b", { queryPermission: async () => "prompt" }),
        moved: handle("c", {
          getFile: async () =>
            Promise.reject(
              Object.assign(new Error("x"), { name: "NotFoundError" }),
            ),
        }),
      }),
    );
    expect(await files.stamp("ok")).toBe(
      stampOfFile({ lastModified: 5, size: 10 }),
    );
    expect(await files.stamp("asks")).toBe("!prompt");
    expect(await files.stamp("moved")).toBe("!NotFoundError");
    expect(await files.stamp("gone")).toBe("!gone");
  });

  it("prepare loads the handle, so the click reads no storage", async () => {
    const store = memoryHandles({ a: handle() });
    const get = vi.spyOn(store, "get");
    const files = browserFiles(store);
    await files.prepare("a");
    await files.requestAccess("a");
    expect(get).toHaveBeenCalledTimes(1);
  });
});
