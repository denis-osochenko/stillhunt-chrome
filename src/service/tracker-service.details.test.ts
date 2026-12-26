import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { LoadResult, TrackerBackend, WriteOp } from "@/backends/types";
import { fold } from "@/tracker/keys";
import { predefinedDetails, type Detail } from "@/tracker/details";
import { writeSnapshot } from "./contract/snapshot";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";

/**
 * A backend whose My details live in memory: each detail method changes them,
 * `load` returns them, and `online` false makes every call fail with Offline.
 */
async function detailBackend(initial: Detail[] = predefinedDetails()) {
  const mem = await seeded();
  const state = {
    details: initial.map((d) => ({ ...d })),
    online: true,
    /** Writes are answered with Forbidden: the sheet refuses them. */
    refusing: false,
  };
  const calls: unknown[][] = [];
  const live = () => {
    if (!state.online) throw new TrackerError("Offline");
  };
  const reach = (...args: unknown[]) => {
    live();
    if (state.refusing)
      throw new TrackerError("Forbidden", "Google refused access.");
    calls.push(args);
  };
  const index = (name: string): number =>
    state.details.findIndex((d) => fold(d.name) === fold(name));
  const row = (name: string): Detail => {
    const i = index(name);
    if (i < 0) throw new TrackerError("RowNotFound");
    return state.details[i] as Detail;
  };
  const backend = {
    async load(): Promise<LoadResult> {
      live();
      const loaded = await mem.load();
      return {
        ...loaded,
        details: state.details.map((d) => ({ ...d })),
      };
    },
    async renameDetail(name: string, newName: string) {
      reach("renameDetail", name, newName);
      row(name).name = newName;
    },
    async setDetailValue(name: string, value: string) {
      reach("setDetailValue", name, value);
      row(name).value = value;
    },
    async addDetail(name: string, value: string) {
      reach("addDetail", name, value);
      state.details.push({ name, value });
    },
    async removeDetail(name: string) {
      reach("removeDetail", name);
      row(name);
      state.details.splice(index(name), 1);
    },
    async restoreDetail(name: string, value: string, after: string | null) {
      reach("restoreDetail", name, value, after);
      const at = after === null ? 0 : index(after) + 1;
      state.details.splice(at, 0, { name, value });
    },
  };
  return {
    backend: backend as unknown as TrackerBackend,
    state,
    calls,
  };
}

const OPS: [WriteOp, string, unknown[]][] = [
  [
    { type: "renameDetail", name: "Email", newName: "Work email" },
    "renameDetail",
    ["Email", "Work email"],
  ],
  [
    { type: "setDetailValue", name: "Phone", value: "+48 555" },
    "setDetailValue",
    ["Phone", "+48 555"],
  ],
  [
    { type: "addDetail", name: "Blog", value: "https://example.com" },
    "addDetail",
    ["Blog", "https://example.com"],
  ],
  [{ type: "removeDetail", name: "GitHub" }, "removeDetail", ["GitHub"]],
  [
    { type: "restoreDetail", name: "GitHub", value: "octo", after: null },
    "restoreDetail",
    ["GitHub", "octo", null],
  ],
];

describe("TrackerService: My details", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("the snapshot carries the backend's details, in sheet order", async () => {
    const d = await detailBackend([
      { name: "Phone", value: "+48" },
      { name: "Blog", value: "" },
    ]);
    const snap = await serviceFor(d.backend).load({ maxAgeMs: 0 });
    expect(snap.details).toEqual([
      { name: "Phone", value: "+48" },
      { name: "Blog", value: "" },
    ]);
    expect((await stored())?.details).toEqual(snap.details);
  });

  it.each(OPS)(
    "%s goes through write and reaches the backend method",
    async (op, method, args) => {
      const d = await detailBackend();
      const service = serviceFor(d.backend);
      const outcome = await service.write(op);
      expect(outcome).toEqual({ status: "done", result: null });
      expect(d.calls).toEqual([[method, ...args]]);
    },
  );

  it("a done write reloads the snapshot with the changed details", async () => {
    const d = await detailBackend();
    const service = serviceFor(d.backend);
    await service.load({ maxAgeMs: 0 });
    await service.write({
      type: "setDetailValue",
      name: "Email",
      value: "alex@example.com",
    });
    const snap = await stored();
    expect(snap?.details).toContainEqual({
      name: "Email",
      value: "alex@example.com",
    });
    expect(snap?.pendingWrites).toBe(0);
    expect(snap?.pending ?? []).toEqual([]);
  });

  it("a write that cannot reach the sheet stays queued, not listed as pending, and lands on retry", async () => {
    const d = await detailBackend();
    d.state.online = false;
    const service = serviceFor(d.backend);
    const outcome = await service.write({
      type: "addDetail",
      name: "Blog",
      value: "https://example.com",
    });
    expect(outcome).toMatchObject({ status: "queued" });
    const waiting = await stored();
    expect(waiting?.pendingWrites).toBe(1);
    expect(waiting?.pending ?? []).toEqual([]);
    expect(waiting?.details).not.toContainEqual({
      name: "Blog",
      value: "https://example.com",
    });

    d.state.online = true;
    await service.retry();
    expect((await stored())?.pendingWrites).toBe(0);
    expect((await stored())?.details).toContainEqual({
      name: "Blog",
      value: "https://example.com",
    });
  });

  it("a queued detail write that Google later refuses is listed as failed, by its name", async () => {
    const d = await detailBackend();
    d.state.online = false;
    const service = serviceFor(d.backend);
    expect(
      await service.write({
        type: "setDetailValue",
        name: "Phone",
        value: "NEW",
      }),
    ).toMatchObject({ status: "queued" });
    d.state.online = true;
    d.state.refusing = true;
    await service.retry();
    const snap = await stored();
    expect(snap?.pendingWrites).toBe(0);
    expect(snap?.failed).toEqual([
      expect.objectContaining({
        type: "setDetailValue",
        key: "Phone",
        name: "Phone",
        error: expect.objectContaining({ code: "Forbidden" }),
      }),
    ]);
  });

  it("a write for a name the sheet no longer has reports failed", async () => {
    const d = await detailBackend();
    const service = serviceFor(d.backend);
    const outcome = await service.write({
      type: "removeDetail",
      name: "Missing",
    });
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "RowNotFound" },
    });
  });

  it("a failed load keeps the details of the same tracker", async () => {
    const d = await detailBackend([{ name: "Email", value: "a@example.com" }]);
    const service = serviceFor(d.backend);
    await service.load({ maxAgeMs: 0 });
    d.state.online = false;
    const stale = await service.load({ maxAgeMs: 0 });
    expect(stale).toMatchObject({ stale: true });
    expect(stale.details).toEqual([{ name: "Email", value: "a@example.com" }]);
  });

  it("a failed load of another tracker has no details", async () => {
    await writeSnapshot({
      backend: "google-sheets",
      source: { name: "Other", id: "other" },
      schema: null,
      rows: [],
      unknownLabels: [],
      details: [{ name: "Email", value: "a@example.com" }],
      readOnly: false,
      loadedAt: 1,
      stale: false,
      pendingWrites: 0,
    });
    const d = await detailBackend();
    d.state.online = false;
    const snap = await serviceFor(d.backend).load({ maxAgeMs: 0 });
    expect(snap).toMatchObject({ stale: true, details: [] });
  });

  it("with no tracker connected the snapshot has no details", async () => {
    const snap = await serviceFor(null).load({ maxAgeMs: 0 });
    expect(snap.details).toEqual([]);
    expect((await stored())?.details).toEqual([]);
  });
});
