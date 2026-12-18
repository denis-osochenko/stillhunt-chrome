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
afterEach(() => {
  cleanup();
  location.hash = "";
});

const must = <T>(v: T | undefined | null, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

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

  describe("first load", () => {
    const pendingLoad = () => {
      let release: (s: TrackerSnapshot) => void = () => {};
      const rpc = vi.fn(
        () => new Promise<TrackerSnapshot>((r) => (release = r)),
      );
      return { rpc, release: (s: TrackerSnapshot) => release(s) };
    };
    const noStored = {
      read: async () => null,
      subscribe: () => () => {},
    };

    it("#board shows the header and column outlines while the load is pending, not the settings bar", async () => {
      location.hash = "#board";
      const { rpc } = pendingLoad();
      const services = fakeServices({
        rpc: rpc as never,
        snapshots: noStored as never,
      });
      const { container } = render(App, {
        services,
        forceOnboarding: false,
      } as never);
      await screen.findByRole("main", { name: "Board" });
      expect(container.querySelectorAll(".outline").length).toBeGreaterThan(0);
      expect(screen.getByRole("banner")).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/settings/i);
      expect(screen.queryByText("Loading…")).toBeNull();
    });

    it("#board with a failed first load shows the error with Try again, and a retry loads the board", async () => {
      location.hash = "#board";
      let fail = true;
      const rpc = vi.fn(async () => {
        if (fail) throw { code: "Offline", message: "x" };
        return snap();
      });
      const services = fakeServices({
        rpc: rpc as never,
        snapshots: noStored as never,
      });
      render(App, { services, forceOnboarding: false } as never);
      const alert = await screen.findByRole("alert");
      expect(document.body.textContent).not.toMatch(/settings/i);
      fail = false;
      await fireEvent.click(
        within(alert).getByRole("button", { name: "Try again" }),
      );
      await screen.findByText("My tracker ↗");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    /** Calls to `tracker.load` stay pending until the test settles them by arrival index. */
    const heldLoads = () => {
      const settle: {
        ok: (s: TrackerSnapshot) => void;
        no: (e: unknown) => void;
      }[] = [];
      const rpc = vi.fn(
        () =>
          new Promise<TrackerSnapshot>((ok, no) => {
            settle.push({ ok, no });
          }),
      );
      return { rpc, settle };
    };
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const OFFLINE = { code: "Offline", message: "x" };
    const NOT_CONFIGURED = { code: "NotConfigured", message: "x" };

    // The two concurrent loads (shell, board) cannot be told apart from outside, so both orders run.
    it.each([
      ["arrival order", [0, 1]],
      ["reverse arrival order", [1, 0]],
    ])(
      "#board with no tracker: outlines only, never an alert or Try again, then set-up (%s)",
      async (_name, seq) => {
        location.hash = "#board";
        const { rpc, settle } = heldLoads();
        const services = fakeServices({
          rpc: rpc as never,
          snapshots: noStored as never,
        });
        const seen: string[] = [];
        let outlinesAdded = false;
        const mo = new MutationObserver((records) => {
          for (const r of records)
            for (const n of r.addedNodes) {
              if (!(n instanceof Element)) continue;
              if (n.matches(".outline") || n.querySelector(".outline"))
                outlinesAdded = true;
              if (n.matches("[role=alert]") || n.querySelector("[role=alert]"))
                seen.push("alert");
              const buttons = [
                ...(n.matches("button") ? [n] : []),
                ...n.querySelectorAll("button"),
              ];
              if (buttons.some((b) => b.textContent?.trim() === "Try again"))
                seen.push("Try again");
            }
        });
        mo.observe(document.body, { childList: true, subtree: true });
        try {
          const { container } = render(App, {
            services,
            forceOnboarding: false,
          } as never);
          await waitFor(() => expect(settle).toHaveLength(2));
          expect(container.querySelectorAll(".outline").length).toBeGreaterThan(
            0,
          );
          for (const i of seq) {
            must(settle[i], "pending load").no(NOT_CONFIGURED);
            await flush();
          }
          await screen.findByRole("heading", {
            name: `Set up ${PRODUCT_NAME}`,
          });
          await flush();
          expect(outlinesAdded).toBe(true);
          expect(seen).toEqual([]);
        } finally {
          mo.disconnect();
        }
      },
    );

    it("a retry in the board that fails NotConfigured starts set-up", async () => {
      location.hash = "#board";
      let connected = true;
      const rpc = vi.fn(async () => {
        throw connected ? OFFLINE : NOT_CONFIGURED;
      });
      const services = fakeServices({
        rpc: rpc as never,
        snapshots: noStored as never,
      });
      render(App, { services, forceOnboarding: false } as never);
      const alert = await screen.findByRole("alert");
      connected = false;
      await fireEvent.click(
        within(alert).getByRole("button", { name: "Try again" }),
      );
      await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
    });

    it.each([
      ["first Offline, second NotConfigured", [OFFLINE, NOT_CONFIGURED]],
      ["first NotConfigured, second Offline", [NOT_CONFIGURED, OFFLINE]],
    ])(
      "concurrent loads that disagree end in set-up (%s)",
      async (_name, errors) => {
        location.hash = "#board";
        const { rpc, settle } = heldLoads();
        const services = fakeServices({
          rpc: rpc as never,
          snapshots: noStored as never,
        });
        render(App, { services, forceOnboarding: false } as never);
        await waitFor(() => expect(settle).toHaveLength(2));
        must(settle[0], "first load").no(must(errors[0], "error"));
        must(settle[1], "second load").no(must(errors[1], "error"));
        await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
      },
    );

    it("a snapshot that arrives after a failed first load makes the load error stale", async () => {
      location.hash = "#board";
      const subs: ((s: TrackerSnapshot) => void)[] = [];
      let fail = true;
      const rpc = vi.fn(async () => {
        if (fail) throw { code: "Offline", message: "x" };
        return snap();
      });
      const services = fakeServices({
        rpc: rpc as never,
        snapshots: {
          read: async () => null,
          subscribe: (cb: (s: TrackerSnapshot) => void) => {
            subs.push(cb);
            return () => {};
          },
        } as never,
      });
      render(App, { services, forceOnboarding: false } as never);
      const alert = await screen.findByRole("alert");
      fail = false;
      await fireEvent.click(
        within(alert).getByRole("button", { name: "Try again" }),
      );
      await screen.findByText("My tracker ↗");
      for (const cb of subs) cb(snap());
      location.hash = "#settings";
      window.dispatchEvent(new Event("hashchange"));
      await screen.findByRole("heading", { name: "Tracker" });
    });

    it("a pushed snapshot settles a pending first load: Settings shows without waiting for the read", async () => {
      location.hash = "#settings";
      const subs: ((s: TrackerSnapshot) => void)[] = [];
      const rpc = vi.fn(() => new Promise<TrackerSnapshot>(() => {}));
      const services = fakeServices({
        rpc: rpc as never,
        snapshots: {
          read: async () => null,
          subscribe: (cb: (s: TrackerSnapshot) => void) => {
            subs.push(cb);
            return () => {};
          },
        } as never,
      });
      render(App, { services, forceOnboarding: false } as never);
      await screen.findByText("Loading…");
      for (const cb of subs) cb(snap());
      await screen.findByRole("heading", { name: "Tracker" });
    });

    it("#settings keeps the loading screen while the load is pending", async () => {
      location.hash = "#settings";
      const { rpc } = pendingLoad();
      const services = fakeServices({
        rpc: rpc as never,
        snapshots: noStored as never,
      });
      render(App, { services, forceOnboarding: false } as never);
      await screen.findByText("Loading…");
      expect(screen.getByRole("banner").textContent).toContain("settings");
      expect(screen.queryByRole("main", { name: "Board" })).toBeNull();
    });
  });
});
