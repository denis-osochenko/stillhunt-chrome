import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import type { DetailOp } from "@/tracker/details";
import { shownDetails, type TrackerSnapshot } from "./contract/snapshot";
import { TrackerService } from "./tracker-service";

const ID = "123e4567-e89b-42d3-a456-426614174000";
const own = () => [
  ["Name", "Value", "Note"],
  ["Email", "a@example.com", "home"],
  ["Phone", "+48 1", "mobile"],
];
const set = (name: string, value: string): DetailOp => ({
  type: "setDetail",
  name,
  value,
});
const remove: DetailOp = { type: "removeDetail", name: "Phone", id: ID };

const stored = async (): Promise<TrackerSnapshot> =>
  must(
    (await fakeBrowser.storage.local.get("sh:snapshot"))["sh:snapshot"] as
      TrackerSnapshot | undefined,
  );
const shown = async () =>
  shownDetails(await stored())?.map((d) => `${d.name}=${d.value}`);

async function setup(details: string[][] | null = own()) {
  const memory = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  await memory.ensureSchema();
  if (details) memory.doc.tables.details = details;
  /** Codes the next changes fail with; `lost` writes first, and loses the answer. */
  const failures: Array<TrackerErrorCode | "lost"> = [];
  let offline = false;
  const backend: TrackerBackend = new Proxy(memory, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (prop !== "changeDetail" && prop !== "load") return v;
      return async (...args: unknown[]) => {
        if (offline) throw new TrackerError("Offline");
        const f = prop === "changeDetail" ? failures.shift() : undefined;
        if (f !== undefined && f !== "lost") throw new TrackerError(f, f);
        const out = await (v as (...a: unknown[]) => Promise<unknown>).apply(
          target,
          args,
        );
        if (f === "lost") throw new TrackerError("Offline");
        return out;
      };
    },
  });
  const makeService = () =>
    new TrackerService({
      backends: fixedFactory({
        backend,
        kind: "google-sheets",
        config: { type: "google-sheets", id: "m1" },
        source: { name: "Mem", id: "m1" },
      }),
      now: () => 1000,
    });
  const service = makeService();
  await service.load();
  return {
    service,
    makeService,
    failures,
    setOffline: (on: boolean) => (offline = on),
    table: () => must(memory.doc.tables.details),
    edit: (rows: string[][]) => (memory.doc.tables.details = rows),
  };
}

