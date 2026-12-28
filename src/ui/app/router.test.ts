import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { setupFor, titleFor, unconfigured, viewFor } from "./router";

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

const file = (code?: string) =>
  ({
    backend: "excel",
    source: { id: "f", name: "Jobs.xlsx" },
    ...(code ? { error: { code } } : {}),
  }) as TrackerSnapshot;

describe("a tracker in a file", () => {
  it("is set up on this computer first when it was never opened here", () => {
    expect(unconfigured(file("FileNotHere"))).toBe(true);
    expect(unconfigured(file("FileAccess"))).toBe(false);
    expect(unconfigured(file("FileProblem"))).toBe(false);
  });

  it("set-up begins at the storage choice, or at Create or open for a file of another computer", () => {
    expect(setupFor(null)).toEqual({ start: "storage", current: null });
    expect(setupFor(none)).toEqual({ start: "storage", current: null });
    expect(setupFor(notConfigured)).toEqual({
      start: "storage",
      current: null,
    });
    expect(setupFor(file("FileProblem"))).toEqual({
      start: "storage",
      current: { backend: "excel", name: "Jobs.xlsx", notHere: false },
    });
    expect(setupFor(file("FileNotHere"))).toEqual({
      start: "excelChoose",
      current: { backend: "excel", name: "Jobs.xlsx", notHere: true },
    });
  });
});

describe("titleFor", () => {
  it("names the board and settings pages", () => {
    expect(titleFor("board")).toBe(`${PRODUCT_NAME} board`);
    expect(titleFor("settings")).toBe(`${PRODUCT_NAME} settings`);
  });
});
