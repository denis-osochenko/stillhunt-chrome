// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "../../errors";
import { PRODUCT_NAME } from "../../config";
import type { TrackerSnapshot } from "../../service/snapshot";
import { toneFromColour } from "../../tracker/tone";
import type { TrackerRow } from "../../tracker/types";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { SEED_LABELS } from "../../tracker/labels";
import { must } from "../../../test/helpers/must";
import { ABOUT, renderSection } from "../../../test/helpers/services";
import LabelsSection from "./LabelsSection.svelte";
import App from "../app/App.svelte";
import StatusModeSection from "./StatusModeSection.svelte";
import AccountSection from "./AccountSection.svelte";
import StorageSection from "./StorageSection.svelte";

// The page view comes from the hash; each test starts on Settings.
beforeEach(() => {
  location.hash = "";
});

const row = (status: string[], n: number): TrackerRow => ({
  ref: { key: `c${n}|t`, rowNumber: n + 1 } as never,
  company: `c${n}`,
  title: "t",
  status,
  extra: {},
});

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

const withMode = (statusMode: "single" | "history", rows: TrackerRow[] = []) =>
  snap({
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode,
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
    },
    rows,
  });

const done = { status: "done", result: null };
const click = (name: RegExp | string) =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("StatusModeSection", () => {
  it("History to Single with chained rows warns with the count and writes only after confirm", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(StatusModeSection, {
      snapshot: withMode("history", [
        row(["Applied", "HR screening"], 1),
        row(["Saved"], 2),
        row(["Applied", "Offer"], 3),
      ]),
      rpc,
    });
    await fireEvent.click(screen.getByLabelText(/Replace/));
    expect(
      screen.getByText(
        "2 rows have a status history. They stay as they are until their status next changes, then the whole cell is replaced.",
      ),
    ).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
    await click(/Switch to one status per job/);
    expect(rpc).toHaveBeenCalledWith("tracker.setStatusMode", {
      mode: "single",
    });
  });

  it("cancel keeps History and sends nothing", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(StatusModeSection, {
      snapshot: withMode("history", [row(["a", "b"], 1)]),
      rpc,
    });
    await fireEvent.click(screen.getByLabelText(/Replace/));
    await click(/Cancel/);
    expect(rpc).not.toHaveBeenCalled();
    expect(screen.queryByText(/status history\./)).toBeNull();
    expect(
      (screen.getByLabelText(/Keep history/) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("History to Single with no chains needs no confirmation", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(StatusModeSection, {
      snapshot: withMode("history", [row(["Saved"], 1)]),
      rpc,
    });
    await fireEvent.click(screen.getByLabelText(/Replace/));
    expect(rpc).toHaveBeenCalledWith("tracker.setStatusMode", {
      mode: "single",
    });
  });

  it("Single to History writes straight away", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(StatusModeSection, { snapshot: withMode("single"), rpc });
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    expect(rpc).toHaveBeenCalledWith("tracker.setStatusMode", {
      mode: "history",
    });
  });

  it("shows a failed write's error and a queued write's notice", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        status: "failed",
        error: { code: "SchemaInvalid", message: "Formula is too long" },
      })
      .mockResolvedValueOnce({
        status: "queued",
        error: { code: "Offline", message: "No connection" },
      });
    renderSection(StatusModeSection, { snapshot: withMode("single"), rpc });
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    expect(await screen.findByText(/Formula is too long/)).toBeTruthy();
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    expect(await screen.findByText(/will be saved when/)).toBeTruthy();
  });

  it("the radios are grouped in a labelled fieldset", () => {
    renderSection(StatusModeSection, {
      snapshot: withMode("single"),
      rpc: vi.fn(),
    });
    const group = screen.getByRole("group", { name: /status history/i });
    expect(group.querySelectorAll("input[type=radio]")).toHaveLength(2);
  });

  it("is disabled while no tracker schema is loaded", () => {
    renderSection(StatusModeSection, {
      snapshot: snap({ schema: null }),
      rpc: vi.fn(),
    });
    expect(
      (screen.getByLabelText(/Replace/) as HTMLInputElement).disabled,
    ).toBe(true);
  });
});

