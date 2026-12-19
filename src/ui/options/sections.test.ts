// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "../../config";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { SEED_LABELS } from "../../tracker/labels";
import {
  ABOUT,
  fakeServices,
  renderSection,
} from "../../../test/helpers/services";
import AccountSection from "./AccountSection.svelte";
import AboutFooter from "./AboutFooter.svelte";
import LabelsSection from "./LabelsSection.svelte";
import App from "../app/App.svelte";
import StatusModeSection from "./StatusModeSection.svelte";
import StorageSection from "./StorageSection.svelte";

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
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
  };
}

const notConfigured = snap({
  backend: null,
  source: null,
  schema: null,
  loadedAt: null,
  error: { code: "NotConfigured", message: "No tracker is connected yet." },
});
const done = { status: "done", result: null };
const click = (name: RegExp | string) =>
  fireEvent.click(screen.getByRole("button", { name }));

function optionsServices(over: {
  read?: () => Promise<TrackerSnapshot | null>;
  rpc?: ReturnType<typeof vi.fn>;
}) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const rpc = over.rpc ?? vi.fn(async () => snap());
  const services = fakeServices({
    rpc: rpc as never,
    snapshots: {
      read: over.read ?? (async () => null),
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
  });
  return { services, rpc, push: (s: TrackerSnapshot) => push(s) };
}

describe("Options loading", () => {
  it("an older read does not replace a pushed snapshot", async () => {
    let release!: (s: TrackerSnapshot) => void;
    const older = snap({ source: { name: "Old", id: "1" }, loadedAt: 1 });
    const { services, push } = optionsServices({
      read: () => new Promise((r) => (release = r)),
      rpc: vi.fn(async () => older),
    });
    render(App, { services, forceOnboarding: false } as never);
    push(snap({ source: { name: "Pushed", id: "2" }, loadedAt: 5 }));
    release(older);
    expect(await screen.findByText("Pushed")).toBeTruthy();
    expect(screen.queryByText("Old")).toBeNull();
  });

  it("a failed first load shows the error and a retry", async () => {
    const rpc = vi
      .fn()
      .mockRejectedValueOnce(new Error("worker asleep"))
      .mockResolvedValue(snap());
    const { services } = optionsServices({ rpc });
    render(App, { services, forceOnboarding: false } as never);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Something went wrong/);
    await click(/Try again/);
    expect(
      await screen.findByRole("heading", { name: "Tracker" }),
    ).toBeTruthy();
  });

  it("a stale read that lands after a configured push does not send the page to onboarding", async () => {
    let release!: (s: TrackerSnapshot) => void;
    const { services, push } = optionsServices({
      read: () => new Promise((r) => (release = r)),
      rpc: vi.fn(async () => notConfigured),
    });
    services.auth.getToken = vi.fn(async () => {
      throw new Error("signed out");
    });
    render(App, { services, forceOnboarding: false } as never);
    push(snap({ loadedAt: 5 }));
    release(notConfigured);
    expect(
      await screen.findByRole("heading", { name: "Tracker" }),
    ).toBeTruthy();
  });

  it("Sign out and disconnect signs out, calls tracker.disconnect and shows onboarding", async () => {
    const rpc = vi.fn(async (m: string) =>
      m === "tracker.disconnect" ? notConfigured : snap(),
    );
    const { services } = optionsServices({ rpc });
    // Signed out, so onboarding starts at sign-in.
    services.auth.getToken = vi.fn(async (interactive: boolean) => {
      if (!interactive) throw new Error("signed out");
      return "tok";
    });
    render(App, { services, forceOnboarding: false } as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /^Sign out and disconnect$/ }),
    );
    expect(services.auth.signOut).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
    expect(
      await screen.findByRole("button", { name: /Sign in with Google/ }),
    ).toBeTruthy();
  });

  it("shows the footer on the settings page", async () => {
    const { services } = optionsServices({ rpc: vi.fn(async () => snap()) });
    render(App, { services, forceOnboarding: false } as never);
    expect(await screen.findByText(/1\.2\.3/)).toBeTruthy();
  });
});

describe("StatusModeSection", () => {
  it("the radio stays on the new mode after a successful change", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(StatusModeSection, { snapshot: snap(), rpc });
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    await vi.waitFor(() => expect(rpc).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 5));
    expect(
      (screen.getByLabelText(/Keep history/) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("the radio goes back when the change fails", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "SchemaInvalid", message: "nope" },
    }));
    renderSection(StatusModeSection, { snapshot: snap(), rpc });
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    await vi.waitFor(() =>
      expect(
        (screen.getByLabelText(/Replace/) as HTMLInputElement).checked,
      ).toBe(true),
    );
  });

  it("the status and alert regions exist before any message", () => {
    renderSection(StatusModeSection, { snapshot: snap(), rpc: vi.fn() });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("");
  });
});

