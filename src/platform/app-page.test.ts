import { beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { MY_DETAILS_HASH, openAppPage } from "./app-page";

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
  it("opens the My details hash on Settings when asked for the section", async () => {
    getContexts.mockResolvedValue([]);
    await openAppPage("settings", { section: "my-details" });
    const { url } = must(tabCreate.mock.calls[0])[0] as { url: string };
    expect(url).toBe(browser.runtime.getURL("/options.html") + "#my-details");
  });
  it("focuses an open page on the My details hash", async () => {
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    await openAppPage("settings", { section: "my-details" });
    expect(tabCreate).not.toHaveBeenCalled();
    const [tabId, update] = must(tabUpdate.mock.calls[0]) as [
      number,
      { active: boolean; url: string },
    ];
    expect(tabId).toBe(7);
    expect(update).toEqual({
      active: true,
      url: browser.runtime.getURL("/options.html") + "#my-details",
    });
  });
  it("keeps the open tab's query when it switches to the My details hash", async () => {
    const base = browser.runtime.getURL("/options.html");
    getContexts.mockResolvedValue([
      {
        contextType: "TAB",
        documentUrl: base + "?onboarding=1#board",
        tabId: 7,
        windowId: 3,
      },
    ]);
    await openAppPage("settings", { section: "my-details" });
    const [, update] = must(tabUpdate.mock.calls[0]) as [
      number,
      { active: boolean; url: string },
    ];
    expect(update.url).toBe(base + "?onboarding=1#my-details");
  });
  it("names the My details hash without a #", () => {
    expect(MY_DETAILS_HASH).toBe("my-details");
  });
});
