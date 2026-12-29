// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import App from "./App.svelte";

beforeEach(() => {
  history.replaceState(null, "", "#");
});
afterEach(() => {
  cleanup();
  history.replaceState(null, "", "#");
});

const snap = () => settingsSnap({ details: null });
const NONE = settingsSnap({ backend: null, source: null });

function page(
  opts: {
    stored?: TrackerSnapshot | null;
    load?: () => Promise<TrackerSnapshot>;
    forceOnboarding?: boolean;
  } = {},
) {
  const { stored = snap(), load, forceOnboarding = false } = opts;
  let push: (s: TrackerSnapshot) => void = () => {};
  const services = fakeServices({
    rpc: vi.fn(load ?? (async () => stored)) as never,
    snapshots: {
      read: async () => stored,
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
  });
  const onOnboardingFinished = vi.fn();
  render(App, { services, forceOnboarding, onOnboardingFinished } as never);
  return { push: (s: TrackerSnapshot) => push(s), onOnboardingFinished };
}
const open = (hash: string) => {
  history.replaceState(null, "", hash);
  window.dispatchEvent(new Event("hashchange"));
};
const heading = () => screen.findByRole("heading", { name: "My details" });
const setUp = () =>
  screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
const focused = async () => {
  const h = await heading();
  await waitFor(() => expect(document.activeElement).toBe(h));
  return h;
};

describe("the address #my-details", () => {
  it("shows Settings with the focus on the heading, and becomes #settings", async () => {
    history.replaceState(null, "", "#my-details");
    page();
    await focused();
    expect(location.hash).toBe("#settings");
  });

  it("works from the board, and again when it is already open", async () => {
    history.replaceState(null, "", "#board");
    page();
    await screen.findByRole("main", { name: "Board" });
    open("#my-details");
    const h = await focused();
    h.blur();
    open("#my-details");
    await focused();
  });

  it("waits for a first load that is slow or fails", async () => {
    history.replaceState(null, "", "#my-details");
    let fail = true;
    page({
      stored: null,
      load: async () => {
        if (fail) throw { code: "Offline", message: "x" };
        return snap();
      },
    });
    const again = await screen.findByRole("button", { name: "Try again" });
    fail = false;
    await fireEvent.click(again);
    await focused();
  });

  it("leaves a set-up screen that is still open once a tracker is connected", async () => {
    const { push, onOnboardingFinished } = page({
      stored: NONE,
      load: async () => NONE,
    });
    await setUp();
    push({ ...snap(), loadedAt: 5 });
    await setUp();
    open("#my-details");
    await focused();
    expect(onOnboardingFinished).toHaveBeenCalledTimes(1);
  });

  it("leaves a set-up the installer asked for when a tracker is connected", async () => {
    history.replaceState(null, "", "#my-details");
    page({ forceOnboarding: true });
    await focused();
    expect(screen.queryByText(`Set up ${PRODUCT_NAME}`)).toBeNull();
  });

  it("without a tracker it is set-up, and connecting one does not cut the set-up short", async () => {
    history.replaceState(null, "", "#my-details");
    const { push } = page({ stored: NONE, load: async () => NONE });
    await setUp();
    push({ ...snap(), loadedAt: 5 });
    await setUp();
    expect(screen.queryByRole("heading", { name: "My details" })).toBeNull();
  });

  it("opening Settings from the board stays at the top", async () => {
    history.replaceState(null, "", "#board");
    page();
    await fireEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    window.dispatchEvent(new Event("hashchange"));
    const h = await heading();
    expect(document.activeElement).not.toBe(h);
  });
});