describe("LabelsSection", () => {
  it("Enter adds the label", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(LabelsSection, { snapshot: snap(), rpc });
    const input = screen.getByLabelText(/New label/);
    await fireEvent.input(input, { target: { value: "Coffee" } });
    const form = input.closest("form");
    expect(form).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Add label" }).getAttribute("type"),
    ).toBe("submit");
    await fireEvent.submit(form as HTMLFormElement);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Coffee", category: SEED_CATEGORIES[0]?.name }],
    });
  });

  it("an invalid label marks the input invalid and points at the message", async () => {
    const rpc = vi.fn();
    renderSection(LabelsSection, { snapshot: snap(), rpc });
    const input = screen.getByLabelText(/New label/);
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    await fireEvent.input(input, { target: { value: "a, b" } });
    await fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const id = input.getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    const msg = document.getElementById(id as string);
    expect(msg?.textContent).toMatch(/comma/i);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("the status and alert regions exist before any message", () => {
    renderSection(LabelsSection, { snapshot: snap(), rpc: vi.fn() });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("");
  });
});

describe("StorageSection", () => {
  it("the status and alert regions exist before any message", () => {
    renderSection(StorageSection, {
      snapshot: snap(),
      onSwitch: vi.fn(),
    });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("");
  });

  it("reports writes dropped at the retry cap", () => {
    renderSection(StorageSection, {
      snapshot: snap({ droppedWrites: 2 }),
      rpc: vi.fn(async () => undefined),
      onSwitch: vi.fn(),
    });
    expect(
      screen.getByText(/2 changes could not be saved after repeated tries/),
    ).toBeTruthy();
  });

  it("shows no dropped-writes line when none were dropped", () => {
    renderSection(StorageSection, {
      snapshot: snap({ droppedWrites: 0 }),
      rpc: vi.fn(async () => undefined),
      onSwitch: vi.fn(),
    });
    expect(screen.queryByText(/could not be saved after/)).toBeNull();
  });

  it("Discard asks first, then calls tracker.discardPending", async () => {
    const rpc = vi.fn(async () => undefined);
    renderSection(StorageSection, {
      snapshot: snap({ pendingWrites: 3, waitingWrites: 3 }),
      rpc,
      onSwitch: vi.fn(),
    });
    expect(screen.getByText(/3 changes waiting to be saved/)).toBeTruthy();
    await click(/^Discard$/);
    expect(rpc).not.toHaveBeenCalled();
    await click(/^Discard changes$/);
    expect(rpc).toHaveBeenCalledWith("tracker.discardPending", undefined);
  });

  it("a write in its first try shows no waiting line and no Discard", () => {
    renderSection(StorageSection, {
      snapshot: snap({ pendingWrites: 1, waitingWrites: 0 }),
      rpc: vi.fn(),
      onSwitch: vi.fn(),
    });
    expect(screen.queryByText(/waiting to be saved/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Discard$/ })).toBeNull();
  });

  it("a waiting change shows the line and Discard", () => {
    renderSection(StorageSection, {
      snapshot: snap({ pendingWrites: 1, waitingWrites: 1 }),
      rpc: vi.fn(),
      onSwitch: vi.fn(),
    });
    expect(screen.getByText(/1 change waiting to be saved/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Discard$/ })).toBeTruthy();
  });

  it("cancelling the discard sends nothing", async () => {
    const rpc = vi.fn();
    renderSection(StorageSection, {
      snapshot: snap({ pendingWrites: 1, waitingWrites: 1 }),
      rpc,
      onSwitch: vi.fn(),
    });
    await click(/^Discard$/);
    await click(/^Cancel$/);
    expect(rpc).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: /^Discard changes$/ }),
    ).toBeNull();
  });

  it("explains the button inline and shows a plain error when disconnect fails", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("worker asleep");
    });
    const onDisconnected = vi.fn();
    renderSection(AccountSection, {
      snapshot: snap(),
      rpc,
      onDisconnected,
    });
    expect(
      screen.getByText(
        "Signs you out of Google and forgets the tracker in this browser. Your spreadsheet is not changed.",
      ),
    ).toBeTruthy();
    await click(/^Sign out and disconnect$/);
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Something went wrong/,
    );
    expect(onDisconnected).not.toHaveBeenCalled();
  });

  it("encodes the sheet id in the link", () => {
    renderSection(StorageSection, {
      snapshot: snap({ source: { name: "S", id: "a/b c?" } }),
      onSwitch: vi.fn(),
    });
    expect(screen.getByRole("link", { name: "S" }).getAttribute("href")).toBe(
      "https://docs.google.com/spreadsheets/d/a%2Fb%20c%3F/edit",
    );
  });
});

