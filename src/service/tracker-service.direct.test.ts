/** A tracker whose writes are never stored: an Excel file (excel HLD §3 X4, X7). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { fileProblem, TrackerError } from "@/errors";
import type { MemoryBackend } from "@/backends/memory";
import type { BackendConfig, TrackerBackend } from "@/backends/types";
import { rowKey } from "@/tracker/keys";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { deferred, seeded, stored } from "@@/test/helpers/tracker-service";
import type { BackendFactory } from "./types";
import { TrackerService } from "./tracker-service";

const CONFIG: BackendConfig = {
  type: "excel",
  id: "0b7f4c1e-52a5-4f43-9a51-3f6d8f2f3c11",
  name: "Jobs.xlsx",
};

const queued = async (): Promise<unknown> =>
  (await fakeBrowser.storage.local.get("sh:queue"))["sh:queue"];

const add = (company: string) =>
  ({ type: "insertRow", fields: { company, title: "" } }) as const;

function serve(
  backend: TrackerBackend,
  over: Partial<BackendFactory> = {},
  connected = vi.fn<(c: BackendConfig | null) => Promise<void>>(async () => {}),
) {
  let now = 1000;
  const service = new TrackerService({
    backends: {
      ...fixedFactory({
        backend,
        kind: "excel",
        direct: true,
        config: CONFIG,
        source: { name: "Jobs.xlsx", id: CONFIG.id },
      }),
      ...over,
    },
    now: () => now,
    connected,
  });
  return { service, connected, at: (t: number) => (now = t) };
}

describe("a direct backend", () => {
  let backend: MemoryBackend;
  beforeEach(async () => {
    fakeBrowser.reset();
    backend = await seeded();
  });

  it("never stores a write, not even while it runs", async () => {
    const gate = deferred();
    const seen: unknown[] = [];
    const real = backend.insertRow.bind(backend);
    vi.spyOn(backend, "insertRow").mockImplementation(async (f) => {
      seen.push(await queued());
      await gate.promise;
      return real(f);
    });
    const { service } = serve(backend);
    const writes = ["A", "B", "C"].map((c) => service.write(add(c)));
    gate.resolve();
    expect((await Promise.all(writes)).map((o) => o.status)).toEqual([
      "done",
      "done",
      "done",
    ]);
    expect(seen).toEqual([undefined, undefined, undefined]);
    expect(await queued()).toBeUndefined();
  });

  it("runs quick writes in the order they were made", async () => {
    const order: string[] = [];
    const real = backend.insertRow.bind(backend);
    vi.spyOn(backend, "insertRow").mockImplementation((f) => {
      order.push(f.company);
      return real(f);
    });
    const { service } = serve(backend);
    await Promise.all(["A", "B", "C", "D"].map((c) => service.write(add(c))));
    expect(order).toEqual(["A", "B", "C", "D"]);
    expect((await stored())?.rows).toHaveLength(4);
  });

  it("a write that meets a file problem fails, the next one still runs, and a later read clears the state", async () => {
    const real = backend.insertRow.bind(backend);
    vi.spyOn(backend, "insertRow").mockImplementation((f) =>
      f.company === "B" ? Promise.reject(fileProblem("busy")) : real(f),
    );
    const { service, at } = serve(backend);
    const [a, b] = await Promise.all([
      service.write(add("A")),
      service.write(add("B")),
    ]);
    expect(a).toMatchObject({ status: "done" });
    expect(b).toMatchObject({
      status: "failed",
      error: {
        code: "FileProblem",
        message: "another program is using it",
        problem: { kind: "busy" },
      },
    });
    expect(await stored()).toMatchObject({
      readOnly: true,
      stale: true,
      error: { problem: { kind: "busy" } },
      rows: [{ company: "A" }],
      pendingWrites: 0,
    });
    expect(await service.write(add("C"))).toMatchObject({ status: "done" });
    at(2000);
    const s = await service.load();
    expect(s).toMatchObject({ readOnly: false, stale: false, loadedAt: 2000 });
    expect(s.error).toBeUndefined();
  });

  it("never ends a write as queued, even for an error that is retried elsewhere", async () => {
    vi.spyOn(backend, "insertRow").mockRejectedValue(
      new TrackerError("Offline"),
    );
    const { service } = serve(backend);
    expect(await service.write(add("A"))).toMatchObject({ status: "failed" });
    expect(await stored()).toMatchObject({ pendingWrites: 0, pending: [] });
  });

  it("lost access keeps the last good copy, its time and its stamp, read-only", async () => {
    await backend.insertRow({ company: "Acme", title: "Dev" });
    const load = backend.load.bind(backend);
    const spy = vi.spyOn(backend, "load").mockImplementation(async () => ({
      ...(await load()),
      fileStamp: "5:9",
    }));
    const { service, at } = serve(backend);
    expect(await service.load()).toMatchObject({ fileStamp: "5:9" });
    spy.mockRejectedValue(new TrackerError("FileAccess"));
    at(9000);
    expect(await service.load()).toMatchObject({
      readOnly: true,
      stale: true,
      loadedAt: 1000,
      fileStamp: "5:9",
      error: { code: "FileAccess" },
      rows: [{ company: "Acme" }],
    });
  });

  it("is read again on every load, never served from the 30 s cache", async () => {
    const { service } = serve(backend);
    const load = vi.spyOn(backend, "load");
    await service.load({ maxAgeMs: 30_000 });
    await service.load({ maxAgeMs: 30_000 });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("disconnect fails a write that starts after it and tells the file store", async () => {
    let connected = true;
    const base = serve(backend);
    const handle = {
      backend,
      kind: "excel" as const,
      direct: true as const,
      config: CONFIG,
      source: { name: "Jobs.xlsx", id: CONFIG.id },
    };
    const { service, connected: told } = serve(
      backend,
      {
        current: async () => (connected ? handle : null),
        invalidate: () => (connected = false),
      },
      base.connected,
    );
    const insert = vi.spyOn(backend, "insertRow");
    const gone = service.disconnect();
    const late = service.write(add("Late"));
    await gone;
    expect(await late).toMatchObject({ status: "failed" });
    expect(insert).not.toHaveBeenCalled();
    expect(told).toHaveBeenLastCalledWith(null);
  });

  it("create passes the picked file on, and open and create keep only its handle", async () => {
    const create = vi.fn(async () => CONFIG);
    const { service, connected } = serve(backend, { create });
    await service.create({
      type: "excel",
      fileId: CONFIG.id,
      title: "Jobs",
      statusMode: "history",
    });
    expect(create).toHaveBeenCalledWith("excel", {
      title: "Jobs",
      statusMode: "history",
      id: CONFIG.id,
    });
    expect(connected).toHaveBeenLastCalledWith(CONFIG);
    connected.mockRejectedValue(new Error("no store"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await service.open({
      type: "excel",
      fileId: CONFIG.id,
      name: "Jobs.xlsx",
    });
    expect(s.error).toBeUndefined();
    expect(connected).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("an undo of a move that failed is a conflict", async () => {
    await backend.insertRow({ company: "Acme", title: "", status: "Saved" });
    const { service } = serve(backend);
    const ref = { key: rowKey("Acme", ""), rowNumber: 2 };
    vi.spyOn(backend, "setStatus").mockRejectedValue(fileProblem("unwritable"));
    const [move, undo] = await Promise.all([
      service.write({
        type: "setStatus",
        ref,
        label: "Applied",
        expected: ["Saved"],
      }),
      service.write({
        type: "undoStatus",
        ref,
        undo: { kind: "restore", previousCell: "Saved" },
        updatedOn: "",
        expected: ["Applied"],
      }),
    ]);
    expect(move.status).toBe("failed");
    expect(undo).toMatchObject({
      status: "failed",
      error: { code: "Conflict" },
    });
  });
});
