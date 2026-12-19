// @vitest-environment happy-dom
import { render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { ABOUT, fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import App from "./App.svelte";

describe("layout banner", () => {
  const NOW = Date.UTC(2026, 11, 16, 12);
  const DAY = 86_400_000;
  const health = (state: string, at: number) => ({
    read: async () => [{ siteId: "linkedin", state, at }] as never,
    subscribe: () => () => {},
  });
  async function show(h: ReturnType<typeof health>) {
    const services = fakeServices({
      rpc: vi.fn(async () => settingsSnap()) as never,
      snapshots: {
        read: async () => settingsSnap(),
        subscribe: () => () => {},
      },
      health: h,
    });
    render(App, {
      services,
      forceOnboarding: false,
      now: () => NOW,
    } as never);
    await screen.findByRole("heading", { name: "Tracker" });
  }
  const banner = () => screen.queryByText(/changed its page layout on/);

  it("a recent layout-changed report shows the banner with a date and the issues link", async () => {
    await show(health("layout-changed", NOW - 2 * DAY));
    const text = await screen.findByText(/changed its page layout on/);
    const date = new Date(NOW - 2 * DAY).toLocaleDateString(undefined, {
      dateStyle: "medium",
    });
    expect(text.textContent?.replace(/\s+/g, " ")).toContain(
      `LinkedIn changed its page layout on ${date}. Dimming may not work until ${PRODUCT_NAME} is updated.`,
    );
    expect(text.querySelector("a")?.getAttribute("href")).toBe(ABOUT.issuesUrl);
  });

  it("an old layout-changed report shows no banner", async () => {
    await show(health("layout-changed", NOW - 8 * DAY));
    expect(banner()).toBeNull();
  });

  it("an ok report shows no banner", async () => {
    await show(health("ok", NOW - DAY));
    expect(banner()).toBeNull();
  });

  it("a pushed report shows the banner", async () => {
    let push: (h: unknown) => void = () => {};
    await show({
      read: async () => [],
      subscribe: (cb: (h: never) => void) => {
        push = cb as never;
        return () => {};
      },
    } as never);
    expect(banner()).toBeNull();
    push([{ siteId: "linkedin", state: "layout-changed", at: NOW }]);
    expect(await screen.findByText(/changed its page layout on/)).toBeTruthy();
  });

  it("one notice per site with a recent layout-changed report, titled by name", async () => {
    await show({
      read: async () =>
        [
          { siteId: "linkedin", state: "layout-changed", at: NOW - DAY },
          { siteId: "linkedin2", state: "layout-changed", at: NOW - DAY },
          { siteId: "gone", state: "ok", at: NOW },
        ] as never,
      subscribe: () => () => {},
    } as never);
    expect(
      await screen.findAllByText(/changed its page layout on/),
    ).toHaveLength(2);
    expect(screen.getByText("LinkedIn page layout changed")).toBeTruthy();
    expect(screen.getByText("linkedin2 page layout changed")).toBeTruthy();
  });
});
