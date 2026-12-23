// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  controllerRows,
  controllerSnap,
  done,
  failed,
  GLOBEX,
} from "@@/test/helpers/board";
import { fakeExcelFiles, fakeSiteServices } from "@@/test/helpers/services";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Services } from "@/ui/shared/services";
import { createBoard } from "./controller.svelte";

const FILE = { source: { name: "Jobs.xlsx", id: "h1" } };
const withAccess = (over: Partial<TrackerSnapshot> = {}) =>
  controllerSnap(controllerRows(), { backend: "excel", ...FILE, ...over });
const withoutAccess = () =>
  withAccess({
    readOnly: true,
    stale: true,
    error: { code: "FileAccess", message: "x" },
  });

/** A board over one file snapshot; `handlers` answer the rpc calls by name. */
function board(
  server: TrackerSnapshot,
  handlers: Record<string, (p: unknown) => unknown> = {},
  files = fakeExcelFiles(),
) {
  const table: Record<string, (p: unknown) => unknown> = {
    "tracker.load": () => server,
    "tracker.refresh": () => server,
    "tracker.reconnect": () => server,
    "tracker.ackFailed": () => undefined,
    ...handlers,
  };
  const rpc = vi.fn(async (name: string, params: unknown) =>
    table[name]?.(params),
  );
  const services = {
    rpc,
    files,
    sites: fakeSiteServices(),
    snapshots: { read: async () => server, subscribe: () => () => {} },
  } as unknown as Services;
  const ctl = createBoard(services, { now: () => 0 });
  return { ctl, rpc, files };
}

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => vi.useRealTimers());

describe("Allow access", () => {
  it("asks Chrome for the file, reads it again and clears the notice", async () => {
    const t = board(withoutAccess(), {
      "tracker.reconnect": () => withAccess(),
    });
    await t.ctl.init();
    expect(t.ctl.notice?.kind).toBe("fileAccess");
    await t.ctl.allowAccess();
    expect(t.files.allowAccess).toHaveBeenCalledWith("h1");
    expect(t.rpc).toHaveBeenCalledWith("tracker.reconnect", undefined);
    expect(t.ctl.notice).toBeNull();
    t.ctl.destroy();
  });

  it("throws when Chrome refuses, and keeps the copy read-only", async () => {
    const files = fakeExcelFiles({
      allowAccess: vi.fn(async () => {
        throw new TrackerError("FileAccess", "refused");
      }),
    });
    const t = board(withoutAccess(), {}, files);
    await t.ctl.init();
    await expect(t.ctl.allowAccess()).rejects.toMatchObject({
      code: "FileAccess",
    });
    expect(t.ctl.notice?.kind).toBe("fileAccess");
    t.ctl.destroy();
  });
});

describe("saves to an Excel file", () => {
  it("says the file changed when a move meets a conflict", async () => {
    const t = board(withAccess(), {
      "tracker.setStatus": () => failed("Conflict", "changed"),
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Saved");
    expect(t.ctl.toast?.text).toBe(
      "Globex changed in the file. Showing its current status.",
    );
    t.ctl.destroy();
  });

  it("reports a failed save with its reason and puts the card back", async () => {
    const t = board(withAccess(), {
      "tracker.setStatus": () =>
        failed("FileNotWritable", "it can't be changed"),
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Saved");
    expect(t.ctl.toast?.text).toBe("Can't use the file: it can't be changed.");
    expect(t.ctl.rows.find((r) => r.ref.key === GLOBEX)?.status).toEqual([
      "Applied",
    ]);
    t.ctl.destroy();
  });

  it("keeps the saved status when the write succeeds", async () => {
    const t = board(withAccess(), { "tracker.setStatus": () => done({}) });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Saved");
    expect(t.ctl.toast).not.toBeNull();
    t.ctl.destroy();
  });
});

describe("reading the file while it is open", () => {
  it("reads it every 2 s for an Excel file", async () => {
    const t = board(withAccess());
    await t.ctl.init();
    t.rpc.mockClear();
    await vi.advanceTimersByTimeAsync(4000);
    expect(
      t.rpc.mock.calls.filter((c) => c[0] === "tracker.refresh"),
    ).toHaveLength(2);
    t.ctl.destroy();
  });

  it("never reads Google Sheets on the watch", async () => {
    const t = board(controllerSnap(controllerRows()));
    await t.ctl.init();
    t.rpc.mockClear();
    await vi.advanceTimersByTimeAsync(6000);
    expect(
      t.rpc.mock.calls.filter((c) => c[0] === "tracker.refresh"),
    ).toHaveLength(0);
    t.ctl.destroy();
  });
});
