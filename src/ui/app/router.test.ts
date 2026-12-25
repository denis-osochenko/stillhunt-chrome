import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { titleFor, viewFor } from "./router";

const configured = { backend: "google-sheets" } as TrackerSnapshot;
const none = { backend: null } as TrackerSnapshot;
const notConfigured = {
  backend: "google-sheets",
  error: { code: "NotConfigured" },
} as TrackerSnapshot;
const elsewhere = {
  backend: "excel",
  error: { code: "FileNotHere" },
} as TrackerSnapshot;
const noAccess = {
  backend: "excel",
  error: { code: "AccessNeeded" },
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
    [noAccess, "#board", false, "board"],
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
