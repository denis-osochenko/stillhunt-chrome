import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import type { DetailChange } from "@/tracker/details";
import { markMaybeWritten, TrackerError } from "@/errors";
import { predefinedDetails } from "@/tracker/details";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import type { TrackerSnapshot } from "./contract/snapshot";
import { SWITCHED } from "./contract/outcomes";
import { TrackerService } from "./tracker-service";

const stored = async (): Promise<TrackerSnapshot> =>
  must(
    (await fakeBrowser.storage.local.get("sh:snapshot"))["sh:snapshot"] as
      TrackerSnapshot | undefined,
  );

const PHONE = { kind: "value", name: "Phone", value: "0048" } as const;

/** A memory tracker that can be taken offline for writes, reads or both. */
async function setup(details?: string[][]) {
  const inner = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  await inner.ensureSchema();
  if (details)
    inner.doc = { ...inner.doc, tables: { ...inner.doc.tables, details } };
  const off = { writes: false, reads: false };
  const backend = new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        if (prop === "load" ? off.reads : off.writes)
          throw new TrackerError("Offline");
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as TrackerBackend;
  const service = new TrackerService({
    backends: fixedFactory({
      backend,
      kind: "google-sheets",
      config: { type: "google-sheets", id: "m1" },
      source: { name: "Mem", id: "m1" },
    }),
    now: () => 1000,
  });
  await service.load();
  return { service, off, inner };
}

/** Sends the change while Google is away, then brings it back and retries. */
async function later(
  { service, off }: Awaited<ReturnType<typeof setup>>,
  change: DetailChange,
  meanwhile?: () => Promise<unknown>,
) {
  off.writes = off.reads = true;
  const out = await service.write({ type: "detail", change });
  off.writes = off.reads = false;
  await meanwhile?.();
  await service.retry();
  return out.status === "queued" ? out.id : "";
}

