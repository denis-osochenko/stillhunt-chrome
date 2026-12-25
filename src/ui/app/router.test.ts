import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { titleFor, unconfigured, viewFor } from "./router";

const configured = { backend: "google-sheets" } as TrackerSnapshot;
const none = { backend: null } as TrackerSnapshot;
const notConfigured = {
  backend: "google-sheets",
  error: { code: "NotConfigured" },
} as TrackerSnapshot;

describe("viewFor", () => {
  it.each([
    [configured, "#board", false, "board"],
    [configured, "", false, "settings"],
    [configured, "#settings", false, "settings"],
    [configured, "#whatever", false, "settings"],
    [configured, "#board", true, "setup"],
    [null, "#board", false, "setup"],
    [none, "#board", false, "setup"],
    [notConfigured, "#settings", false, "setup"],
  ] as const)("%j %j force=%j -> %s", (snap, hash, force, want) => {
    expect(viewFor(snap, hash, force)).toBe(want);
  });
});

describe("titleFor", () => {
  it("names the board and settings pages", () => {
    expect(titleFor("board")).toBe(`${PRODUCT_NAME} board`);
    expect(titleFor("settings")).toBe(`${PRODUCT_NAME} settings`);
  });
});

describe("unconfigured for a file that was never opened here", () => {
  it("is true for an Excel tracker whose file has no handle on this computer", () => {
    const notHere = {
      backend: "excel-file",
      error: { code: "FileNotHere", message: "x" },
    } as TrackerSnapshot;
    expect(unconfigured(notHere)).toBe(true);
  });

  it("is false for an Excel tracker that needs access or has a problem", () => {
    const access = {
      backend: "excel-file",
      error: { code: "FileAccess", message: "x" },
    } as TrackerSnapshot;
    const missing = {
      backend: "excel-file",
      error: { code: "FileMissing", message: "x" },
    } as TrackerSnapshot;
    expect(unconfigured(access)).toBe(false);
    expect(unconfigured(missing)).toBe(false);
  });
});