describe("raw error text never reaches the page", () => {
  const RAW = "fetch failed: https://sheets.example/v4/x";

  it("Storage: a snapshot error shows the describeError copy", () => {
    renderSection(StorageSection, {
      snapshot: snap({ error: { code: "Offline", message: RAW } }),
      onSwitch: vi.fn(),
    });
    expect(document.body.textContent).not.toContain(RAW);
    expect(screen.getByRole("alert").textContent).toMatch(/Can't reach Google/);
  });

  it("StatusMode: a failed and a queued outcome show the copy, not the message", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        status: "failed",
        error: { code: "Forbidden", message: RAW },
      })
      .mockResolvedValueOnce({
        status: "queued",
        error: { code: "Offline", message: RAW },
      });
    renderSection(StatusModeSection, { snapshot: snap(), rpc });
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/refused access/),
    );
    expect(document.body.textContent).not.toContain(RAW);
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/Not saved yet/),
    );
    expect(document.body.textContent).not.toContain(RAW);
  });

  it("Labels: a failed outcome shows the copy, not the message", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "NotFound", message: RAW },
    }));
    renderSection(LabelsSection, {
      snapshot: snap({ unknownLabels: ["Ghosted"] }),
      rpc,
    });
    await click(/^Add Ghosted$/);
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(
        /no longer exists/,
      ),
    );
    expect(document.body.textContent).not.toContain(RAW);
  });
});

describe("Storage discard confirm", () => {
  it("goes away when the pending changes drop to zero", async () => {
    const { rerender } = renderSection(StorageSection, {
      snapshot: snap({ pendingWrites: 2, waitingWrites: 2 }),
      onSwitch: vi.fn(),
    });
    await click(/^Discard$/);
    expect(
      screen.getByRole("button", { name: /^Discard changes$/ }),
    ).toBeTruthy();
    await rerender({ snapshot: snap({ pendingWrites: 0 }) } as never);
    await rerender({
      snapshot: snap({ pendingWrites: 1, waitingWrites: 1 }),
    } as never);
    expect(
      screen.queryByRole("button", { name: /^Discard changes$/ }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /^Discard$/ })).toBeTruthy();
  });
});