describe("TrackerService: my details", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("puts the details in the snapshot and never in the page's copy", async () => {
    const s = await setup();
    expect(await shown()).toEqual(["Email=a@example.com", "Phone=+48 1"]);
    await s.service.write(set("Phone", "+48 2"));
    expect(await shown()).toEqual(["Email=a@example.com", "Phone=+48 2"]);
    expect((await stored()).pendingDetails).toEqual([]);
    const page = await fakeBrowser.storage.session.get(null);
    expect(JSON.stringify(page)).not.toMatch(/Phone|48|example/);
  });

  it("reads a tracker without the tab as null and creates it with the first change", async () => {
    const s = await setup(null);
    expect((await stored()).details).toBeNull();
    expect(await shown()).toHaveLength(6);
    await s.service.write(set("Phone", "+48 1"));
    expect(s.table()).toHaveLength(7);
    expect(await shown()).toContain("Phone=+48 1");
  });

  it("shows a change that waits, and saves it later", async () => {
    const s = await setup();
    s.setOffline(true);
    const out = await s.service.write(set("Phone", "+48 2"));
    expect(out.status).toBe("queued");
    expect(await shown()).toContain("Phone=+48 2");
    await s.service.load();
    expect(await shown()).toContain("Phone=+48 2");
    s.setOffline(false);
    await s.service.retry();
    expect(s.table()[2]).toEqual(["Phone", "+48 2", "mobile"]);
    expect((await stored()).pendingDetails).toEqual([]);
  });

  it("keeps a written change on show while the list cannot be read again", async () => {
    const s = await setup();
    const load = vi.fn(async () => {
      throw new TrackerError("Offline");
    });
    const spy = vi.spyOn(MemoryBackend.prototype, "load");
    spy.mockImplementation(load as never);
    await s.service.write(set("Phone", "+48 2"));
    spy.mockRestore();
    expect((await stored()).pendingDetails).toMatchObject([{ written: true }]);
    expect(await shown()).toContain("Phone=+48 2");
  });

  it("reports a refusal nobody waited for, until it is acknowledged", async () => {
    const s = await setup();
    s.setOffline(true);
    const out = await s.service.write(set("Phone", "x"));
    s.setOffline(false);
    s.edit([["Name", "Value"]]);
    await s.service.retry();
    const failed = must((await stored()).failedDetails);
    expect(failed).toMatchObject([
      {
        id: out.status === "queued" ? out.id : "",
        name: "Phone",
        error: {
          code: "RowNotFound",
          message: "“Phone” is no longer in your sheet.",
        },
      },
    ]);
    expect((await stored()).failed).toEqual([]);
    await s.service.ackFailed({ ids: failed.map((f) => f.id) });
    expect((await stored()).failedDetails).toEqual([]);
  });

  it("does not record a refusal the page was told about", async () => {
    const s = await setup();
    const out = await s.service.write(set("City", "x"));
    expect(out).toMatchObject({
      status: "failed",
      error: { code: "RowNotFound" },
    });
    expect((await stored()).failedDetails).toEqual([]);
  });

  it("refuses the changes that count on a refused rename", async () => {
    const s = await setup();
    s.setOffline(true);
    await s.service.write({
      type: "renameDetail",
      name: "Phone",
      to: "Mobile",
      value: "+48 1",
    });
    await s.service.write(set("Mobile", "new"));
    await s.service.write(set("Email", "b@example.com"));
    s.setOffline(false);
    const mobile = ["Mobile", "someone else's", ""];
    s.edit([...own(), mobile]);
    await s.service.retry();
    expect(s.table()[3]).toEqual(mobile);
    expect(s.table()[1]?.[1]).toBe("b@example.com");
    expect((await stored()).failedDetails?.map((f) => f.error.code)).toEqual([
      "Duplicate",
      "Duplicate",
    ]);
    expect((await stored()).pendingWrites).toBe(0);
  });

  describe("Undo of a removal", () => {
    it("restores the row in its place", async () => {
      const s = await setup([...own(), ["City", "Oslo", ""]]);
      const before = s.table();
      await s.service.write(remove);
      expect(s.table()).toHaveLength(3);
      expect(await s.service.undoRemoveDetail({ id: ID })).toMatchObject({
        status: "done",
      });
      expect(s.table()).toEqual(before);
      expect(await shown()).toHaveLength(3);
    });

    it("works after the worker restarted", async () => {
      const s = await setup();
      await s.service.write(remove);
      await s.makeService().undoRemoveDetail({ id: ID });
      expect(s.table()).toEqual(own());
    });

    it("cancels a removal that was never tried", async () => {
      const s = await setup();
      s.setOffline(true);
      expect((await s.service.write(remove)).status).toBe("queued");
      expect(await shown()).toHaveLength(1);
      expect((await s.service.undoRemoveDetail({ id: ID })).status).toBe(
        "done",
      );
      expect(await shown()).toHaveLength(2);
      s.setOffline(false);
      await s.service.retry();
      expect(s.table()).toEqual(own());
    });

    it("cancels every copy of a removal that was sent twice", async () => {
      const s = await setup();
      s.setOffline(true);
      await s.service.write(remove);
      await s.service.write(remove);
      await s.service.undoRemoveDetail({ id: ID });
      s.setOffline(false);
      await s.service.retry();
      expect(s.table()).toEqual(own());
    });

    it.each([
      ["was deleted, its answer lost", "lost" as const],
      ["was not deleted", "RateLimited" as const],
    ])("ends with the row in place when it %s", async (_, failure) => {
      const s = await setup();
      s.failures.push(failure);
      expect((await s.service.write(remove)).status).toBe("queued");
      expect((await s.service.undoRemoveDetail({ id: ID })).status).toBe(
        "done",
      );
      await s.service.retry();
      expect(s.table()).toEqual(own());
    });

    it("waits as a change of its own when Google cannot be reached", async () => {
      const s = await setup();
      await s.service.write(remove);
      s.setOffline(true);
      expect((await s.service.undoRemoveDetail({ id: ID })).status).toBe(
        "queued",
      );
      expect(await shown()).toHaveLength(2);
      s.setOffline(false);
      await s.service.retry();
      expect(s.table()).toEqual(own());
    });

    it("a change behind an Undo that is refused later does not touch somebody else's detail", async () => {
      const s = await setup();
      await s.service.write(remove);
      s.setOffline(true);
      await s.service.undoRemoveDetail({ id: ID });
      await s.service.write(set("Phone", "mine"));
      s.table().push(["Phone", "somebody else's", ""]);
      s.setOffline(false);
      await s.service.retry();
      expect(s.table().at(-1)?.[1]).toBe("somebody else's");
      expect((await stored()).failedDetails).toHaveLength(2);
    });

    it("a lost answer does not remove a second time", async () => {
      const s = await setup([...own(), ["phone", "twin", ""]]);
      s.failures.push("lost");
      await s.service.write(remove);
      await s.service.retry();
      expect(s.table()).toHaveLength(3);
      expect(s.table()[2]?.[1]).toBe("twin");
    });

    it("forgets the rows of a tracker that is disconnected", async () => {
      const s = await setup();
      await s.service.write(remove);
      await s.service.disconnect();
      const all = await fakeBrowser.storage.local.get(null);
      expect(JSON.stringify(all)).not.toContain("+48 1");
    });
  });
});
