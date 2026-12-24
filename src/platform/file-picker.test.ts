// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { canPickFiles, pickWorkbook, saveWorkbook } from "./file-picker";

/** A handle shaped like Chrome's; the picker only passes it through. */
const fakeHandle = (name = "Job tracker.xlsx") =>
  ({ name }) as unknown as FileSystemFileHandle;

const cancel = () =>
  Promise.reject(
    Object.assign(new Error("User cancelled"), { name: "AbortError" }),
  );

const install = (open?: unknown, save?: unknown) => {
  window.showOpenFilePicker = (open ??
    vi.fn(async () => [fakeHandle()])) as never;
  window.showSaveFilePicker = (save ??
    vi.fn(async () => fakeHandle())) as never;
};

afterEach(() => {
  delete window.showOpenFilePicker;
  delete window.showSaveFilePicker;
});

describe("canPickFiles", () => {
  it("is true only when both dialogs exist (PRD §4.1, §14.3)", () => {
    install();
    expect(canPickFiles()).toBe(true);
    delete window.showSaveFilePicker;
    expect(canPickFiles()).toBe(false);
  });
});

describe("pickWorkbook", () => {
  it("returns the picked handle and asks for .xlsx files only", async () => {
    const open = vi.fn(async () => [fakeHandle("picked.xlsx")]);
    install(open);
    expect((await pickWorkbook())?.name).toBe("picked.xlsx");
    expect(open).toHaveBeenCalledWith({
      types: [
        expect.objectContaining({
          accept: expect.objectContaining({
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
              [".xlsx"],
          }),
        }),
      ],
      excludeAcceptAllOption: true,
    });
  });

  it("returns null when the dialog is closed (PRD §4.4, M3)", async () => {
    install(cancel);
    expect(await pickWorkbook()).toBeNull();
  });

  it("rethrows anything else", async () => {
    const boom = new Error("boom");
    install(
      vi.fn(async () => {
        throw boom;
      }),
    );
    await expect(pickWorkbook()).rejects.toBe(boom);
  });

  it("returns null when the browser has no picker", async () => {
    expect(await pickWorkbook()).toBeNull();
  });
});

describe("saveWorkbook", () => {
  it("proposes the name and returns the handle (PRD §4.3, §14.3)", async () => {
    const save = vi.fn(async () => fakeHandle("New tracker.xlsx"));
    install(undefined, save);
    expect((await saveWorkbook("New tracker.xlsx"))?.name).toBe(
      "New tracker.xlsx",
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: "New tracker.xlsx" }),
    );
  });

  it("returns null when the dialog is closed (PRD §4.3, M3)", async () => {
    install(undefined, cancel);
    expect(await saveWorkbook("x.xlsx")).toBeNull();
  });

  it("rethrows anything else", async () => {
    const boom = new Error("boom");
    install(
      undefined,
      vi.fn(async () => {
        throw boom;
      }),
    );
    await expect(saveWorkbook("x.xlsx")).rejects.toBe(boom);
  });
});
