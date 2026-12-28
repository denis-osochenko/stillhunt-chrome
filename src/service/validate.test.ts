import { describe, expect, it } from "vitest";
import { MAX_NAME_LENGTH } from "@/config";
import { TrackerError } from "@/errors";
import type { RpcMap } from "./contract/tracker-rpc";
import { PAGE_HEALTH_STATES } from "@/sites/types";
import { FIELD_LIMITS } from "@/tracker/rows";
import { FAILED_CAP } from "./published";
import { parseSiteHealths } from "./contract/site-health";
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
        "site.choose",
        "site.dismiss",
        "tracker.inspect",
        "tracker.disconnect",
        "tracker.setSetting",
        "tracker.changeDetail",
        "tracker.reconnect",
        "tracker.undoStatus",
        "tracker.cancelPending",
        "tracker.ackFailed",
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
    rejects("tracker.setStatus", { ...ok, ref: { key: "k", rowNumber: -1 } });
    // A card waiting to be inserted has rowNumber 0 (board HLD §6).
    expect(
      VALIDATORS["tracker.setStatus"]({
        ...ok,
        ref: { key: "k", rowNumber: 0 },
      }),
    ).toMatchObject({ ref: { rowNumber: 0 } });
    rejects("tracker.setStatus", { ...ok, expected: "Saved" });
  });

  it("tracker.updateCells", () => {
    const ok = { ref: REF, changes: { Notes: "hi" }, expected: { Notes: "" } };
    expect(VALIDATORS["tracker.updateCells"](ok)).toEqual(ok);
    rejects("tracker.updateCells", { ...ok, expected: { Notes: 1 } });
  });

  it("tracker.updateCells is header-keyed: user headers, limits, no prototype keys", () => {
    const ok = {
      ref: REF,
      changes: { "My col": "x" },
      expected: { "My col": "" },
    };
    expect(VALIDATORS["tracker.updateCells"](ok)).toEqual(ok);
    rejects("tracker.updateCells", { ...ok, changes: { "": "x" } });
    rejects("tracker.updateCells", {
      ...ok,
      changes: { ["k".repeat(201)]: "x" },
    });
    rejects("tracker.updateCells", { ...ok, changes: { a: "x".repeat(5001) } });
    const many = Object.fromEntries(
      Array.from({ length: 21 }, (_, i) => [`h${i}`, "v"]),
    );
    rejects("tracker.updateCells", { ...ok, changes: many });
    const twenty = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`h${i}`, "v"]),
    );
    expect(
      VALIDATORS["tracker.updateCells"]({ ...ok, changes: twenty }).changes,
    ).toEqual(twenty);
    const proto = JSON.parse('{"__proto__": "x", "a": "b"}') as unknown;
    const out = VALIDATORS["tracker.updateCells"]({
      ...ok,
      changes: proto,
    }).changes;
    expect(Object.getPrototypeOf(out)).toBeNull();
    expect(Object.keys(out).sort()).toEqual(["__proto__", "a"]);
    expect(({} as Record<string, unknown>)["a"]).toBeUndefined();
  });

  it("tracker.undoStatus", () => {
    const restore = { kind: "restore", previousCell: "Saved" };
    const ok = {
      ref: REF,
      undo: restore,
      updatedOn: "2026-12-18",
      expected: ["Applied"],
    };
    expect(VALIDATORS["tracker.undoStatus"](ok)).toEqual(ok);
    expect(VALIDATORS["tracker.undoStatus"]({ ...ok, updatedOn: "" })).toEqual({
      ...ok,
      updatedOn: "",
    });
    const removeLast = { kind: "removeLast", label: "Applied" };
    expect(
      VALIDATORS["tracker.undoStatus"]({ ...ok, undo: removeLast }).undo,
    ).toEqual(removeLast);
    rejects("tracker.undoStatus", { ...ok, updatedOn: "18/12/2026" });
    rejects("tracker.undoStatus", { ...ok, updatedOn: undefined });
    rejects("tracker.undoStatus", { ...ok, undo: { kind: "other" } });
    rejects("tracker.undoStatus", { ...ok, undo: null });
    rejects("tracker.undoStatus", {
      ...ok,
      undo: { kind: "restore", previousCell: "x".repeat(5001) },
    });
    rejects("tracker.undoStatus", {
      ...ok,
      undo: { kind: "restore", label: "x" },
    });
    rejects("tracker.undoStatus", {
      ...ok,
      undo: { kind: "removeLast", label: "x".repeat(101) },
    });
    rejects("tracker.undoStatus", {
      ...ok,
      undo: { kind: "removeLast", previousCell: "x" },
    });
    rejects("tracker.undoStatus", { ...ok, expected: "Applied" });
    rejects("tracker.undoStatus", { ...ok, ref: { key: "k", rowNumber: -1 } });
  });

  it("tracker.cancelPending takes a queue entry id", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(VALIDATORS["tracker.cancelPending"]({ id })).toEqual({ id });
    rejects("tracker.cancelPending", { id: "short" });
    rejects("tracker.cancelPending", { id: `${id}x` });
    rejects("tracker.cancelPending", { id: "../../etc/passwd/../../xx" });
    rejects("tracker.cancelPending", { id: 5 });
    rejects("tracker.cancelPending", null);
  });

  it("tracker.ackFailed takes up to 10 ids", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(VALIDATORS["tracker.ackFailed"]({ ids: [id] })).toEqual({
      ids: [id],
    });
    expect(
      VALIDATORS["tracker.ackFailed"]({ ids: Array(10).fill(id) }).ids,
    ).toHaveLength(10);
    rejects("tracker.ackFailed", { ids: Array(11).fill(id) });
    rejects("tracker.ackFailed", { ids: ["nope"] });
    rejects("tracker.ackFailed", { ids: id });
    rejects("tracker.ackFailed", null);
  });

  it("tracker.ackFailed takes FAILED_CAP ids, not one more", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(
      VALIDATORS["tracker.ackFailed"]({ ids: Array(FAILED_CAP).fill(id) }).ids,
    ).toHaveLength(FAILED_CAP);
    rejects("tracker.ackFailed", { ids: Array(FAILED_CAP + 1).fill(id) });
  });

  it("tracker.insertRow field limits: the limit passes, one more fails", () => {
    const base = { company: "c", title: "t" };
    const fields = ["company", "title", "link", "salary", "notes"] as const;
    for (const f of fields) {
      const at = { ...base, [f]: "x".repeat(FIELD_LIMITS[f]) };
      expect(VALIDATORS["tracker.insertRow"](at)).toEqual(at);
      rejects("tracker.insertRow", {
        ...base,
        [f]: "x".repeat(FIELD_LIMITS[f] + 1),
      });
    }
  });

  it("cell values take the longest field limit, undo previousCell 5000, not one more", () => {
    const ref = { key: "k", rowNumber: 2 };
    const cellMax = Math.max(...Object.values(FIELD_LIMITS));
    const at = "x".repeat(cellMax);
    const over = at + "x";
    const ok = { ref, changes: { Notes: at }, expected: { Notes: at } };
    expect(VALIDATORS["tracker.updateCells"](ok)).toEqual(ok);
    rejects("tracker.updateCells", { ...ok, changes: { Notes: over } });
    rejects("tracker.updateCells", { ...ok, expected: { Notes: over } });
    const undo = { ref, updatedOn: "", expected: [] };
    const restore = (previousCell: string) => ({
      ...undo,
      undo: { kind: "restore", previousCell },
    });
    const prev = "x".repeat(5000);
    expect(VALIDATORS["tracker.undoStatus"](restore(prev)).undo).toEqual({
      kind: "restore",
      previousCell: prev,
    });
    rejects("tracker.undoStatus", restore(prev + "x"));
  });

  it("tracker.setSetting limits: 1000 for boardColumns, 100 otherwise", () => {
    const set = VALIDATORS["tracker.setSetting"];
    expect(set({ key: "boardColumns", value: "x".repeat(1000) }).key).toBe(
      "boardColumns",
    );
    rejects("tracker.setSetting", {
      key: "boardColumns",
      value: "x".repeat(1001),
    });
    expect(set({ key: "staleDays", value: "x".repeat(100) }).key).toBe(
      "staleDays",
    );
    rejects("tracker.setSetting", { key: "staleDays", value: "x".repeat(101) });
    rejects("tracker.setSetting", {
      key: "freshHours",
      value: "x".repeat(101),
    });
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
    rejects("tracker.create", { ...ok, type: "csv" });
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
    rejects("tracker.open", { ...ok, type: "memory" });
    rejects("tracker.open", { ...ok, type: "csv" });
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
      expect(parseSiteHealths({ linkedin: { state, at: 1 } })).toEqual([
        { siteId: "linkedin", state, at: 1 },
      ]);
    }
    expect(PAGE_HEALTH_STATES).toEqual([
      "ok",
      "layout-changed",
      "unsupported-language",
    ]);
  });

  it("site.choose", () => {
    expect(
      VALIDATORS["site.choose"]({ siteId: "indeed", on: true, extra: 1 }),
    ).toEqual({ siteId: "indeed", on: true });
    rejects("site.choose", { siteId: "", on: true });
    rejects("site.choose", { siteId: "x".repeat(41), on: true });
    rejects("site.choose", { siteId: "indeed", on: "yes" });
    rejects("site.choose", { siteId: "indeed" });
    rejects("site.choose", null);
  });

  it("site.dismiss", () => {
    expect(VALIDATORS["site.dismiss"]({ siteId: "indeed", x: 1 })).toEqual({
      siteId: "indeed",
    });
    rejects("site.dismiss", { siteId: "" });
    rejects("site.dismiss", { siteId: 3 });
    rejects("site.dismiss", { siteId: "x".repeat(41) });
  });

  it("site.health", () => {
    expect(
      VALIDATORS["site.health"]({ siteId: "linkedin", state: "ok" }),
    ).toEqual({ siteId: "linkedin", state: "ok" });
    rejects("site.health", { siteId: "x".repeat(41), state: "ok" });
    rejects("site.health", { siteId: "linkedin", state: "broken" });
    rejects("site.health", { siteId: "", state: "ok" });
    rejects("site.health", { siteId: "nowhere", state: "ok" });
  });

  describe("tracker.changeDetail (my-details HLD §4)", () => {
    const check = VALIDATORS["tracker.changeDetail"];

    it("passes each kind of change through, dropping unknown fields", () => {
      expect(
        check({
          change: { kind: "rename", name: "Phone", to: "Mobile", x: 1 },
        }),
      ).toEqual({ change: { kind: "rename", name: "Phone", to: "Mobile" } });
      expect(
        check({ change: { kind: "value", name: "Phone", value: "+48 555" } }),
      ).toEqual({ change: { kind: "value", name: "Phone", value: "+48 555" } });
      expect(
        check({ change: { kind: "add", name: "Portfolio", value: "" } }),
      ).toEqual({ change: { kind: "add", name: "Portfolio", value: "" } });
      expect(check({ change: { kind: "remove", name: "Phone" } })).toEqual({
        change: { kind: "remove", name: "Phone" },
      });
      expect(
        check({
          change: {
            kind: "restore",
            row: 2,
            cells: ["Phone", "1", null, 5, true],
          },
        }),
      ).toEqual({
        change: {
          kind: "restore",
          row: 2,
          cells: ["Phone", "1", null, 5, true],
        },
      });
    });

    it("leaves an empty new name to the op, which answers with its message", () => {
      expect(check({ change: { kind: "add", name: "", value: "v" } })).toEqual({
        change: { kind: "add", name: "", value: "v" },
      });
    });

    it.each([
      ["no change", {}],
      ["an unknown kind", { change: { kind: "clear" } }],
      ["a change that is not an object", { change: "remove" }],
      ["a missing name", { change: { kind: "remove" } }],
      [
        "an empty current name",
        { change: { kind: "value", name: "", value: "v" } },
      ],
      ["a name that is not text", { change: { kind: "remove", name: 5 } }],
      [
        "an over-long new name",
        { change: { kind: "add", name: "x".repeat(161), value: "" } },
      ],
      [
        "an over-long value",
        { change: { kind: "value", name: "Phone", value: "x".repeat(2001) } },
      ],
      [
        "a value that is not text",
        { change: { kind: "value", name: "Phone", value: 5 } },
      ],
      [
        "a restore into the header row",
        { change: { kind: "restore", row: 0, cells: ["Phone"] } },
      ],
      [
        "a restore with a fractional row",
        { change: { kind: "restore", row: 1.5, cells: ["Phone"] } },
      ],
      ["a restore without cells", { change: { kind: "restore", row: 1 } }],
      [
        "a restore with too many cells",
        { change: { kind: "restore", row: 1, cells: Array(101).fill("x") } },
      ],
      [
        "a restore with an object cell",
        { change: { kind: "restore", row: 1, cells: [{}] } },
      ],
      [
        "a restore with a non-finite number",
        { change: { kind: "restore", row: 1, cells: [Infinity] } },
      ],
    ])("rejects %s", (_, params) => {
      rejects("tracker.changeDetail", params);
    });

    it("passes a restored row's entered cells through as they are", () => {
      const entered = [
        { userEnteredValue: { stringValue: "GitHub" } },
        {},
        { userEnteredValue: { formulaValue: "=LEN(B3)" } },
      ];
      const change = { kind: "restore", row: 2, cells: ["GitHub"], entered };
      expect(check({ change })).toEqual({ change });
    });

    it.each([
      ["entered cells that are not a list", { a: 1 }],
      ["an entered cell that is not an object", ["=1"]],
      ["more entered cells than a row may have", Array(101).fill({})],
      ["entered cells too large as a whole", [{ note: "x".repeat(200_001) }]],
    ])("rejects a restore with %s", (_, entered) => {
      rejects("tracker.changeDetail", {
        change: { kind: "restore", row: 1, cells: ["GitHub"], entered },
      });
    });
  });
});