describe("Storage discard confirm with nothing waiting", () => {
  it("closes when the waiting count drops to zero while a write is pending", async () => {
    const rpc = vi.fn(async () => undefined);
    const { rerender } = renderSection(StorageSection, {
      snapshot: snap({ pendingWrites: 1, waitingWrites: 1 }),
      rpc,
      onSwitch: vi.fn(),
    });
    await click(/^Discard$/);
    expect(
      screen.getByRole("button", { name: /^Discard changes$/ }),
    ).toBeTruthy();
    await rerender({
      snapshot: snap({ pendingWrites: 1, waitingWrites: 0 }),
    } as never);
    expect(screen.queryByText(/Discard them\?/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Discard changes$/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /^Discard$/ })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("AboutFooter", () => {
  it("the footer shows the version and both links", () => {
    renderSection(AboutFooter, {});
    const footer = screen.getByRole("contentinfo");
    expect(footer.textContent).toContain(ABOUT.version);
    expect(
      screen.getByRole("link", { name: "Privacy policy" }).getAttribute("href"),
    ).toBe(ABOUT.privacyUrl);
    expect(
      screen
        .getByRole("link", { name: "Report a problem" })
        .getAttribute("href"),
    ).toBe(ABOUT.issuesUrl);
  });
});

describe("read-only tracker (add-page HLD §8)", () => {
  const ro = () => snap({ readOnly: true });
  const ALERT = `“My tracker” is view-only. ${PRODUCT_NAME} can't add jobs, change settings, colour or sort it. Ask the owner for edit access, then Reconnect, or Switch to another tracker.`;

  it("storage shows the alert with Reconnect and Switch, and no old note", () => {
    renderSection(StorageSection, { snapshot: ro(), onSwitch: () => {} });
    const alerts = screen
      .getAllByRole("alert")
      .map((a) => a.textContent?.replace(/\s+/g, " ").trim());
    expect(alerts.some((a) => a?.includes(ALERT))).toBe(true);
    expect(screen.getByRole("button", { name: "Reconnect" })).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Switch tracker" }),
    ).not.toBeNull();
    expect(screen.queryByText(/can't colour or sort it\.$/)).toBeNull();
  });

  it("the alert is the first thing in the Tracker section's controls", () => {
    renderSection(StorageSection, { snapshot: ro(), onSwitch: () => {} });
    const body = screen
      .getByRole("heading", { name: "Tracker" })
      .closest("section")
      ?.querySelector(".body");
    const first = body?.firstElementChild?.firstElementChild;
    expect(first?.textContent).toContain("is view-only");
    expect(first?.getAttribute("role")).toBe("alert");
  });

  it("status mode shows nothing for an unknown mode", () => {
    renderSection(StatusModeSection, {
      snapshot: snap({ readOnly: true, schema: null }),
      rpc: vi.fn(),
    });
    expect(screen.queryByText(/one status per job/)).toBeNull();
  });

  it("Switch is disabled while Reconnect runs", async () => {
    const rpc = vi.fn(() => new Promise<TrackerSnapshot>(() => {}));
    renderSection(StorageSection, { snapshot: ro(), onSwitch: () => {}, rpc });
    click("Reconnect");
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Switch tracker",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true),
    );
  });

  it("an editable sheet shows no alert and no Reconnect", () => {
    renderSection(StorageSection, { snapshot: snap(), onSwitch: () => {} });
    expect(screen.queryByText(/is view-only/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  });

  it("a snapshot stored before the flag existed shows no alert", () => {
    const old = snap() as Partial<TrackerSnapshot>;
    delete old.readOnly;
    renderSection(StorageSection, { snapshot: old, onSwitch: () => {} });
    expect(screen.queryByText(/is view-only/)).toBeNull();
  });

  it("Reconnect calls the worker, disables while running, and reports still view-only", async () => {
    let finish: (s: TrackerSnapshot) => void = () => {};
    const rpc = vi.fn(() => new Promise<TrackerSnapshot>((r) => (finish = r)));
    renderSection(StorageSection, {
      snapshot: ro(),
      onSwitch: () => {},
      rpc,
    });
    click("Reconnect");
    expect(rpc).toHaveBeenCalledWith("tracker.reconnect", undefined);
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Reconnect" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    );
    finish(ro());
    await screen.findByText(/Still view-only\./);
    expect(
      (screen.getByRole("button", { name: "Reconnect" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("Reconnect that regains edit access shows no 'Still view-only.'", async () => {
    const rpc = vi.fn(async () => snap());
    renderSection(StorageSection, {
      snapshot: ro(),
      onSwitch: () => {},
      rpc,
    });
    click("Reconnect");
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText(/Still view-only\./)).toBeNull();
  });

  it("Switch in the alert calls onSwitch", () => {
    const onSwitch = vi.fn();
    renderSection(StorageSection, { snapshot: ro(), onSwitch });
    click("Switch tracker");
    expect(onSwitch).toHaveBeenCalled();
  });

  it("status mode hides the radios and shows the mode as text", () => {
    renderSection(StatusModeSection, { snapshot: ro(), rpc: vi.fn() });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText(/Replace: one status per job/)).not.toBeNull();
  });

  it("labels hide the add form and the found-label Add buttons", () => {
    renderSection(LabelsSection, {
      snapshot: snap({ readOnly: true, unknownLabels: ["Ghosted"] }),
      rpc: vi.fn(),
    });
    expect(screen.queryByRole("button", { name: "Add label" })).toBeNull();
    expect(screen.queryByText("Add a label")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add Ghosted" })).toBeNull();
    expect(screen.getByText(/Ghosted/)).not.toBeNull();
  });

  it("an editable tracker keeps the add form and Add buttons", () => {
    renderSection(LabelsSection, {
      snapshot: snap({ unknownLabels: ["Ghosted"] }),
      rpc: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Add label" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Add Ghosted" })).not.toBeNull();
  });
});

describe("layout banner", () => {
  const NOW = Date.UTC(2026, 11, 16, 12);
  const DAY = 86_400_000;
  const health = (state: string, at: number) => ({
    read: async () => ({ siteId: "linkedin", state, at }) as never,
    subscribe: () => () => {},
  });
  async function show(h: ReturnType<typeof health>) {
    const services = fakeServices({
      rpc: vi.fn(async () => snap()) as never,
      snapshots: { read: async () => snap(), subscribe: () => () => {} },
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
      read: async () => null,
      subscribe: (cb: (h: never) => void) => {
        push = cb as never;
        return () => {};
      },
    } as never);
    expect(banner()).toBeNull();
    push({ siteId: "linkedin", state: "layout-changed", at: NOW });
    expect(await screen.findByText(/changed its page layout on/)).toBeTruthy();
  });
});
