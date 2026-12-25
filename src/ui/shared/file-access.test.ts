import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileHandle } from "@/backends/excel-file/file";
import { fakeFileHandle, fakeHandleStore } from "@@/test/fakes/file-handle";
import { browserFileServices, type PickerWindow } from "./file-access";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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

function abort(): DOMException {
  return new DOMException("closed", "AbortError");
}

function handle(name = "jobs.xlsx"): FileHandle {
  return fakeFileHandle({ name, bytes: new Uint8Array([1]) });
}

describe("browserFileServices available", () => {
  it("is true only when both pickers exist", () => {
    const both: PickerWindow = {
      showSaveFilePicker: async () => handle(),
      showOpenFilePicker: async () => [handle()],
    };
    expect(browserFileServices(fakeHandleStore(), both).available()).toBe(true);
    expect(
      browserFileServices(fakeHandleStore(), {
        showSaveFilePicker: async () => handle(),
      }).available(),
    ).toBe(false);
    expect(browserFileServices(fakeHandleStore(), {}).available()).toBe(false);
  });
});

describe("pickSave", () => {
  it("opens the save dialog with the suggested .xlsx name and the Excel type", async () => {
    const calls: unknown[] = [];
    const win: PickerWindow = {
      showSaveFilePicker: async (options) => {
        calls.push(options);
        return handle("Jobs 2026.xlsx");
      },
    };
    await browserFileServices(fakeHandleStore(), win).pickSave("Jobs 2026");
    expect(calls).toEqual([{ suggestedName: "Jobs 2026.xlsx", types: TYPES }]);
  });

  it("keeps the handle under a new id and returns the id with the file name", async () => {
    const store = fakeHandleStore();
    const picked = handle("Jobs.xlsx");
    const win: PickerWindow = { showSaveFilePicker: async () => picked };
    const result = await browserFileServices(store, win).pickSave("Jobs");
    expect(result).not.toBeNull();
    expect(result?.fileId).toMatch(UUID);
    expect(result?.name).toBe("Jobs.xlsx");
    expect(store.ids()).toEqual([result?.fileId]);
    expect(await store.get(result?.fileId ?? "")).toBe(picked);
  });

  it("returns null when the dialog was closed and stores nothing", async () => {
    const store = fakeHandleStore();
    const win: PickerWindow = {
      showSaveFilePicker: async () => {
        throw abort();
      },
    };
    expect(await browserFileServices(store, win).pickSave("Jobs")).toBeNull();
    expect(store.ids()).toEqual([]);
  });

  it("passes other picker errors on", async () => {
    const win: PickerWindow = {
      showSaveFilePicker: async () => {
        throw new DOMException("blocked", "SecurityError");
      },
    };
    await expect(
      browserFileServices(fakeHandleStore(), win).pickSave("Jobs"),
    ).rejects.toMatchObject({
      name: "SecurityError",
    });
  });

  it("looks the picker up at the call, not when the services are made", async () => {
    const win: PickerWindow = {};
    const services = browserFileServices(fakeHandleStore(), win);
    const picked = handle();
    win.showSaveFilePicker = async () => picked;
    expect((await services.pickSave("Jobs"))?.name).toBe("jobs.xlsx");
  });
});

describe("pickOpen", () => {
  it("opens one file from the Excel type only, with no all-files option", async () => {
    const calls: unknown[] = [];
    const win: PickerWindow = {
      showOpenFilePicker: async (options) => {
        calls.push(options);
        return [handle()];
      },
    };
    await browserFileServices(fakeHandleStore(), win).pickOpen();
    expect(calls).toEqual([
      { types: TYPES, multiple: false, excludeAcceptAllOption: true },
    ]);
  });

  it("keeps the chosen handle and returns its id and name", async () => {
    const store = fakeHandleStore();
    const picked = handle("Board.xlsx");
    const win: PickerWindow = { showOpenFilePicker: async () => [picked] };
    const result = await browserFileServices(store, win).pickOpen();
    expect(result?.name).toBe("Board.xlsx");
    expect(result?.fileId).toMatch(UUID);
    expect(await store.get(result?.fileId ?? "")).toBe(picked);
  });

  it("returns null when the dialog was closed", async () => {
    const win: PickerWindow = {
      showOpenFilePicker: async () => {
        throw abort();
      },
    };
    expect(
      await browserFileServices(fakeHandleStore(), win).pickOpen(),
    ).toBeNull();
  });
});