describe("LabelsSection", () => {
  it("groups labels by the sheet's categories, read-only; uncategorised ones separately", () => {
    const snapshot = snap();
    must(snapshot.schema).labels.push({
      label: "Phone chat",
      category: "In progress",
    });
    must(snapshot.schema).labels.push({ label: "Ghosted", category: "" });
    renderSection(LabelsSection, { snapshot, rpc: vi.fn() } as never);
    for (const c of [
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ] as const)
      expect(screen.getAllByText(c).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText("HR screening").some((e) => e.closest("ul")),
    ).toBe(true);
    expect(screen.getByText("Phone chat")).toBeTruthy();
    expect(screen.getByText("Contacted by Recruiter")).toBeTruthy();
    expect(screen.getByText("No category", { selector: "h3" })).toBeTruthy();
    expect(screen.getByText("Ghosted")).toBeTruthy();
    // labels have no controls
    expect(screen.queryByRole("button", { name: /remove|delete/i })).toBeNull();
  });

  it("adding 'a, b' shows the comma error and sends nothing", async () => {
    const rpc = vi.fn();
    renderSection(LabelsSection, { snapshot: snap(), rpc });
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: "a, b" },
    });
    await click(/Add label/);
    expect(
      screen.getByText(
        "Label cannot contain a comma, semicolon or line break.",
      ),
    ).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an empty label shows the empty error", async () => {
    const rpc = vi.fn();
    renderSection(LabelsSection, { snapshot: snap(), rpc });
    await click(/Add label/);
    expect(screen.getByText("Label cannot be empty.")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a label that already exists is refused inline", async () => {
    const rpc = vi.fn();
    renderSection(LabelsSection, { snapshot: snap(), rpc });
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: "  hr   SCREENING " },
    });
    await click(/Add label/);
    expect(screen.getByText(/already exists/)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("adds a custom label with its category, then clears the form", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(LabelsSection, { snapshot: snap(), rpc });
    const name = screen.getByLabelText(/New label/) as HTMLInputElement;
    await fireEvent.input(name, { target: { value: "Phone chat" } });
    // happy-dom does not apply `select.value = ...`; selecting the option does.
    const select = screen.getByLabelText(/Category/) as HTMLSelectElement;
    must(select.options[3]).selected = true; // In progress
    await fireEvent.change(select);
    await click(/Add label/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [
        {
          label: "Phone chat",
          category: "In progress",
        },
      ],
    });
    await vi.waitFor(() => expect(name.value).toBe(""));
  });

  it("the Category select shows the tone dot of the chosen category", async () => {
    renderSection(LabelsSection, { snapshot: snap(), rpc: vi.fn() });
    const select = screen.getByLabelText("Category") as HTMLSelectElement;
    const dot = () =>
      select.querySelector<HTMLElement>(
        `option[value="${select.value}"] [data-testid="status-dot"]`,
      );
    await fireEvent.change(select, { target: { value: "Offer" } });
    const seedOffer = must(SEED_CATEGORIES.find((c) => c.name === "Offer"));
    expect(dot()?.style.getPropertyValue("--tone-dot-light")).toBe(
      must(toneFromColour(seedOffer.color)).light.dot,
    );
    // Every option is a category, so every option carries a dot.
    expect(select.querySelectorAll("option")).toHaveLength(
      select.querySelectorAll("option [data-testid='status-dot']").length,
    );
  });

  it("each category heading shows a swatch of its sheet colour", async () => {
    const rpc = vi.fn(async () => done);
    const snapshot = snap();
    const schema = must(snapshot.schema);
    schema.categories = [
      { name: "Interviewing", color: "#B6D7A8", meaning: "" },
      { name: "Done", color: null, meaning: "" },
    ];
    renderSection(LabelsSection, { snapshot, rpc });
    const swatch = (name: string) =>
      must(
        screen
          .getByText(name, { selector: "h3" })
          .closest(".head")
          ?.querySelector<HTMLElement>(".swatch"),
      );
    const coloured = swatch("Interviewing");
    expect(coloured.getAttribute("aria-hidden")).toBe("true");
    const tone = must(toneFromColour("#B6D7A8"));
    for (const mode of ["light", "dark"] as const)
      expect(coloured.style.getPropertyValue(`--tone-dot-${mode}`)).toBe(
        tone[mode].dot,
      );
    // No sheet colour: the neutral dot, no custom properties.
    expect(swatch("Done").getAttribute("style")).toBeNull();
    expect(swatch("Done").classList).toContain("sh-dot");
  });

  it("pills carry their category's sheet colour; no colour or no category is neutral", async () => {
    const snapshot = snap();
    const schema = must(snapshot.schema);
    schema.categories = [
      { name: "Interviewing", color: "#B6D7A8", meaning: "" },
      // Named like the old green tone, but the sheet gives it no colour.
      { name: "Offer", color: null, meaning: "" },
    ];
    schema.labels = [
      { label: "Phone", category: "Interviewing" },
      { label: "Accepted", category: "Offer" },
      { label: "Orphan", category: "" },
    ];
    snapshot.unknownLabels = ["Mystery"];
    renderSection(LabelsSection, { snapshot, rpc: vi.fn() });
    const pill = (name: string) =>
      must(
        screen.getAllByText(name).find((e) => e.classList.contains("sh-pill")),
      );
    const tone = must(toneFromColour("#B6D7A8"));
    for (const mode of ["light", "dark"] as const)
      for (const k of ["bg", "ink", "dot"] as const)
        expect(
          pill("Phone").style.getPropertyValue(`--tone-${k}-${mode}`),
        ).toBe(tone[mode][k]);
    for (const name of ["Accepted", "Orphan", "Mystery"])
      expect(pill(name).getAttribute("style")).toBeNull();
    expect(
      screen
        .getByText("Offer", { selector: "h3" })
        .closest(".head")
        ?.querySelector(".swatch")
        ?.getAttribute("style"),
    ).toBeNull();
  });

  it("says the category colour comes from the sheet's Categories tab", () => {
    renderSection(LabelsSection, { snapshot: snap(), rpc: vi.fn() });
    expect(
      screen.getByText(
        "Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your sheet and tints its rows and status pills.",
      ),
    ).toBeTruthy();
  });

  it("shows no job counts anywhere, even with rows", () => {
    const rpc = vi.fn(async () => done);
    const snapshot = snap();
    const schema = must(snapshot.schema);
    schema.categories = [
      { name: "Interviewing", color: null, meaning: "" },
      { name: "Done", color: null, meaning: "" },
    ];
    schema.labels = [
      { label: "Phone", category: "Interviewing" },
      { label: "Onsite", category: "Interviewing" },
      { label: "Rejected", category: "Done" },
    ];
    const r = (status: string[], n: number) =>
      ({
        ref: { key: `c${n}` },
        company: `c${n}`,
        title: "t",
        status,
        extra: {},
      }) as never;
    snapshot.rows = [
      r(["Phone"], 1),
      r(["Phone", "Onsite"], 2),
      r(["Onsite"], 3),
      r(["Mystery"], 4),
    ];
    snapshot.unknownLabels = ["Mystery"];
    renderSection(LabelsSection, { snapshot, rpc });
    expect(document.body.textContent).not.toMatch(/\d jobs/);
    expect(document.querySelector(".count")).toBeNull();
    expect(screen.queryByText(/Counts show/)).toBeNull();
    expect(screen.getByText(/Row colours are set per category/)).toBeTruthy();
  });

  it("shows no counts and no counts note for an empty tracker", () => {
    const snapshot = snap({ rows: [], unknownLabels: ["Mystery"] });
    renderSection(LabelsSection, { snapshot, rpc: vi.fn() });
    expect(screen.getByText("Mystery")).toBeTruthy();
    expect(document.querySelector(".count")).toBeNull();
    expect(screen.queryByText(/Counts show/)).toBeNull();
    expect(screen.getByText(/Row colours are set per category/)).toBeTruthy();
  });

  it("the picker and groups follow user-defined categories", async () => {
    const rpc = vi.fn(async () => done);
    const snapshot = snap();
    const schema = must(snapshot.schema);
    schema.categories = [
      { name: "Interviewing", color: null, meaning: "" },
      { name: "Done", color: null, meaning: "" },
    ];
    schema.labels = [{ label: "Phone", category: "Interviewing" }];
    renderSection(LabelsSection, { snapshot, rpc });
    expect(screen.getByText("Interviewing", { selector: "h3" })).toBeTruthy();
    const select = screen.getByLabelText(/Category/) as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual([
      "Interviewing",
      "Done",
    ]);
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: "Coffee" },
    });
    await click(/Add label/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Coffee", category: "Interviewing" }],
    });
  });

  it("a chosen category that vanishes from the snapshot falls back to the first", async () => {
    const rpc = vi.fn(async () => done);
    const snapshot = snap();
    const { rerender } = renderSection(LabelsSection, { snapshot, rpc });
    const select = screen.getByLabelText(/Category/) as HTMLSelectElement;
    must(select.options[3]).selected = true; // In progress
    await fireEvent.change(select);
    const renamed = snap();
    must(renamed.schema).categories = SEED_CATEGORIES.map((c) =>
      c.name === "In progress" ? { ...c, name: "Won" } : c,
    );
    await rerender({ snapshot: renamed } as never);
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: "Coffee" },
    });
    await click(/Add label/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Coffee", category: "Offer" }],
    });
  });

  it("an unknown label found in the data has an Add button that files it under In progress", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(LabelsSection, {
      snapshot: snap({ unknownLabels: ["Ghosted"] }),
      rpc,
    });
    expect(screen.getByText("Ghosted")).toBeTruthy();
    expect(
      screen.getByText(
        "These are not in your label list yet. Add puts a label under In progress.",
      ),
    ).toBeTruthy();
    await click(/^Add Ghosted$/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Ghosted", category: "In progress" }],
    });
  });

  it("Add for an unknown label falls back to the first category without In progress", async () => {
    const rpc = vi.fn(async () => done);
    const snapshot = snap();
    must(snapshot.schema).categories = [
      { name: "Interviewing", color: null, meaning: "" },
      { name: "Done", color: null, meaning: "" },
    ];
    snapshot.unknownLabels = ["Ghosted"];
    renderSection(LabelsSection, { snapshot, rpc });
    await click(/^Add Ghosted$/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Ghosted", category: "Interviewing" }],
    });
  });

  it("with zero categories the form is disabled and unknown labels get no Add button", async () => {
    const rpc = vi.fn();
    const snapshot = snap();
    const schema = must(snapshot.schema);
    schema.categories = [];
    schema.labels = [];
    snapshot.unknownLabels = ["Ghosted"];
    renderSection(LabelsSection, { snapshot, rpc });
    expect(screen.getByText("Ghosted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add Ghosted$/ })).toBeNull();
    const submit = screen.getByRole("button", { name: /Add label/ });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("points row colours to the Categories tab and has no colour controls", () => {
    renderSection(LabelsSection, { snapshot: snap(), rpc: vi.fn() });
    expect(
      screen.getByText(
        /Row colours are set per category in the Categories tab of your tracker\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/colour/i)).toBeNull();
    expect(document.querySelector('input[type="color"]')).toBeNull();
  });

  it("sends a label def without a colour key", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(LabelsSection, { snapshot: snap(), rpc });
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: "Coffee" },
    });
    await click(/Add label/);
    const [method, args] = rpc.mock.calls[0] as unknown as [
      string,
      { defs: Record<string, unknown>[] },
    ];
    expect(method).toBe("tracker.addLabels");
    for (const def of args.defs)
      expect(Object.keys(def)).not.toContain("color");
  });

  it("shows a SchemaInvalid error from the write", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "SchemaInvalid", message: "Too many labels" },
    }));
    renderSection(LabelsSection, {
      snapshot: snap({ unknownLabels: ["Ghosted"] }),
      rpc,
    });
    await click(/^Add Ghosted$/);
    expect(await screen.findByText(/Too many labels/)).toBeTruthy();
  });

  it("shows a thrown RPC error", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("Worker unavailable");
    });
    renderSection(LabelsSection, {
      snapshot: snap({ unknownLabels: ["Ghosted"] }),
      rpc,
    });
    await click(/^Add Ghosted$/);
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Worker unavailable");
  });
});

