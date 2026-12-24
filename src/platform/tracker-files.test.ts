import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeDisk } from "@@/test/fakes/excel/file-handle";
import { memoryHandles } from "@@/test/helpers/excel-service";
import type { HandleStore, StoredHandle } from "./file-handles";
import { createTrackerFiles } from "./tracker-files";

function setup(dialogs: Record<string, unknown> = {}) {
  vi.stubGlobal("window", dialogs);
  const disk = new FakeDisk(new Uint8Array(), "Jobs.xlsx");
  const handle = disk.handle as unknown as StoredHandle;
  const handles =
    memoryHandles<StoredHandle>() as unknown as HandleStore<StoredHandle> & {
      ids(): string[];
    };
  return { disk, handle, handles, files: createTrackerFiles(handles) };
}
const closed = () => Promise.reject(new DOMException("", "AbortError"));

describe("choosing a file", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("is supported only where the browser has both dialogs, asked each time", () => {
    const dialogs: Record<string, unknown> = {};
    const { files } = setup(dialogs);
    expect(files.supported()).toBe(false);
    dialogs.showOpenFilePicker = () => {};
    expect(files.supported()).toBe(false);
    dialogs.showSaveFilePicker = () => {};
    expect(files.supported()).toBe(true);
  });

  it("saves under the proposed name and stores the handle under a new id", async () => {
    const dialogs: Record<string, unknown> = {};
    const { files, handle, handles } = setup(dialogs);
    const save = vi.fn(async () => handle);
    dialogs.showSaveFilePicker = save; // after the files object was made
    const chosen = await files.chooseNew("Job tracker 2026-12");
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: "Job tracker 2026-12.xlsx" }),
    );
    expect(chosen).toEqual({
      fileId: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      name: "Jobs.xlsx",
    });
    expect(await handles.get(chosen?.fileId ?? "")).toBe(handle);
  });

  it("opens one .xlsx file", async () => {
    const dialogs: Record<string, unknown> = {};
    const { files, handle } = setup(dialogs);
    const open = vi.fn(async () => [handle]);
    dialogs.showOpenFilePicker = open;
    expect(await files.chooseExisting()).toMatchObject({ name: "Jobs.xlsx" });
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        multiple: false,
        excludeAcceptAllOption: true,
        types: [
          expect.objectContaining({
            accept: {
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
                [".xlsx"],
            },
          }),
        ],
      }),
    );
  });

  it("a closed dialog is null and stores nothing; any other failure is thrown", async () => {
    const { files, handles } = setup({
      showSaveFilePicker: closed,
      showOpenFilePicker: closed,
    });
    expect(await files.chooseNew("x")).toBeNull();
    expect(await files.chooseExisting()).toBeNull();
    expect(handles.ids()).toEqual([]);
    const refused = setup({
      showOpenFilePicker: () => Promise.reject(new TypeError("no")),
      showSaveFilePicker: async () => [],
    });
    await expect(refused.files.chooseExisting()).rejects.toThrow("no");
    expect(await refused.files.chooseNew("x")).toBeNull();
    const none = setup();
    await expect(none.files.chooseNew("x")).rejects.toThrow();
    await expect(none.files.chooseExisting()).rejects.toThrow();
  });
});

describe("asking for access", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("asks nothing when access is there, and nothing about a file of another computer", async () => {
    const { files, disk, handle, handles } = setup();
    await handles.put("f1", handle);
    expect(await files.requestAccess("f1")).toBe(true);
    expect(disk.asked).toBe(0);
    expect(await files.requestAccess("other")).toBe(false);
  });

  it.each([
    ["granted", true],
    ["denied", false],
  ] as const)("returns the user's answer: %s", async (answer, there) => {
    const { files, disk, handle, handles } = setup();
    await handles.put("f1", handle);
    Object.assign(disk, { permission: "prompt", answer });
    expect(await files.requestAccess("f1")).toBe(there);
    expect(disk.asked).toBe(1);
  });

  it("tells only when Chrome shows a question of its own", async () => {
    vi.useFakeTimers();
    const { files, disk, handle, handles } = setup();
    await handles.put("f1", handle);
    const onAsk = vi.fn();
    disk.permission = "prompt";
    await files.requestAccess("f1", onAsk);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onAsk).not.toHaveBeenCalled(); // answered at once: no question was shown

    let answer!: (a: "granted") => void;
    disk.permission = "prompt";
    disk.handle.requestPermission = () =>
      new Promise((r) => {
        answer = r;
      });
    const asking = files.requestAccess("f1", onAsk);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onAsk).toHaveBeenCalledTimes(1);
    answer("granted");
    expect(await asking).toBe(true);
  });

  it("a question Chrome refuses to show counts as no access", async () => {
    const { files, disk, handle, handles } = setup();
    await handles.put("f1", handle);
    disk.permission = "prompt";
    disk.handle.requestPermission = () =>
      Promise.reject(new DOMException("", "SecurityError"));
    expect(await files.requestAccess("f1")).toBe(false);
  });
});
