// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canPickFiles,
  hasFileAccess,
  pickExistingFile,
  pickNewFile,
  requestFileAccess,
} from "./file-pickers";

const file = { name: "Jobs.xlsx" };
const stubPickers = (save = vi.fn(), open = vi.fn()) => {
  vi.stubGlobal("showSaveFilePicker", save);
  vi.stubGlobal("showOpenFilePicker", open);
  return { save, open };
};
const closed = () => Promise.reject(new DOMException("no", "AbortError"));

describe("file pickers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("are missing in a browser that does not open files", async () => {
    vi.stubGlobal("showSaveFilePicker", undefined);
    vi.stubGlobal("showOpenFilePicker", undefined);
    expect(canPickFiles()).toBe(false);
    expect(await pickNewFile("a.xlsx")).toBeNull();
    expect(await pickExistingFile()).toBeNull();
  });

  it("propose the name and show .xlsx files only", async () => {
    const { save, open } = stubPickers();
    save.mockResolvedValue(file);
    open.mockResolvedValue([file]);
    expect(canPickFiles()).toBe(true);
    expect(await pickNewFile("Job tracker.xlsx")).toBe(file);
    expect(await pickExistingFile()).toBe(file);
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      suggestedName: "Job tracker.xlsx",
      excludeAcceptAllOption: true,
    });
    expect(JSON.stringify(open.mock.calls[0]?.[0])).toContain('[".xlsx"]');
  });

  it("give null for a closed dialog and pass other failures on", async () => {
    const { save, open } = stubPickers();
    save.mockImplementation(closed);
    open.mockImplementation(closed);
    expect(await pickNewFile("a")).toBeNull();
    expect(await pickExistingFile()).toBeNull();
    save.mockRejectedValue(new DOMException("no", "SecurityError"));
    await expect(pickNewFile("a")).rejects.toThrow();
  });
});

describe("file access", () => {
  afterEach(() => vi.restoreAllMocks());

  it("asks only when it is not there", async () => {
    const requestPermission = vi.fn(async () => "granted");
    const handle = {
      queryPermission: vi.fn(async () => "granted"),
      requestPermission,
    };
    expect(await requestFileAccess(handle)).toBe(true);
    expect(requestPermission).not.toHaveBeenCalled();
    handle.queryPermission.mockResolvedValue("prompt");
    expect(await hasFileAccess(handle)).toBe(false);
    expect(await requestFileAccess(handle)).toBe(true);
    expect(requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
  });

  it("is false when refused, also by an error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const handle = {
      queryPermission: async () => "prompt",
      requestPermission: vi.fn(async () => "denied"),
    };
    expect(await requestFileAccess(handle)).toBe(false);
    handle.requestPermission.mockRejectedValue(new Error("no gesture"));
    expect(await requestFileAccess(handle)).toBe(false);
  });
});
