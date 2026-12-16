// @vitest-environment happy-dom
import {
  buildView,
  loadGoogleApi,
  loadPicker,
  type GapiLoadOptions,
  type GooglePicker,
} from "./google-picker";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("buildView", () => {
  function fakeG() {
    const calls: { ctor: unknown; methods: Array<[string, unknown[]]> } = {
      ctor: undefined,
      methods: [],
    };
    class DocsView {
      constructor(viewId: unknown) {
        calls.ctor = viewId;
      }
      setMode(m: unknown) {
        calls.methods.push(["setMode", [m]]);
        return this;
      }
      setIncludeFolders(v: unknown) {
        calls.methods.push(["setIncludeFolders", [v]]);
        return this;
      }
      setSelectFolderEnabled(v: unknown) {
        calls.methods.push(["setSelectFolderEnabled", [v]]);
        return this;
      }
      setMimeTypes(m: unknown) {
        calls.methods.push(["setMimeTypes", [m]]);
        return this;
      }
    }
    const g = {
      DocsView,
      ViewId: { SPREADSHEETS: "spreadsheets", FOLDERS: "folders" },
      DocsViewMode: { LIST: "list" },
    };
    return { g, calls };
  }

  it("folder mode builds a folder DocsView with the folder chaining", async () => {
    const { g, calls } = fakeG();
    buildView(g as unknown as GooglePicker, "folder");
    expect(calls.ctor).toBe(g.ViewId.FOLDERS);
    expect(calls.methods).toContainEqual(["setSelectFolderEnabled", [true]]);
    expect(calls.methods).toContainEqual(["setIncludeFolders", [true]]);
    expect(calls.methods).toContainEqual([
      "setMimeTypes",
      ["application/vnd.google-apps.folder"],
    ]);
    expect(calls.methods).toContainEqual(["setMode", ["list"]]);
  });

  it("spreadsheet mode builds the plain spreadsheets view", async () => {
    const { g, calls } = fakeG();
    buildView(g as unknown as GooglePicker, "spreadsheet");
    expect(calls.ctor).toBe(g.ViewId.SPREADSHEETS);
    expect(calls.methods.some((c) => c[0] === "setSelectFolderEnabled")).toBe(
      false,
    );
  });
});

describe("google-picker loading", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function fakeDoc() {
    const script: {
      src?: string;
      onload?: () => void;
      onerror?: () => void;
    } = {};
    const doc = {
      createElement: vi.fn(() => script),
      head: { appendChild: vi.fn() },
    };
    return { doc: doc as unknown as Document, script };
  }

  it("resolves when api.js loads, without touching the network", async () => {
    const { doc, script } = fakeDoc();
    const p = loadGoogleApi(doc, 1000);
    expect(script.src).toBe("https://apis.google.com/js/api.js");
    script.onload?.();
    await expect(p).resolves.toBeUndefined();
  });

  it("rejects when the script fails to load", async () => {
    const { doc, script } = fakeDoc();
    const p = loadGoogleApi(doc, 1000);
    script.onerror?.();
    await expect(p).rejects.toThrow("Could not load the Google Picker");
  });

  it("rejects when api.js never answers", async () => {
    vi.useFakeTimers();
    const { doc } = fakeDoc();
    const p = loadGoogleApi(doc, 500);
    const assertion = expect(p).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(500);
    await assertion;
  });

  it("loadPicker maps gapi onerror and ontimeout to errors", async () => {
    const failing = {
      load: (_n: string, o: Partial<GapiLoadOptions>) => o.onerror?.(),
    };
    await expect(loadPicker(failing)).rejects.toThrow("Could not load");
    const slow = {
      load: (_n: string, o: Partial<GapiLoadOptions>) => o.ontimeout?.(),
    };
    await expect(loadPicker(slow)).rejects.toThrow("timed out");
    const ok = {
      load: (_n: string, o: Partial<GapiLoadOptions>) => o.callback?.(),
    };
    await expect(loadPicker(ok)).resolves.toBeUndefined();
  });
});
