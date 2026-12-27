/** My details in the service (my-details HLD §4, §6.2). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import { SEED_DETAIL_NAMES, type DetailChange } from "@/tracker/details";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { TrackerService } from "./tracker-service";

const set = (value: string, name = "GitHub"): DetailChange => ({
  kind: "set",
  name,
  field: "value",
  text: value,
});
const op = (change: DetailChange) => ({
  type: "changeDetails" as const,
  change,
});

async function withDetails(): Promise<MemoryBackend> {
  const b = await seeded();
  await b.changeDetails(set("g"));
  return b;
}

/** Fails every call with Offline while `on`. */
function gate(inner: TrackerBackend) {
  const state = { on: false, backend: inner };
  state.backend = new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        if (state.on) throw new TrackerError("Offline");
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return state;
}

const snapshot = async () => must(await stored());
const gitHub = async () =>
  (await snapshot()).details?.find((d) => d.name === "GitHub")?.value;
const failed = async () =>
  ((await fakeBrowser.storage.local.get("sh:failed"))["sh:failed"] ??
    []) as unknown[];

describe("TrackerService: My details", () => {
  beforeEach(() => fakeBrowser.reset());

  it("puts the details in the snapshot, null without the tab", async () => {
    const svc = serviceFor(await seeded());
    expect((await svc.load()).details).toBeNull();
    fakeBrowser.reset();
    const other = serviceFor(await withDetails());
    await other.load();
    expect((await snapshot()).details).toHaveLength(SEED_DETAIL_NAMES.length);
    expect(await gitHub()).toBe("g");
  });

  it("keeps them after a failed load and drops them on disconnect", async () => {
    const g = gate(await withDetails());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    const stale = await svc.load();
    expect(stale.stale).toBe(true);
    expect(stale.details).toHaveLength(SEED_DETAIL_NAMES.length);
    const gone = await svc.disconnect();
    expect("details" in gone).toBe(false);
  });

  it("does not serve a copy without the field from the cache", async () => {
    const b = await withDetails();
    const svc = serviceFor(b);
    await svc.load();
    const load = vi.spyOn(b, "load");
    await svc.load({ maxAgeMs: 30_000 });
    expect(load).not.toHaveBeenCalled();
    const copy = await snapshot();
    delete copy.details;
    await fakeBrowser.storage.local.set({ "sh:snapshot": copy });
    await svc.load({ maxAgeMs: 30_000 });
    expect(load).toHaveBeenCalledOnce();
    expect(await gitHub()).toBe("g");
  });

  it("publishes a waiting change, apart from the row writes", async () => {
    const g = gate(await withDetails());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    const outcome = await svc.write(op(set("new")));
    expect(outcome).toMatchObject({ status: "queued" });
    const snap = await snapshot();
    expect(snap.pendingDetails).toEqual([
      { id: expect.any(String) as string, change: set("new") },
    ]);
    expect(snap.pending).toEqual([]);
    expect(snap.pendingWrites).toBe(1);
    expect(snap.waitingWrites).toBe(1);
    // The copy itself is as last read.
    expect(await gitHub()).toBe("g");
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap);
  });

  it("marks a change written until a load succeeds, then drops it", async () => {
    const b = await withDetails();
    const svc = serviceFor(b);
    await svc.load();
    const real = b.load.bind(b);
    const load = vi
      .spyOn(b, "load")
      .mockRejectedValue(new TrackerError("Offline"));
    await svc.write(op(set("new")));
    expect((await snapshot()).pendingDetails).toMatchObject([
      { written: true, change: set("new") },
    ]);
    expect((await snapshot()).pendingWrites).toBe(0);
    // A second failed load carries the mark over.
    await svc.load();
    expect((await snapshot()).pendingDetails).toHaveLength(1);
    load.mockImplementation(real);
    await svc.load();
    expect((await snapshot()).pendingDetails).toEqual([]);
    expect(await gitHub()).toBe("new");
  });

  it("does not serve a copy with waiting changes from the cache", async () => {
    const b = await withDetails();
    const svc = serviceFor(b);
    await svc.load();
    const copy = await snapshot();
    await fakeBrowser.storage.local.set({
      "sh:snapshot": {
        ...copy,
        pendingDetails: [{ id: "x", change: set("y"), written: true }],
      },
    });
    const load = vi.spyOn(b, "load");
    await svc.load({ maxAgeMs: 30_000 });
    expect(load).toHaveBeenCalledOnce();
  });

  it("records a failure nobody waits for under the detail's name", async () => {
    const g = gate(await withDetails());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    await svc.write(op(set("x", "Email")));
    g.on = false;
    await g.backend.changeDetails({
      kind: "remove",
      name: "Email",
      undoId: "u",
    });
    await svc.retry();
    expect(await failed()).toEqual([
      expect.objectContaining({
        type: "changeDetails",
        company: "Email",
        key: "email",
        error: { code: "RowNotFound", message: expect.any(String) as string },
      }),
    ]);
    expect((await snapshot()).failed).toHaveLength(1);
    expect((await snapshot()).pendingDetails).toEqual([]);
  });

  it("records nothing for a failure its caller is told about", async () => {
    const svc = serviceFor(await withDetails());
    await svc.load();
    expect(await svc.write(op(set("x", "Nobody")))).toMatchObject({
      status: "failed",
      error: { code: "RowNotFound" },
    });
    expect(await failed()).toEqual([]);
  });

  it("refuses a change to a view-only tracker", async () => {
    const b = await withDetails();
    const change = vi.spyOn(b, "changeDetails");
    const svc = new TrackerService({
      backends: fixedFactory({
        backend: b,
        kind: "google-sheets",
        config: { type: "google-sheets", id: "m1" },
        source: { name: "Mem", id: "m1" },
      }),
      now: () => 1000,
    });
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "m1" },
    });
    await fakeBrowser.storage.local.set({
      "sh:access": {
        target: "google-sheets:m1",
        access: "read-only",
        checkedAt: 1,
      },
    });
    expect(await svc.write(op(set("x")))).toMatchObject({
      status: "failed",
      error: { code: "ReadOnly" },
    });
    expect(change).not.toHaveBeenCalled();
  });
});

