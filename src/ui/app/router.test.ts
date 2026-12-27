import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { connectedTracker, titleFor, viewFor } from "./router";

const elsewhere = {
  backend: "excel",
  source: { id: "x1", name: "Jobs.xlsx" },
  error: { code: "FileElsewhere" },
} as TrackerSnapshot;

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
    [elsewhere, "#board", false, "setup"],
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

describe("connectedTracker", () => {
  it("is undefined without a tracker", () => {
    expect(connectedTracker(null)).toBeUndefined();
    expect(connectedTracker(none)).toBeUndefined();
    expect(connectedTracker(notConfigured)).toBeUndefined();
  });

  it("names the tracker and marks a file of another computer", () => {
    expect(connectedTracker(elsewhere)).toEqual({
      type: "excel",
      id: "x1",
      name: "Jobs.xlsx",
      elsewhere: true,
    });
    expect(
      connectedTracker({ ...elsewhere, error: undefined }),
    ).not.toHaveProperty("elsewhere");
  });
});
