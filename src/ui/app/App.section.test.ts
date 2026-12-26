// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

const scroll = vi.fn();
const realScroll = Element.prototype.scrollIntoView;

beforeEach(() => {
  location.hash = "#settings/my-details";
  Element.prototype.scrollIntoView = scroll;
});
afterEach(() => {
  cleanup();
  scroll.mockReset();
  Element.prototype.scrollIntoView = realScroll;
  location.hash = "";
});

function show(first = settingsSnap({ details: [] }), forceOnboarding = false) {
  const onOnboardingFinished = vi.fn();
  const services = fakeServices({
    rpc: vi.fn(async () => first) as never,
    snapshots: {
      read: vi.fn(async () => first),
      subscribe: vi.fn(() => () => {}),
    },
  });
  render(App, { props: { services, forceOnboarding, onOnboardingFinished } });
  return { onOnboardingFinished };
}

const heading = () => screen.findByRole("heading", { name: "My details" });

async function served() {
  const h = await heading();
  await until(() => expect(location.hash).toBe("#settings"));
  expect(document.activeElement).toBe(h);
  expect(scroll.mock.contexts.at(-1)).toBe(h);
  expect(scroll).toHaveBeenLastCalledWith({ block: "start" });
}

describe("App: opening Settings at My details", () => {
  it("focuses the heading, scrolls to it and leaves #settings", async () => {
    show();
    await served();
  });

  it("does so again on a page that is already open", async () => {
    show();
    await served();
    (document.activeElement as HTMLElement).blur();
    location.hash = "#settings/my-details";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await served();
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("leaves a set-up page once a tracker is connected", async () => {
    location.hash = "";
    const { onOnboardingFinished } = show(undefined, true);
    await screen.findByRole("button", { name: /Use another account/ });
    location.hash = "#settings/my-details";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await served();
    expect(onOnboardingFinished).toHaveBeenCalledTimes(1);
  });

  it("does so when the request comes before the first copy", async () => {
    const { onOnboardingFinished } = show(undefined, true);
    await served();
    expect(onOnboardingFinished).toHaveBeenCalledTimes(1);
  });

  it("keeps the request while no tracker is connected", async () => {
    show(settingsSnap({ backend: null, source: null, schema: null }));
    await screen.findByRole("button", { name: /Use another account/ });
    expect(location.hash).toBe("#settings/my-details");
    expect(scroll).not.toHaveBeenCalled();
  });
});
