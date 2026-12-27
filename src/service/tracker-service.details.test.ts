import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import type { DetailChange } from "@/tracker/details";
import { MAX_ENTRY_AGE_MS } from "./contract/outcomes";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";

const write = (
  change: DetailChange,
  links: { ref?: string; needs?: string } = {},
) => ({
  type: "changeDetail" as const,
  change,
  ...links,
});
const PHONE: DetailChange = { kind: "setValue", name: "Phone", value: "+48" };

/**
 * The backend with some methods failing while listed in `down`, as offline or with `code`.
 * `lose.next`: the next detail change is sent and gets no answer; it was "written" or it was not.
 */
function flaky(inner: MemoryBackend, code: TrackerErrorCode = "Offline") {
  const down = new Set<keyof TrackerBackend>();
  const lose: { next: "written" | "unwritten" | null } = { next: null };
  const backend = new Proxy(inner as TrackerBackend, {
    get(target, prop) {
      const v = Reflect.get(target, prop) as unknown;
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        if (down.has(prop as keyof TrackerBackend))
          throw new TrackerError(code);
        if (prop === "changeDetail" && lose.next !== null) {
          const { next } = lose;
          lose.next = null;
          const [change, sending] = args as Parameters<
            TrackerBackend["changeDetail"]
          >;
          await target.changeDetail(change, async (retry) => {
            await sending?.(retry);
            if (next === "unwritten") throw new TrackerError("Offline");
          });
          throw new TrackerError("Offline");
        }
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { down, lose, backend };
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

  describe("changes sent without waiting for the answers", () => {
    const TAB = [
      ["Name", "Value", "Note"],
      ["Phone", "+48", "kept"],
      ["Fax", "theirs", ""],
    ];
    const ADD: DetailChange = { kind: "add", name: "Fax", value: "" };
    const REMOVE: DetailChange = { kind: "remove", name: "Phone" };
    /** What the page knows of a removed row before the removal's answer. */
    const UNDO: DetailChange = {
      kind: "restore",
      detail: { name: "Phone", value: "+48", after: null },
    };
    const fax = (value: string): DetailChange => ({
      kind: "setValue",
      name: "Fax",
      value,
    });

    async function open(code?: TrackerErrorCode) {
      const b = await seeded();
      b.doc = {
        ...b.doc,
        tables: { ...b.doc.tables, details: structuredClone(TAB) },
      };
      const f = flaky(b, code);
      return {
        ...f,
        svc: serviceFor(f.backend),
        rows: () => b.doc.tables.details,
      };
    }

    it("are written in the order they were sent", async () => {
      const t = await open();
      const outs = await Promise.all(
        ["1", "2", "3"].map((value) => t.svc.write(write(fax(value)))),
      );
      expect(outs.map((o) => o.status)).toEqual(["done", "done", "done"]);
      expect(t.rows()?.[2]?.[1]).toBe("3");
    });

    it("end with the change they need, and leave the others alone", async () => {
      const t = await open();
      const outs = await Promise.all([
        t.svc.write(write(ADD, { ref: "a" })),
        t.svc.write(
          write(
            { kind: "rename", name: "Fax", to: "F" },
            { ref: "b", needs: "a" },
          ),
        ),
        t.svc.write(write({ ...PHONE, value: "1" }, { ref: "c" })),
        t.svc.write(
          write(
            { kind: "setValue", name: "Fax", value: "mine" },
            { needs: "b" },
          ),
        ),
      ]);
      expect(outs.map((o) => o.status)).toEqual([
        "failed",
        "failed",
        "done",
        "failed",
      ]);
      expect(outs[3]).toEqual(outs[0]);
      // Sent before the page has the refusal, arriving after it.
      expect(await t.svc.write(write(fax("mine"), { needs: "a" }))).toEqual(
        outs[0],
      );
      expect(t.rows()).toEqual([
        TAB[0],
        ["Phone", "1", "kept"],
        ["Fax", "theirs", ""],
      ]);
      expect((await stored())?.pendingDetails).toEqual([]);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("end with it too when a later worker runs them", async () => {
      const t = await open("AuthExpired");
      t.down.add("changeDetail");
      await t.svc.write(write({ ...PHONE, value: "1" }));
      await t.svc.write(write(ADD, { ref: "a" }));
      await t.svc.write(write(fax("mine"), { needs: "a" }));
      t.down.clear();
      const later = serviceFor(t.backend);
      await later.retry();
      expect(t.rows()?.[1]?.[1]).toBe("1");
      expect(t.rows()?.[2]?.[1]).toBe("theirs");
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("run when the change they need was tried before: that try may have been written", async () => {
      const t = await open();
      t.down.add("changeDetail");
      // Tried once without an answer; the row that refuses the next try is its own.
      await t.svc.write(write(ADD, { ref: "a" }));
      await t.svc.write(write(fax("mine"), { needs: "a" }));
      t.down.clear();
      await t.svc.retry();
      expect(t.rows()?.[2]?.[1]).toBe("mine");
    });

    it("an Undo sent before the removal's answer puts the whole row back", async () => {
      const t = await open();
      const removed = t.svc.write(write(REMOVE, { ref: "r" }));
      expect(await removed).toMatchObject({ status: "done" });
      expect(t.rows()).toHaveLength(2);
      // The page had no answer yet: it sends what it shows.
      const undo = write(UNDO, { ref: "u", needs: "r" });
      expect(await t.svc.write(undo)).toMatchObject({ status: "done" });
      expect(t.rows()).toEqual(TAB);
    });

    it("the Undo of a removal that still waits writes neither, even offline", async () => {
      const t = await open();
      t.down.add("changeDetail").add("load");
      expect(await t.svc.write(write(REMOVE, { ref: "r" }))).toMatchObject({
        status: "queued",
      });
      const undo = write(UNDO, { ref: "u", needs: "r" });
      expect(await t.svc.write(undo)).toEqual({ status: "done", result: null });
      expect((await stored())?.pendingWrites).toBe(0);
      t.down.clear();
      await t.svc.retry();
      expect(t.rows()).toEqual(TAB);
    });

    it("the Undo of a refused removal does not add the row again", async () => {
      const t = await open("Forbidden");
      t.down.add("changeDetail");
      const removed = await t.svc.write(write(REMOVE, { ref: "r" }));
      expect(removed).toMatchObject({ status: "failed" });
      t.down.clear();
      const undo = write(UNDO, { ref: "u", needs: "r" });
      expect(await t.svc.write(undo)).toEqual(removed);
      expect(t.rows()).toEqual(TAB);
    });
  });

  describe("a removal or an Undo that was sent but got no answer", () => {
    /** Phone is repeated by hand: its name is in the tab before and after. */
    const TAB = [
      ["Name", "Value", "Note"],
      ["Phone", "+48", "kept"],
      ["GitHub", "g", "y"],
      ["phone", "old", ""],
    ];
    async function open(details: string[][] = TAB) {
      const b = await seeded();
      b.doc = {
        ...b.doc,
        tables: { ...b.doc.tables, details: structuredClone(details) },
      };
      const f = flaky(b);
      return {
        ...f,
        svc: serviceFor(f.backend),
        rows: () => b.doc.tables.details,
      };
    }
    const remove = (name: string) =>
      write({ kind: "remove", name }, { ref: "r" });
    /** What the page sends before it has the removal's answer. */
    const undo = (name: string, value: string, after: string | null) =>
      write(
        { kind: "restore", detail: { name, value, after } },
        { ref: "u", needs: "r" },
      );
    const PAIRS = [
      ["Phone", "+48", null],
      ["GitHub", "g", "Phone"],
    ] as const;

    it.each(
      PAIRS.flatMap((p) => [
        [...p, "written"] as const,
        [...p, "unwritten"] as const,
      ]),
    )(
      "Undo of the removal of %s (%s, after %s), %s, leaves the row as it was",
      async (name, value, after, next) => {
        const t = await open();
        t.lose.next = next;
        expect(await t.svc.write(remove(name))).toMatchObject({
          status: "queued",
        });
        expect(t.rows()).toHaveLength(next === "written" ? 3 : 4);
        // The worker was stopped meanwhile: only the queue is left.
        const later = serviceFor(t.backend);
        expect(await later.write(undo(name, value, after))).toEqual({
          status: "done",
          result: null,
        });
        expect(t.rows()).toEqual(TAB);
        expect((await stored())?.pendingWrites).toBe(0);
      },
    );

    it("Undo waits while Google cannot be reached, and then puts the row back", async () => {
      const t = await open();
      t.lose.next = "written";
      await t.svc.write(remove("GitHub"));
      t.down.add("changeDetail");
      expect(await t.svc.write(undo("GitHub", "g", "Phone"))).toMatchObject({
        status: "queued",
      });
      t.down.clear();
      await t.svc.retry();
      expect(t.rows()).toEqual(TAB);
    });

    it.each(PAIRS)(
      "the retried removal of %s takes out no second row, and Undo still works",
      async (name, value, after) => {
        const t = await open();
        t.lose.next = "written";
        await t.svc.write(remove(name));
        await t.svc.retry();
        expect(t.rows()).toEqual(TAB.filter((r) => r[0] !== name));
        await t.svc.write(undo(name, value, after));
        expect(t.rows()).toEqual(TAB);
      },
    );

    it.each(PAIRS)(
      "the retried Undo of %s puts back one row",
      async (name, value, after) => {
        const t = await open();
        await t.svc.write(remove(name));
        t.lose.next = "written";
        expect(await t.svc.write(undo(name, value, after))).toMatchObject({
          status: "queued",
        });
        expect(t.rows()).toEqual(TAB);
        // By this worker, or by the next one.
        await serviceFor(t.backend).retry();
        await t.svc.retry();
        expect(t.rows()).toEqual(TAB);
        expect((await stored())?.pendingWrites).toBe(0);
      },
    );

    it.each(["written", "unwritten"] as const)(
      "Undo of a removal that was given up on, %s, leaves the row as it was",
      async (next) => {
        const t = await open();
        let now = 1000;
        const svc = serviceFor(t.backend, () => now);
        t.lose.next = next;
        await svc.write(remove("GitHub"));
        now += MAX_ENTRY_AGE_MS + 1;
        t.down.add("changeDetail");
        await svc.retry();
        expect((await stored())?.pendingWrites).toBe(0);
        t.down.clear();
        await svc.write(undo("GitHub", "g", "Phone"));
        expect(t.rows()).toEqual(TAB);
      },
    );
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
