import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { StatusResult, TrackerBackend, WriteOp } from "@/backends/types";
import type { RowRef } from "@/tracker/types";
import { must } from "@@/test/helpers/must";
import {
  seeded,
  serviceFor,
  stored,
  storedFailed,
} from "@@/test/helpers/tracker-service";
import type { MemoryBackend } from "@/backends/memory";

/** Every call throws Offline while `on`; the real backend serves the rest. */
function gated(inner: MemoryBackend) {
  const state = { on: false };
  const backend: TrackerBackend = new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function" || typeof prop !== "string") return v;
      return async (...args: unknown[]) => {
        if (state.on) throw new TrackerError("Offline");
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { backend, state };
}

/** The backend where the first try of `method` lands, then loses its answer once. */
function loseAnswer(inner: MemoryBackend, method: "setStatus" | "insertRow") {
  let lost = false;
  return new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (prop !== method || typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        const result = await (v as (...a: unknown[]) => Promise<unknown>).apply(
          target,
          args,
        );
        if (lost) return result;
        lost = true;
        throw new TrackerError("Offline");
      };
    },
  });
}

/** A job in the tracker with the status "Saved"; its ref. */
async function job(b: MemoryBackend, company: string): Promise<RowRef> {
  return b.insertRow({ company, title: "T", status: "Saved" });
}

/** A move to the new status "Phone screen", to be added under "In progress". */
const move = (ref: RowRef): WriteOp => ({
  type: "setStatus",
  ref,
  label: "Phone screen",
  expected: ["Saved"],
  newUnder: "In progress",
});

/** A new job with the new status. */
const add: WriteOp = {
  type: "insertRow",
  fields: { company: "Acme", title: "T", status: "Phone screen" },
  newUnder: "In progress",
};

const text = (c: unknown): string => String(c ?? "").trim();

/** The Statuses tab rows that hold `label`, header excluded. */
const rowsWith = (b: MemoryBackend, label: string): string[][] =>
  b.doc.tables.statuses
    .slice(1)
    .filter((r) => text(r[0]) === label)
    .map((r) => [text(r[0]), text(r[1])]);

/** The job's status chain, read from the backend. */
async function statusOf(b: MemoryBackend, company: string): Promise<string[]> {
  const { rows } = await b.load();
  return must(
    rows.find((r) => r.company === company),
    `${company} row`,
  ).status;
}

