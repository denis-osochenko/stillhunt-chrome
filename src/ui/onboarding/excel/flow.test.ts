import { describe, expect, it, vi } from "vitest";
import { trackerTitle } from "@/tracker/title";
import { fakeFileServices } from "@@/test/helpers/file-services";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { must } from "@@/test/helpers/must";
import {
  allowAndKeep,
  createRequest,
  fileNameFor,
  openRequest,
  pickExisting,
  pickNew,
  saveName,
} from "./flow";

const handle = (name = "Jobs.xlsx") => new FakeFileHandle(name).asHandle();

describe("the Excel set-up flow", () => {
  it("reports a closed open dialog, and asks nothing", async () => {
    const files = fakeFileServices();
    expect(await pickExisting(files)).toEqual({ kind: "closed" });
    expect(files.ask).not.toHaveBeenCalled();
  });

  it("opens: asks for access, then keeps the handle under a new id", async () => {
    const h = handle();
    const files = fakeFileServices({
      pickExisting: vi.fn(async () => h),
      ask: vi.fn(async () => true),
    });
    const picked = await pickExisting(files);
    if (picked.kind !== "file") throw new Error(picked.kind);
    expect(picked.file.name).toBe("Jobs.xlsx");
    expect(picked.file.fileId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await files.handles.get(picked.file.fileId)).toBe(h);
  });

  it("keeps nothing when access is refused", async () => {
    const h = handle();
    const files = fakeFileServices({ ask: vi.fn(async () => false) });
    const put = vi.spyOn(files.handles, "put");
    expect(await allowAndKeep(files, h)).toEqual({
      kind: "refused",
      handle: h,
    });
    expect(put).not.toHaveBeenCalled();
  });

  it("creates: the save dialog gets the name; no question after it", async () => {
    const h = handle("New.xlsx");
    const files = fakeFileServices({ pickNew: vi.fn(async () => h) });
    const file = must(await pickNew(files, "New.xlsx"));
    expect(files.pickNew).toHaveBeenCalledWith("New.xlsx");
    expect(await files.handles.get(file.fileId)).toBe(h);
    expect(files.ask).not.toHaveBeenCalled();
    expect(await pickNew(fakeFileServices(), "x.xlsx")).toBeNull();
  });

  it.each([
    ["My jobs", "My jobs.xlsx"],
    ['  a/b\\c:d*e?f"g<h>i|j  ', "a b c d e f g h i j.xlsx"],
    ["tab\there\u0000", "tab here.xlsx"],
    ["Jobs.XLSX", "Jobs.xlsx"],
    ["  ", "Fallback.xlsx"],
    ["///", "Fallback.xlsx"],
  ])("names %j", (typed, name) => {
    expect(fileNameFor(typed, "Fallback")).toBe(name);
  });

  it("falls back to today's tracker name", () => {
    expect(saveName(" ")).toBe(`${trackerTitle(new Date())}.xlsx`);
    expect(saveName("Mine")).toBe("Mine.xlsx");
  });

  it("builds the requests", () => {
    const file = { fileId: "id", name: "Jobs.xlsx" };
    expect(createRequest("single", "id", false)).toEqual({
      type: "excel",
      statusMode: "single",
      fileId: "id",
    });
    expect(createRequest("single", "id", true)).toHaveProperty(
      "discardPending",
      true,
    );
    expect(openRequest(file, false)).toEqual({ type: "excel", ...file });
    expect(openRequest(file, true)).toHaveProperty("discardPending", true);
  });
});
