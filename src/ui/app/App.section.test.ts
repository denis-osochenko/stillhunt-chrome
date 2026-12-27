// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

const ASKED = "#settings/my-details";
const scrolled = vi.fn();

beforeEach(() => {
  scrolled.mockReset();
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(
    function (this: HTMLElement) {
      scrolled(this.id);
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  location.hash = "";
});

function open(hash: string, props = {}) {
  location.hash = hash;
  const snap = settingsSnap();
  render(App, {
    props: {
      services: fakeServices({
        rpc: vi.fn(async () => snap) as never,
        snapshots: { read: async () => snap, subscribe: () => () => {} },
      }),
      forceOnboarding: false,
      ...props,
    },
  });
}

async function goTo(hash: string) {
  location.hash = hash;
  await fireEvent(window, new Event("hashchange"));
}

const atDetails = () =>
  until(() => {
    expect(document.activeElement?.id).toBe("section-my-details");
    expect(location.hash).toBe("#settings");
  });

describe("an address that asks for My details", () => {
  it("opens Settings with the heading scrolled to and focused", async () => {
    open(ASKED);
    await atDetails();
    expect(scrolled).toHaveBeenCalledExactlyOnceWith("section-my-details");
  });

  it("works in a page that is open, each time it is asked", async () => {
    open("#settings");
    await screen.findByRole("heading", { name: "My details" });
    expect(scrolled).not.toHaveBeenCalled();
    await goTo(ASKED);
    await atDetails();
    must(screen.getAllByRole("button")[0]).focus();
    await goTo(ASKED);
    await atDetails();
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it("leaves a set-up that is open over a tracker that works", async () => {
    const onOnboardingFinished = vi.fn();
    open("#settings", { forceOnboarding: true, onOnboardingFinished });
    await screen.findByRole("heading", { name: /^Set up/ });
    await goTo(ASKED);
    await atDetails();
    expect(onOnboardingFinished).toHaveBeenCalledOnce();
  });

  it("the plain Settings address stays at the top", async () => {
    open("#settings");
    await screen.findByRole("heading", { name: "My details" });
    expect(document.activeElement).toBe(document.body);
    expect(scrolled).not.toHaveBeenCalled();
  });
});
