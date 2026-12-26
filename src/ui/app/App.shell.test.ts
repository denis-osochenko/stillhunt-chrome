// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import App from "./App.svelte";

afterEach(cleanup);

function page(first: TrackerSnapshot | null, forceOnboarding = false) {
  const services = fakeServices({
    rpc: vi.fn(async () => first) as never,
    snapshots: { read: async () => first, subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding } as never);
}

describe("Options shell", () => {
  it("shows the settings title and an Open sheet link in the bar", async () => {
    page(settingsSnap());
    const link = (await screen.findByRole("link", {
      name: "Open sheet",
    })) as HTMLAnchorElement;
    const bar = screen.getByRole("banner");
    expect(
      within(bar).getByRole("heading", { level: 1, name: PRODUCT_NAME }),
    ).toBeTruthy();
    expect(bar.textContent).toContain("Settings");
    expect(bar.contains(link)).toBe(true);
    expect(link.getAttribute("href")).toBe(
      "https://docs.google.com/spreadsheets/d/sheet1/edit",
    );
  });

  it("shows exactly the sections Tracker, Appearance, My details, Statuses, Status history, Adding jobs, Job sites, Board, Account, in order", async () => {
    page(settingsSnap());
    await screen.findByRole("heading", { name: "Tracker" });
    const names = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(names).toEqual([
      "Tracker",
      "Appearance",
      "My details",
      "Statuses",
      "Status history",
      "Adding jobs",
      "Job sites",
      "Board",
      "Account",
    ]);
  });

  it("renders the footer as the contentinfo landmark outside main", async () => {
    page(settingsSnap());
    const footer = await screen.findByRole("contentinfo");
    expect(screen.getByRole("main").contains(footer)).toBe(false);
    expect(
      within(footer).getByRole("link", { name: "Privacy policy" }),
    ).toBeTruthy();
  });

  it("Sign out disabled while Reconnect runs", async () => {
    const view = settingsSnap({ readOnly: true });
    let release: (s: TrackerSnapshot) => void = () => {};
    const services = fakeServices({
      rpc: vi.fn((m: string) =>
        m === "tracker.reconnect"
          ? new Promise<TrackerSnapshot>((r) => (release = r))
          : Promise.resolve(view),
      ) as never,
      snapshots: { read: async () => view, subscribe: () => () => {} },
    });
    render(App, { services, forceOnboarding: false } as never);
    const out = (await screen.findByRole("button", {
      name: /^Sign out and disconnect$/,
    })) as HTMLButtonElement;
    expect(out.disabled).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: /^Reconnect$/ }));
    expect(out.disabled).toBe(true);
    release(view);
    await waitFor(() => expect(out.disabled).toBe(false));
  });

  it("titles the bar for setup while onboarding, with no Open sheet link", async () => {
    page(null, true);
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: `Set up ${PRODUCT_NAME}`,
      }),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open sheet" })).toBeNull();
    expect(screen.getByRole("banner").classList.contains("narrow")).toBe(true);
  });
});
