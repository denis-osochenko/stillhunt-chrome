import { beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { openAppPage } from "./app-page";

const getContexts = vi.fn();
const tabUpdate = vi.fn();
const tabCreate = vi.fn();
const tabReload = vi.fn();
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
  tabReload.mockReset();
  windowUpdate.mockReset();
  (browser.runtime as { getContexts: unknown }).getContexts = getContexts;
  (browser as unknown as { tabs: unknown }).tabs = {
    update: tabUpdate,
    create: tabCreate,
    reload: tabReload,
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
  it("focus path never adds the onboarding flag", async () => {
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    await openAppPage("settings", { onboarding: true });
    const [, update] = must(tabUpdate.mock.calls[0]) as [
      number,
      { active: boolean; url: string },
    ];
    expect(update.url).toBe(
      browser.runtime.getURL("/options.html") + "#settings",
    );
    expect(update.url).not.toContain("?onboarding=1");
    expect(tabCreate).not.toHaveBeenCalled();
  });
  it("restart brings an open tab back to the start of set-up", async () => {
    const base = browser.runtime.getURL("/options.html");
    const opts = { onboarding: true, restart: true };
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    await openAppPage("settings", opts);
    const update = { active: true, url: base + "?onboarding=1#settings" };
    expect(tabUpdate.mock.calls).toEqual([[7, update]]);
    expect(tabReload).not.toHaveBeenCalled();
    // The tab is there already: the same address loads nothing by itself.
    getContexts.mockResolvedValue([
      { ...optionsContext(7, 3), documentUrl: base + "?onboarding=1#board" },
    ]);
    await openAppPage("settings", opts);
    expect(tabReload.mock.calls).toEqual([[7]]);
    getContexts.mockResolvedValue([]);
    await openAppPage("settings", opts);
    expect(tabCreate.mock.calls).toEqual([[{ url: update.url }]]);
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
  it("names a section of Settings in the address of a new tab and of an open one", async () => {
    const base = browser.runtime.getURL("/options.html");
    getContexts.mockResolvedValueOnce([]);
    await openAppPage("settings", { section: "my-details" });
    expect(tabCreate).toHaveBeenCalledWith({
      url: base + "#settings/my-details",
    });
    getContexts.mockResolvedValueOnce([
      { ...optionsContext(7, 3), documentUrl: base + "?onboarding=1#board" },
    ]);
    await openAppPage("settings", { section: "my-details" });
    expect(tabUpdate).toHaveBeenCalledWith(7, {
      active: true,
      url: base + "?onboarding=1#settings/my-details",
    });
    expect(windowUpdate).toHaveBeenCalledWith(3, { focused: true });
    expect(tabCreate).toHaveBeenCalledOnce();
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
