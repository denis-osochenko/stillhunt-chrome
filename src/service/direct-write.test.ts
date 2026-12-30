import { describe, expect, it, vi } from "vitest";
import { MemoryBackend } from "@/backends/memory";
import type { WriteOp } from "@/backends/types";
import { TrackerError } from "@/errors";
import { runDirect } from "./direct-write";
import type { QueueEntry } from "./queue/queue";
import type { BackendHandle } from "./types";

const TARGET = "excel:a";
const OP: WriteOp = { type: "insertRow", fields: { company: "A", title: "x" } };

async function setup(opts: { config?: string | null } = {}) {
  const backend = new MemoryBackend(undefined, { today: () => "2026-12-22" });
  await backend.ensureSchema();
  const handle: BackendHandle = {
    backend,
    kind: "excel",
    config: { type: "excel", id: opts.config ?? "a" },
    source: { id: "a", name: "a.xlsx" },
    queued: false,
  };
  const loads: (readonly QueueEntry[] | undefined)[] = [];
  const ctx = {
    now: () => 5,
    handle: async () => (opts.config === null ? null : handle),
    loadNow: vi.fn(async (_: BackendHandle, done?: readonly QueueEntry[]) => {
      loads.push(done);
    }),
    publishError: vi.fn(async () => undefined),
  };
  return { backend, ctx, loads };
}

describe("runDirect", () => {
  it("saves, loads with the write marked, answers done", async () => {
    const { ctx, loads } = await setup();
    expect(await runDirect(ctx, OP, TARGET)).toMatchObject({
      status: "done",
      result: { rowNumber: 2 },
    });
    expect(loads).toEqual([
      [
        {
          id: expect.any(String) as string,
          op: OP,
          createdAt: 5,
          attempts: 0,
          target: TARGET,
        },
      ],
    ]);
    expect(ctx.publishError).not.toHaveBeenCalled();
  });

  it("a refused change is failed, and the page gets what the file has", async () => {
    const { backend, ctx, loads } = await setup();
    await backend.insertRow({ company: "A", title: "x" });
    expect(await runDirect(ctx, OP, TARGET)).toMatchObject({
      status: "failed",
      error: { code: "Duplicate" },
    });
    expect(loads).toEqual([undefined]);
  });

  it.each(["FileAccess", "FileProblem", "FileNotHere"] as const)(
    "%s is published without a new read",
    async (code) => {
      const { backend, ctx, loads } = await setup();
      vi.spyOn(backend, "insertRow").mockRejectedValue(
        new TrackerError(code, "why"),
      );
      expect(await runDirect(ctx, OP, TARGET)).toEqual({
        status: "failed",
        error: { code, message: "why" },
      });
      expect(ctx.publishError.mock.calls).toEqual([
        [expect.anything(), { code, message: "why" }],
      ]);
      expect(loads).toEqual([]);
    },
  );

  it("writes nothing to another tracker or to none", async () => {
    const other = await setup({ config: "b" });
    expect(await runDirect(other.ctx, OP, TARGET)).toMatchObject({
      status: "failed",
      error: { code: "Conflict" },
    });
    const none = await setup({ config: null });
    expect(await runDirect(none.ctx, OP, TARGET)).toMatchObject({
      error: { code: "NotConfigured" },
    });
    expect([...other.loads, ...none.loads]).toEqual([]);
  });
});
