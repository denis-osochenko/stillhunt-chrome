// @vitest-environment happy-dom
/** Opening the page at a section of Settings (my-details HLD §7.3). */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import App from "./App.svelte";

beforeEach(() => {
  location.hash = "";
});
afterEach(() => {
  cleanup();
  history.replaceState(null, "", location.pathname);
  vi.restoreAllMocks();
});

const notConfigured = settingsSnap({
  backend: null,
  source: null,
  schema: null,
  error: { code: "NotConfigured", message: "No tracker is connected yet." },
});

function mount(first: TrackerSnapshot, forceOnboarding = false) {
  const services = fakeServices({
    rpc: vi.fn(async () => first) as never,
    snapshots: { read: async () => first, subscribe: () => () => {} },
  });
  const onOnboardingFinished = vi.fn();
  render(App, { services, forceOnboarding, onOnboardingFinished } as never);
  return { onOnboardingFinished };
}

/** The address changes under the open page, as `openAppPage` makes it. */
async function visit(hash: string) {
  location.hash = hash;
  window.dispatchEvent(new Event("hashchange"));
  await tick();
}

const setUp = () => screen.findByText(`Set up ${PRODUCT_NAME}`);
const settings = () => screen.findByRole("heading", { name: "Tracker" });
const atSettings = () => waitFor(() => expect(location.hash).toBe("#settings"));

describe("App: a section address", () => {
  it("is replaced by #settings once Settings shows, the query kept", async () => {
    history.replaceState(null, "", "?x=1#settings/my-details");
    const push = vi.spyOn(history, "pushState");
    mount(settingsSnap());
    await settings();
    await atSettings();
    expect(location.search).toBe("?x=1");
    expect(push).not.toHaveBeenCalled();
  });

  it("puts focus on the section's heading, again on a second visit", async () => {
    location.hash = "#settings/my-details";
    mount(settingsSnap());
    const heading = () => screen.getByRole("heading", { name: "My details" });
    await settings();
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    heading().blur();
    await visit("#settings/my-details");
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    await atSettings();
  });

  it("works a second time, from the board too", async () => {
    location.hash = "#settings/my-details";
    mount(settingsSnap());
    await settings();
    await atSettings();
    await visit("#board");
    await screen.findByRole("main", { name: "Board" });
    await visit("#settings/my-details");
    await settings();
    await atSettings();
  });

  it("leaves set-up when a tracker is connected", async () => {
    const { onOnboardingFinished } = mount(settingsSnap(), true);
    await setUp();
    await visit("#settings/my-details");
    await settings();
    await atSettings();
    expect(onOnboardingFinished).toHaveBeenCalled();
  });

  it("leaves a tracker switch in progress", async () => {
    mount(settingsSnap());
    await fireEvent.click(
      await screen.findByRole("button", { name: /Switch/ }),
    );
    await setUp();
    await visit("#settings/my-details");
    await settings();
  });

  it("stays in set-up without a tracker", async () => {
    location.hash = "#settings/my-details";
    const { onOnboardingFinished } = mount(notConfigured);
    await setUp();
    await tick();
    expect(location.hash).toBe("#settings/my-details");
    expect(onOnboardingFinished).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Tracker" })).toBeNull();
  });
});
