// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { STORAGE_KEYS } from "../../platform/storage";
import AppearanceSection from "./AppearanceSection.svelte";

// No vi.mock of ../color-scheme: with `isolate: false` an earlier file (shell, options, ...)
// has already imported AppearanceSection bound to the real module, so the mock was ignored
// and the stored-choice tests timed out. Use the real module over the fake browser storage.
const KEY = STORAGE_KEYS.theme;
const stored = async () => (await fakeBrowser.storage.sync.get(KEY))[KEY];

const radio = (name: string) => screen.getByRole("radio", { name });
const checked = (name: string) => radio(name).getAttribute("aria-checked");

beforeEach(async () => {
  await fakeBrowser.storage.sync.clear();
  localStorage.removeItem(KEY);
});

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
  localStorage.removeItem(KEY);
});

describe("AppearanceSection", () => {
  it("shows the section, its lead and the Theme control", () => {
    render(AppearanceSection);
    expect(screen.getByRole("heading", { name: "Appearance" })).not.toBeNull();
    expect(screen.getByText("For this browser.")).not.toBeNull();
    expect(screen.getByRole("radiogroup", { name: "Theme" })).not.toBeNull();
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "System",
      "Light",
      "Dark",
    ]);
  });

  it("no stored choice shows System checked", () => {
    render(AppearanceSection);
    expect(checked("System")).toBe("true");
    expect(checked("Light")).toBe("false");
    expect(checked("Dark")).toBe("false");
  });

  it("shows the stored choice", async () => {
    await fakeBrowser.storage.sync.set({ [KEY]: "dark" });
    render(AppearanceSection);
    await waitFor(() => expect(checked("Dark")).toBe("true"));
    expect(checked("System")).toBe("false");
    expect(checked("Light")).toBe("false");
  });

  it("a pick writes the theme; System writes null", async () => {
    await fakeBrowser.storage.sync.set({ [KEY]: "light" });
    render(AppearanceSection);
    await waitFor(() => expect(checked("Light")).toBe("true"));
    fireEvent.click(radio("Dark"));
    await waitFor(async () => expect(await stored()).toBe("dark"));
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    await waitFor(() => expect(checked("Dark")).toBe("true"));
    fireEvent.click(radio("System"));
    await waitFor(async () => expect(await stored()).toBeUndefined());
    await waitFor(() => expect(checked("System")).toBe("true"));
  });
});
