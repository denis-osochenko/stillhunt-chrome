import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  configKey,
  onBackendConfig,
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

  it("stores an Excel tracker as its file id and name", async () => {
    const config = { type: "excel", id: "f1", name: "Jobs.xlsx" } as const;
    await writeBackendConfig(config);
    expect(
      (await fakeBrowser.storage.sync.get("sh:backend"))["sh:backend"],
    ).toEqual({ type: "excel", fileId: "f1", fileName: "Jobs.xlsx" });
    expect(await readBackendConfig()).toEqual(config);
    expect(configKey(config)).toBe("excel:f1");
  });

  it("reads an Excel tracker without a name as having none", async () => {
    await writeBackendConfig({ type: "excel", id: "f1" });
    expect(await readBackendConfig()).toStrictEqual({
      type: "excel",
      id: "f1",
    });
  });

  it("does not read an Excel config without a file id", async () => {
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "excel", sheetId: "S" },
    });
    expect(await readBackendConfig()).toBeNull();
  });

  it("onBackendConfig calls back for the stored config only, until stopped", async () => {
    const seen = vi.fn();
    const stop = onBackendConfig(seen);
    await fakeBrowser.storage.sync.set({ other: 1 });
    expect(seen).not.toHaveBeenCalled();
    await writeBackendConfig({ type: "excel", id: "f", name: "Jobs.xlsx" });
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
    await fakeBrowser.storage.sync.remove("sh:backend");
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
