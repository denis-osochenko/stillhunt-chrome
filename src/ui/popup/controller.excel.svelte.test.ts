// @vitest-environment happy-dom
/** The popup over an Excel tracker (excel LLD §11.3). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileProblem, noAccess, notHere } from "@/backends/excel/problem";
import { toErrorInfo, type TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { wordsFor } from "@/ui/storage/words";
import { fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { createPopup } from "./controller.svelte";
import type { PopupServices } from "./services";

const NAME = "Jobs.xlsx";
const file = (e?: TrackerError, over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel",
    source: { id: "f1", name: NAME },
    ...(e ? { error: toErrorInfo(e), stale: true } : {}),
    ...over,
  });

function setup(
  stored: TrackerSnapshot | null,
  o: {
    loaded?: () => Promise<TrackerSnapshot>;
    ask?: () => Promise<boolean>;
    insert?: unknown;
  } = {},
) {
  const order: string[] = [];
  const services: PopupServices = {
    rpc: vi.fn(async (m: string) => {
      order.push(m);
      if (m === "tracker.load") return o.loaded ? o.loaded() : stored;
      return o.insert ?? { status: "done", result: null };
    }) as never,
    snapshots: { read: async () => stored, subscribe: () => () => {} },
    sites: fakeSiteServices(),
    files: {
      ask: vi.fn(async () => {
        order.push("ask");
        return o.ask ? o.ask() : true;
      }),
    },
    activeTab: async () => ({ id: 7, url: "https://x.test/job" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => void order.push("openBoard")),
    openSheet: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    close: vi.fn(),
  };
  return { ctl: createPopup(services), services, order };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("what the popup shows", () => {
  it.each([
    ["a working file", undefined, "form"],
    ["no access", noAccess(NAME), "form"],
    ["a problem", fileProblem(NAME, "missing"), "problem"],
    ["a file of another computer", notHere(NAME), "setup"],
  ] as const)("%s", async (_n, e, view) => {
    const { ctl } = setup(file(e));
    await ctl.init();
    expect(ctl.view).toBe(view);
  });

  it("reads the file on opening, after the stored copy is on screen", async () => {
    let answer: (s: TrackerSnapshot) => void = () => {};
    const { ctl } = setup(file(), {
      loaded: () => new Promise((r) => (answer = r)),
    });
    const ready = ctl.init();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctl.view).toBe("form");
    answer(file(fileProblem(NAME, "locked"), { loadedAt: 1 }));
    await ready;
    expect(ctl.view).toBe("problem");
    expect(ctl.problem).toContain("another program is using it");
  });

  it("a read that fails leaves the stored copy; a sheet is not read", async () => {
    const { ctl } = setup(file(), {
      loaded: async () => {
        throw new Error("asleep");
      },
    });
    await ctl.init();
    expect(ctl.view).toBe("form");
    const sheet = setup(settingsSnap());
    await sheet.ctl.init();
    expect(sheet.order).toEqual([]);
  });
});

describe("Add to tracker", () => {
  const add = async (t: ReturnType<typeof setup>) => {
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    t.order.length = 0;
    await t.ctl.submit();
  };

  it("asks for the file before anything else", async () => {
    const t = setup(file(noAccess(NAME)));
    await add(t);
    expect(t.services.files.ask).toHaveBeenCalledWith("f1");
    expect(t.order).toEqual(["ask", "tracker.insertRow"]);
    expect(t.ctl.view).toBe("added");
  });

  it("refused: nothing is sent, the reason shows, and what was typed is stored", async () => {
    const t = setup(file(noAccess(NAME)), { ask: async () => false });
    await add(t);
    expect(t.order).toEqual(["ask"]);
    expect(t.ctl.status).toEqual({
      kind: "failed",
      text: wordsFor("excel").accessNeeded(NAME),
    });
    expect(t.ctl.form.company).toBe("Acme");
    expect(t.services.drafts.write).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ company: "Acme" }),
    );
    expect(t.services.drafts.drop).not.toHaveBeenCalled();
  });

  it("the draft is stored before Chrome's question, which can close the popup", async () => {
    const t = setup(file(noAccess(NAME)), { ask: () => new Promise(() => {}) });
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    void t.ctl.submit();
    expect(t.services.drafts.write).toHaveBeenCalledTimes(1);
    expect(t.services.files.ask).toHaveBeenCalledTimes(1);
  });

  it("a sheet asks for nothing", async () => {
    const t = setup(settingsSnap());
    await add(t);
    expect(t.order).toEqual(["tracker.insertRow"]);
  });
});

describe("leaving the popup", () => {
  it("Open board asks for a withdrawn file and opens whatever the answer", async () => {
    const t = setup(file(noAccess(NAME)), { ask: async () => false });
    await t.ctl.init();
    t.order.length = 0;
    await t.ctl.openBoard();
    expect(t.order).toEqual(["ask", "openBoard"]);
    expect(t.services.close).toHaveBeenCalledTimes(1);
  });

  it("Open board asks nothing while the file works", async () => {
    const t = setup(file());
    await t.ctl.init();
    await t.ctl.openBoard();
    expect(t.services.files.ask).not.toHaveBeenCalled();
  });

  it("Set up again starts over; Set up tracker leaves an open set-up alone", async () => {
    const t = setup(file(fileProblem(NAME, "missing")));
    await t.ctl.init();
    await t.ctl.setUpAgain();
    expect(t.services.openOptions).toHaveBeenLastCalledWith(true, true);
    await t.ctl.setUp();
    expect(t.services.openOptions).toHaveBeenLastCalledWith(true);
  });
});
