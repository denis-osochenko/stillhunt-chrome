import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  STORAGE_KEYS,
  STORAGE_VERSION,
  migrateStorage,
  readKey,
  restrictStorage,
  removeKey,
  watchKey,
  writeKey,
} from "./storage";

describe("platform storage", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("names the keys with the sh prefix", () => {
    expect(STORAGE_KEYS).toEqual({
      backend: "sh:backend",
      snapshot: "sh:snapshot",
      queue: "sh:queue",
      dropped: "sh:dropped",
      siteHealth: "sh:siteHealth",
      page: "sh:page",
      drafts: "sh:drafts",
      access: "sh:access",
      version: "sh:version",
      account: "sh:account",
      theme: "sh:theme",
      board: "sh:board",
      boardDraft: "sh:board-draft",
      failed: "sh:failed",
      removedDetails: "sh:removedDetails",
      failedDetails: "sh:failedDetails",
      sites: "sh:sites",
      siteOn: "sh:siteOn",
    });
  });

  it("reads and writes a key in the given area", async () => {
    expect(await readKey("local", "sh:x")).toBeUndefined();
    await writeKey("local", "sh:x", { a: 1 });
    expect(await readKey("local", "sh:x")).toEqual({ a: 1 });
    expect(await readKey("sync", "sh:x")).toBeUndefined();
    await writeKey("sync", "sh:y", "v");
    expect((await fakeBrowser.storage.sync.get("sh:y"))["sh:y"]).toBe("v");
  });

  it("removeKey deletes only that key in that area", async () => {
    await writeKey("sync", "sh:x", 1);
    await writeKey("sync", "sh:y", 2);
    await removeKey("sync", "sh:x");
    expect(await readKey("sync", "sh:x")).toBeUndefined();
    expect(await readKey("sync", "sh:y")).toBe(2);
  });

  it("watchKey reports new values for that key and area until unsubscribed", async () => {
    const cb = vi.fn();
    const off = watchKey("local", "sh:x", cb);
    await writeKey("local", "sh:x", 1);
    await writeKey("local", "sh:other", 2);
    await writeKey("sync", "sh:x", 3);
    expect(cb.mock.calls).toEqual([[1]]);
    off();
    await writeKey("local", "sh:x", 4);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  describe("restrictStorage", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("sets local and sync to trusted contexts and session to both", async () => {
      const calls: string[] = [];
      for (const area of ["local", "sync", "session"] as const) {
        const a = fakeBrowser.storage[area] as unknown as {
          setAccessLevel: (o: { accessLevel: string }) => Promise<void>;
        };
        vi.spyOn(a, "setAccessLevel").mockImplementation(async (o) => {
          calls.push(`${area}:${o.accessLevel}`);
        });
      }
      await restrictStorage();
      expect(calls.sort()).toEqual([
        "local:TRUSTED_CONTEXTS",
        "session:TRUSTED_AND_UNTRUSTED_CONTEXTS",
        "sync:TRUSTED_CONTEXTS",
      ]);
    });
  });

  describe("migrateStorage", () => {
    const entry = { id: "a", op: { type: "x" }, createdAt: 1, attempts: 0 };

    it("a version mismatch drops the snapshot and page copy and keeps the queue", async () => {
      await writeKey("local", STORAGE_KEYS.snapshot, { rows: [] });
      await writeKey("session", STORAGE_KEYS.page, { rows: [] });
      await writeKey("local", STORAGE_KEYS.queue, [entry]);
      await writeKey("local", STORAGE_KEYS.version, 0);
      await migrateStorage();
      expect(await readKey("local", STORAGE_KEYS.snapshot)).toBeUndefined();
      expect(await readKey("session", STORAGE_KEYS.page)).toBeUndefined();
      expect(await readKey("local", STORAGE_KEYS.queue)).toEqual([entry]);
      expect(await readKey("local", STORAGE_KEYS.version)).toBe(
        STORAGE_VERSION,
      );
    });

    it("a version mismatch keeps the site choices", async () => {
      await writeKey("local", STORAGE_KEYS.sites, { a: { seen: "On" } });
      await writeKey("session", STORAGE_KEYS.siteOn, { a: true });
      await migrateStorage();
      expect(await readKey("local", STORAGE_KEYS.sites)).toEqual({
        a: { seen: "On" },
      });
      expect(await readKey("session", STORAGE_KEYS.siteOn)).toEqual({
        a: true,
      });
    });

    it("a missing version counts as a mismatch", async () => {
      await writeKey("local", STORAGE_KEYS.snapshot, { rows: [] });
      await migrateStorage();
      expect(await readKey("local", STORAGE_KEYS.snapshot)).toBeUndefined();
      expect(await readKey("local", STORAGE_KEYS.version)).toBe(
        STORAGE_VERSION,
      );
    });

    it("keeps everything when the version matches", async () => {
      await writeKey("local", STORAGE_KEYS.version, STORAGE_VERSION);
      await writeKey("local", STORAGE_KEYS.snapshot, { rows: [] });
      await writeKey("session", STORAGE_KEYS.page, { rows: [] });
      await migrateStorage();
      expect(await readKey("local", STORAGE_KEYS.snapshot)).toEqual({
        rows: [],
      });
      expect(await readKey("session", STORAGE_KEYS.page)).toEqual({ rows: [] });
    });
  });

  describe("error paths", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("readKey rejects when the area's get rejects", async () => {
      vi.spyOn(fakeBrowser.storage.local, "get").mockRejectedValueOnce(
        new Error("boom"),
      );
      await expect(readKey("local", "sh:x")).rejects.toThrow("boom");
    });

    it("writeKey rejects when the area's set rejects", async () => {
      vi.spyOn(fakeBrowser.storage.local, "set").mockRejectedValueOnce(
        new Error("boom"),
      );
      await expect(writeKey("local", "sh:x", 1)).rejects.toThrow("boom");
    });

    it("removeKey rejects when the area's remove rejects", async () => {
      vi.spyOn(fakeBrowser.storage.local, "remove").mockRejectedValueOnce(
        new Error("boom"),
      );
      await expect(removeKey("local", "sh:x")).rejects.toThrow("boom");
    });

    it("watchKey stops reporting after unsubscribe", async () => {
      const cb = vi.fn();
      const off = watchKey("local", "sh:x", cb);
      await writeKey("local", "sh:x", 1);
      expect(cb).toHaveBeenCalledTimes(1);
      off();
      await writeKey("local", "sh:x", 2);
      expect(cb).toHaveBeenCalledTimes(1);
    });

    it("watchKey ignores changes in another area and to other keys", async () => {
      const cb = vi.fn();
      const off = watchKey("local", "sh:x", cb);
      await writeKey("sync", "sh:x", 1);
      await writeKey("local", "sh:other", 2);
      expect(cb).not.toHaveBeenCalled();
      off();
    });
  });
});
