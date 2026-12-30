// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { emptySnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

const SECTION = "#settings/my-details";
const scrolled = vi.fn();
let push: (s: TrackerSnapshot) => void = () => {};

const none = () =>
  emptySnapshot(
    { code: "NotConfigured", message: "x" },
    { pendingWrites: 0, droppedWrites: 0 },
  );

/** The page at `address`; `stored` is the snapshot it starts from. */
function open(
  address: string,
  opts: { stored?: TrackerSnapshot; forceOnboarding?: boolean } = {},
) {
  const { stored = settingsSnap(), forceOnboarding = false } = opts;
  history.replaceState(null, "", address);
  const onOnboardingFinished = vi.fn();
  render(App, {
    services: fakeServices({
      rpc: vi.fn(async () => stored) as never,
      snapshots: {
        read: async () => stored,
        subscribe: (cb) => {
          push = cb;
          return () => {};
        },
      },
    }),
    forceOnboarding,
    onOnboardingFinished,
  } as never);
  return { onOnboardingFinished };
}
/** What `tabs.update` does to the open page. */
function goToSection() {
  location.hash = SECTION;
  window.dispatchEvent(new Event("hashchange"));
}
const heading = () => document.getElementById("section-my-details");
async function expectShown() {
  await until(() => expect(document.activeElement).toBe(heading()));
  expect(heading()).not.toBeNull();
  expect(scrolled.mock.contexts).toEqual([heading()]);
  expect(scrolled).toHaveBeenCalledWith({ block: "start" });
  expect(location.hash).toBe("#settings");
  expect(document.title).toBe(`${PRODUCT_NAME} settings`);
}

beforeEach(() => {
  scrolled.mockClear();
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(scrolled);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});

describe("Settings opened at a section", () => {
  it("scrolls to the heading, focuses it and puts the address back", async () => {
    const entries = history.length;
    open(SECTION);
    await expectShown();
    expect(history.length).toBe(entries);
  });

  it("asks again work while Settings is open", async () => {
    open("#settings");
    await screen.findByRole("heading", { name: "Tracker" });
    expect(scrolled).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++) {
      scrolled.mockClear();
      (document.activeElement as HTMLElement | null)?.blur();
      goToSection();
      await expectShown();
    }
  });

  it("leaves the board", async () => {
    open("#board");
    await screen.findByRole("main", { name: "Board" });
    goToSection();
    await expectShown();
  });

  it("an unknown section opens Settings at the top and is left in peace", async () => {
    open("#settings/unknown");
    await screen.findByRole("heading", { name: "Tracker" });
    expect(scrolled).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(heading());
  });

  it("ends the last step of set-up, and forgets the flag in the address", async () => {
    const { onOnboardingFinished } = open("?onboarding=1#settings", {
      forceOnboarding: true,
    });
    await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
    goToSection();
    await expectShown();
    expect(onOnboardingFinished).toHaveBeenCalledOnce();
    push(settingsSnap({ loadedAt: 5 }));
    expect(screen.getByRole("heading", { name: "Tracker" })).toBeTruthy();
  });

  it("wins over ?onboarding=1 of a page that starts at the section", async () => {
    open(`?onboarding=1${SECTION}`, { forceOnboarding: true });
    await expectShown();
  });

  it("ends an unfinished Switch", async () => {
    open("#settings");
    await fireEvent.click(
      await screen.findByRole("button", { name: /^Switch/ }),
    );
    await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
    goToSection();
    await expectShown();
  });

  it("without a tracker set-up wins, and the section is forgotten", async () => {
    const { onOnboardingFinished } = open(SECTION, { stored: none() });
    await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
    push(settingsSnap({ loadedAt: 5 }));
    await Promise.resolve();
    expect(
      screen.getByRole("heading", { name: `Set up ${PRODUCT_NAME}` }),
    ).toBeTruthy();
    expect(scrolled).not.toHaveBeenCalled();
    expect(onOnboardingFinished).not.toHaveBeenCalled();
  });
});
