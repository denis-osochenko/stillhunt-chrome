import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { toPageSnapshot } from "./contract/page-snapshot";
import type { TrackerSnapshot } from "./contract/snapshot";
import { createStorageInit } from "./storage-init";

const snap: TrackerSnapshot = {
  backend: "google-sheets",
  source: { name: "Mem", id: "m" },
  schema: null,
  rows: [
    {
      ref: { key: "k", rowNumber: 2 },
      company: "Acme",
      title: "Engineer",
      link: "https://example.com",
      status: ["Saved"],
      notes: "secret",
      extra: {},
    },
  ],
  unknownLabels: [],
  details: [],
  loadedAt: 5,
  stale: false,
  pendingWrites: 0,
  readOnly: false,
};

describe("initStorage", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    for (const area of ["local", "sync", "session"] as const) {
      const a = fakeBrowser.storage[area] as unknown as {
        setAccessLevel: () => Promise<void>;
      };
      vi.spyOn(a, "setAccessLevel").mockResolvedValue(undefined);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a missing sh:page is rebuilt on start from the stored snapshot", async () => {
    await fakeBrowser.storage.local.set({
      "sh:version": 1,
      "sh:snapshot": snap,
    });
    await createStorageInit()();
    expect(
      (await fakeBrowser.storage.session.get("sh:page"))["sh:page"],
    ).toEqual(toPageSnapshot(snap));
  });

  it("restricts access, migrates and leaves sh:page absent when nothing is stored", async () => {
    await createStorageInit()();
    expect(fakeBrowser.storage.local.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: "TRUSTED_CONTEXTS",
    });
    expect(
      (await fakeBrowser.storage.local.get("sh:version"))["sh:version"],
    ).toBe(1);
    expect(
      (await fakeBrowser.storage.session.get("sh:page"))["sh:page"],
    ).toBeUndefined();
  });

  it("resolves true once restricted, false while setAccessLevel fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const sync = fakeBrowser.storage.sync as unknown as {
      setAccessLevel: ReturnType<typeof vi.fn>;
    };
    sync.setAccessLevel
      .mockRejectedValueOnce(new Error("no"))
      .mockResolvedValue(undefined);
    const init = createStorageInit();
    expect(await init()).toBe(false);
    expect(await init()).toBe(true);
    expect(await init()).toBe(true);
  });

  it("survives a failing setAccessLevel and still migrates", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const local = fakeBrowser.storage.local as unknown as {
      setAccessLevel: () => Promise<void>;
    };
    vi.spyOn(local, "setAccessLevel").mockRejectedValue(new Error("no"));
    await createStorageInit()();
    expect(err).toHaveBeenCalled();
    expect(
      (await fakeBrowser.storage.local.get("sh:version"))["sh:version"],
    ).toBe(1);
  });

  it("retries a failed restriction on the next call and then stops retrying", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const local = fakeBrowser.storage.local as unknown as {
      setAccessLevel: ReturnType<typeof vi.fn>;
    };
    local.setAccessLevel
      .mockRejectedValueOnce(new Error("no"))
      .mockResolvedValue(undefined);
    const init = createStorageInit();
    await init();
    expect(local.setAccessLevel).toHaveBeenCalledTimes(1);
    await init();
    expect(local.setAccessLevel).toHaveBeenCalledTimes(2);
    await init();
    expect(local.setAccessLevel).toHaveBeenCalledTimes(2);
  });

  it("logs a failed restriction once per start, naming the exposure", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const local = fakeBrowser.storage.local as unknown as {
      setAccessLevel: ReturnType<typeof vi.fn>;
    };
    local.setAccessLevel.mockRejectedValue(new Error("no"));
    const init = createStorageInit();
    await init();
    await init();
    await init();
    expect(local.setAccessLevel).toHaveBeenCalledTimes(3);
    const logged = err.mock.calls.filter((c) =>
      String(c[0]).includes("Could not restrict storage"),
    );
    expect(logged).toHaveLength(1);
    expect(String(logged[0]?.[0])).toMatch(
      /readable by content scripts on job sites/i,
    );
  });
});
