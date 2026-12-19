import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { emptySnapshot } from "./contract/snapshot";
import { NOT_CONFIGURED } from "./contract/outcomes";
import { chromeStores } from "./stores";

describe("chromeStores", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("round-trips the config", async () => {
    const s = chromeStores();
    expect(await s.config.read()).toBeNull();
    await s.config.write({ type: "google-sheets", id: "abc", name: "T" });
    expect(await s.config.read()).toEqual({
      type: "google-sheets",
      id: "abc",
      name: "T",
    });
    await s.config.write(null);
    expect(await s.config.read()).toBeNull();
  });

  it("round-trips the access of one target and clears it", async () => {
    const s = chromeStores();
    expect(await s.access.read("t1")).toBe("edit");
    await s.access.write("t1", "read-only", 5);
    expect(await s.access.read("t1")).toBe("read-only");
    expect(await s.access.read("t2")).toBe("edit");
    await s.access.clear();
    expect(await s.access.read("t1")).toBe("edit");
  });

  it("round-trips the snapshot", async () => {
    const s = chromeStores();
    expect(await s.snapshot.read()).toBeNull();
    const snap = emptySnapshot(NOT_CONFIGURED, {
      pendingWrites: 0,
      droppedWrites: 0,
    });
    await s.snapshot.write(snap);
    expect(await s.snapshot.read()).toEqual(snap);
  });

  it("round-trips the failed writes", async () => {
    const s = chromeStores();
    expect(await s.failed.read()).toEqual([]);
    const w = {
      id: "w1",
      type: "setStatus" as const,
      key: "k",
      company: "Acme",
      error: { code: "Forbidden" as const, message: "no" },
      at: 3,
    };
    await s.failed.append(w);
    expect(await s.failed.read()).toEqual([w]);
    await s.failed.ack(["w1"]);
    expect(await s.failed.read()).toEqual([]);
    await s.failed.append(w);
    await s.failed.clear();
    expect(await s.failed.read()).toEqual([]);
  });
});
