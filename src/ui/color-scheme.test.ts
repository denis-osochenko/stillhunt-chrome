// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { STORAGE_KEYS } from "../platform/storage";
import {
  currentScheme,
  initScheme,
  setScheme,
  storedScheme,
} from "./color-scheme";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const KEY = STORAGE_KEYS.theme; // "sh:theme"

/** Settle every pending microtask/macrotask so initScheme's async storage read completes. */
const flush = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** A controllable window.matchMedia stand-in: flip the OS scheme and fire the "change" event. */
function stubMatchMedia(initialDark: boolean): {
  setDark: (dark: boolean) => void;
} {
  let matches = initialDark;
  const changeListeners: Array<() => void> = [];
  const mql = {
    get matches(): boolean {
      return matches;
    },
    media: DARK_QUERY,
    onchange: null,
    addEventListener(type: string, cb: () => void): void {
      if (type === "change") changeListeners.push(cb);
    },
    removeEventListener(type: string, cb: () => void): void {
      if (type !== "change") return;
      const i = changeListeners.indexOf(cb);
      if (i >= 0) changeListeners.splice(i, 1);
    },
    addListener(cb: () => void): void {
      changeListeners.push(cb);
    },
    removeListener(cb: () => void): void {
      const i = changeListeners.indexOf(cb);
      if (i >= 0) changeListeners.splice(i, 1);
    },
    dispatchEvent(): boolean {
      return true;
    },
  };
  vi.stubGlobal("matchMedia", () => mql as unknown as MediaQueryList);
  return {
    setDark(dark: boolean): void {
      matches = dark;
      for (const cb of [...changeListeners]) cb();
    },
  };
}

const painted = (): string | undefined =>
  document.documentElement.dataset["theme"];

beforeEach(() => {
  fakeBrowser.reset();
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await flush(); // let any pending storage read finish so it cannot leak into the next test
});

describe("initScheme first paint", () => {
  it("follows the OS when there is no choice", () => {
    stubMatchMedia(true);
    initScheme();
    expect(painted()).toBe("dark");
    expect(currentScheme()).toBe("dark");
  });

  it("applies the mirror synchronously, before storage resolves", () => {
    localStorage.setItem(KEY, "light");
    stubMatchMedia(true); // OS is dark, but the mirror says light
    initScheme();
    expect(painted()).toBe("light"); // painted before any storage read can run
  });

  it("always paints light or dark, never nothing", () => {
    stubMatchMedia(false);
    initScheme();
    expect(painted()).toBe("light");
  });
});

describe("storage.sync is the source of truth", () => {
  it("overrides a different mirror and updates the mirror", async () => {
    localStorage.setItem(KEY, "light");
    await fakeBrowser.storage.sync.set({ [KEY]: "dark" });
    stubMatchMedia(false);
    initScheme();
    expect(painted()).toBe("light"); // the mirror paints first
    await flush();
    expect(painted()).toBe("dark"); // storage.sync wins
    expect(localStorage.getItem(KEY)).toBe("dark"); // and the mirror is updated
  });

  it("ignores an invalid stored value", async () => {
    localStorage.setItem(KEY, "light");
    await fakeBrowser.storage.sync.set({ [KEY]: "blue" });
    stubMatchMedia(true);
    initScheme();
    await flush();
    expect(painted()).toBe("light"); // the invalid value changed nothing
    expect(localStorage.getItem(KEY)).toBe("light");
  });

  it("another page's removal switches this page back to the OS", async () => {
    localStorage.setItem(KEY, "dark"); // this page chose dark before
    // storage.sync holds no sh:theme: another page or device removed the choice.
    stubMatchMedia(false); // OS is light
    initScheme();
    expect(painted()).toBe("dark"); // the mirror paints first
    await flush();
    expect(painted()).toBe("light"); // no stored choice: the OS wins
    expect(localStorage.getItem(KEY)).toBeNull(); // the stale mirror is gone
  });

  it("keeps what is applied when reading storage fails", async () => {
    stubMatchMedia(true);
    vi.spyOn(fakeBrowser.storage.sync, "get").mockRejectedValueOnce(
      new Error("boom"),
    );
    initScheme();
    expect(painted()).toBe("dark"); // OS painted synchronously
    await flush();
    expect(painted()).toBe("dark"); // the read error is ignored
  });
});

describe("setScheme", () => {
  it("writes data-theme, the mirror and storage.sync", async () => {
    stubMatchMedia(false);
    await setScheme("dark");
    expect(painted()).toBe("dark");
    expect(localStorage.getItem(KEY)).toBe("dark");
    const stored = await fakeBrowser.storage.sync.get(KEY);
    expect(stored[KEY]).toBe("dark");
  });

  it("null removes the stored theme and follows the OS", async () => {
    stubMatchMedia(false); // OS is light
    await setScheme("dark");
    await setScheme(null);
    expect(painted()).toBe("light"); // System: the OS paints again
    expect(localStorage.getItem(KEY)).toBeNull();
    const stored = await fakeBrowser.storage.sync.get(KEY);
    expect(stored[KEY]).toBeUndefined();
  });
});

describe("storedScheme", () => {
  it("reads the stored choice, or null when there is none", async () => {
    expect(await storedScheme()).toBeNull();
    await setScheme("dark");
    expect(await storedScheme()).toBe("dark");
    await setScheme(null);
    expect(await storedScheme()).toBeNull();
  });
});

describe("following other pages and the OS", () => {
  it("applies a change made on another page", async () => {
    stubMatchMedia(false);
    initScheme(); // subscribes to storage.onChanged
    await fakeBrowser.storage.sync.set({ [KEY]: "dark" });
    await flush();
    expect(painted()).toBe("dark");
    expect(localStorage.getItem(KEY)).toBe("dark");
  });

  it("follows the OS when the stored choice is removed", async () => {
    stubMatchMedia(false); // OS is light
    initScheme();
    await fakeBrowser.storage.sync.set({ [KEY]: "dark" });
    await flush();
    expect(painted()).toBe("dark");
    await fakeBrowser.storage.sync.remove(KEY);
    await flush();
    expect(painted()).toBe("light"); // removal means follow the OS
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("follows OS changes only while no choice is set", async () => {
    const mm = stubMatchMedia(false);
    initScheme();
    expect(painted()).toBe("light");
    mm.setDark(true);
    expect(painted()).toBe("dark"); // no choice yet: the OS wins
    await setScheme("light");
    mm.setDark(false);
    mm.setDark(true);
    expect(painted()).toBe("light"); // a choice now outranks the OS
  });
});

describe("currentScheme", () => {
  it("reads data-theme, else the OS", () => {
    stubMatchMedia(true);
    expect(currentScheme()).toBe("dark"); // no data-theme: the OS
    document.documentElement.dataset["theme"] = "light";
    expect(currentScheme()).toBe("light"); // data-theme wins over the OS
  });
});
