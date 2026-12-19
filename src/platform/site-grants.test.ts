import { afterEach, describe, expect, it, vi } from "vitest";
import { browser } from "wxt/browser";
import { browserSiteGrants } from "./site-grants";

type Listener = (p: { origins?: string[] }) => void;

function stub() {
  const added: Listener[] = [];
  const removed: Listener[] = [];
  const b = browser as unknown as Record<string, unknown>;
  const permissions = {
    contains: vi.fn().mockResolvedValue(true),
    remove: vi.fn().mockResolvedValue(true),
    onAdded: { addListener: (l: Listener) => added.push(l) },
    onRemoved: { addListener: (l: Listener) => removed.push(l) },
  };
  const scripting = {
    getRegisteredContentScripts: vi
      .fn()
      .mockResolvedValue([{ id: "a" }, { id: "b" }]),
    registerContentScripts: vi.fn().mockResolvedValue(undefined),
    unregisterContentScripts: vi.fn().mockResolvedValue(undefined),
    insertCSS: vi.fn().mockResolvedValue(undefined),
    executeScript: vi.fn().mockResolvedValue([]),
  };
  const tabs = {
    query: vi.fn().mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]),
  };
  vi.stubGlobal("__unused", 0);
  const saved = {
    permissions: b["permissions"],
    scripting: b["scripting"],
    tabs: b["tabs"],
  };
  b["permissions"] = permissions;
  b["scripting"] = scripting;
  b["tabs"] = tabs;
  return { permissions, scripting, tabs, added, removed, saved };
}

let restore: (() => void) | undefined;
afterEach(() => restore?.());

function setup() {
  const s = stub();
  const b = browser as unknown as Record<string, unknown>;
  restore = () => {
    for (const k of ["permissions", "scripting", "tabs"] as const)
      b[k] = s.saved[k];
    vi.unstubAllGlobals();
  };
  return { s, grants: browserSiteGrants() };
}

const ORIGINS = ["https://x.example/*"];

describe("browserSiteGrants", () => {
  it("contains and remove pass the origins", async () => {
    const { s, grants } = setup();
    expect(await grants.contains(ORIGINS)).toBe(true);
    expect(s.permissions.contains).toHaveBeenCalledWith({ origins: ORIGINS });
    await grants.remove(ORIGINS);
    expect(s.permissions.remove).toHaveBeenCalledWith({ origins: ORIGINS });
  });

  it("registered lists ids", async () => {
    const { grants } = setup();
    expect(await grants.registered()).toEqual(["a", "b"]);
  });

  it("register persists across sessions at document_idle", async () => {
    const { s, grants } = setup();
    await grants.register({
      id: "x",
      matches: ORIGINS,
      js: ["a.js"],
      css: ["a.css"],
    });
    expect(s.scripting.registerContentScripts).toHaveBeenCalledWith([
      {
        id: "x",
        matches: ORIGINS,
        js: ["a.js"],
        css: ["a.css"],
        persistAcrossSessions: true,
        runAt: "document_idle",
      },
    ]);
  });

  it("unregister targets the id", async () => {
    const { s, grants } = setup();
    await grants.unregister("x");
    expect(s.scripting.unregisterContentScripts).toHaveBeenCalledWith({
      ids: ["x"],
    });
  });

  it("injectOpenTabs inserts css then js per tab and skips a failing tab", async () => {
    const { s, grants } = setup();
    s.scripting.executeScript.mockImplementation(
      async ({ target }: { target: { tabId: number } }) => {
        if (target.tabId === 2) throw new Error("no access");
        return [];
      },
    );
    await grants.injectOpenTabs(ORIGINS, ["a.js"], ["a.css"]);
    expect(s.tabs.query).toHaveBeenCalledWith({ url: ORIGINS });
    expect(s.scripting.insertCSS).toHaveBeenCalledWith({
      target: { tabId: 1 },
      files: ["a.css"],
    });
    expect(s.scripting.executeScript).toHaveBeenCalledTimes(3);
    expect(s.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 3 },
      files: ["a.js"],
    });
  });

  it("onAdded and onRemoved pass origins, [] when absent", () => {
    const { s, grants } = setup();
    const a = vi.fn();
    const r = vi.fn();
    grants.onAdded(a);
    grants.onRemoved(r);
    s.added[0]?.({ origins: ORIGINS });
    s.added[0]?.({});
    s.removed[0]?.({ origins: ORIGINS });
    expect(a).toHaveBeenNthCalledWith(1, ORIGINS);
    expect(a).toHaveBeenNthCalledWith(2, []);
    expect(r).toHaveBeenCalledWith(ORIGINS);
  });
});
