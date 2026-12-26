import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import { must } from "@@/test/helpers/must";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import type { TrackerBackend } from "@/backends/types";
import { PREDEFINED_DETAILS, type RemovedDetail } from "@/tracker/details";
import { rowKey } from "@/tracker/keys";
import { WriteQueue } from "./queue";
import { TrackerService } from "./tracker-service";
import { until } from "@@/test/helpers/until";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";

/** Wraps a backend so every call fails with Offline while `on` is true. */
function offline(inner: TrackerBackend): {
  backend: TrackerBackend;
  on: boolean;
} {
  const state = { on: true, backend: inner };
  state.backend = new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function") return v;
      return (...args: unknown[]) =>
        state.on
          ? Promise.reject(new TrackerError("Offline"))
          : (v as (...a: unknown[]) => unknown).apply(target, args);
    },
  });
  return state;
}

describe("TrackerService", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  describe("inspect", () => {
    it("asks the backend factory for a preview of the file", async () => {
      const preview = {
        tab: "Jobs",
        isTracker: false,
        missingColumns: ["Status" as const],
        missingTabs: [],
        dataRows: 2,
        canEdit: true,
      };
      const factory = {
        ...fixedFactory(null),
        inspect: vi.fn(async () => preview),
      };
      const service = new TrackerService({
        backends: factory,
        now: () => 0,
      });
      await expect(service.inspect({ fileId: "f1" })).resolves.toEqual(preview);
      expect(factory.inspect).toHaveBeenCalledWith("google-sheets", "f1");
    });
  });

  describe("details", () => {
    it("the stored copy carries them, and a change shows in the next one", async () => {
      const b = await seeded();
      const service = serviceFor(b);
      const names = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));
      expect((await service.load()).details).toEqual(names);
      const out = await service.write({
        type: "changeDetails",
        change: { kind: "add", name: "Portfolio", value: "x.dev" },
      });
      expect(out.status).toBe("done");
      await until(async () =>
        expect((await stored())?.details).toEqual([
          ...names,
          { name: "Portfolio", value: "x.dev" },
        ]),
      );
    });

    it("a removal answers with the row to restore, and restoring it brings it back", async () => {
      const b = await seeded();
      const service = serviceFor(b);
      const out = await service.write({
        type: "changeDetails",
        change: { kind: "remove", name: "Phone" },
      });
      if (out.status !== "done") throw new Error(out.status);
      const removed = out.result as RemovedDetail;
      expect(removed).toMatchObject({ name: "Phone", after: "Email" });
      await service.write({
        type: "changeDetails",
        change: { kind: "restore", removed },
      });
      expect((await service.load()).details?.map((d) => d.name)).toEqual(
        PREDEFINED_DETAILS,
      );
    });
  });

  describe("load", () => {
    it("also stores the minimal page snapshot in session storage", async () => {
      const b = await seeded();
      await b.insertRow({
        company: "Acme",
        title: "Engineer",
        status: "Saved",
        notes: "secret note",
        salary: "123k",
        link: "https://example.com/job/1",
        addedOn: "2026-11-01",
      });
      await serviceFor(b).load();
      const page = (await fakeBrowser.storage.session.get("sh:page"))[
        "sh:page"
      ] as { rows: unknown[] };
      expect(page.rows).toEqual([
        {
          company: "Acme",
          title: "Engineer",
          status: ["Saved"],
          addedOn: "2026-11-01",
        },
      ]);
      expect(JSON.stringify(page)).not.toMatch(/secret|123k|example\.com/);
    });

    it("a raw exception text never reaches sh:page or page.load", async () => {
      const raw = "GET https://sheets.googleapis.com/v4/s secret-token";
      const b = await seeded();
      vi.spyOn(b, "load").mockRejectedValue(new Error(raw));
      const snap = await serviceFor(b).load();
      expect(snap.error?.message).toContain("secret-token");
      const page = (await fakeBrowser.storage.session.get("sh:page"))[
        "sh:page"
      ];
      expect(JSON.stringify(page)).not.toMatch(/secret-token|googleapis/);
      expect((page as { error: { code: string } }).error.code).toBe("Unknown");
    });

    it("a failed local write removes the stale sh:snapshot", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      await svc.load();
      expect(await stored()).toBeDefined();
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(fakeBrowser.storage.local, "set").mockRejectedValue(
        new Error("QUOTA_BYTES"),
      );
      await svc.load();
      vi.restoreAllMocks();
      expect(await stored()).toBeUndefined();
    });

    it("a quota error on write still returns the snapshot", async () => {
      const b = await seeded();
      const warn = vi.spyOn(console, "error").mockImplementation(() => {});
      const set = vi
        .spyOn(fakeBrowser.storage.local, "set")
        .mockRejectedValue(new Error("QUOTA_BYTES quota exceeded"));
      try {
        const snap = await serviceFor(b).load();
        expect(snap.loadedAt).toBe(1000);
        expect(warn).toHaveBeenCalled();
      } finally {
        set.mockRestore();
        warn.mockRestore();
      }
    });

    it("stores a JSON-safe snapshot under sh:snapshot", async () => {
      const b = await seeded();
      await b.insertRow({
        company: "Acme",
        title: "Engineer",
        status: "Saved",
        addedOn: "2026-11-01",
      });
      const snap = await serviceFor(b).load();
      expect(snap).toMatchObject({
        backend: "google-sheets",
        source: { name: "Mem", id: "m1" },
        loadedAt: 1000,
        stale: false,
        pendingWrites: 0,
        unknownLabels: [],
        readOnly: false,
      });
      expect(snap.error).toBeUndefined();
      expect("error" in snap).toBe(false);
      expect(snap.rows.map((r) => r.company)).toEqual(["Acme"]);
      expect(snap.schema?.columns.Company).toBe(0);
      expect(JSON.parse(JSON.stringify(snap))).toStrictEqual(snap);
      const s = await stored();
      expect(s).toStrictEqual(snap);
      expect(JSON.parse(JSON.stringify(s))).toStrictEqual(s);
    });

    it("keeps the previous rows and marks the snapshot stale when load fails", async () => {
      const b = await seeded();
      await b.insertRow({ company: "Acme", title: "Engineer" });
      let t = 1000;
      const svc = serviceFor(b, () => t);
      const good = await svc.load();
      t = 2000;
      b.failNext("Offline");
      const snap = await svc.load();
      expect(snap.stale).toBe(true);
      expect(snap.error?.code).toBe("Offline");
      expect(snap.rows).toEqual(good.rows);
      expect(snap.schema).toEqual(good.schema);
      expect(snap.loadedAt).toBe(1000);
      expect(await stored()).toStrictEqual(snap);

      // A new worker (fresh instance) also keeps the stored snapshot.
      b.failNext("RateLimited");
      const fresh = await serviceFor(b, () => 3000).load();
      expect(fresh.rows).toEqual(good.rows);
      expect(fresh).toMatchObject({
        stale: true,
        error: { code: "RateLimited" },
      });
    });

    it("uses empty rows and a null schema when load fails with no previous snapshot", async () => {
      const b = await seeded();
      b.failNext("Offline");
      const snap = await serviceFor(b).load();
      expect(snap).toMatchObject({
        backend: "google-sheets",
        rows: [],
        schema: null,
        stale: true,
        loadedAt: null,
      });
      expect(snap.error?.code).toBe("Offline");
      expect(JSON.parse(JSON.stringify(snap))).toStrictEqual(snap);
    });

    it("reports NotConfigured when there is no backend", async () => {
      const snap = await serviceFor(null).load();
      expect(snap).toMatchObject({
        backend: null,
        source: null,
        schema: null,
        rows: [],
        unknownLabels: [],
        loadedAt: null,
        stale: false,
        pendingWrites: 0,
        error: { code: "NotConfigured" },
      });
      expect(await stored()).toStrictEqual(snap);
    });
  });

  describe("write", () => {
    it("applies a write, removes the entry and stores a reloaded snapshot", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      const out = await svc.write({
        type: "insertRow",
        fields: { company: "Acme", title: "Engineer" },
      });
      expect(out).toEqual({
        status: "done",
        result: { key: rowKey("Acme", "Engineer"), rowNumber: 2 },
      });
      const snap = await stored();
      expect(snap?.rows.map((r) => r.company)).toEqual(["Acme"]);
      expect(snap?.pendingWrites).toBe(0);
      expect(snap?.stale).toBe(false);
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
    });

    it("keeps a retryable failure queued and applies it on retry", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      b.failNext("RateLimited");
      const out = await svc.write({
        type: "insertRow",
        fields: { company: "Acme", title: "Engineer" },
      });
      expect(out).toMatchObject({
        status: "queued",
        error: { code: "RateLimited" },
      });
      expect((await stored())?.pendingWrites).toBe(1);
      const [entry] = await new WriteQueue({ now: () => 0 }).load();
      expect(entry?.attempts).toBe(1);

      await svc.retry();
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
      const snap = await stored();
      expect(snap?.pendingWrites).toBe(0);
      expect(snap?.rows.map((r) => r.company)).toEqual(["Acme"]);
    });

    it("removes the entry and returns failed on Conflict", async () => {
      const b = await seeded();
      await b.insertRow({
        company: "Acme",
        title: "Engineer",
        status: "Saved",
      });
      const svc = serviceFor(b);
      const out = await svc.write({
        type: "setStatus",
        ref: { key: rowKey("Acme", "Engineer"), rowNumber: 2 },
        label: "Applied",
        expected: ["Interview"],
      });
      expect(out).toMatchObject({
        status: "failed",
        error: { code: "Conflict", current: { Status: "Saved" } },
      });
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("runs writes issued without awaiting one at a time in order", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      const outs = await Promise.all(
        ["A", "B", "C"].map((c) =>
          svc.write({ type: "insertRow", fields: { company: c, title: "T" } }),
        ),
      );
      expect(outs.map((o) => o.status)).toEqual(["done", "done", "done"]);
      // New rows go in at the top, so the last write is first.
      expect((await stored())?.rows.map((r) => r.company)).toEqual([
        "C",
        "B",
        "A",
      ]);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("a blocked entry holds back later entries without breaking order", async () => {
      const b = await seeded();
      const net = offline(b);
      const svc = serviceFor(net.backend);
      const outs = await Promise.all(
        ["A", "B"].map((c) =>
          svc.write({ type: "insertRow", fields: { company: c, title: "T" } }),
        ),
      );
      expect(outs).toMatchObject([
        { status: "queued", error: { code: "Offline" } },
        { status: "queued", error: { code: "Offline" } },
      ]);
      const entries = await new WriteQueue({ now: () => 0 }).load();
      expect(
        entries.map((e) => e.op.type === "insertRow" && e.op.fields.company),
      ).toEqual(["A", "B"]);
      expect(must(entries[0]).attempts).toBeGreaterThanOrEqual(1);
      expect(must(entries[1]).attempts).toBe(0); // never attempted while A is blocked
      expect((await b.load()).rows).toEqual([]);
      expect((await stored())?.pendingWrites).toBe(2);
      net.on = false;
      await svc.retry();
      expect((await stored())?.rows.map((r) => r.company)).toEqual(["B", "A"]);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("continues with the next entry after a non-retryable failure", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      const outs = await Promise.all([
        svc.write({ type: "insertRow", fields: { company: "", title: "T" } }),
        svc.write({ type: "insertRow", fields: { company: "B", title: "T" } }),
      ]);
      expect(outs).toMatchObject([
        { status: "failed", error: { code: "SchemaInvalid" } },
        { status: "done" },
      ]);
    });

    it("returns failed NotConfigured and queues nothing without a backend", async () => {
      const out = await serviceFor(null).write({
        type: "setStatusMode",
        mode: "history",
      });
      expect(out).toMatchObject({
        status: "failed",
        error: { code: "NotConfigured" },
      });
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
    });
  });

  describe("restart", () => {
    it("a new service instance applies a persisted entry exactly once", async () => {
      const b = await seeded();
      await new WriteQueue({ now: () => 0 }).push({
        type: "insertRow",
        fields: { company: "Acme", title: "Engineer" },
      });
      const svc = serviceFor(b);
      await svc.retry();
      await svc.retry();
      await serviceFor(b).retry();
      expect((await b.load()).rows.map((r) => r.company)).toEqual(["Acme"]);
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("re-running an already applied insertRow fails with Duplicate and keeps one row", async () => {
      const b = await seeded();
      const op = {
        type: "insertRow",
        fields: { company: "Acme", title: "Engineer" },
      } as const;
      // The worker applied the entry but stopped before removing it.
      await b.insertRow(op.fields);
      await new WriteQueue({ now: () => 0 }).push(op);
      const svc = serviceFor(b);
      await svc.retry();
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
      expect((await b.load()).rows).toHaveLength(1);
      expect(await svc.write(op)).toMatchObject({
        status: "failed",
        error: { code: "Duplicate" },
      });
      expect((await b.load()).rows).toHaveLength(1);
    });

    it("retry without a backend keeps persisted entries and stores NotConfigured", async () => {
      await new WriteQueue({ now: () => 0 }).push({
        type: "setStatusMode",
        mode: "history",
      });
      await serviceFor(null).retry();
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(1);
      expect(await stored()).toMatchObject({
        error: { code: "NotConfigured" },
        pendingWrites: 1,
      });
    });

    it("retry with an empty queue does not touch the snapshot", async () => {
      const b = await seeded();
      await serviceFor(b).retry();
      expect(await stored()).toBeUndefined();
    });
  });
});
