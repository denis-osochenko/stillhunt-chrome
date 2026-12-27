// @vitest-environment happy-dom
/** The Settings view's own part: where My details sits and how an address brings it into view (my-details HLD §7.3). */
import { cleanup, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { must } from "@@/test/helpers/must";
import Settings from "./Settings.svelte";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(over: Record<string, unknown> = {}) {
  const onSectionShown = vi.fn();
  const view = renderSection(Settings, {
    snapshot: settingsSnap(),
    layoutChanged: [],
    onSwitch: vi.fn(),
    onDisconnected: vi.fn(),
    onSectionShown,
    ...over,
  });
  return { view, onSectionShown };
}

const heading = () => screen.getByRole("heading", { name: "My details" });

describe("Settings: My details", () => {
  it("has the section between Appearance and Statuses", () => {
    mount();
    const all = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    const at = all.indexOf("My details");
    expect(all[at - 1]).toBe("Appearance");
    expect(all[at + 1]).toBe("Statuses");
  });

  it("scrolls to the section the address names, focuses its heading and reports", async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    const { onSectionShown } = mount({ section: "my-details" });
    await tick();
    expect(document.activeElement).toBe(heading());
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(heading());
    expect(must(scroll.mock.calls[0])[0]).toEqual({ block: "start" });
    expect(onSectionShown).toHaveBeenCalledTimes(1);
  });

  it("moves nothing without a section", async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    const { onSectionShown } = mount();
    await tick();
    expect(scroll).not.toHaveBeenCalled();
    expect(onSectionShown).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });
});
