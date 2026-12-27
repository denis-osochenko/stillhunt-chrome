// @vitest-environment happy-dom
/** `#settings/my-details` (my-details HLD §4.11). */
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  emptySnapshot,
  type TrackerSnapshot,
} from "@/service/contract/snapshot";
import { NOT_CONFIGURED } from "@/service/contract/outcomes";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

const LINK = "#settings/my-details";
let push: (s: TrackerSnapshot) => void = () => {};
const scrolled = vi.fn();

function page(first: TrackerSnapshot, forceOnboarding = false) {
  const onOnboardingFinished = vi.fn();
  const services = fakeServices({
    rpc: vi.fn(async () => first) as never,
    snapshots: {
      read: async () => first,
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
  });
  render(App, { services, forceOnboarding, onOnboardingFinished } as never);
  return { onOnboardingFinished };
}
const goTo = async (hash: string) => {
  location.hash = hash;
  await fireEvent(window, new HashChangeEvent("hashchange"));
  await tick();
};
const heading = () => screen.findByRole("heading", { name: "My details" });

beforeEach(() => {
  scrolled.mockReset();
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
    this: Element,
  ) {
    scrolled(this.id);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  location.hash = "";
});

describe("the address of My details", () => {
  it("opens Settings with the focus on the heading, then becomes the plain address", async () => {
    location.hash = LINK;
    page(settingsSnap());
    await until(async () =>
      expect(document.activeElement).toBe(await heading()),
    );
    expect(scrolled).toHaveBeenCalledWith("section-my-details");
    expect(location.hash).toBe("#settings");
  });

  it("works again and again on an open page, from Settings and from the board", async () => {
    location.hash = "#settings";
    page(settingsSnap());
    await heading();
    expect(scrolled).not.toHaveBeenCalled();
    for (const from of ["#settings", "#board"]) {
      await goTo(from);
      (document.activeElement as HTMLElement | null)?.blur();
      await goTo(LINK);
      await until(async () =>
        expect(document.activeElement).toBe(await heading()),
      );
      expect(location.hash).toBe("#settings");
    }
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it("a later snapshot does not scroll or take the focus again", async () => {
    location.hash = LINK;
    page(settingsSnap());
    await until(() => expect(scrolled).toHaveBeenCalledTimes(1));
    push(settingsSnap({ loadedAt: 9 }));
    await tick();
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("leaves a finished set-up for Settings", async () => {
    location.hash = "#settings";
    const { onOnboardingFinished } = page(settingsSnap(), true);
    await screen.findByRole("heading", { level: 1, name: /Set up/ });
    await goTo(LINK);
    expect(document.activeElement).toBe(await heading());
    expect(onOnboardingFinished).toHaveBeenCalledTimes(1);
  });

  it("without a tracker, set-up stays", async () => {
    location.hash = LINK;
    page(emptySnapshot(NOT_CONFIGURED, { pendingWrites: 0, droppedWrites: 0 }));
    await screen.findByRole("heading", { level: 1, name: /Set up/ });
    expect(screen.queryByRole("heading", { name: "My details" })).toBeNull();
  });
});
