// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { deleteHandle, loadHandle, saveHandle } from "@/platform/file-handles";
import { browserExcelFiles } from "./excel-files";

vi.mock("@/platform/file-handles", () => ({
  saveHandle: vi.fn(async () => {}),
  loadHandle: vi.fn(async () => null),
  deleteHandle: vi.fn(async () => {}),
}));

type Picker = Record<string, unknown>;
const win = () => window as unknown as Picker;

/** A fake handle with the standard methods the adapter uses. */
function handle(over: Partial<Record<string, unknown>> = {}) {
  return {
    name: "Job tracker 2026-12.xlsx",
    requestPermission: vi.fn(async () => "granted"),
    queryPermission: vi.fn(async () => "granted"),
    ...over,
  } as unknown as FileSystemFileHandle;
}

/** A picker that dismisses the dialog the way Chrome does. */
const closed = () =>
  Object.assign(new Error("The user aborted a request."), {
    name: "AbortError",
  });

beforeEach(() => {
  delete win().showSaveFilePicker;
  delete win().showOpenFilePicker;
  vi.mocked(saveHandle).mockClear();
  vi.mocked(loadHandle).mockReset().mockResolvedValue(null);
});

describe("supported", () => {
  it("is false when the browser has no file pickers", () => {
    expect(browserExcelFiles().supported()).toBe(false);
  });

  it("is false when only one of the two pickers exists", () => {
    win().showSaveFilePicker = vi.fn();
    expect(browserExcelFiles().supported()).toBe(false);
  });

  it("is true when both pickers exist", () => {
    win().showSaveFilePicker = vi.fn();
    win().showOpenFilePicker = vi.fn();
    expect(browserExcelFiles().supported()).toBe(true);
  });

  it("reads the window at each call, so a replaced picker is seen", () => {
    const files = browserExcelFiles();
    expect(files.supported()).toBe(false);
    win().showSaveFilePicker = vi.fn();
    win().showOpenFilePicker = vi.fn();
    expect(files.supported()).toBe(true);
  });
});

describe("pickNew", () => {
  it("opens the save dialog with the suggested name and the .xlsx type", async () => {
    const h = handle();
    type SaveOpts = {
      suggestedName: string;
      types: { accept: Record<string, string[]> }[];
    };
    const calls: SaveOpts[] = [];
    win().showSaveFilePicker = vi.fn(async (o: SaveOpts) => {
      calls.push(o);
      return h;
    });
    const got = await browserExcelFiles().pickNew("Job tracker 2026-12.xlsx");
    expect(got).toBe(h);
    const opts = calls[0];
    expect(opts?.suggestedName).toBe("Job tracker 2026-12.xlsx");
    expect(opts).toEqual(expect.objectContaining({ mode: "readwrite" }));
    expect(Object.values(opts?.types[0]?.accept ?? {}).flat()).toEqual([
      ".xlsx",
    ]);
  });

  it("returns null when the dialog is closed (excel PRD §4.3)", async () => {
    win().showSaveFilePicker = vi.fn(async () => {
      throw closed();
    });
    expect(await browserExcelFiles().pickNew("a.xlsx")).toBeNull();
  });

  it("rethrows any other failure", async () => {
    win().showSaveFilePicker = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(browserExcelFiles().pickNew("a.xlsx")).rejects.toThrow("boom");
  });

  it("throws when the browser has no save picker", async () => {
    await expect(browserExcelFiles().pickNew("a.xlsx")).rejects.toThrow(
      "cannot pick files",
    );
  });
});

describe("pickExisting", () => {
  it("opens the open dialog for one .xlsx and returns its handle", async () => {
    const h = handle();
    const open = vi.fn(async () => [h]);
    win().showOpenFilePicker = open;
    expect(await browserExcelFiles().pickExisting()).toBe(h);
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({ multiple: false, mode: "readwrite" }),
    );
  });

  it("returns null when the dialog is closed (excel PRD §4.4)", async () => {
    win().showOpenFilePicker = vi.fn(async () => {
      throw closed();
    });
    expect(await browserExcelFiles().pickExisting()).toBeNull();
  });

  it("returns null when the dialog gives no handle", async () => {
    win().showOpenFilePicker = vi.fn(async () => []);
    expect(await browserExcelFiles().pickExisting()).toBeNull();
  });

  it("rethrows any other failure", async () => {
    win().showOpenFilePicker = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(browserExcelFiles().pickExisting()).rejects.toThrow("boom");
  });

  it("throws when the browser has no open picker", async () => {
    await expect(browserExcelFiles().pickExisting()).rejects.toThrow(
      "cannot pick files",
    );
  });
});

describe("store", () => {
  it("saves the handle under the given tracker id, the same id on every computer (excel PRD §7.3)", async () => {
    const h = handle();
    await browserExcelFiles().store("file-tid", h);
    expect(saveHandle).toHaveBeenCalledWith("file-tid", h);
  });
});

describe("forget", () => {
  it("removes the handle stored under the id", async () => {
    await browserExcelFiles().forget("temp-id");
    expect(deleteHandle).toHaveBeenCalledWith("temp-id");
  });
});

describe("hasHandle", () => {
  it("is true when a handle is stored under the id", async () => {
    vi.mocked(loadHandle).mockResolvedValueOnce(handle());
    expect(await browserExcelFiles().hasHandle("f1")).toBe(true);
    expect(loadHandle).toHaveBeenCalledWith("f1");
  });

  it("is false when nothing is stored under the id", async () => {
    expect(await browserExcelFiles().hasHandle("f1")).toBe(false);
  });
});

describe("allowAccess", () => {
  it("asks for read-write access to the stored handle", async () => {
    const h = handle();
    vi.mocked(loadHandle).mockResolvedValueOnce(h);
    await browserExcelFiles().allowAccess("f1");
    expect(h.requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
  });

  it("throws when no file is stored under the id", async () => {
    await expect(browserExcelFiles().allowAccess("f1")).rejects.toThrow(
      "No file is stored",
    );
  });

  it("throws FileAccess when Chrome refuses the permission", async () => {
    vi.mocked(loadHandle).mockResolvedValueOnce(
      handle({ requestPermission: vi.fn(async () => "denied") }),
    );
    const err = await browserExcelFiles()
      .allowAccess("f1")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect((err as TrackerError).code).toBe("FileAccess");
  });
});