function storage(over: Record<string, unknown> = {}) {
  const props = {
    snapshot: snap(),
    onDisconnected: vi.fn(),
    rpc: vi.fn(async () => snap()),
    signOut: vi.fn(async () => undefined),
    getToken: vi.fn(async () => "tok"),
    onSwitch: vi.fn(),
    ...over,
  };
  renderSection(StorageSection, props);
  return props;
}

function account(over: Record<string, unknown> = {}) {
  const props = {
    snapshot: snap(),
    onDisconnected: vi.fn(),
    rpc: vi.fn(async () => snap()),
    signOut: vi.fn(async () => undefined),
    ...over,
  };
  renderSection(AccountSection, props);
  return props;
}

describe("StorageSection", () => {
  it("shows the source name as the sheet link, and Switch tracker calls onSwitch", async () => {
    const p = storage();
    expect(screen.getByRole("link", { name: "My tracker" })).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: /reconnect|choose file|allow editing/i,
      }),
    ).toBeNull();
    await click(/Switch tracker/);
    expect(p.onSwitch).toHaveBeenCalledTimes(1);
  });

  it("shows no source name without a connected tracker", () => {
    storage({ snapshot: snap({ backend: null, source: null }) });
    expect(screen.queryByText("My tracker")).toBeNull();
  });

  it("shows how many jobs and companies the tracker holds", () => {
    const r = (company: string, n: number) =>
      ({
        ref: { key: `k${n}` },
        company,
        title: `t${n}`,
        status: [],
        extra: {},
      }) as never;
    storage({
      snapshot: snap({ rows: [r("Acme", 1), r("Acme", 2), r("Globex", 3)] }),
    });
    expect(screen.getByText("Tracking 3 jobs at 2 companies.")).toBeTruthy();
  });

  it("Sign out and disconnect (Sheets): signOut, then tracker.disconnect, then onDisconnected", async () => {
    const order: string[] = [];
    const rpc = vi.fn(async (m: string) => {
      order.push(m);
      return snap({ backend: null });
    });
    const signOut = vi.fn(async () => {
      order.push("signOut");
    });
    const p = account({ rpc, signOut, onDisconnected: vi.fn() });
    await click(/^Sign out and disconnect$/);
    await vi.waitFor(() => expect(p.onDisconnected).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["signOut", "tracker.disconnect"]);
  });

  it("the old Sign out and Disconnect tracker buttons are gone", () => {
    storage();
    expect(screen.queryByRole("button", { name: /^Sign out$/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Disconnect tracker$/ }),
    ).toBeNull();
  });

  it("a non-Sheets backend skips signOut", async () => {
    const signOut = vi.fn();
    const rpc = vi.fn(async () => snap({ backend: null }));
    const p = account({
      snapshot: snap({ backend: "other" as never }),
      rpc,
      signOut,
      onDisconnected: vi.fn(),
    });
    await click(/^Sign out and disconnect$/);
    await vi.waitFor(() => expect(p.onDisconnected).toHaveBeenCalledTimes(1));
    expect(signOut).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
  });

  it("the button is described by the note", () => {
    account();
    const btn = screen.getByRole("button", {
      name: /^Sign out and disconnect$/,
    });
    const note = document.getElementById(
      btn.getAttribute("aria-describedby") ?? "",
    );
    expect(note?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Signs you out of Google and forgets the tracker in this browser. Your spreadsheet is not changed.",
    );
  });

  const expiredSnap = () =>
    snap({
      error: { code: "AuthExpired", message: "Sign in again." },
      stale: true,
    });

  it("AuthExpired on Sheets shows Sign in: getToken(true) first, then auth.changed", async () => {
    const order: string[] = [];
    const rpc = vi.fn(async (m: string) => {
      order.push(m);
      return undefined;
    });
    const getToken = vi.fn(async () => {
      order.push("getToken");
      return "tok";
    });
    storage({ snapshot: expiredSnap(), rpc, getToken });
    await click(/^Sign in$/);
    await vi.waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: true }),
    );
    expect(getToken).toHaveBeenCalledWith(true);
    expect(order).toEqual(["getToken", "auth.changed"]);
  });

  it("Sign in ignores SignInCancelled quietly and shows other errors", async () => {
    const rpc = vi.fn();
    const getToken = vi
      .fn()
      .mockRejectedValueOnce(new TrackerError("SignInCancelled", "closed"))
      .mockRejectedValueOnce(new Error("Network down"));
    storage({ snapshot: expiredSnap(), rpc, getToken });
    await click(/^Sign in$/);
    await vi.waitFor(() => expect(getToken).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 5));
    expect(screen.queryByText(/closed/)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    await click(/^Sign in$/);
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Network down");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("has no Sign in button without AuthExpired", () => {
    storage();
    expect(screen.queryByRole("button", { name: /^Sign in$/ })).toBeNull();
  });

  it("a failed sign-out shows the error and neither disconnects nor tells the worker", async () => {
    const rpc = vi.fn();
    const onDisconnected = vi.fn();
    account({
      rpc,
      onDisconnected,
      signOut: vi.fn(async () => {
        throw new Error("Revoke failed");
      }),
    });
    await click(/^Sign out and disconnect$/);
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Revoke failed");
    expect(rpc).not.toHaveBeenCalled();
    expect(onDisconnected).not.toHaveBeenCalled();
  });

  it("a failed disconnect after sign-out shows the error and sends auth.changed", async () => {
    const rpc = vi.fn(async (m: string) => {
      if (m === "tracker.disconnect") throw new Error("worker asleep");
      return undefined;
    });
    const onDisconnected = vi.fn();
    account({ rpc, onDisconnected });
    await click(/^Sign out and disconnect$/);
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: false });
    expect(onDisconnected).not.toHaveBeenCalled();
  });
});

