import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { STORAGE_KEYS } from "@/platform/storage";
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
      id: "abc",
      name: "Jobs",
    });
  });

  it("reads the stored sheet shape as a neutral config", async () => {
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "S", sheetName: "N" },
    });
    expect(await readBackendConfig()).toEqual({
      type: "google-sheets",
      id: "S",
      name: "N",
    });
  });

  it("writes exactly the stored sheet shape", async () => {
    await writeBackendConfig({ type: "google-sheets", id: "S", name: "N" });
    expect(
      (await fakeBrowser.storage.sync.get("sh:backend"))["sh:backend"],
    ).toEqual({
      type: "google-sheets",
      sheetId: "S",
      sheetName: "N",
    });
    await writeBackendConfig({ type: "google-sheets", id: "S" });
    expect(
      (await fakeBrowser.storage.sync.get("sh:backend"))["sh:backend"],
    ).toStrictEqual({ type: "google-sheets", sheetId: "S" });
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

  it.each([
    null,
    "x",
    42,
    [],
    {},
    { type: "google-sheets" },
    { type: "google-sheets", sheetId: 5 },
    { type: "other", sheetId: "S" },
    { sheetId: "S" },
  ])("reads %j as no config", async (v) => {
    await fakeBrowser.storage.sync.set({ "sh:backend": v });
    expect(await readBackendConfig()).toBeNull();
  });

  it("drops a non-string sheetName but keeps the rest", async () => {
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "S", sheetName: 7 },
    });
    expect(await readBackendConfig()).toEqual({
      type: "google-sheets",
      id: "S",
    });
  });

  it("configKey: type plus sheet id", () => {
    expect(configKey(null)).toBeUndefined();
    expect(configKey({ type: "google-sheets", id: "abc" })).toBe(
      "google-sheets:abc",
    );
  });

  it("writeBackendConfig stores and clears sh:backend", async () => {
    await writeBackendConfig({ type: "google-sheets", id: "a" });
    expect(await readBackendConfig()).toEqual({
      type: "google-sheets",
      id: "a",
    });
    await writeBackendConfig(null);
    expect(await readBackendConfig()).toBeNull();
  });
});

describe("backend config for an Excel file", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("stores the handle id and the file name under the Sheets key names (excel PRD §8)", async () => {
    await writeBackendConfig({ type: "excel", id: "h-1", name: "Jobs.xlsx" });
    const key = STORAGE_KEYS.backend;
    expect((await fakeBrowser.storage.sync.get(key))[key]).toEqual({
      type: "excel",
      sheetId: "h-1",
      sheetName: "Jobs.xlsx",
    });
  });

  it("reads back what it stored, with the excel type", async () => {
    await writeBackendConfig({ type: "excel", id: "h-1", name: "Jobs.xlsx" });
    expect(await readBackendConfig()).toEqual({
      type: "excel",
      id: "h-1",
      name: "Jobs.xlsx",
    });
    expect(configKey(await readBackendConfig())).toBe("excel:h-1");
  });

  it("an unknown type is not read as a tracker", async () => {
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "dropbox", sheetId: "x" },
    });
    expect(await readBackendConfig()).toBeNull();
  });
});
