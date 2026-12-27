import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { DetailChange, RemovedDetail } from "@/tracker/details";
import {
  keepRemoved,
  removedDetailStore,
  toFailedDetail,
  toPendingDetail,
} from "./detail-writes";
import type { QueueEntry } from "./queue";

const entry = (op: QueueEntry["op"]): QueueEntry => ({
  id: "e1",
  op,
  createdAt: 1,
  attempts: 2,
  held: true,
});
const changed = (change: DetailChange) =>
  entry({ type: "changeDetails", change });

const row: RemovedDetail = {
  name: "GitHub",
  value: "g",
  position: 1,
  row: 2,
  cells: [{ note: "the user's own" }],
};

describe("toPendingDetail", () => {
  it("publishes the id and the change", () => {
    const change: DetailChange = { kind: "add", name: "a", value: "1" };
    expect(toPendingDetail(changed(change))).toEqual({ id: "e1", change });
  });

  it("publishes a restore without the row's cells", () => {
    expect(toPendingDetail(changed({ kind: "restore", row }))).toEqual({
      id: "e1",
      change: { kind: "restore", row: { ...row, cells: [] } },
    });
    expect(row.cells).toHaveLength(1);
  });

  it("answers null for a row op", () => {
    expect(
      toPendingDetail(entry({ type: "setStatusMode", mode: "single" })),
    ).toBeNull();
  });
});

describe("toFailedDetail", () => {
  const error = { code: "RowNotFound", message: "gone" } as const;

  it.each<[string, DetailChange, string]>([
    [
      "set",
      { kind: "set", name: "Git  Hub", field: "value", text: "x" },
      "Git  Hub",
    ],
    ["add", { kind: "add", name: "Mine", value: "1" }, "Mine"],
    ["remove", { kind: "remove", name: "Email", undoId: "u" }, "Email"],
    ["restore", { kind: "restore", row }, "GitHub"],
  ])("names a failed %s by the detail", (_case, change, company) => {
    expect(toFailedDetail("e1", change, error, 7)).toEqual({
      id: "e1",
      type: "changeDetails",
      key: company.toLowerCase().replace("  ", " "),
      company,
      error,
      at: 7,
    });
  });
});

describe("keepRemoved", () => {
  beforeEach(() => fakeBrowser.reset());

  const removal = {
    ...changed({ kind: "remove", name: "GitHub", undoId: "u1" }),
    target: "google-sheets:s",
  };
  const kept = { undoId: "u1", target: "google-sheets:s", row };
  const stored = async () =>
    (await fakeBrowser.storage.local.get("sh:removedDetail"))[
      "sh:removedDetail"
    ];

  it("stores the removed row with its undo id and tracker", async () => {
    await keepRemoved(removedDetailStore, removal, row);
    expect(await stored()).toEqual(kept);
    expect(await removedDetailStore.read()).toEqual(kept);
  });

  it.each<[string, DetailChange]>([
    ["set", { kind: "set", name: "a", field: "value", text: "x" }],
    ["add", { kind: "add", name: "a", value: "" }],
    ["restore", { kind: "restore", row }],
  ])("is cleared by a %s", async (_case, change) => {
    await keepRemoved(removedDetailStore, removal, row);
    await keepRemoved(removedDetailStore, changed(change), null);
    expect(await stored()).toBeUndefined();
  });

  it("leaves it for any other op", async () => {
    await keepRemoved(removedDetailStore, removal, row);
    await keepRemoved(
      removedDetailStore,
      entry({ type: "setStatusMode", mode: "single" }),
      null,
    );
    expect(await stored()).toEqual(kept);
  });

  it("logs a storage failure and does not fail the write", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = {
      ...removedDetailStore,
      write: async () => {
        throw new Error("QUOTA_BYTES");
      },
    };
    await expect(keepRemoved(broken, removal, row)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it.each([null, "x", { undoId: "u" }, { undoId: "u", target: "t", row: {} }])(
    "reads the malformed record %j as none",
    async (value) => {
      await fakeBrowser.storage.local.set({ "sh:removedDetail": value });
      expect(await removedDetailStore.read()).toBeNull();
    },
  );
});
