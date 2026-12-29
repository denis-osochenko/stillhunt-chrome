// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

beforeEach(() => {
  location.hash = "";
});
afterEach(() => {
  cleanup();
  location.hash = "";
});

/** What Edit in the popup does to a page that is already open. */
function edit() {
  location.hash = "#settings/my-details";
  window.dispatchEvent(new Event("hashchange"));
}

const heading = () => screen.queryByRole("heading", { name: "My details" });
const shown = () =>
  until(() => {
    expect(heading()).toBeTruthy();
    expect(document.activeElement).toBe(heading());
    expect(location.hash).toBe("#settings");
  });

function mount() {
  const services = fakeServices({
    rpc: vi.fn(async () => settingsSnap()) as never,
    snapshots: { read: async () => settingsSnap(), subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding: false } as never);
}

/** A page on the last step of set-up. */
async function doneStep() {
  let push: (s: TrackerSnapshot) => void = () => {};
  const services = fakeServices({
    rpc: vi.fn(async (method: string) => {
      if (method === "tracker.create") {
        push(settingsSnap());
        return { snapshot: settingsSnap(), folderMoveFailed: false };
      }
      if (method === "tracker.load")
        throw Object.assign(new Error("x"), { code: "NotConfigured" });
      return { status: "done", result: null };
    }) as never,
    snapshots: {
      read: async () => null,
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
  });
  services.auth.getToken = vi.fn(async (interactive: boolean) => {
    if (!interactive) throw new Error("signed out");
    return "tok";
  });
  const onOnboardingFinished = vi.fn();
  render(App, {
    services,
    forceOnboarding: false,
    onOnboardingFinished,
  } as never);
  for (const step of [
    /Sign in/,
    /Create a new tracker/,
    /Create tracker/,
    "Continue",
  ])
    await fireEvent.click(await screen.findByRole("button", { name: step }));
  await screen.findByRole("button", { name: "Open board" });
  return onOnboardingFinished;
}

describe("Settings at My details", () => {
  it("opens there, and again after the user went elsewhere", async () => {
    location.hash = "#settings/my-details";
    mount();
    await shown();
    screen.getAllByRole("textbox")[0]?.focus();
    expect(document.activeElement).not.toBe(heading());
    edit();
    await shown();
  });

  it("does not focus the section of a page opened at #settings", async () => {
    location.hash = "#settings";
    mount();
    await until(() => expect(heading()).toBeTruthy());
    expect(document.activeElement).not.toBe(heading());
  });

  it("comes from the board", async () => {
    location.hash = "#board";
    mount();
    await screen.findByRole("main", { name: "Board" });
    edit();
    await shown();
  });

  it("leaves a set-up that is open while a tracker is connected", async () => {
    // The tab the install opened; the tracker was connected in another one.
    const onOnboardingFinished = vi.fn();
    const services = fakeServices({
      rpc: vi.fn(async () => settingsSnap()) as never,
      snapshots: {
        read: async () => settingsSnap(),
        subscribe: () => () => {},
      },
    });
    render(App, {
      services,
      forceOnboarding: true,
      onOnboardingFinished,
    } as never);
    await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
    edit();
    await shown();
    expect(onOnboardingFinished).toHaveBeenCalledTimes(1);
  });

  it("leaves a finished set-up", async () => {
    const onOnboardingFinished = await doneStep();
    edit();
    await shown();
    expect(onOnboardingFinished).toHaveBeenCalledTimes(1);
  });
});
