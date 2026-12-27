import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { MemoryBackend } from "@/backends/memory";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { deferred, seeded } from "@@/test/helpers/tracker-service";
import { TrackerService } from "./tracker-service";
import type { WriteOp } from "@/backends/types";

const add = (company: string): WriteOp => ({
  type: "insertRow",
  fields: { company, title: "Engineer", addedOn: "2026-12-01" },
});

function direct(backend: MemoryBackend) {
  return new TrackerService({
    backends: fixedFactory({
      backend,
      kind: "excel",
      direct: true,
      config: { type: "excel", id: "f1", name: "Jobs.xlsx" },
      source: { id: "f1", name: "Jobs.xlsx" },
    }),
    now: () => 1000,
  });
}

const queued = async () =>
  (await fakeBrowser.storage.local.get("sh:queue"))["sh:queue"];

describe("writes of an Excel tracker (Excel storage HLD §2 E5, E7)", () => {
  let backend: MemoryBackend;
  let service: TrackerService;
  beforeEach(async () => {
    fakeBrowser.reset();
    backend = await seeded();
    service = direct(backend);
    await service.load();
  });

  it("saves at once and publishes the new state, without the queue", async () => {
    const out = await service.write(add("Acme"));
    expect(out.status).toBe("done");
    expect((await service.load()).rows.map((r) => r.company)).toEqual(["Acme"]);
    expect(await queued()).toBeUndefined();
  });

  it("a file problem fails the change, keeps the last copy and makes the tracker read-only", async () => {
    await service.write(add("Acme"));
    const load = vi.spyOn(backend, "load");
    backend.failNext("FileBusy");
    const out = await service.write(add("Beta"));
    expect(out).toMatchObject({
      status: "failed",
      error: { code: "FileBusy" },
    });
    expect(load).not.toHaveBeenCalled(); // a re-read would hide the reason
    const snap = (await fakeBrowser.storage.local.get("sh:snapshot"))[
      "sh:snapshot"
    ];
    expect(snap).toMatchObject({
      readOnly: true,
      stale: true,
      error: { code: "FileBusy" },
      rows: [{ company: "Acme" }],
    });
    expect(await queued()).toBeUndefined();
  });

  it("the next read that succeeds makes it editable again", async () => {
    backend.failNext("FileBusy");
    await service.write(add("Beta"));
    const s = await service.load({ maxAgeMs: 60_000 });
    expect(s).toMatchObject({ readOnly: false, stale: false });
    expect(s.error).toBeUndefined();
    expect((await service.write(add("Beta"))).status).toBe("done");
  });

  it("a refused change is reported and followed by a read, not by read-only", async () => {
    await service.write(add("Acme"));
    const out = await service.write({
      type: "setStatus",
      ref: { key: "acme\u0000engineer", rowNumber: 2 },
      label: "Applied",
      expected: ["Offer"],
    });
    expect(out.status).toBe("failed");
    const s = await service.load();
    expect(s.readOnly).toBe(false);
    expect(s.error).toBeUndefined();
  });

  it("changes made together are saved one after another, in order", async () => {
    const gate = deferred();
    const real = backend.insertRow.bind(backend);
    const order: string[] = [];
    vi.spyOn(backend, "insertRow").mockImplementation(async (row) => {
      order.push(`start ${row.company}`);
      if (row.company === "One") await gate.promise;
      const r = await real(row);
      order.push(`end ${row.company}`);
      return r;
    });
    const all = ["One", "Two", "Three"].map((c) => service.write(add(c)));
    gate.resolve();
    expect((await Promise.all(all)).map((o) => o.status)).toEqual([
      "done",
      "done",
      "done",
    ]);
    expect(order).toEqual(
      ["One", "Two", "Three"].flatMap((c) => [`start ${c}`, `end ${c}`]),
    );
  });

  it("reads the file for every load, also when the copy is fresh", async () => {
    const load = vi.spyOn(backend, "load");
    await service.load({ maxAgeMs: 60_000 });
    expect(load).toHaveBeenCalledTimes(1);
  });
});
