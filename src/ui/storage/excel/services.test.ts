import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import { FakeIndexedDb } from "@@/test/fakes/indexed-db";
import { browserFileServices } from "./services";

const dialogs = { save: vi.fn(), open: vi.fn() };
beforeEach(() => {
  dialogs.save.mockReset();
  dialogs.open.mockReset();
  vi.stubGlobal("indexedDB", new FakeIndexedDb());
  vi.stubGlobal("window", {
    showSaveFilePicker: dialogs.save,
    showOpenFilePicker: dialogs.open,
  });
});
afterEach(() => void vi.unstubAllGlobals());

it("keeps the picked file and hands on its id and name", async () => {
  const file = new FakeFile(new Uint8Array([1]), "Jobs.xlsx");
  dialogs.save.mockResolvedValue(file);
  dialogs.open.mockResolvedValue([file]);
  const files = browserFileServices();
  expect(files.supported()).toBe(true);
  const made = await files.pickNew("Jobs.xlsx");
  expect(dialogs.save).toHaveBeenCalledWith(
    expect.objectContaining({ suggestedName: "Jobs.xlsx" }),
  );
  expect(made).toEqual({ fileId: expect.any(String), name: "Jobs.xlsx" });
  const opened = await files.pickExisting();
  expect(opened?.name).toBe("Jobs.xlsx");
  expect(opened?.fileId).not.toBe(made?.fileId);
});

it("a closed dialog is null", async () => {
  dialogs.save.mockRejectedValue(new DOMException("closed", "AbortError"));
  dialogs.open.mockRejectedValue(new DOMException("closed", "AbortError"));
  const files = browserFileServices();
  expect(await files.pickNew("a.xlsx")).toBeNull();
  expect(await files.pickExisting()).toBeNull();
});

it("a browser without the dialogs is not supported", () => {
  vi.stubGlobal("window", {});
  expect(browserFileServices().supported()).toBe(false);
});

it("asks Chrome for the kept file; a file never opened here is a no", async () => {
  const file = new FakeFile(new Uint8Array([1]), "Jobs.xlsx");
  file.permission = "prompt";
  dialogs.open.mockResolvedValue([file]);
  const files = browserFileServices();
  const fileId = (await files.pickExisting())?.fileId ?? "";
  file.answer = "denied";
  expect(await files.ask(fileId)).toBe(false);
  file.permission = "prompt";
  file.answer = "granted";
  expect(await files.ask(fileId)).toBe(true);
  expect(await files.ask("unknown")).toBe(false);
});
