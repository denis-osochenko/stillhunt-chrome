// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { PRODUCT_NAME } from "../../config";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeServices } from "../../../test/helpers/services";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { SEED_LABELS } from "../../tracker/labels";
import App from "./App.svelte";

beforeEach(() => {
  location.hash = "";
});
afterEach(cleanup);

const snap = (): TrackerSnapshot => ({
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
});

function mount(forceOnboarding = false) {
  const rpc = vi.fn(async () => snap());
  const services = fakeServices({
    rpc: rpc as never,
    snapshots: { read: async () => snap(), subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding } as never);
  return rpc;
}

const loads = (rpc: ReturnType<typeof mount>) =>
  rpc.mock.calls.filter((c) => (c as unknown[])[0] === "tracker.load");

describe("App shell", () => {
  it("shows Settings by default and the board for #board, switching on hashchange", async () => {
    mount();
    await screen.findByRole("heading", { name: "Tracker" });
    expect(document.title).toBe(`${PRODUCT_NAME} settings`);
    location.hash = "#board";
    window.dispatchEvent(new Event("hashchange"));
    await screen.findByRole("main", { name: "Board" });
    expect(screen.queryByRole("heading", { name: "Tracker" })).toBeNull();
    expect(document.title).toBe(`${PRODUCT_NAME} board`);
    location.hash = "#settings";
    window.dispatchEvent(new Event("hashchange"));
    await screen.findByRole("heading", { name: "Tracker" });
    expect(document.title).toBe(`${PRODUCT_NAME} settings`);
  });

  it("starts on the board when the page opens with #board", async () => {
    location.hash = "#board";
    mount();
    await screen.findByRole("main", { name: "Board" });
  });

  it("← Board assigns #board, the board's gear assigns #settings", async () => {
    mount();
    await fireEvent.click(
      await screen.findByRole("button", { name: "← Board" }),
    );
    expect(location.hash).toBe("#board");
    window.dispatchEvent(new Event("hashchange"));
    await fireEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    expect(location.hash).toBe("#settings");
  });

  it("the X in the Tracker section assigns #board", async () => {
    mount();
    const tracker = await screen.findByRole("region", { name: "Tracker" });
    await fireEvent.click(
      within(tracker).getByRole("button", { name: "Close settings" }),
    );
    expect(location.hash).toBe("#board");
  });

  it("the Settings header sits in a sticky wrapper", async () => {
    mount();
    await screen.findByRole("heading", { name: "Tracker" });
    const bar = screen.getByRole("banner");
    expect(bar.parentElement?.classList.contains("sticky-bar")).toBe(true);
    const src = readFileSync(
      `${process.cwd()}/src/ui/options/Options.svelte`,
      "utf8",
    );
    expect(src).toMatch(
      /\.sticky-bar\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/,
    );
  });

  it("the Settings header has the subtitle and the tracker link", async () => {
    mount();
    const link = (await screen.findByRole("link", {
      name: "Open sheet",
    })) as HTMLAnchorElement;
    expect(link.href).toBe(
      "https://docs.google.com/spreadsheets/d/sheet1/edit",
    );
    expect(screen.getByRole("banner").textContent).toContain("Settings");
  });

  it("loads for the shell and again when the board opens, and not more than that", async () => {
    const rpc = mount();
    await screen.findByRole("heading", { name: "Tracker" });
    location.hash = "#board";
    window.dispatchEvent(new Event("hashchange"));
    await screen.findByRole("main", { name: "Board" });
    await waitFor(() => expect(loads(rpc)).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(loads(rpc)).toHaveLength(2);
  });

  it("Open board on the done step assigns #board and clears the onboarding flag", async () => {
    let push: (s: TrackerSnapshot) => void = () => {};
    const rpc = vi.fn(async (m: string) => {
      if (m === "tracker.create") {
        push(snap());
        return { snapshot: snap(), folderMoveFailed: false };
      }
      if (m === "tracker.load")
        throw Object.assign(new Error("x"), { code: "NotConfigured" });
      return { status: "done", result: null };
    });
    const services = fakeServices({
      rpc: rpc as never,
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
    await fireEvent.click(
      await screen.findByRole("button", { name: /Sign in/ }),
    );
    await fireEvent.click(
      await screen.findByRole("button", { name: /Create a new tracker/ }),
    );
    await fireEvent.click(
      await screen.findByRole("button", { name: /Create tracker/ }),
    );
    await fireEvent.click(
      await screen.findByRole("button", { name: "Open board" }),
    );
    expect(location.hash).toBe("#board");
    expect(onOnboardingFinished).toHaveBeenCalledTimes(1);
    await screen.findByRole("main", { name: "Board" });
  });

  it("keeps set-up up once it shows, even if a configured snapshot is pushed", async () => {
    let push: (s: TrackerSnapshot) => void = () => {};
    const services = fakeServices({
      rpc: vi.fn(async () => snap()) as never,
      snapshots: {
        read: async () => snap(),
        subscribe: (cb) => {
          push = cb;
          return () => {};
        },
      },
    });
    render(App, { services, forceOnboarding: false } as never);
    await screen.findByRole("heading", { name: "Tracker" });
    push({ ...snap(), backend: null, source: null, loadedAt: 5 });
    await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
    push({ ...snap(), loadedAt: 6 });
    await Promise.resolve();
    expect(screen.queryByRole("heading", { name: "Tracker" })).toBeNull();
    expect(
      screen.getByRole("heading", { name: `Set up ${PRODUCT_NAME}` }),
    ).toBeTruthy();
  });
});
