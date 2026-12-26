import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import { TrackerError } from "@/errors";
import { predefinedDetails } from "@/tracker/details";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import type { TrackerSnapshot } from "./contract/snapshot";
import { TrackerService } from "./tracker-service";

const stored = async (): Promise<TrackerSnapshot> =>
  must(
    (await fakeBrowser.storage.local.get("sh:snapshot"))["sh:snapshot"] as
      TrackerSnapshot | undefined,
  );

const PHONE = { kind: "value", name: "Phone", value: "0048" } as const;

/** A memory tracker that can be taken offline for writes, reads or both. */
async function setup() {
  const inner = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  await inner.ensureSchema();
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
  return { service, off };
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
});
