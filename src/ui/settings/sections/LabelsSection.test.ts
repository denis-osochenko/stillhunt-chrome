// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { toneFromColour } from "@/tracker/tone";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import {
  clickButton,
  doneOutcome,
  settingsSnap,
} from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import LabelsSection from "./LabelsSection.svelte";

const done = doneOutcome();

describe("LabelsSection", () => {
  it("groups labels by the sheet's categories, read-only; uncategorised ones separately", () => {
    const snapshot = settingsSnap();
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

  it("an empty label shows the empty error", async () => {
    const rpc = vi.fn();
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc });
    await clickButton(/Add label/);
    expect(screen.getByText("Label cannot be empty.")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a label that already exists is refused inline", async () => {
    const rpc = vi.fn();
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc });
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: "  hr   SCREENING " },
    });
    await clickButton(/Add label/);
    expect(screen.getByText(/already exists/)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("adds a custom label with its category, then clears the form", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc });
    const name = screen.getByLabelText(/New label/) as HTMLInputElement;
    await fireEvent.input(name, { target: { value: "Phone chat" } });
    // happy-dom does not apply `select.value = ...`; selecting the option does.
    const select = screen.getByLabelText(/Category/) as HTMLSelectElement;
    must(select.options[3]).selected = true; // In progress
    await fireEvent.change(select);
    await clickButton(/Add label/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [
        {
          label: "Phone chat",
          category: "In progress",
        },
      ],
    });
    await until(() => expect(name.value).toBe(""));
  });

  it("adds the name without what nobody can see in it", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc });
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: " Phone\u0002  chat " },
    });
    await clickButton(/Add label/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [expect.objectContaining({ label: "Phone chat" })],
    });
  });

  it("the Category select shows the tone dot of the chosen category", async () => {
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc: vi.fn() });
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
    const snapshot = settingsSnap();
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
    const snapshot = settingsSnap();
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
        screen
          .getAllByText(name)
          .map((e) => e.closest<HTMLElement>(".sh-pill"))
          .find((e) => e !== null),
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
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc: vi.fn() });
    expect(
      screen.getByText(
        "Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your sheet and tints its rows and status pills.",
      ),
    ).toBeTruthy();
  });

  it("shows no job counts anywhere, even with rows", () => {
    const rpc = vi.fn(async () => done);
    const snapshot = settingsSnap();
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
    expect(screen.getByText("Mystery")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d jobs/);
    expect(document.querySelector(".count")).toBeNull();
    expect(screen.queryByText(/Counts show/)).toBeNull();
    expect(screen.getByText(/Row colours are set per category/)).toBeTruthy();
  });

  it("the picker and groups follow user-defined categories", async () => {
    const rpc = vi.fn(async () => done);
    const snapshot = settingsSnap();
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
    await clickButton(/Add label/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Coffee", category: "Interviewing" }],
    });
  });

  it("a chosen category that vanishes from the snapshot falls back to the first", async () => {
    const rpc = vi.fn(async () => done);
    const snapshot = settingsSnap();
    const { rerender } = renderSection(LabelsSection, { snapshot, rpc });
    const select = screen.getByLabelText(/Category/) as HTMLSelectElement;
    must(select.options[3]).selected = true; // In progress
    await fireEvent.change(select);
    const renamed = settingsSnap();
    must(renamed.schema).categories = SEED_CATEGORIES.map((c) =>
      c.name === "In progress" ? { ...c, name: "Won" } : c,
    );
    await rerender({ snapshot: renamed } as never);
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: "Coffee" },
    });
    await clickButton(/Add label/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Coffee", category: "Offer" }],
    });
  });

  it("an unknown label found in the data has an Add button that files it under In progress", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(LabelsSection, {
      snapshot: settingsSnap({ unknownLabels: ["Ghosted"] }),
      rpc,
    });
    expect(screen.getByText("Ghosted")).toBeTruthy();
    expect(
      screen.getByText(
        "These are not in your label list yet. Add puts a label under In progress.",
      ),
    ).toBeTruthy();
    await clickButton(/^Add Ghosted$/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Ghosted", category: "In progress" }],
    });
  });

  it("Add for an unknown label falls back to the first category without In progress", async () => {
    const rpc = vi.fn(async () => done);
    const snapshot = settingsSnap();
    must(snapshot.schema).categories = [
      { name: "Interviewing", color: null, meaning: "" },
      { name: "Done", color: null, meaning: "" },
    ];
    snapshot.unknownLabels = ["Ghosted"];
    renderSection(LabelsSection, { snapshot, rpc });
    await clickButton(/^Add Ghosted$/);
    expect(rpc).toHaveBeenCalledWith("tracker.addLabels", {
      defs: [{ label: "Ghosted", category: "Interviewing" }],
    });
  });

  it("with zero categories the form is disabled and unknown labels get no Add button", async () => {
    const rpc = vi.fn();
    const snapshot = settingsSnap();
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
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc: vi.fn() });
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
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc });
    await fireEvent.input(screen.getByLabelText(/New label/), {
      target: { value: "Coffee" },
    });
    await clickButton(/Add label/);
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
      snapshot: settingsSnap({ unknownLabels: ["Ghosted"] }),
      rpc,
    });
    await clickButton(/^Add Ghosted$/);
    expect(await screen.findByText(/Too many labels/)).toBeTruthy();
  });

  it("shows a thrown RPC error", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("Worker unavailable");
    });
    renderSection(LabelsSection, {
      snapshot: settingsSnap({ unknownLabels: ["Ghosted"] }),
      rpc,
    });
    await clickButton(/^Add Ghosted$/);
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Worker unavailable");
  });

  it("Enter adds the label", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc });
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
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc });
    const input = screen.getByLabelText(/New label/);
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    await fireEvent.input(input, { target: { value: "a, b" } });
    await fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const id = input.getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    const msg = document.getElementById(id as string);
    expect(msg?.textContent).toBe(
      "Label cannot contain a comma, semicolon or line break.",
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it("the status and alert regions exist before any message", () => {
    renderSection(LabelsSection, { snapshot: settingsSnap(), rpc: vi.fn() });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("");
  });
});

describe("raw error text never reaches the page", () => {
  const RAW = "fetch failed: https://sheets.example/v4/x";

  it("Labels: a failed outcome shows the copy, not the message", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "NotFound", message: RAW },
    }));
    renderSection(LabelsSection, {
      snapshot: settingsSnap({ unknownLabels: ["Ghosted"] }),
      rpc,
    });
    await clickButton(/^Add Ghosted$/);
    await until(() =>
      expect(screen.getByRole("status").textContent).toMatch(
        /no longer exists/,
      ),
    );
    expect(document.body.textContent).not.toContain(RAW);
  });
});

describe("read-only tracker (add-page HLD §8)", () => {
  it("labels hide the add form and the found-label Add buttons", () => {
    renderSection(LabelsSection, {
      snapshot: settingsSnap({ readOnly: true, unknownLabels: ["Ghosted"] }),
      rpc: vi.fn(),
    });
    expect(screen.queryByRole("button", { name: "Add label" })).toBeNull();
    expect(screen.queryByText("Add a label")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add Ghosted" })).toBeNull();
    expect(screen.getByText(/Ghosted/)).not.toBeNull();
  });

  it("an editable tracker keeps the add form and Add buttons", () => {
    renderSection(LabelsSection, {
      snapshot: settingsSnap({ unknownLabels: ["Ghosted"] }),
      rpc: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Add label" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Add Ghosted" })).not.toBeNull();
  });
});