describe("TrackerService: removing a detail and Undo", () => {
  beforeEach(() => fakeBrowser.reset());

  const UNDO = "3b241101-e2bb-4255-8caf-4136c566a962";
  const OTHER = "9b241101-e2bb-4255-8caf-4136c566a962";
  const remove = (name = "GitHub", undoId = UNDO) =>
    op({ kind: "remove", name, undoId });
  const kept = async () =>
    (await fakeBrowser.storage.local.get("sh:removedDetail"))[
      "sh:removedDetail"
    ];
  const names = async () => (await snapshot()).details?.map((d) => d.name);
  const all = [...SEED_DETAIL_NAMES];
  const without = all.filter((n) => n !== "GitHub");
  const gone = {
    status: "failed",
    error: {
      code: "Conflict",
      message: "This removal can't be undone any more.",
    },
  };

  it("answers done with no result and keeps the row in the worker", async () => {
    const svc = serviceFor(await withDetails());
    await svc.load();
    expect(await svc.write(remove())).toEqual({
      status: "done",
      result: null,
    });
    expect(await kept()).toMatchObject({
      undoId: UNDO,
      row: { name: "GitHub", value: "g" },
    });
    expect(JSON.stringify(await snapshot())).not.toContain("removedDetail");
  });

  it("puts a removed row back, also after the worker restarted", async () => {
    const b = await withDetails();
    await serviceFor(b).write(remove());
    const restarted = serviceFor(b);
    expect(await restarted.undoDetail({ undoId: UNDO })).toEqual({
      status: "done",
      result: null,
    });
    expect(await names()).toEqual(all);
    expect(await gitHub()).toBe("g");
    expect(await kept()).toBeUndefined();
    expect(await restarted.undoDetail({ undoId: UNDO })).toEqual(gone);
    expect(await names()).toEqual(all);
  });

  it("drops a removal that has not run yet", async () => {
    const g = gate(await withDetails());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    expect(await svc.write(remove())).toMatchObject({ status: "queued" });
    expect((await snapshot()).pendingDetails).toHaveLength(1);
    expect(await svc.undoDetail({ undoId: UNDO })).toEqual({
      status: "done",
      result: null,
    });
    expect((await snapshot()).pendingDetails).toEqual([]);
    expect((await snapshot()).pendingWrites).toBe(0);
    g.on = false;
    await svc.retry();
    await svc.load();
    expect(await names()).toEqual(all);
  });

  it("undoes a removal that waited and ran later", async () => {
    const g = gate(await withDetails());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    await svc.write(remove());
    g.on = false;
    await svc.retry();
    expect(await names()).toEqual(without);
    await svc.undoDetail({ undoId: UNDO });
    expect(await names()).toEqual(all);
  });

  it("refuses a wrong id", async () => {
    const svc = serviceFor(await withDetails());
    await svc.write(remove());
    expect(await svc.undoDetail({ undoId: OTHER })).toEqual(gone);
    expect(await names()).toEqual(without);
  });

  it("refuses after another change", async () => {
    const svc = serviceFor(await withDetails());
    await svc.write(remove());
    await svc.write(op(set("x", "Email")));
    expect(await kept()).toBeUndefined();
    expect(await svc.undoDetail({ undoId: UNDO })).toEqual(gone);
  });

  it("offers only the last removal", async () => {
    const svc = serviceFor(await withDetails());
    await svc.write(remove());
    await svc.write(remove("Email", OTHER));
    expect(await svc.undoDetail({ undoId: UNDO })).toEqual(gone);
    expect(await svc.undoDetail({ undoId: OTHER })).toMatchObject({
      status: "done",
    });
  });

  it("refuses once another tracker is connected", async () => {
    const svc = serviceFor(await withDetails());
    await svc.write(remove());
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "other" },
    });
    expect(await svc.undoDetail({ undoId: UNDO })).toEqual(gone);
    expect(await names()).toEqual(without);
  });

  it("forgets the row on disconnect", async () => {
    const svc = serviceFor(await withDetails());
    await svc.write(remove());
    await svc.disconnect();
    expect(await kept()).toBeUndefined();
  });
});
