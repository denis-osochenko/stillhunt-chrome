import { beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  onSectionAsked,
  openAppPage,
  SECTION_REQUEST_MS,
  takeSection,
} from "./app-page";
import { readKey, removeKey, STORAGE_KEYS, writeKey } from "./storage";

const getContexts = vi.fn();
const tabUpdate = vi.fn();
const tabCreate = vi.fn();
const windowUpdate = vi.fn();
const tabCurrent = vi.fn();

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
  tabCurrent.mockReset();
  tabCurrent.mockResolvedValue({ id: 7 });
  (browser.runtime as { getContexts: unknown }).getContexts = getContexts;
  (browser as unknown as { tabs: unknown }).tabs = {
    update: tabUpdate,
    create: tabCreate,
    getCurrent: tabCurrent,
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
});

describe("asking for a section", () => {
  beforeEach(async () => {
    await removeKey("local", STORAGE_KEYS.goTo);
  });

  it("leaves the address the view's own on a new tab", async () => {
    getContexts.mockResolvedValue([]);
    await openAppPage("settings", { section: "details" });
    const { url } = must(tabCreate.mock.calls[0])[0] as { url: string };
    expect(url).toBe(browser.runtime.getURL("/options.html") + "#settings");
  });
  it("uses the open page and leaves its address the view's own", async () => {
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    await openAppPage("settings", { section: "details" });
    expect(tabCreate).not.toHaveBeenCalled();
    const [, update] = must(tabUpdate.mock.calls[0]) as [
      number,
      { url: string },
    ];
    expect(update.url).toBe(
      browser.runtime.getURL("/options.html") + "#settings",
    );
  });
  it("prefers an open page that is past set-up", async () => {
    const base = browser.runtime.getURL("/options.html");
    getContexts.mockResolvedValue([
      {
        contextType: "TAB",
        documentUrl: base + "?onboarding=1",
        tabId: 5,
        windowId: 1,
      },
      optionsContext(9, 4),
    ]);
    await openAppPage("settings", { section: "details" });
    expect(must(tabUpdate.mock.calls[0])[0]).toBe(9);
    tabUpdate.mockReset();
    // Without a section the first open page is used, as before.
    await openAppPage("settings");
    expect(must(tabUpdate.mock.calls[0])[0]).toBe(5);
  });
  it("opens a new page when the only open one is in set-up, which cannot show a section", async () => {
    const base = browser.runtime.getURL("/options.html");
    getContexts.mockResolvedValue([
      {
        contextType: "TAB",
        documentUrl: base + "?onboarding=1#settings",
        tabId: 5,
        windowId: 1,
      },
    ]);
    await openAppPage("settings", { section: "details" });
    expect(tabUpdate).not.toHaveBeenCalled();
    const { url } = must(tabCreate.mock.calls[0])[0] as { url: string };
    expect(url).toBe(base + "#settings");
    // No page is named: the new one takes it.
    tabCurrent.mockResolvedValue({ id: 42 });
    expect(await takeSection()).toBe("details");
  });
  it("names the page it brings to the front, and no other page takes the request", async () => {
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    await openAppPage("settings", { section: "details" });
    expect(await readKey("local", STORAGE_KEYS.goTo)).toMatchObject({
      section: "details",
      tabId: 7,
    });
    // Another Settings view, open in tab 9, sees the key change first.
    tabCurrent.mockResolvedValue({ id: 9 });
    expect(await takeSection()).toBeNull();
    expect(await readKey("local", STORAGE_KEYS.goTo)).toBeDefined();
    // A page that cannot tell its tab leaves it too.
    tabCurrent.mockRejectedValue(new Error("no tab"));
    expect(await takeSection()).toBeNull();
    tabCurrent.mockResolvedValue({ id: 7 });
    expect(await takeSection()).toBe("details");
    expect(await readKey("local", STORAGE_KEYS.goTo)).toBeUndefined();
  });
  it("stores the request before the page is opened or brought to the front", async () => {
    const stored: unknown[] = [];
    const note = async () => {
      stored.push(await readKey("local", STORAGE_KEYS.goTo));
    };
    tabCreate.mockImplementation(note);
    tabUpdate.mockImplementation(note);
    getContexts.mockResolvedValue([]);
    await openAppPage("settings", { section: "details" });
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    await openAppPage("settings", { section: "details" });
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({ section: "details" });
    expect(stored[1]).toMatchObject({ section: "details", tabId: 7 });
  });
  it("stores nothing when no section is asked for", async () => {
    getContexts.mockResolvedValue([]);
    await openAppPage("settings");
    await openAppPage("board");
    expect(await readKey("local", STORAGE_KEYS.goTo)).toBeUndefined();
  });
  it("is taken once", async () => {
    getContexts.mockResolvedValue([]);
    await openAppPage("settings", { section: "details" });
    expect(await takeSection()).toBe("details");
    expect(await takeSection()).toBeNull();
    expect(await readKey("local", STORAGE_KEYS.goTo)).toBeUndefined();
  });
  it("is nothing when none was asked for", async () => {
    expect(await takeSection()).toBeNull();
  });
  it("drops a stale request", async () => {
    await writeKey("local", STORAGE_KEYS.goTo, {
      section: "details",
      at: Date.now() - SECTION_REQUEST_MS - 1,
    });
    expect(await takeSection()).toBeNull();
    expect(await readKey("local", STORAGE_KEYS.goTo)).toBeUndefined();
  });
  it.each([
    ["an unknown section", { section: "billing", at: Date.now() }],
    ["no section", { at: Date.now() }],
    ["no time", { section: "details" }],
    ["a string", "details"],
  ])("drops a request with %s", async (_name, value) => {
    await writeKey("local", STORAGE_KEYS.goTo, value);
    expect(await takeSection()).toBeNull();
    expect(await readKey("local", STORAGE_KEYS.goTo)).toBeUndefined();
  });
  it("tells an open page when a section is asked for, not when it is taken", async () => {
    getContexts.mockResolvedValue([optionsContext(7, 3)]);
    const asked = vi.fn();
    const stop = onSectionAsked(asked);
    await openAppPage("settings", { section: "details" });
    expect(asked).toHaveBeenCalledTimes(1);
    await takeSection();
    expect(asked).toHaveBeenCalledTimes(1);
    stop();
    await openAppPage("settings", { section: "details" });
    expect(asked).toHaveBeenCalledTimes(1);
  });
});
