import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeIndexedDb } from "@@/test/helpers/fake-idb";
import { must } from "@@/test/helpers/must";
import { getFile } from "./file-handles";
import { browserFiles } from "./file-picker";

const handle = (query: string, request: string | Error = "granted") => ({
  name: "Jobs.xlsx",
  queryPermission: vi.fn(async () => query),
  requestPermission: vi.fn(async () => {
    if (request instanceof Error) throw request;
    return request;
  }),
});
const chosen = async (h: ReturnType<typeof handle>) => {
  vi.stubGlobal("showOpenFilePicker", async () => [h]);
  return must(await browserFiles.open()).fileId;
};

describe("browserFiles", () => {
  beforeEach(() => vi.stubGlobal("indexedDB", fakeIndexedDb()));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("works only where both dialogs exist, looked up each time", () => {
    expect(browserFiles.supported()).toBe(false);
    vi.stubGlobal("showOpenFilePicker", vi.fn());
    expect(browserFiles.supported()).toBe(false);
    vi.stubGlobal("showSaveFilePicker", vi.fn());
    expect(browserFiles.supported()).toBe(true);
  });

  it("saves under the proposed name with one extension and keeps the file", async () => {
    const save = vi.fn<(o: object) => Promise<unknown>>(async () =>
      handle("granted"),
    );
    vi.stubGlobal("showSaveFilePicker", save);
    const file = must(await browserFiles.save(" Job tracker "));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: "Job tracker.xlsx" }),
    );
    expect(file.name).toBe("Jobs.xlsx");
    expect((await getFile(file.fileId))?.name).toBe("Jobs.xlsx");
    await browserFiles.save("Mine.XLSX");
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ suggestedName: "Mine.xlsx" }),
    );
  });

  it("offers only .xlsx files to open", async () => {
    const open = vi.fn<(o: object) => Promise<unknown>>(async () => [
      handle("granted"),
    ]);
    vi.stubGlobal("showOpenFilePicker", open);
    expect(must(await browserFiles.open()).name).toBe("Jobs.xlsx");
    const o = must(open.mock.calls[0])[0] as {
      types: { accept: Record<string, string[]> }[];
      excludeAcceptAllOption: boolean;
    };
    expect(o.excludeAcceptAllOption).toBe(true);
    expect(Object.values(must(o.types[0]).accept)).toEqual([[".xlsx"]]);
  });

  it("a closed dialog is no choice; any other failure is passed on", async () => {
    const fail = (name: string) => async () => {
      throw new DOMException("x", name);
    };
    vi.stubGlobal("showOpenFilePicker", fail("AbortError"));
    vi.stubGlobal("showSaveFilePicker", fail("AbortError"));
    expect(await browserFiles.open()).toBeNull();
    expect(await browserFiles.save("a")).toBeNull();
    vi.stubGlobal("showOpenFilePicker", fail("SecurityError"));
    await expect(browserFiles.open()).rejects.toThrow();
  });

  it("asks Chrome only when access is missing", async () => {
    const has = handle("granted");
    expect(await browserFiles.ask(await chosen(has))).toBe(true);
    expect(has.requestPermission).not.toHaveBeenCalled();
    const lacks = handle("prompt");
    expect(await browserFiles.ask(await chosen(lacks))).toBe(true);
    expect(lacks.requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
  });

  it("a refusal and a question Chrome won't ask are both no", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      await browserFiles.ask(await chosen(handle("prompt", "denied"))),
    ).toBe(false);
    const late = handle("prompt", new DOMException("x", "SecurityError"));
    expect(await browserFiles.ask(await chosen(late))).toBe(false);
  });

  it("has nothing to ask for a file this computer does not know", async () => {
    expect(await browserFiles.ask("unknown")).toBe(true);
  });
});