describe("TrackerService: My details", () => {
  beforeEach(() => fakeBrowser.reset());

  it("publishes what the load read, null before the tab exists", async () => {
    const { service } = await setup();
    expect((await stored()).details).toBeNull();
    await service.write({ type: "detail", change: PHONE });
    const after = await stored();
    expect(after.details).toContainEqual({ name: "Phone", value: "0048" });
    expect(after.pendingDetails).toBeUndefined();
  });

  it("answers a removal with the removed row", async () => {
    const { service } = await setup();
    const out = await service.write({
      type: "detail",
      change: { kind: "remove", name: "Email" },
    });
    expect(out).toMatchObject({ status: "done", result: { index: 2 } });
    expect((await stored()).details).toHaveLength(
      predefinedDetails().length - 1,
    );
  });

  it("publishes an offline change as pending and saves it on retry", async () => {
    const { service, off } = await setup();
    off.writes = off.reads = true;
    const out = await service.write({ type: "detail", change: PHONE });
    expect(out.status).toBe("queued");
    const offline = await stored();
    expect(offline.details).toBeNull();
    expect(offline.pendingDetails).toMatchObject([{ change: PHONE }]);
    off.writes = off.reads = false;
    await service.retry();
    const online = await stored();
    expect(online.pendingDetails).toBeUndefined();
    expect(online.details).toContainEqual({ name: "Phone", value: "0048" });
  });

  it("publishes why a change nobody waits for was refused", async () => {
    const t = await setup([
      ["Name", "Value"],
      ["GitHub", "g"],
    ]);
    const id = await later(
      t,
      { kind: "value", name: "GitHub", value: "new" },
      () => t.inner.changeDetail({ kind: "remove", name: "GitHub" }),
    );
    const after = await stored();
    expect(after.pendingDetails).toBeUndefined();
    expect(after.settledDetails).toEqual([
      {
        id,
        error: {
          code: "RowNotFound",
          message: "“GitHub” is no longer in your sheet.",
        },
      },
    ]);
  });

  it("publishes that a queued change was saved, without its rows", async () => {
    const t = await setup();
    const id = await later(t, { kind: "remove", name: "Email" });
    expect((await stored()).settledDetails).toEqual([{ id }]);
  });

  it("undoes a queued removal that has run, with the whole row", async () => {
    const table = [
      ["Name", "Value", "Mine"],
      ["Phone", "1", "work"],
      ["GitHub", "g", "note"],
    ];
    const t = await setup(table);
    const removal = await later(t, { kind: "remove", name: "Phone" });
    expect(await t.service.cancelPending({ id: removal })).toBe("notFound");
    const out = await t.service.write({
      type: "detail",
      change: {
        kind: "restore",
        detail: { name: "Phone", value: "1" },
        after: "",
        position: 0,
        removal,
      },
    });
    expect(out.status).toBe("done");
    expect((await t.inner.load()).details?.[0]?.name).toBe("Phone");
    expect(t.inner.doc.tables.details).toEqual(table);
  });

  it("answers Undo of a refused removal with the reason", async () => {
    const t = await setup();
    const removal = await later(t, { kind: "remove", name: "Email" }, () =>
      t.inner.changeDetail({ kind: "remove", name: "Email" }),
    );
    const out = await t.service.write({
      type: "detail",
      change: {
        kind: "restore",
        detail: { name: "Email", value: "" },
        after: "",
        position: 1,
        removal,
      },
    });
    expect(out).toMatchObject({
      status: "failed",
      error: { code: "RowNotFound" },
    });
  });

  it("keeps a written change in view while the reload fails", async () => {
    const { service, off } = await setup();
    off.reads = true;
    await service.write({ type: "detail", change: PHONE });
    expect((await stored()).pendingDetails).toMatchObject([
      { change: PHONE, written: true },
    ]);
    off.reads = false;
    await service.load();
    expect((await stored()).pendingDetails).toBeUndefined();
  });

  it("reports a name that is gone and writes nothing", async () => {
    const { service } = await setup();
    const out = await service.write({
      type: "detail",
      change: { kind: "value", name: "Fax", value: "1" },
    });
    expect(out).toMatchObject({
      status: "failed",
      error: {
        code: "RowNotFound",
        message: "“Fax” is no longer in your sheet.",
      },
    });
    expect((await stored()).details).toBeNull();
  });

  const rows = [
    ["Name", "Value", "Mine"],
    ["Phone", "1", "work"],
  ];
  const ref = "0f8fad5b-d9cb-469f-a165-70867728950e";

  it("refuses what cites a refused change, however late it is sent", async () => {
    const t = await setup(rows);
    const add = {
      kind: "add",
      detail: { name: "Phone", value: "2" },
      ref,
    } as const;
    await t.service.write({ type: "detail", change: add });
    // The page has not heard of the refusal yet.
    const out = await t.service.write({
      type: "detail",
      change: { kind: "value", name: "Phone", value: "mine", needs: ref },
    });
    expect(out).toMatchObject({
      status: "failed",
      error: { code: "Duplicate" },
    });
    expect(t.inner.doc.tables.details).toEqual(rows);
  });

  /** A removal that is applied, or not, while its reply is lost. */
  async function lostReply(applied: boolean) {
    const t = await setup(rows);
    const real = t.inner.changeDetail.bind(t.inner);
    vi.spyOn(t.inner, "changeDetail").mockImplementationOnce(async (change) => {
      if (applied) await real(change);
      throw markMaybeWritten(new TrackerError("Offline"));
    });
    const change = { kind: "remove", name: "Phone", value: "1" } as const;
    const out = await t.service.write({ type: "detail", change });
    return { ...t, id: out.status === "queued" ? out.id : "" };
  }

  it("takes a write whose reply was lost for saved when it runs again", async () => {
    const t = await lostReply(true);
    await t.service.retry();
    expect((await stored()).settledDetails).toEqual([{ id: t.id }]);
  });

  it.each([true, false])(
    "does not cancel a removal that may be written (applied: %s), and Undo brings it back",
    async (applied) => {
      const t = await lostReply(applied);
      expect(await t.service.cancelPending({ id: t.id })).toBe("notFound");
      await t.service.write({
        type: "detail",
        change: {
          kind: "restore",
          detail: { name: "Phone", value: "1" },
          after: "",
          position: 0,
          removal: t.id,
        },
      });
      // A row that was never taken out comes back with its own columns.
      expect(t.inner.doc.tables.details).toEqual(
        applied ? [rows[0], ["Phone", "1"]] : rows,
      );
    },
  );

  it("writes nothing for a page that still shows another tracker", async () => {
    const t = await setup(rows);
    const change = { kind: "value", name: "Phone", value: "2" } as const;
    const out = await t.service.write({ type: "detail", change }, "other");
    expect(out).toEqual({ status: "failed", error: SWITCHED });
    expect(t.inner.doc.tables.details).toEqual(rows);
    expect(
      await t.service.write({ type: "detail", change }, "m1"),
    ).toMatchObject({ status: "done" });
  });
});
