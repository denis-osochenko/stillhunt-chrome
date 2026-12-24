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
        await screen.findByRole("heading", {
          name: "Where should your tracker live?",
        }),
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

  it("Switch re-enters onboarding at the storage choice; Cancel returns to the sections", async () => {
    const { props } = optionsProps(settingsSnap());
    render(App, props as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /Switch/ }),
    );
    expect(
      screen.getByRole("heading", { name: "Where should your tracker live?" }),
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
    await clickButton(/Google Sheets/);
    await clickButton(/Sign in with Google/);
    await clickButton(/Open an existing tracker/);
    await screen.findByRole("button", { name: /Discard and continue/ });
    await clickButton(/Discard and continue/);
    await clickButton("Continue");
    await screen.findByText("All set");
    await clickButton(/Open board/);
    expect(await screen.findByRole("main", { name: "Board" })).toBeTruthy();
  });

  it("the header links the sheet for Google but not for the Excel file", async () => {
    const sheets = optionsProps(settingsSnap());
    render(App, sheets.props as never);
    expect(
      await screen.findByRole("link", { name: "Open sheet" }),
    ).toBeTruthy();
    cleanup();
    const excel = optionsProps(
      settingsSnap({
        backend: "excel-file",
        source: { name: "Job tracker 2026-12.xlsx", id: "file-1" },
      }),
    );
    render(App, excel.props as never);
    await screen.findByRole("heading", { name: "Tracker" });
    expect(screen.queryByRole("link", { name: "Open sheet" })).toBeNull();
  });

  it("Switch with an Excel tracker starts at the storage choice with the §6 note", async () => {
    const { props } = optionsProps(
      settingsSnap({
        backend: "excel-file",
        source: { name: "Job tracker 2026-12.xlsx", id: "file-1" },
      }),
    );
    render(App, props as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /^Switch tracker$/ }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Where should your tracker live?",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker.",
      ),
    ).toBeTruthy();
  });

  it("Set up again after a file problem shows the storage choice without the §6 note; Cancel returns", async () => {
    const { props } = optionsProps(
      settingsSnap({
        backend: "excel-file",
        source: { name: "Job tracker 2026-12.xlsx", id: "file-1" },
        error: {
          code: "NotFound",
          message: "no such file",
          reason: "it was moved, renamed or deleted",
        },
      }),
    );
    render(App, props as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /^Set up again$/ }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Where should your tracker live?",
      }),
    ).toBeTruthy();
    expect(
      screen.queryByText(/Your current tracker stays where it is/),
    ).toBeNull();
    await clickButton(/Cancel/);
    expect(
      await screen.findByRole("heading", { name: "Tracker" }),
    ).toBeTruthy();
  });
});