describe("request", () => {
  let win: PickerWindow;
  beforeEach(() => {
    vi.useFakeTimers();
    win = {};
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves true with no question when access is already granted", async () => {
    const h = fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() });
    const question = vi.fn();
    const store = fakeHandleStore({ f: h });
    const ok = await browserFileServices(store, win).request("f", question);
    expect(ok).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(question).not.toHaveBeenCalled();
  });

  it("asks for readwrite access and resolves true when the answer is granted", async () => {
    const h = fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() });
    h.permission = "prompt";
    const asked: unknown[] = [];
    h.requestPermission = async (d) => {
      asked.push(d);
      return "granted";
    };
    const ok = await browserFileServices(
      fakeHandleStore({ f: h }),
      win,
    ).request("f");
    expect(ok).toBe(true);
    expect(asked).toEqual([{ mode: "readwrite" }]);
  });

  it("calls onQuestion once the answer is still missing after 300 ms", async () => {
    const h = fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() });
    h.permission = "prompt";
    let answer: (p: "granted") => void = () => {};
    h.requestPermission = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const question = vi.fn();
    const pending = browserFileServices(fakeHandleStore({ f: h }), win).request(
      "f",
      question,
    );
    await vi.advanceTimersByTimeAsync(299);
    expect(question).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(question).toHaveBeenCalledTimes(1);
    answer("granted");
    expect(await pending).toBe(true);
  });

  it("does not call onQuestion when the answer comes within 300 ms", async () => {
    const h = fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() });
    h.permission = "prompt";
    h.answer = "granted";
    const question = vi.fn();
    await browserFileServices(fakeHandleStore({ f: h }), win).request(
      "f",
      question,
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(question).not.toHaveBeenCalled();
  });

  it("resolves false when the user denies", async () => {
    const h = fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() });
    h.permission = "prompt";
    h.answer = "denied";
    expect(
      await browserFileServices(fakeHandleStore({ f: h }), win).request("f"),
    ).toBe(false);
  });

  it.each(["SecurityError", "NotAllowedError"])(
    "resolves false when Chrome throws %s",
    async (name) => {
      const h = fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() });
      h.permission = "prompt";
      h.requestPermission = async () => {
        throw new DOMException("refused", name);
      };
      expect(
        await browserFileServices(fakeHandleStore({ f: h }), win).request("f"),
      ).toBe(false);
    },
  );

  it("resolves false when the handle is not here", async () => {
    expect(
      await browserFileServices(fakeHandleStore(), win).request("nope"),
    ).toBe(false);
  });

  it("passes other errors on", async () => {
    const h = fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() });
    h.permission = "prompt";
    h.requestPermission = async () => {
      throw new DOMException("odd", "UnknownError");
    };
    await expect(
      browserFileServices(fakeHandleStore({ f: h }), win).request("f"),
    ).rejects.toMatchObject({
      name: "UnknownError",
    });
  });
});

describe("adopt", () => {
  it("puts the handle of `from` under `to` and keeps `from` for the worker to clean up", async () => {
    const h = handle("jobs.xlsx");
    const store = fakeHandleStore({ picked: h });
    await browserFileServices(store).adopt("picked", "synced");
    expect(await store.get("synced")).toBe(h);
    expect(await store.get("picked")).toBe(h);
  });

  it("does nothing when `from` holds no handle", async () => {
    const store = fakeHandleStore({ other: handle() });
    await browserFileServices(store).adopt("missing", "synced");
    expect(store.ids()).toEqual(["other"]);
  });
});
