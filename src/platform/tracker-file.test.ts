import { describe, expect, it, vi } from "vitest";
import type { FileHandle, FileHandleStore } from "./file-handles";
import { createTrackerFiles, type PickerWindow } from "./tracker-file";

function fakeHandle(
  name: string,
  over: Record<string, unknown> = {},
): FileHandle {
  return {
    name,
    queryPermission: vi.fn(async () => "prompt"),
    requestPermission: vi.fn(async () => "granted"),
    getFile: vi.fn(async () => ({ lastModified: 5, size: 7 })),
    isSameEntry: vi.fn(async (o: unknown) => (o as FileHandle).name === name),
    ...over,
  } as unknown as FileHandle;
}

function setup(win: PickerWindow = {}, stored: [string, FileHandle][] = []) {
  const data = new Map(stored);
  const store: FileHandleStore = {
    get: async (id) => data.get(id) ?? null,
    put: async (id, h) => void data.set(id, h),
    move: async () => {},
    keepOnly: async () => {},
  };
  return { data, files: createTrackerFiles(store, () => win) };
}

const closed = () =>
  Promise.reject(new DOMException("The user aborted a request.", "AbortError"));

describe("createTrackerFiles", () => {
  it("is supported only where both dialogs exist, looked up at the call", () => {
    const win: PickerWindow = {};
    const { files } = setup(win);
    expect(files.supported()).toBe(false);
    win.showSaveFilePicker = vi.fn();
    expect(files.supported()).toBe(false);
    win.showOpenFilePicker = vi.fn();
    expect(files.supported()).toBe(true);
  });

  it("pickNew proposes the name and stores the handle under a new ID", async () => {
    const h = fakeHandle("Mine.xlsx");
    const showSaveFilePicker = vi.fn(async () => h);
    const { files, data } = setup({ showSaveFilePicker });
    const picked = await files.pickNew("Job tracker 2026-12.xlsx");
    expect(showSaveFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: "Job tracker 2026-12.xlsx" }),
    );
    expect(picked?.name).toBe("Mine.xlsx");
    expect(data.get(picked?.fileId ?? "")).toBe(h);
  });

  it("a closed dialog gives null and stores nothing; another error is thrown", async () => {
    const { files, data } = setup({
      showSaveFilePicker: closed,
      showOpenFilePicker: closed,
    });
    expect(await files.pickNew("x.xlsx")).toBeNull();
    expect(await files.pickExisting()).toBeNull();
    expect(data.size).toBe(0);
    const broken = setup({
      showOpenFilePicker: () =>
        Promise.reject(new DOMException("no", "SecurityError")),
    });
    await expect(broken.files.pickExisting()).rejects.toThrow("no");
  });

  it("keeps the current ID for the same file, not for another one of the same name", async () => {
    const same = fakeHandle("A.xlsx");
    const s = setup({ showOpenFilePicker: async () => [same] }, [
      ["cur", fakeHandle("A.xlsx")],
    ]);
    expect(
      (await s.files.pickExisting({ id: "cur", name: "A.xlsx" }))?.keepId,
    ).toBe("cur");

    const other = setup({ showOpenFilePicker: async () => [same] }, [
      ["cur", fakeHandle("A.xlsx", { isSameEntry: async () => false })],
    ]);
    expect(
      await other.files.pickExisting({ id: "cur", name: "A.xlsx" }),
    ).not.toHaveProperty("keepId");
  });

  it("keeps the ID of a tracker opened on another computer when the name matches", async () => {
    const s = setup({ showOpenFilePicker: async () => [fakeHandle("A.xlsx")] });
    expect(
      (await s.files.pickExisting({ id: "far", name: "A.xlsx" }))?.keepId,
    ).toBe("far");
    expect(
      await s.files.pickExisting({ id: "far", name: "B.xlsx" }),
    ).not.toHaveProperty("keepId");
  });

  it("access reports the permission without asking", async () => {
    const h = fakeHandle("A.xlsx");
    const { files } = setup({}, [["1", h]]);
    expect(await files.access("1")).toBe("blocked");
    expect(await files.access("2")).toBe("none");
    vi.mocked(h.queryPermission).mockResolvedValue("granted");
    expect(await files.access("1")).toBe("granted");
    expect(h.requestPermission).not.toHaveBeenCalled();
  });

  it("request asks once for read and write, only when access is missing", async () => {
    const h = fakeHandle("A.xlsx");
    const { files } = setup({}, [["1", h]]);
    expect(await files.request("1")).toBe(true);
    expect(h.requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    vi.mocked(h.queryPermission).mockResolvedValue("granted");
    expect(await files.request("1")).toBe(true);
    expect(h.requestPermission).toHaveBeenCalledTimes(1);
  });

  it("request is false when refused, without activation or without a reference", async () => {
    const refused = fakeHandle("A.xlsx", {
      requestPermission: async () => "denied",
    });
    const expired = fakeHandle("B.xlsx", { requestPermission: closed });
    const { files } = setup({}, [
      ["1", refused],
      ["2", expired],
    ]);
    expect(await files.request("1")).toBe(false);
    expect(await files.request("2")).toBe(false);
    expect(await files.request("3")).toBe(false);
  });

  it("stamp tells the file's state, a failure and a missing reference apart", async () => {
    const gone = fakeHandle("B.xlsx", {
      getFile: () => Promise.reject(new DOMException("", "NotFoundError")),
    });
    const { files } = setup({}, [
      ["1", fakeHandle("A.xlsx")],
      ["2", gone],
    ]);
    expect(await files.stamp("1")).toBe("5:7");
    expect(await files.stamp("2")).toBe("!NotFoundError");
    expect(await files.stamp("3")).toBeNull();
  });
});
