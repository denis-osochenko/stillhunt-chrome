// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { ABOUT, fakeSiteServices } from "@@/test/helpers/services";
import {
  clickButton,
  doneOutcome,
  settingsSnap,
} from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

// The page view comes from the hash; each test starts on Settings.
beforeEach(() => {
  location.hash = "";
});

const done = doneOutcome();

function optionsProps(first: TrackerSnapshot | null, over = {}) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const rpc = vi.fn(async (m: string): Promise<unknown> =>
    m === "tracker.load" ? (first ?? notConfigured) : done,
  );
  // Signed out until the interactive call succeeds.
  let signedIn = false;
  const services = {
    rpc,
    auth: {
      getToken: vi.fn(async (interactive: boolean) => {
        if (interactive) signedIn = true;
        else if (!signedIn) throw new TrackerError("AuthExpired", "signed out");
        return "tok";
      }),
      signOut: vi.fn(),
    },
    pick: { spreadsheet: vi.fn(), folder: vi.fn() },
    health: { read: async () => [], subscribe: () => () => {} },
    about: ABOUT,
    sites: fakeSiteServices(),
    snapshots: {
      read: vi.fn(async () => first),
      subscribe: vi.fn((cb: (s: TrackerSnapshot) => void) => {
        push = cb;
        return () => {};
      }),
    },
  };
  const props = { services, forceOnboarding: false, ...over };
  return { props, rpc, push: (s: TrackerSnapshot) => push(s) };
}

const notConfigured = settingsSnap({
  backend: null,
  source: null,
  schema: null,
  error: { code: "NotConfigured", message: "No tracker is connected yet." },
});

describe("Options page", () => {
  it("shows onboarding when no snapshot exists, when NotConfigured, or with ?onboarding=1", async () => {
    for (const [first, force] of [
      [null, false],
      [notConfigured, false],
      [settingsSnap(), true],
    ] as const) {
      const { props } = optionsProps(first, { forceOnboarding: force });
      render(App, props as never);
      expect(
        await screen.findByRole("button", { name: /Sign in with Google/ }),
      ).toBeTruthy();
      cleanup();
    }
  });

  it("shows the sections for a configured tracker, uses the product name, and the notes", async () => {
    const { props } = optionsProps(settingsSnap());
    render(App, props as never);
    expect(
      await screen.findByRole("heading", { name: "Tracker" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Status history" }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Statuses" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Refresh/ })).toBeTruthy();
    const bar = await screen.findByRole("banner");
    expect(bar.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(bar.textContent).toContain(PRODUCT_NAME);
    expect(bar.textContent).toContain("Settings");
    expect(
      screen
        .getAllByText("HR screening")
        .find((e) => e.closest("ul"))
        ?.closest("ul")?.className,
    ).toContain("chips");
    expect(
      screen.getByRole("button", { name: "Add label" }).classList,
    ).not.toContain("primary");
    expect(screen.queryByRole("region", { name: /Good to know/ })).toBeNull();
  });

  it("re-renders when a new snapshot arrives", async () => {
    const { props, push } = optionsProps(
      settingsSnap({ source: { name: "A", id: "1" } }),
    );
    render(App, props as never);
    await screen.findByText("A");
    push(settingsSnap({ source: { name: "B", id: "2" } }));
    expect(await screen.findByText("B")).toBeTruthy();
  });

  it("Switch re-enters onboarding at sign-in; Cancel returns to the sections", async () => {
    const { props } = optionsProps(settingsSnap());
    render(App, props as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /Switch/ }),
    );
    expect(
      screen.getByRole("button", { name: /Sign in with Google/ }),
    ).toBeTruthy();
    await clickButton(/Cancel/);
    expect(
      await screen.findByRole("heading", { name: "Tracker" }),
    ).toBeTruthy();
  });

  it("switching with pending writes opens the board after Open board", async () => {
    const { props, rpc } = optionsProps(settingsSnap({ pendingWrites: 4 }));
    props.services.pick.spreadsheet.mockResolvedValue({
      fileId: "f1",
      name: "Other",
    });
    rpc.mockImplementation(async (m: string, params?: unknown) => {
      if (m === "tracker.load") return settingsSnap({ pendingWrites: 4 });
      if (m === "tracker.inspect")
        return {
          tab: "Tracker",
          isTracker: true,
          missingColumns: [],
          missingTabs: [],
          dataRows: 0,
          canEdit: true,
        };
      if (m === "tracker.open") {
        if (!(params as { discardPending?: boolean }).discardPending)
          throw new TrackerError("PendingWrites", "pending");
        return settingsSnap({ source: { name: "Other", id: "sheet2" } });
      }
      return done;
    });
    render(App, props as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /Switch/ }),
    );
    await clickButton(/Sign in/);
    await clickButton(/Open an existing tracker/);
    await screen.findByRole("button", { name: /Discard and continue/ });
    await clickButton(/Discard and continue/);
    await clickButton("Continue");
    await screen.findByText("All set");
    await clickButton(/Open board/);
    expect(await screen.findByRole("main", { name: "Board" })).toBeTruthy();
  });
});

describe("Settings, My details", () => {
  const heading = () => screen.findByRole("heading", { name: "My details" });
  const goToHash = (hash: string) => {
    location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };

  it("mounts My details between Appearance and Statuses", async () => {
    const { props } = optionsProps(settingsSnap());
    render(App, props as never);
    await heading();
    const titles = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent?.trim());
    const at = titles.indexOf("My details");
    expect(titles.slice(at - 1, at + 2)).toEqual([
      "Appearance",
      "My details",
      "Statuses",
    ]);
  });

  for (const [title, from] of [
    [
      "a hash change to #settings/my-details focuses the My details heading and leaves location.hash at #settings",
      "#settings",
    ],
    ["does the same when the page was on #board", "#board"],
  ] as const)
    it(title, async () => {
      location.hash = from;
      const { props } = optionsProps(settingsSnap());
      render(App, props as never);
      await screen.findByRole("banner");
      goToHash("#settings/my-details");
      const h = await heading();
      await until(() => expect(document.activeElement).toBe(h));
      expect(location.hash).toBe("#settings");
    });

  it("ignores the section while set-up shows", async () => {
    location.hash = "#settings/my-details";
    const { props } = optionsProps(notConfigured);
    render(App, props as never);
    await screen.findByRole("button", { name: /Sign in with Google/ });
    expect(screen.queryByRole("heading", { name: "My details" })).toBeNull();
    expect(location.hash).toBe("#settings/my-details");
  });
});
