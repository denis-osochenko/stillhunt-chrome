import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { rowKey } from "@/tracker/keys";
import type { QueueEntry } from "./queue";
import {
  FAILED_CAP,
  failedStore,
  isFailedWrite,
  toFailedWrite,
  toPendingWrite,
} from "./published";
import type { FailedWrite, TrackerSnapshot } from "./contract/snapshot";

const entry = (op: QueueEntry["op"]): QueueEntry => ({
  id: "e1",
  op,
  createdAt: 1,
  attempts: 2,
});
const ref = { key: rowKey("Acme", "T"), rowNumber: 2 };
const snap = {
  schema: {
    labels: [
      { label: "Saved", category: "Saved" },
      { label: "Applied", category: "Applied" },
    ],
  },
  rows: [{ ref, company: "Acme", title: "T", status: ["Saved", "Applied"] }],
} as unknown as TrackerSnapshot;

describe("toPendingWrite", () => {
  it("carries held only for a held entry", () => {
    const op: QueueEntry["op"] = {
      type: "setStatus",
      ref,
      label: "Applied",
      expected: [],
    };
    expect(toPendingWrite(entry(op), null)).not.toHaveProperty("held");
    expect(toPendingWrite({ ...entry(op), held: true }, null)).toMatchObject({
      held: true,
      attempts: 2,
    });
  });

  it("maps the four row ops with attempts", () => {
    expect(
      toPendingWrite(
        entry({ type: "setStatus", ref, label: "Applied", expected: [] }),
        null,
      ),
    ).toEqual({
      id: "e1",
      type: "setStatus",
      key: ref.key,
      label: "Applied",
      attempts: 2,
    });
    expect(
      toPendingWrite(
        entry({
          type: "updateCells",
          ref,
          changes: { Notes: "x" },
          expected: {},
        }),
        null,
      ),
    ).toMatchObject({
      type: "updateCells",
      key: ref.key,
      changes: { Notes: "x" },
    });
    expect(
      toPendingWrite(
        entry({ type: "insertRow", fields: { company: "Acme", title: " T " } }),
        null,
      ),
    ).toMatchObject({ type: "insertRow", key: rowKey("Acme", "T") });
  });

  it("undoStatus: restore parses the old cell, removeLast drops the row's last label", () => {
    const restore = toPendingWrite(
      entry({
        type: "undoStatus",
        ref,
        undo: { kind: "restore", previousCell: "saved" },
        updatedOn: "2026-11-01",
        expected: [],
      }),
      snap,
    );
    expect(restore).toMatchObject({
      previous: ["Saved"],
      updatedOn: "2026-11-01",
    });
    const last = toPendingWrite(
      entry({
        type: "undoStatus",
        ref,
        undo: { kind: "removeLast", label: "Applied" },
        updatedOn: "",
        expected: [],
      }),
      snap,
    );
    expect(last).toMatchObject({ previous: ["Saved"] });
    expect(
      toPendingWrite(
        entry({
          type: "undoStatus",
          ref: { key: "unknown", rowNumber: 9 },
          undo: { kind: "removeLast", label: "A" },
          updatedOn: "",
          expected: [],
        }),
        null,
      ),
    ).toMatchObject({ previous: [] });
  });

  it("is null for the other ops", () => {
    expect(
      toPendingWrite(entry({ type: "setStatusMode", mode: "single" }), snap),
    ).toBeNull();
    expect(
      toPendingWrite(
        entry({ type: "setSetting", key: "freshHours", value: "9" }),
        snap,
      ),
    ).toBeNull();
    expect(
      toFailedWrite(
        entry({ type: "addLabels", defs: [] }),
        { code: "Conflict", message: "m" },
        snap,
        5,
      ),
    ).toBeNull();
  });
});

describe("toFailedWrite", () => {
  const error = { code: "Conflict" as const, message: "m" };
  it("takes the company from the stored row, empty when unknown", () => {
    const op = {
      type: "setStatus" as const,
      ref,
      label: "Applied",
      expected: [],
    };
    expect(toFailedWrite(entry(op), error, snap, 7)).toEqual({
      id: "e1",
      type: "setStatus",
      key: ref.key,
      company: "Acme",
      error,
      at: 7,
    });
    expect(toFailedWrite(entry(op), error, null, 7)?.company).toBe("");
  });
});

describe("toFailedWrite for My details", () => {
  const error = { code: "Forbidden" as const, message: "m" };
  it("records a refused detail write under the name Settings shows", () => {
    const op = { type: "setDetailValue" as const, name: "GitHub", value: "x" };
    expect(toFailedWrite(entry(op), error, null, 7)).toEqual({
      id: "e1",
      type: "setDetailValue",
      key: "GitHub",
      company: "",
      error,
      at: 7,
      name: "GitHub",
    });
  });

  it("names a refused rename by the name the sheet had, which is the row's name", () => {
    const op = {
      type: "renameDetail" as const,
      name: "Phone",
      newName: "Mobile",
    };
    expect(toFailedWrite(entry(op), error, null, 7)).toMatchObject({
      type: "renameDetail",
      key: "Phone",
      name: "Phone",
    });
  });
});

describe("failedStore", () => {
  beforeEach(() => fakeBrowser.reset());
  const w = (id: string): FailedWrite => ({
    id,
    type: "insertRow",
    key: "k",
    company: "",
    error: { code: "Conflict", message: "m" },
    at: 1,
  });

  it("reads empty for a missing or malformed value", async () => {
    expect(await failedStore.read()).toEqual([]);
    await fakeBrowser.storage.local.set({ "sh:failed": "junk" });
    expect(await failedStore.read()).toEqual([]);
  });

  it("reads only well-formed failed writes", async () => {
    const valid = w("ok");
    await fakeBrowser.storage.local.set({
      "sh:failed": [
        valid,
        { id: 1 },
        null,
        "x",
        { ...valid, error: null },
        { ...valid, at: "now" },
      ],
    });
    expect(await failedStore.read()).toEqual([valid]);
  });

  it("isFailedWrite accepts a full record and refuses a partial one", () => {
    expect(isFailedWrite(w("ok"))).toBe(true);
    expect(isFailedWrite({ id: 1 })).toBe(false);
    expect(isFailedWrite(null)).toBe(false);
    expect(isFailedWrite({ ...w("ok"), error: null })).toBe(false);
    expect(isFailedWrite({ ...w("ok"), at: "now" })).toBe(false);
    expect(isFailedWrite({ ...w("ok"), error: { code: "Conflict" } })).toBe(
      true,
    );
  });

  it("appends newest first and caps", async () => {
    for (let i = 0; i < FAILED_CAP + 2; i++)
      await failedStore.append(w(`w${i}`));
    const ids = (await failedStore.read()).map((f) => f.id);
    expect(ids).toHaveLength(FAILED_CAP);
    expect(ids[0]).toBe(`w${FAILED_CAP + 1}`);
  });

  it("acks and clears", async () => {
    await failedStore.append(w("a"));
    await failedStore.append(w("b"));
    await failedStore.ack(["a"]);
    expect((await failedStore.read()).map((f) => f.id)).toEqual(["b"]);
    await failedStore.clear();
    expect(await failedStore.read()).toEqual([]);
  });
});
