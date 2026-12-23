// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepFileHandles, readFileHandle } from "@/platform/file-handles";
import { browserTrackerFiles } from "./tracker-files";

const files = browserTrackerFiles();
const handle = { name: "Jobs.xlsx" };
const save = vi.fn();
const open = vi.fn();

describe("tracker files", () => {
  beforeEach(async () => {
    vi.stubGlobal("showSaveFilePicker", save);
    vi.stubGlobal("showOpenFilePicker", open);
    save.mockReset().mockResolvedValue(handle);
    open.mockReset().mockResolvedValue([handle]);
    await keepFileHandles(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("stores a picked file under a new id", async () => {
    expect(files.supported()).toBe(true);
    const picked = await files.create("Jobs.xlsx");
    expect(picked?.name).toBe("Jobs.xlsx");
    expect(await readFileHandle(picked?.id ?? "")).toEqual(handle);
    expect(await picked?.allow()).toBe(true);
    expect(await files.allow(picked?.id ?? "")).toBe(true);
    expect((await files.open())?.id).not.toBe(picked?.id);
  });

  it("gives the profile's id to the same file on another computer, once accepted", async () => {
    const tracker = { id: "tracker-id", name: "Jobs.xlsx" };
    const picked = await files.open(tracker);
    // Not read yet: a broken file of that name must not pose as the tracker.
    expect(picked?.id).not.toBe("tracker-id");
    expect(await readFileHandle("tracker-id")).toBeNull();
    expect(await picked?.adopt()).toBe("tracker-id");
    expect(await readFileHandle("tracker-id")).toEqual(handle);
    expect(await picked?.adopt()).toBe("tracker-id");
    // Here the id is taken: a later pick is a new file.
    const later = await files.open(tracker);
    expect(await later?.adopt()).toBe(later?.id);
    await keepFileHandles(null);
    const other = await files.open({ id: "tracker-id", name: "Other.xlsx" });
    expect(await other?.adopt()).toBe(other?.id);
  });

  it("is null for a closed dialog, and refuses a file unknown here", async () => {
    const closed = new DOMException("no", "AbortError");
    save.mockRejectedValue(closed);
    open.mockRejectedValue(closed);
    expect(await files.create("a.xlsx")).toBeNull();
    expect(await files.open()).toBeNull();
    expect(await files.allow("unknown")).toBe(false);
  });
});
