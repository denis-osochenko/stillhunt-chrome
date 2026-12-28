// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSection } from "@/platform/app-page";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Settings from "./Settings.svelte";

const scrolled = vi.fn();
const realScroll = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "scrollIntoView",
);

beforeEach(() => {
  scrolled.mockReset();
  Element.prototype.scrollIntoView = function (this: Element, arg?: unknown) {
    scrolled(this.id, arg);
  };
});
afterEach(() => {
  cleanup();
  if (realScroll)
    Object.defineProperty(Element.prototype, "scrollIntoView", realScroll);
  else
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

function mount(asked: (AppSection | null)[]) {
  let tell: () => void = () => {};
  const stop = vi.fn();
  const take = vi.fn(async () => asked.shift() ?? null);
  const view = renderSection(
    Settings as never,
    {
      snapshot: settingsSnap(),
      layoutChanged: [],
      onSwitch: () => {},
      onDisconnected: () => {},
    },
    {
      sections: {
        take,
        subscribe: (cb) => {
          tell = cb;
          return stop;
        },
      },
    },
  );
  return { take, stop, view, tell: () => tell() };
}

const heading = () => screen.getByRole("heading", { name: "My details" });

describe("Settings", () => {
  it("puts My details right after Appearance and before Statuses", () => {
    mount([]);
    const names = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(names.slice(1, 4)).toEqual(["Appearance", "My details", "Statuses"]);
  });
  it("opens at the top when no section was asked for", async () => {
    const { take } = mount([]);
    await until(() => expect(take).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(scrolled).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(heading());
  });
  it("opens scrolled to the section that was asked for, with focus on its heading", async () => {
    mount(["details"]);
    await until(() => expect(document.activeElement).toBe(heading()));
    expect(scrolled).toHaveBeenCalledExactlyOnceWith("section-my-details", {
      block: "start",
      behavior: "instant",
    });
  });
  it("goes to the section when it is asked for while the page is open", async () => {
    const { take, tell } = mount([null, "details"]);
    await until(() => expect(take).toHaveBeenCalledTimes(1));
    expect(scrolled).not.toHaveBeenCalled();
    tell();
    await until(() => expect(document.activeElement).toBe(heading()));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });
  it("stays where it is when the request cannot be read", async () => {
    const { take } = mount([]);
    take.mockRejectedValueOnce(new Error("storage"));
    await until(() => expect(take).toHaveBeenCalled());
    expect(scrolled).not.toHaveBeenCalled();
  });
  it("stops listening when the view goes away", () => {
    const { stop, view } = mount([]);
    view.unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
