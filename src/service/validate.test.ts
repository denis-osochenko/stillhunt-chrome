import { describe, expect, it } from "vitest";
import { MAX_NAME_LENGTH } from "../config";
import { TrackerError } from "../errors";
import type { RpcMap } from "./rpc";
import { PAGE_HEALTH_STATES } from "../sites/types";
import { parseSiteHealth } from "./site-health";
import { VALIDATORS } from "./validate";

const FILE = "1AbCdEfGhIjKlMnOp";
const REF = { key: "acme|engineer", rowNumber: 2 };

function rejects(method: keyof RpcMap, params: unknown): void {
  expect(() => VALIDATORS[method](params)).toThrowError(TrackerError);
  try {
    VALIDATORS[method](params);
  } catch (e) {
    expect(e).toMatchObject({ code: "BadRequest" });
  }
}

describe("VALIDATORS", () => {
  it("covers every RPC method", () => {
    expect(Object.keys(VALIDATORS).sort()).toEqual(
      [
        "tracker.load",
        "tracker.refresh",
        "tracker.insertRow",
        "tracker.setStatus",
        "tracker.updateCells",
        "tracker.setStatusMode",
        "tracker.addLabels",
        "tracker.create",
        "tracker.open",
        "tracker.discardPending",
        "auth.changed",
        "ui.openOptions",
        "page.load",
        "site.health",
        "tracker.inspect",
        "tracker.disconnect",
        "tracker.setSetting",
        "tracker.reconnect",
      ].sort(),
    );
  });

  it("no-param methods accept anything and return undefined", () => {
    for (const m of [
      "tracker.load",
      "tracker.refresh",
      "tracker.discardPending",
      "tracker.disconnect",
      "ui.openOptions",
    ] as const)
      expect(VALIDATORS[m](undefined)).toBeUndefined();
  });

  it("tracker.insertRow accepts an empty title (company-only row)", () => {
    expect(
      VALIDATORS["tracker.insertRow"]({ company: "Acme", title: "" }),
    ).toEqual({ company: "Acme", title: "" });
  });

  it("tracker.setSetting accepts the two setting keys only, value up to 100", () => {
    expect(
      VALIDATORS["tracker.setSetting"]({ key: "freshHours", value: "24" }),
    ).toEqual({ key: "freshHours", value: "24" });
    expect(
      VALIDATORS["tracker.setSetting"]({
        key: "defaultStatus",
        value: "x".repeat(100),
      }),
    ).toEqual({ key: "defaultStatus", value: "x".repeat(100) });
    rejects("tracker.setSetting", {
      key: "freshHours",
      value: "x".repeat(101),
    });
    rejects("tracker.setSetting", { key: "Default status", value: "a" });
    rejects("tracker.setSetting", { key: "toString", value: "a" });
    rejects("tracker.setSetting", { key: "freshHours", value: 5 });
    rejects("tracker.setSetting", null);
  });

  it("tracker.reconnect takes no params", () => {
    expect(VALIDATORS["tracker.reconnect"](undefined)).toBeUndefined();
  });

  it("tracker.insertRow", () => {
    expect(
      VALIDATORS["tracker.insertRow"]({
        company: "Acme",
        title: "Eng",
        addedOn: "2026-11-19",
        junk: 1,
      }),
    ).toEqual({ company: "Acme", title: "Eng", addedOn: "2026-11-19" });
    rejects("tracker.insertRow", { company: "Acme", title: "x".repeat(201) });
    rejects("tracker.insertRow", { company: 1, title: "t" });
    rejects("tracker.insertRow", { company: "a", title: "t", addedOn: "nope" });
    rejects("tracker.insertRow", null);
  });

  it("tracker.setStatus", () => {
    const ok = { ref: REF, label: "Applied", expected: ["Saved"] };
    expect(VALIDATORS["tracker.setStatus"](ok)).toEqual(ok);
    rejects("tracker.setStatus", { ...ok, label: "x".repeat(101) });
    rejects("tracker.setStatus", { ...ok, ref: { key: "k", rowNumber: 0 } });
    rejects("tracker.setStatus", { ...ok, expected: "Saved" });
  });

  it("tracker.updateCells", () => {
    const ok = { ref: REF, changes: { Notes: "hi" }, expected: { Notes: "" } };
    expect(VALIDATORS["tracker.updateCells"](ok)).toEqual(ok);
    rejects("tracker.updateCells", { ...ok, changes: { Evil: "x" } });
    rejects("tracker.updateCells", { ...ok, expected: { Notes: 1 } });
  });

  it("tracker.setStatusMode", () => {
    expect(VALIDATORS["tracker.setStatusMode"]({ mode: "history" })).toEqual({
      mode: "history",
    });
    rejects("tracker.setStatusMode", { mode: "both" });
  });

  it("tracker.addLabels", () => {
    const ok = { defs: [{ label: "Phone", category: "In progress" }] };
    expect(VALIDATORS["tracker.addLabels"](ok)).toEqual(ok);
    rejects("tracker.addLabels", {
      defs: [{ label: "x".repeat(101), category: "" }],
    });
    rejects("tracker.addLabels", { defs: [{ label: "", category: "" }] });
    rejects("tracker.addLabels", { defs: "no" });
  });

  it("tracker.create", () => {
    const ok = {
      type: "google-sheets",
      statusMode: "single",
      title: "T",
      folderId: FILE,
      discardPending: true,
    };
    expect(VALIDATORS["tracker.create"](ok)).toEqual(ok);
    rejects("tracker.create", { ...ok, folderId: "short" });
    rejects("tracker.create", { ...ok, folderId: "a/b/c/d/e/f/g/h/i/j/k" });
    rejects("tracker.create", { ...ok, type: "memory" });
    rejects("tracker.create", { ...ok, statusMode: "x" });
  });

  it("tracker.create title and tracker.open name share MAX_NAME_LENGTH", () => {
    const create = { type: "google-sheets", statusMode: "single" };
    const open = { type: "google-sheets", fileId: FILE };
    const at = "x".repeat(MAX_NAME_LENGTH);
    expect(
      VALIDATORS["tracker.create"]({ ...create, title: at }),
    ).toMatchObject({ title: at });
    expect(VALIDATORS["tracker.open"]({ ...open, name: at })).toMatchObject({
      name: at,
    });
    rejects("tracker.create", { ...create, title: at + "x" });
    rejects("tracker.open", { ...open, name: at + "x" });
  });

  it("tracker.open", () => {
    const ok = { type: "google-sheets", fileId: FILE, name: "n" };
    expect(VALIDATORS["tracker.open"](ok)).toEqual(ok);
    rejects("tracker.open", { ...ok, fileId: "bad id with spaces" });
    rejects("tracker.open", { ...ok, name: "x".repeat(201) });
  });

  it("tracker.inspect", () => {
    expect(VALIDATORS["tracker.inspect"]({ fileId: FILE })).toEqual({
      fileId: FILE,
    });
    rejects("tracker.inspect", { fileId: "x".repeat(201) });
    rejects("tracker.inspect", {});
  });

  it("auth.changed", () => {
    expect(VALIDATORS["auth.changed"]({ signedIn: true })).toEqual({
      signedIn: true,
    });
    rejects("auth.changed", { signedIn: "yes" });
  });

  it("page.load", () => {
    expect(VALIDATORS["page.load"]({ force: false })).toEqual({ force: false });
    rejects("page.load", {});
  });

  it("site.health and the stored site health accept exactly PAGE_HEALTH_STATES", () => {
    for (const state of PAGE_HEALTH_STATES) {
      expect(VALIDATORS["site.health"]({ siteId: "linkedin", state })).toEqual({
        siteId: "linkedin",
        state,
      });
      expect(parseSiteHealth({ siteId: "linkedin", state, at: 1 })).toEqual({
        siteId: "linkedin",
        state,
        at: 1,
      });
    }
    expect(PAGE_HEALTH_STATES).toEqual([
      "ok",
      "layout-changed",
      "unsupported-language",
    ]);
  });

  it("site.health", () => {
    expect(
      VALIDATORS["site.health"]({ siteId: "linkedin", state: "ok" }),
    ).toEqual({ siteId: "linkedin", state: "ok" });
    rejects("site.health", { siteId: "x".repeat(41), state: "ok" });
    rejects("site.health", { siteId: "linkedin", state: "broken" });
    rejects("site.health", { siteId: "", state: "ok" });
  });
});
