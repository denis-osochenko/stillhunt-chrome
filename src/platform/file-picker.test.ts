// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import {
  askAccess,
  canOpenFiles,
  pickExistingFile,
  pickNewFile,
} from "./file-picker";

const TYPES = [
  {
    description: "Excel file",
    accept: {
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
    },
  },
];
const file = () => new FakeFile(new Uint8Array(), "a.xlsx");
const pickers = (over: { open?: unknown; save?: unknown }) => {
  vi.stubGlobal("showOpenFilePicker", over.open);
  vi.stubGlobal("showSaveFilePicker", over.save);
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("file dialogs", () => {
  it("are there only when both are", () => {
    expect(canOpenFiles()).toBe(false);
    pickers({ open: () => undefined });
    expect(canOpenFiles()).toBe(false);
    pickers({ open: () => undefined, save: () => undefined });
    expect(canOpenFiles()).toBe(true);
  });

  it("the ones present at the call are used, with these options", async () => {
    const picked = file();
    const save = vi.fn<(o: unknown) => Promise<unknown>>(async () => picked);
    const open = vi.fn<(o: unknown) => Promise<unknown>>(async () => [picked]);
    pickers({ save, open });
    expect(await pickNewFile("My jobs.xlsx")).toBe(picked);
    expect(await pickExistingFile()).toBe(picked);
    expect(save.mock.calls).toEqual([
      [{ suggestedName: "My jobs.xlsx", types: TYPES }],
    ]);
    expect(open.mock.calls).toEqual([
      [{ types: TYPES, excludeAcceptAllOption: true, multiple: false }],
    ]);
  });

  it("a closed dialog is null, any other failure is thrown", async () => {
    const fail = (name: string) => async () => {
      throw new DOMException("", name);
    };
    pickers({ save: fail("AbortError"), open: fail("AbortError") });
    expect([await pickNewFile("a"), await pickExistingFile()]).toEqual([
      null,
      null,
    ]);
    pickers({ save: fail("SecurityError"), open: fail("SecurityError") });
    await expect(pickNewFile("a")).rejects.toThrow();
    await expect(pickExistingFile()).rejects.toThrow();
    pickers({});
    await expect(pickNewFile("a")).rejects.toThrow();
  });
});

describe("askAccess", () => {
  it("asks for changing, and takes everything but a yes for a no", async () => {
    const f = file();
    const ask = vi.spyOn(f, "requestPermission");
    expect(await askAccess(f)).toBe(true);
    expect(ask).toHaveBeenCalledWith({ mode: "readwrite" });
    f.answer = "denied";
    expect(await askAccess(f)).toBe(false);
    ask.mockRejectedValue(new DOMException("", "SecurityError"));
    expect(await askAccess(f)).toBe(false);
  });
});
