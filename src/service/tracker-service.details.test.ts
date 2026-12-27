import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import { TrackerError } from "@/errors";
import type { DetailChange } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";

const write = (change: DetailChange) => ({
  type: "changeDetail" as const,
  change,
});
const PHONE: DetailChange = { kind: "setValue", name: "Phone", value: "+48" };

/** The backend with some methods failing while listed in `down`. */
function flaky(inner: MemoryBackend) {
  const down = new Set<keyof TrackerBackend>();
  const backend = new Proxy(inner as TrackerBackend, {
    get(target, prop) {
      const v = Reflect.get(target, prop) as unknown;
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        if (down.has(prop as keyof TrackerBackend))
          throw new TrackerError("Offline");
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { down, backend };
}

describe("detail changes", () => {
  beforeEach(() => fakeBrowser.reset());

  it("a saved change is in the reloaded details, and nothing is pending", async () => {
    const svc = serviceFor(await seeded());
    expect((await svc.load()).schema).not.toHaveProperty("details");
    expect(await svc.write(write(PHONE))).toEqual({
      status: "done",
      result: null,
    });
    const snap = must(await stored());
    expect(snap.schema?.details).toContainEqual({
      name: "Phone",
      value: "+48",
    });
    expect(snap.pendingDetails).toEqual([]);
  });

  it("a removal answers with what Undo needs, and it survives JSON", async () => {
    const svc = serviceFor(await seeded());
    await svc.write(write(PHONE));
    const out = await svc.write(write({ kind: "remove", name: "Phone" }));
    expect(out).toMatchObject({
      status: "done",
      result: { name: "Phone", value: "+48", after: "Email" },
    });
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  it("a change that cannot reach the sheet is published and keeps the last good details", async () => {
    const f = flaky(await seeded());
    const svc = serviceFor(f.backend);
    await svc.write(write(PHONE));
    f.down.add("changeDetail").add("load");
    const change = { ...PHONE, value: "2" };
    const out = await svc.write(write(change));
    expect(out).toMatchObject({ status: "queued" });
    const snap = must(await stored());
    expect(snap.stale).toBe(true);
    expect(snap.schema?.details).toContainEqual({
      name: "Phone",
      value: "+48",
    });
    expect(snap.pendingDetails).toEqual([
      { id: (out as { id: string }).id, change },
    ]);
    expect(snap.pending).toEqual([]);
    expect(await svc.cancelPending(out as { id: string })).toBe("cancelled");
    expect((await stored())?.pendingDetails).toEqual([]);
  });

  it("a written change stays published until a load succeeds", async () => {
    const f = flaky(await seeded());
    const svc = serviceFor(f.backend);
    await svc.load();
    f.down.add("load");
    expect(await svc.write(write(PHONE))).toMatchObject({ status: "done" });
    const waiting = [{ change: PHONE, written: true }];
    expect((await stored())?.pendingDetails).toMatchObject(waiting);
    await svc.load();
    expect((await stored())?.pendingDetails).toMatchObject(waiting);
    f.down.clear();
    // A cached copy must not stand in for the load that shows the change.
    expect((await svc.load({ maxAgeMs: 30_000 })).pendingDetails).toEqual([]);
  });

  it("a refused change is reported to its caller and is no failed row write", async () => {
    const svc = serviceFor(await seeded());
    await svc.load();
    const out = await svc.write(write({ kind: "remove", name: "Fax" }));
    expect(out).toEqual({
      status: "failed",
      error: {
        code: "RowNotFound",
        message: "“Fax” is no longer in your sheet.",
      },
    });
    const snap = must(await stored());
    expect(snap.failed).toEqual([]);
    expect(snap.pendingDetails).toEqual([]);
  });

  it("adding a job leaves the details alone", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.write(write(PHONE));
    const before = structuredClone(b.doc.tables.details);
    await svc.write({
      type: "insertRow",
      fields: { company: "Acme", title: "T" },
    });
    expect(b.doc.tables.details).toEqual(before);
  });
});