describe("statuses a waiting write carries", () => {
  beforeEach(() => fakeBrowser.reset());

  it("a waiting move keeps its new status across a restart", async () => {
    const b = await seeded();
    const ref = await job(b, "Acme");
    const g = gated(b);
    const svc = serviceFor(g.backend);
    await svc.load();
    g.state.on = true;
    expect((await svc.write(move(ref))).status).toBe("queued");
    const snap = await stored();
    expect(must(snap)).toMatchObject({
      pending: [
        { type: "setStatus", label: "Phone screen", newUnder: "In progress" },
      ],
    });
    // A new worker on the same storage takes the entry over.
    g.state.on = false;
    await serviceFor(b).retry();
    expect(await statusOf(b, "Acme")).toEqual(["Phone screen"]);
    expect(rowsWith(b, "Phone screen")).toEqual([
      ["Phone screen", "In progress"],
    ]);
  });

  it("a waiting new job keeps its new status across a restart", async () => {
    const b = await seeded();
    const g = gated(b);
    const svc = serviceFor(g.backend);
    await svc.load();
    g.state.on = true;
    expect((await svc.write(add)).status).toBe("queued");
    // A try that fails again must not lose it either.
    await svc.retry();
    await serviceFor(b).retry();
    expect(await statusOf(b, "Acme")).toEqual(["Phone screen"]);
    expect(rowsWith(b, "Phone screen")).toEqual([
      ["Phone screen", "In progress"],
    ]);
  });

  it("two waiting moves to one new status add it once", async () => {
    const b = await seeded();
    const acme = await job(b, "Acme");
    const beta = await job(b, "Beta");
    const g = gated(b);
    const svc = serviceFor(g.backend);
    await svc.load();
    g.state.on = true;
    for (const ref of [acme, beta])
      expect((await svc.write(move(ref))).status).toBe("queued");
    g.state.on = false;
    await svc.retry();
    expect(await statusOf(b, "Acme")).toEqual(["Phone screen"]);
    expect(await statusOf(b, "Beta")).toEqual(["Phone screen"]);
    expect(rowsWith(b, "Phone screen")).toEqual([
      ["Phone screen", "In progress"],
    ]);
  });

  it("when the first of two is refused, the second adds the status", async () => {
    const b = await seeded();
    const acme = await job(b, "Acme");
    const beta = await job(b, "Beta");
    const g = gated(b);
    const svc = serviceFor(g.backend);
    await svc.load();
    g.state.on = true;
    for (const ref of [acme, beta])
      expect((await svc.write(move(ref))).status).toBe("queued");
    g.state.on = false;
    // Someone changed Acme meanwhile: its queued move no longer matches.
    await b.setStatus(acme, "Tech interview", ["Saved"]);
    await svc.retry();
    expect(await statusOf(b, "Acme")).toEqual(["Tech interview"]);
    expect(await statusOf(b, "Beta")).toEqual(["Phone screen"]);
    expect(rowsWith(b, "Phone screen")).toEqual([
      ["Phone screen", "In progress"],
    ]);
    expect(await storedFailed()).toMatchObject([
      { type: "setStatus", company: "Acme", error: { code: "Conflict" } },
    ]);
  });

  it("a cancelled move leaves neither the move nor the status", async () => {
    const b = await seeded();
    const ref = await job(b, "Acme");
    const g = gated(b);
    const svc = serviceFor(g.backend);
    await svc.load();
    g.state.on = true;
    expect((await svc.write(move(ref))).status).toBe("queued");
    const id = must(must(await stored()).pending?.[0]?.id);
    g.state.on = false;
    expect(await svc.cancelPending({ id })).toBe("cancelled");
    await svc.retry();
    expect(await statusOf(b, "Acme")).toEqual(["Saved"]);
    expect(rowsWith(b, "Phone screen")).toEqual([]);
  });

  it("a move whose answer is lost is made once", async () => {
    const b = await seeded();
    const ref = await job(b, "Acme");
    const svc = serviceFor(loseAnswer(b, "setStatus"));
    await svc.load();
    // The first try lands; its answer is lost, so the write waits.
    expect((await svc.write(move(ref))).status).toBe("queued");
    await svc.retry();
    expect(await statusOf(b, "Acme")).toEqual(["Phone screen"]);
    expect(rowsWith(b, "Phone screen")).toEqual([
      ["Phone screen", "In progress"],
    ]);
    // The retry finds the move already made: Conflict, recorded once.
    expect(await storedFailed()).toMatchObject([
      { type: "setStatus", company: "Acme", error: { code: "Conflict" } },
    ]);
  });

  it("an added job whose answer is lost is added once", async () => {
    const b = await seeded();
    const svc = serviceFor(loseAnswer(b, "insertRow"));
    await svc.load();
    expect((await svc.write(add)).status).toBe("queued");
    await svc.retry();
    expect(b.doc.tables.main.filter((r) => text(r[0]) === "Acme")).toHaveLength(
      1,
    );
    expect(rowsWith(b, "Phone screen")).toEqual([
      ["Phone screen", "In progress"],
    ]);
    expect(await storedFailed()).toMatchObject([
      { type: "insertRow", company: "Acme", error: { code: "Duplicate" } },
    ]);
  });

  it("a waiting undo takes back the move and the status after a restart", async () => {
    const b = await seeded();
    const ref = await job(b, "Acme");
    const g = gated(b);
    const svc = serviceFor(g.backend);
    await svc.load();
    const out = await svc.write(move(ref));
    const moved = must(
      out.status === "done" ? out.result : null,
    ) as StatusResult;
    const added = must(moved.added);
    expect(added).toEqual({ label: "Phone screen", category: "In progress" });
    g.state.on = true;
    const undo: WriteOp = {
      type: "undoStatus",
      ref: moved.ref,
      undo: moved.transition.undo,
      updatedOn: "2026-11-19",
      expected: ["Phone screen"],
      added,
    };
    expect((await svc.write(undo)).status).toBe("queued");
    expect(rowsWith(b, "Phone screen")).toHaveLength(1);
    await serviceFor(b).retry();
    expect(await statusOf(b, "Acme")).toEqual(["Saved"]);
    expect(rowsWith(b, "Phone screen")).toEqual([]);
  });
});
