// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { controllerRows, controllerSnap, NOON } from "@@/test/helpers/board";
import { fakeFileServices, fakeServices } from "@@/test/helpers/services";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Services } from "@/ui/shared/services";
import { describeError } from "@/ui/shared/error-text";
import { createBoard, type BoardController } from "./controller.svelte";

const ASKING_ADVICE =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

/** A file tracker whose access was withdrawn: read-only, showing the copy from NOON. */
function withdrawn(): TrackerSnapshot {
  return {
    ...controllerSnap(controllerRows()),
    backend: "excel-file",
    source: { name: "Jobs.xlsx", id: "f1" },
    readOnly: true,
    stale: true,
    error: { code: "FileAccess", message: "x" },
  };
}

let ctl: BoardController | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => {
  ctl?.destroy();
  ctl = null;
  vi.useRealTimers();
});

function board(
  files: Partial<ReturnType<typeof fakeFileServices>>,
  onRefresh: () => TrackerSnapshot = () => withdrawn(),
  handlers: Record<string, () => unknown> = {},
) {
  const log: string[] = [];
  const rpc = vi.fn(async (method: string) => {
    log.push(method);
    if (method === "tracker.load" || method === "tracker.refresh")
      return onRefresh();
    return handlers[method]?.() ?? undefined;
  });
  const services = fakeServices({
    rpc: rpc as never,
    snapshots: { read: async () => withdrawn(), subscribe: () => () => {} },
    files: fakeFileServices({
      request: vi.fn(async () => {
        log.push("request");
        return true;
      }),
      ...files,
    }),
  }) as Services;
  ctl = createBoard(services, { now: () => NOON });
  return { ctl, rpc, log, files: services.files };
}

describe("file wording in the board's messages (PRD §8.2)", () => {
  it("a move that meets a conflict says the file changed", async () => {
    const t = board(
      {},
      () => ({
        ...withdrawn(),
        readOnly: false,
        error: undefined,
        stale: false,
      }),
      {
        "tracker.setStatus": () => {
          throw { code: "Conflict", message: "x" };
        },
      },
    );
    await t.ctl.init();
    const key = t.ctl.rows[0]?.ref.key ?? "";
    await t.ctl.move(key, "Applied");
    expect(t.ctl.toast?.text).toBe(
      "Acme changed in the file. Showing its current status.",
    );
  });
});

describe("allowFile (PRD §7.1)", () => {
  it("asks for access as the first call of the click, then re-reads the file", async () => {
    const t = board({});
    await t.ctl.init();
    const pending = t.ctl.allowFile();
    expect(t.files.request).toHaveBeenCalledTimes(1);
    expect(t.files.request).toHaveBeenCalledWith("f1", expect.any(Function));
    await pending;
    expect(t.log.slice(-2)).toEqual(["request", "tracker.refresh"]);
  });

  it("a refused request leaves the notice and the board as they are", async () => {
    const t = board({ request: vi.fn(async () => false) });
    await t.ctl.init();
    const before = t.ctl.notice;
    await t.ctl.allowFile();
    expect(t.rpc).not.toHaveBeenCalledWith("tracker.refresh", undefined);
    expect(t.ctl.notice).toEqual(before);
    expect(t.ctl.snapshot?.readOnly).toBe(true);
  });

  it("while Chrome asks, the notice adds the advice; it is gone once access is back", async () => {
    let seen = "";
    const t = board({
      request: vi.fn(async (_id: string, onQuestion?: () => void) => {
        onQuestion?.();
        seen = t.ctl.notice?.text ?? "";
        return true;
      }),
    });
    await t.ctl.init();
    expect(t.ctl.notice?.text).not.toContain(ASKING_ADVICE);
    await t.ctl.allowFile();
    expect(seen).toContain(ASKING_ADVICE);
    expect(t.ctl.notice?.text).not.toContain(ASKING_ADVICE);
  });

  it("a refused request ends the advice with the question", async () => {
    const t = board({
      request: vi.fn(async (_id: string, onQuestion?: () => void) => {
        onQuestion?.();
        return false;
      }),
    });
    await t.ctl.init();
    await t.ctl.allowFile();
    expect(t.ctl.notice?.text).not.toContain(ASKING_ADVICE);
    expect(t.ctl.notice?.kind).toBe("fileAccess");
  });

  it("a rejected request shows its message as a toast, and does not re-read", async () => {
    const err = { code: "Offline", message: "x" };
    const t = board({
      request: vi.fn(async () => {
        throw err;
      }),
    });
    await t.ctl.init();
    await expect(t.ctl.allowFile()).resolves.toBeUndefined();
    expect(t.ctl.toast?.text).toBe(describeError(err).message);
    expect(t.log).not.toContain("tracker.refresh");
    expect(t.ctl.notice?.text).not.toContain(ASKING_ADVICE);
  });

  it("a second click while a request is running makes no second request", async () => {
    let release: (granted: boolean) => void = () => {};
    const t = board({
      request: vi.fn(
        () => new Promise<boolean>((resolve) => (release = resolve)),
      ),
    });
    await t.ctl.init();
    const first = t.ctl.allowFile();
    void t.ctl.allowFile();
    expect(t.files.request).toHaveBeenCalledTimes(1);
    release(false);
    await first;
    const third = t.ctl.allowFile();
    release(false);
    await third;
    expect(t.files.request).toHaveBeenCalledTimes(2);
  });

  it("a granted request re-reads the file with a fresh read", async () => {
    const clean = {
      ...withdrawn(),
      readOnly: false,
      error: undefined,
      stale: false,
    };
    let granted = false;
    const t = board({}, () =>
      granted ? (clean as TrackerSnapshot) : withdrawn(),
    );
    await t.ctl.init();
    granted = true;
    await t.ctl.allowFile();
    expect(t.ctl.notice).toBeNull();
    expect(t.ctl.snapshot?.readOnly).toBe(false);
  });
});
