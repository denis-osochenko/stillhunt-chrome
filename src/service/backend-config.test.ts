import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  configKey,
  readBackendConfig,
  writeBackendConfig,
} from "./backend-config";

describe("backend config", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("reads sh:backend from storage.sync", async () => {
    await fakeBrowser.storage.sync.set({
      "sh:backend": {
        type: "google-sheets",
        sheetId: "abc",
        sheetName: "Jobs",
      },
    });
    expect(await readBackendConfig()).toEqual({
      type: "google-sheets",
      sheetId: "abc",
      sheetName: "Jobs",
    });
  });

  it("ignores a value in storage.local and malformed values", async () => {
    await fakeBrowser.storage.local.set({
      "sh:backend": { type: "google-sheets" },
    });
    expect(await readBackendConfig()).toBeNull();
    await fakeBrowser.storage.sync.set({ "sh:backend": { type: "dropbox" } });
    expect(await readBackendConfig()).toBeNull();
    await fakeBrowser.storage.sync.set({ "sh:backend": "google-sheets" });
    expect(await readBackendConfig()).toBeNull();
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: 7 },
    });
    expect(await readBackendConfig()).toBeNull();
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets" },
    });
    expect(await readBackendConfig()).toBeNull();
  });

  it("configKey: type plus sheet id", () => {
    expect(configKey(null)).toBeUndefined();
    expect(configKey({ type: "google-sheets", sheetId: "abc" })).toBe(
      "google-sheets:abc",
    );
    expect(configKey({ type: "google-sheets" })).toBe("google-sheets:");
  });

  it("writeBackendConfig stores and clears sh:backend", async () => {
    await writeBackendConfig({ type: "google-sheets", sheetId: "a" });
    expect(await readBackendConfig()).toEqual({
      type: "google-sheets",
      sheetId: "a",
    });
    await writeBackendConfig(null);
    expect(await readBackendConfig()).toBeNull();
  });
});
