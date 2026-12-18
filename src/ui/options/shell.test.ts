// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "../../config";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { SEED_LABELS } from "../../tracker/labels";
import { findStyleViolations } from "../../../tools/style-rules";
import { fakeServices } from "../../../test/helpers/services";
import App from "../app/App.svelte";

afterEach(cleanup);

const snap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { name: "My tracker", id: "sheet1" },
  schema: {
    columns: {},
    extraHeaders: [],
    statusMode: "single",
    labels: [...SEED_LABELS],
    categories: [...SEED_CATEGORIES],
  },
  rows: [],
  unknownLabels: [],
  loadedAt: 1,
  stale: false,
  pendingWrites: 0,
  readOnly: false,
  ...over,
});

function page(first: TrackerSnapshot | null, forceOnboarding = false) {
  const services = fakeServices({
    rpc: vi.fn(async () => first) as never,
    snapshots: { read: async () => first, subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding } as never);
}

describe("Options shell", () => {
  it("shows the settings title and an Open sheet link in the bar", async () => {
    page(snap());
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

  it("shows exactly the sections Tracker, Appearance, Statuses, Status history, Adding jobs, Board, Account, in order", async () => {
    page(snap());
    await screen.findByRole("heading", { name: "Tracker" });
    const names = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(names).toEqual([
      "Tracker",
      "Appearance",
      "Statuses",
      "Status history",
      "Adding jobs",
      "Board",
      "Account",
    ]);
  });

  it("renders the footer as the contentinfo landmark outside main", async () => {
    page(snap());
    const footer = await screen.findByRole("contentinfo");
    expect(screen.getByRole("main").contains(footer)).toBe(false);
    expect(
      within(footer).getByRole("link", { name: "Privacy policy" }),
    ).toBeTruthy();
  });

  it("Sign out disabled while Reconnect runs", async () => {
    const view = snap({ readOnly: true });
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

describe("Statuses rows", () => {
  it("shows tone pills with counts and 'N jobs' per category, and no counts without jobs", async () => {
    const row = (n: number) =>
      ({
        ref: { key: `k${n}` },
        company: `c${n}`,
        title: "t",
        status: ["Applied"],
        extra: {},
      }) as never;
    page(snap({ rows: [row(1), row(2)] }));
    const applied = await screen.findByText("Applied", { selector: "h3" });
    expect(applied.closest(".group")?.textContent).toContain("2 jobs");
    expect(
      screen
        .getAllByText("Applied")
        .some((e) => e.classList.contains("sh-pill")),
    ).toBe(true);
    cleanup();
    page(snap());
    await screen.findByText("Applied", { selector: "h3" });
    expect(document.body.textContent).not.toMatch(/\d jobs/);
  });
});

describe("options style rules", () => {
  const files = [
    "AboutFooter.svelte",
    "AccountSection.svelte",
    "LabelsSection.svelte",
    "Options.svelte",
    "PreferencesSection.svelte",
    "StatusModeSection.svelte",
    "StorageSection.svelte",
  ];
  for (const file of files) {
    it(`${file} has no style violations`, () => {
      const path = `${process.cwd()}/src/ui/options/${file}`;
      expect(findStyleViolations(file, readFileSync(path, "utf8"))).toEqual([]);
    });
  }
});
