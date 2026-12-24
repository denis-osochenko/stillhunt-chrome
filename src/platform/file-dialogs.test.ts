import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import {
  askAccess,
  pickersAvailable,
  pickExistingFile,
  pickNewFile,
} from "./file-dialogs";

const failure = (name: string) => () =>
  Promise.reject(new DOMException("x", name));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("file dialogs", () => {
  it("are available only with both pickers", () => {
    expect(pickersAvailable()).toBe(false);
    vi.stubGlobal("showSaveFilePicker", vi.fn());
    expect(pickersAvailable()).toBe(false);
    vi.stubGlobal("showOpenFilePicker", vi.fn());
    expect(pickersAvailable()).toBe(true);
  });

  it("offers .xlsx only and suggests the name", async () => {
    const save = vi.fn(async () => "made");
    const open = vi.fn(async () => ["chosen"]);
    vi.stubGlobal("showSaveFilePicker", save);
    vi.stubGlobal("showOpenFilePicker", open);
    expect(await pickNewFile("Jobs.xlsx")).toBe("made");
    expect(await pickExistingFile()).toBe("chosen");
    const types = [
      {
        description: "Excel workbook",
        accept: {
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
            ".xlsx",
          ],
        },
      },
    ];
    expect(save).toHaveBeenCalledWith({
      types,
      excludeAcceptAllOption: true,
      suggestedName: "Jobs.xlsx",
    });
    expect(open).toHaveBeenCalledWith({ types, excludeAcceptAllOption: true });
  });

  it("answers null for a closed dialog and passes other failures on", async () => {
    vi.stubGlobal("showSaveFilePicker", failure("AbortError"));
    vi.stubGlobal("showOpenFilePicker", failure("AbortError"));
    expect(await pickNewFile("a.xlsx")).toBeNull();
    expect(await pickExistingFile()).toBeNull();
    vi.stubGlobal("showSaveFilePicker", failure("SecurityError"));
    await expect(pickNewFile("a.xlsx")).rejects.toThrow("x");
  });

  it("asks for read and write access", async () => {
    const file = new FakeFileHandle("a.xlsx");
    const ask = vi.spyOn(file, "requestPermission");
    expect(await askAccess(file.asHandle())).toBe(true);
    file.answer = "denied";
    expect(await askAccess(file.asHandle())).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockImplementation(failure("SecurityError"));
    expect(await askAccess(file.asHandle())).toBe(false);
    ask.mockImplementation(failure("TypeError"));
    await expect(askAccess(file.asHandle())).rejects.toThrow("x");
  });
});