describe("StorageSection refresh, link and signed-out state", () => {
  const section = () =>
    screen
      .getByRole("heading", { name: "Tracker" })
      .closest("section") as HTMLElement;
  const refreshBtn = () =>
    within(section()).getByRole("button", {
      name: /Refresh/,
    }) as HTMLButtonElement;

  it("links the sheet name to the spreadsheet", () => {
    storage();
    const a = screen.getByRole("link", { name: "My tracker" });
    expect(a.getAttribute("href")).toBe(
      "https://docs.google.com/spreadsheets/d/sheet1/edit",
    );
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noreferrer");
  });

  it("does not link when the backend is not google-sheets", () => {
    storage({ snapshot: snap({ backend: null }) });
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("Refresh is in the Storage section, calls tracker.refresh and is disabled while it runs", async () => {
    let finish!: () => void;
    const rpc = vi.fn(
      () =>
        new Promise((r) => {
          finish = () => r(snap());
        }),
    );
    storage({ rpc });
    await fireEvent.click(refreshBtn());
    expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
    expect(refreshBtn().disabled).toBe(true);
    finish();
    await vi.waitFor(() => expect(refreshBtn().disabled).toBe(false));
  });

  it("shows the error when the refresh throws", async () => {
    storage({
      rpc: vi.fn(async () => {
        throw new Error("Worker unavailable");
      }),
    });
    await fireEvent.click(refreshBtn());
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Worker unavailable");
  });

  it("AuthExpired: calm status, no alert; Sign in, no Refresh/Switch/Sign out, no sheet link", () => {
    storage({
      snapshot: snap({
        error: { code: "AuthExpired", message: "Sign in again." },
        stale: true,
        pendingWrites: 2,
        waitingWrites: 2,
      }),
    });
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(screen.queryByText(/Sign in again\./)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(
      "Signed out of Google. Sign in to sync with your tracker.",
    );
    expect(
      screen.queryByRole("button", { name: /^Sign out and disconnect$/ }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /^Sign in$/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Switch/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Refresh/ })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("My tracker")).toBeTruthy();
    expect(screen.getByText(/2 changes waiting to be saved/)).toBeTruthy();
  });

  it("other errors still show as an alert", () => {
    storage({
      snapshot: snap({ error: { code: "Offline", message: "No connection" } }),
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "Can't reach Google right now. Check your connection and try again.",
    );
  });
});

describe("AccountSection", () => {
  it("sits under its own heading and has the sign-out button", () => {
    account();
    expect(screen.getByRole("heading", { name: "Account" })).toBeTruthy();
    expect(screen.getByText("Signed in with Google.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Sign out and disconnect$/ }),
    ).toBeTruthy();
  });

  it("AuthExpired: says signed out of Google", () => {
    account({
      snapshot: snap({ error: { code: "AuthExpired", message: "x" } as never }),
    });
    expect(screen.getByText("Signed out of Google.")).toBeTruthy();
    expect(screen.queryByText("Signed in with Google.")).toBeNull();
  });

  it("another backend: no Google wording", () => {
    account({ snapshot: snap({ backend: "memory" }) });
    expect(screen.queryByText(/Google\.$/)).toBeNull();
    expect(screen.getByText("Connected to a tracker.")).toBeTruthy();
  });

  it("disabled prop disables Sign out and disconnect", () => {
    account({ disabled: true });
    expect(
      (
        screen.getByRole("button", {
          name: /^Sign out and disconnect$/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("renders nothing without a tracker", () => {
    account({ snapshot: snap({ backend: null }) });
    expect(screen.queryByRole("heading", { name: "Account" })).toBeNull();
  });
});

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
    health: { read: async () => null, subscribe: () => () => {} },
    about: ABOUT,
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

const notConfigured = snap({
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
      [snap(), true],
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
    const { props } = optionsProps(snap());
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
      snap({ source: { name: "A", id: "1" } }),
    );
    render(App, props as never);
    await screen.findByText("A");
    push(snap({ source: { name: "B", id: "2" } }));
    expect(await screen.findByText("B")).toBeTruthy();
  });

  it("Switch re-enters onboarding at sign-in; Cancel returns to the sections", async () => {
    const { props } = optionsProps(snap());
    render(App, props as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /Switch/ }),
    );
    expect(
      screen.getByRole("button", { name: /Sign in with Google/ }),
    ).toBeTruthy();
    await click(/Cancel/);
    expect(
      await screen.findByRole("heading", { name: "Tracker" }),
    ).toBeTruthy();
  });

  it("switching with pending writes opens the board after Open board", async () => {
    const { props, rpc } = optionsProps(snap({ pendingWrites: 4 }));
    props.services.pick.spreadsheet.mockResolvedValue({
      fileId: "f1",
      name: "Other",
    });
    rpc.mockImplementation(async (m: string, params?: unknown) => {
      if (m === "tracker.load") return snap({ pendingWrites: 4 });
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
        return snap({ source: { name: "Other", id: "sheet2" } });
      }
      return done;
    });
    render(App, props as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: /Switch/ }),
    );
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    await screen.findByRole("button", { name: /Discard and continue/ });
    await click(/Discard and continue/);
    await screen.findByText("All set");
    await click(/Open board/);
    expect(await screen.findByRole("main", { name: "Board" })).toBeTruthy();
  });

  it("finishing onboarding calls onOnboardingFinished once", async () => {
    const { props, rpc } = optionsProps(null, {});
    rpc.mockImplementation(async (m: string) =>
      m === "tracker.create"
        ? { snapshot: snap(), folderMoveFailed: false }
        : m === "tracker.load"
          ? notConfigured
          : done,
    );
    const onOnboardingFinished = vi.fn();
    render(App, { ...props, onOnboardingFinished } as never);
    await screen.findByRole("button", { name: /Sign in/ });
    await click(/Sign in/);
    await fireEvent.click(
      await screen.findByRole("button", { name: /Create a new tracker/ }),
    );
    await fireEvent.click(
      await screen.findByRole("button", { name: /Create tracker/ }),
    );
    await fireEvent.click(
      await screen.findByRole("button", { name: /Open board/ }),
    );
    expect(onOnboardingFinished).toHaveBeenCalledTimes(1);
  });
});
