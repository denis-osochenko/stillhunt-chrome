import { beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { openAppPage, trackerButtonView } from "./app-page";

const getContexts = vi.fn();
const tabUpdate = vi.fn();
const tabCreate = vi.fn();
const windowUpdate = vi.fn();

function optionsContext(tabId: number, windowId: number) {
  return {
    contextType: "TAB",
    documentUrl: browser.runtime.getURL("/options.html"),
    tabId,
    windowId,
  };
}

beforeEach(() => {
  getContexts.mockReset();
  tabUpdate.mockReset();
  tabCreate.mockReset();
  windowUpdate.mockReset();
  (browser.runtime as { getContexts: unknown }).getContexts = getContexts;
  (browser as unknown as { tabs: unknown }).tabs = {
    update: tabUpdate,
    create: tabCreate,
  };
  (browser as unknown as { windows: unknown }).windows = {
    update: windowUpdate,
  };
});

describe("openAppPage", () => {
  it("focuses an open page and switches its hash", async () => {
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    await openAppPage("board");
    expect(getContexts).toHaveBeenCalledWith({ contextTypes: ["TAB"] });
    const [tabId, update] = must(tabUpdate.mock.calls[0]) as [
      number,
      { active: boolean; url: string },
    ];
    expect(tabId).toBe(7);
    expect(update).toEqual({
      active: true,
      url: browser.runtime.getURL("/options.html") + "#board",
    });
    const [windowId, winUpdate] = must(windowUpdate.mock.calls[0]) as [
      number,
      { focused: boolean },
    ];
    expect(windowId).toBe(3);
    expect(winUpdate).toEqual({ focused: true });
    expect(tabCreate).not.toHaveBeenCalled();
  });
  it("opens a new tab when none is open", async () => {
    getContexts.mockResolvedValue([]);
    await openAppPage("settings");
    expect(tabUpdate).not.toHaveBeenCalled();
    expect(windowUpdate).not.toHaveBeenCalled();
    const { url } = must(tabCreate.mock.calls[0])[0] as { url: string };
    expect(url).toBe(browser.runtime.getURL("/options.html") + "#settings");
  });
  it("adds ?onboarding=1 when asked", async () => {
    getContexts.mockResolvedValue([]);
    await openAppPage("settings", { onboarding: true });
    const { url } = must(tabCreate.mock.calls[0])[0] as { url: string };
    expect(url).toBe(
      browser.runtime.getURL("/options.html") + "?onboarding=1#settings",
    );
  });
  it("focus path never adds the onboarding flag, and set-up opens the set-up route (excel PRD §7.2)", async () => {
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    await openAppPage("settings", { onboarding: true });
    const [, update] = must(tabUpdate.mock.calls[0]) as [
      number,
      { active: boolean; url: string },
    ];
    expect(update.url).toBe(browser.runtime.getURL("/options.html") + "#setup");
    expect(update.url).not.toContain("?onboarding=1");
    expect(tabCreate).not.toHaveBeenCalled();
  });
  it("keeps the open tab's query when it switches the view", async () => {
    const base = browser.runtime.getURL("/options.html");
    getContexts.mockResolvedValue([
      {
        contextType: "TAB",
        documentUrl: base + "?onboarding=1#settings",
        tabId: 7,
        windowId: 3,
      },
    ]);
    await openAppPage("board");
    expect(tabCreate).not.toHaveBeenCalled();
    const [tabId, update] = must(tabUpdate.mock.calls[0]) as [
      number,
      { active: boolean; url: string },
    ];
    expect(tabId).toBe(7);
    expect(update).toEqual({
      active: true,
      url: base + "?onboarding=1#board",
    });
  });
  it("ignores contexts of other extension pages", async () => {
    getContexts.mockResolvedValue([
      {
        contextType: "TAB",
        documentUrl: browser.runtime.getURL("/popup.html"),
        tabId: 1,
        windowId: 1,
      },
      {
        contextType: "TAB",
        documentUrl: "https://example.com/",
        tabId: 2,
        windowId: 1,
      },
      optionsContext(9, 4),
    ]);
    await openAppPage("board");
    expect(tabUpdate).toHaveBeenCalledTimes(1);
    expect(must(tabUpdate.mock.calls[0])[0]).toBe(9);
  });
});

describe("trackerButtonView (excel PRD §7.1)", () => {
  const snap = (over: Record<string, unknown>) =>
    ({
      backend: "excel",
      error: { code: "FileAccess", message: "x" },
      ...over,
    }) as never;

  it("opens the board when Chrome withdrew the file's access", () => {
    expect(trackerButtonView(snap({}))).toBe("board");
  });

  it("opens the settings otherwise", () => {
    expect(trackerButtonView(snap({ backend: "google-sheets" }))).toBe(
      "settings",
    );
    expect(
      trackerButtonView(snap({ error: { code: "FileMissing", message: "x" } })),
    ).toBe("settings");
    expect(trackerButtonView(null)).toBe("settings");
  });
});
