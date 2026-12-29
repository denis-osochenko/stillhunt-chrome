import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileServices } from "./file-access";
import {
  getHandle,
  keepOnlyHandle,
  putHandle,
  type FileHandle,
} from "./file-handles";
import * as handles from "./file-handles";

/** A structured clone keeps only the name of these; the calls below get the live object through a spy. */
const plain = (name: string) => ({ name }) as FileHandle;

function live(over: Partial<FileHandle> = {}): FileHandle {
  return {
    name: "Jobs.xlsx",
    getFile: async () => ({ lastModified: 12, size: 34 }) as File,
    createWritable: () => Promise.reject(new Error("unused")),
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
    ...over,
  };
}

beforeEach(() => keepOnlyHandle(null));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the handle store", () => {
  it("keeps handles by id and forgets all but one", async () => {
    await putHandle("a", plain("A.xlsx"));
    await putHandle("b", plain("B.xlsx"));
    expect(await getHandle("a")).toEqual({ name: "A.xlsx" });
    expect(await getHandle("c")).toBeNull();
    await keepOnlyHandle("b");
    expect(await getHandle("a")).toBeNull();
    expect(await getHandle("b")).toEqual({ name: "B.xlsx" });
    await keepOnlyHandle(null);
    expect(await getHandle("b")).toBeNull();
  });
});

describe("pickers", () => {
  it("are supported only when the browser has both, looked up at the call", () => {
    expect(fileServices.supported()).toBe(false);
    vi.stubGlobal("showSaveFilePicker", vi.fn());
    expect(fileServices.supported()).toBe(false);
    vi.stubGlobal("showOpenFilePicker", vi.fn());
    expect(fileServices.supported()).toBe(true);
  });

  it("the save dialog gets the name; the handle is stored before the id is returned", async () => {
    const save = vi.fn(async (o: object) => plain(o ? "Job tracker.xlsx" : ""));
    vi.stubGlobal("showSaveFilePicker", save);
    const picked = await fileServices.pickNew("Job tracker.xlsx");
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      suggestedName: "Job tracker.xlsx",
    });
    expect(picked).toMatchObject({ name: "Job tracker.xlsx" });
    expect(await getHandle(picked?.fileId ?? "")).toEqual({
      name: "Job tracker.xlsx",
    });
  });

  it("a closed dialog is null, any other failure is thrown", async () => {
    const closed = Object.assign(new Error("closed"), { name: "AbortError" });
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockRejectedValue(closed));
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockRejectedValue(closed));
    expect(await fileServices.pickNew("x.xlsx")).toBeNull();
    expect(await fileServices.pickExisting()).toBeNull();
    vi.stubGlobal(
      "showOpenFilePicker",
      vi.fn().mockRejectedValue(new Error("blocked")),
    );
    await expect(fileServices.pickExisting()).rejects.toThrow("blocked");
  });

  it("the open dialog shows .xlsx files only", async () => {
    const open = vi.fn(async (o: object) => [plain(o ? "Old.xlsx" : "")]);
    vi.stubGlobal("showOpenFilePicker", open);
    expect(await fileServices.pickExisting()).toMatchObject({
      name: "Old.xlsx",
    });
    expect(open.mock.calls[0]?.[0]).toMatchObject({
      excludeAcceptAllOption: true,
    });
    expect(JSON.stringify(open.mock.calls[0]?.[0])).toContain(".xlsx");
  });
});

it("keepAs stores the picked file under another id too", async () => {
  await putHandle("picked", plain("Jobs.xlsx"));
  await fileServices.keepAs("picked", "synced");
  expect((await getHandle("synced"))?.name).toBe("Jobs.xlsx");
});

describe("allow and probe", () => {
  const holding = (h: FileHandle | null) =>
    vi.spyOn(handles, "getHandle").mockResolvedValue(h);

  it("allow asks for access to change the file", async () => {
    const requestPermission = vi.fn(async () => "denied" as PermissionState);
    holding(live({ requestPermission }));
    expect(await fileServices.allow("a")).toBe(false);
    expect(requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    holding(live());
    expect(await fileServices.allow("a")).toBe(true);
    holding(null);
    expect(await fileServices.allow("a")).toBe(false);
  });

  it("probe tells the date and size, lost access and a missing file", async () => {
    holding(live());
    expect(await fileServices.probe("a")).toBe("12:34");
    holding(live({ queryPermission: async () => "prompt" }));
    expect(await fileServices.probe("a")).toBe("no-access");
    holding(
      live({ getFile: () => Promise.reject(new Error("NotFoundError")) }),
    );
    expect(await fileServices.probe("a")).toBe("gone");
    holding(null);
    expect(await fileServices.probe("a")).toBe("gone");
  });
});
