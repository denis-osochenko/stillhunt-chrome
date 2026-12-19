// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/svelte";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { toneFromColour } from "../../tracker/tone";
import { SEED_LABELS } from "../../tracker/labels";
import { renderSection } from "../../../test/helpers/services";
import PreferencesSection from "./PreferencesSection.svelte";

function snap(
  settings?: { defaultStatus?: string; freshHours?: string },
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
      ...(settings ? { settings } : {}),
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

const done = { status: "done", result: null };
const sel = (name: RegExp | string) =>
  screen.getByRole("combobox", { name }) as HTMLSelectElement;
const opts = (s: HTMLSelectElement) =>
  Array.from(s.options).map((o) => [o.value, o.textContent]);

describe("PreferencesSection", () => {
  it("default status shows the tone dot of the chosen label; None has no dot", () => {
    renderSection(PreferencesSection, {
      snapshot: snap({ defaultStatus: "Offer" }),
      rpc: vi.fn(),
    });
    const dot = () =>
      sel(/Default status/).querySelector<HTMLElement>(
        `option[value="${sel(/Default status/).value}"] [data-testid="status-dot"]`,
      );
    const offer = SEED_CATEGORIES.find((c) => c.name === "Offer");
    expect(dot()?.style.getPropertyValue("--tone-dot-light")).toBe(
      toneFromColour(offer?.color)?.light.dot,
    );
    fireEvent.change(sel(/Default status/), { target: { value: "" } });
    expect(sel(/Default status/).value).toBe("");
  });

  it("default status lists the labels under their category headings", () => {
    renderSection(PreferencesSection, {
      snapshot: snap({ defaultStatus: "Offer" }),
      rpc: vi.fn(),
    });
    const s = sel(/Default status/);
    const groups = Array.from(s.querySelectorAll("optgroup"));
    expect(groups.map((g) => g.getAttribute("label"))).toEqual([
      ...new Set(SEED_LABELS.filter((l) => l.category).map((l) => l.category)),
    ]);
    for (const g of groups)
      expect(
        Array.from(g.querySelectorAll("option")).map((o) => o.value),
      ).toEqual(
        SEED_LABELS.filter((l) => l.category === g.getAttribute("label")).map(
          (l) => l.label,
        ),
      );
    // None stays outside any group, first.
    expect(s.querySelector(':scope > option[value=""]')).not.toBeNull();
  });

  it("a label with no or an unknown category is listed under In progress, like the add form", () => {
    const base = snap({ defaultStatus: "" });
    renderSection(PreferencesSection, {
      snapshot: {
        ...base,
        schema: {
          ...(base.schema as NonNullable<typeof base.schema>),
          labels: [
            ...SEED_LABELS,
            { label: "Bare", category: "" },
            { label: "Lost", category: "No such category" },
          ],
        },
      },
      rpc: vi.fn(),
    });
    const group = (name: string) =>
      Array.from(sel(/Default status/).querySelectorAll("optgroup"))
        .find((g) => g.getAttribute("label") === name)
        ?.querySelectorAll("option");
    const inProgress = Array.from(group("In progress") ?? []).map(
      (o) => o.value,
    );
    expect(inProgress).toEqual(expect.arrayContaining(["Bare", "Lost"]));
    expect(
      sel(/Default status/).querySelector(':scope > option[value="Bare"]'),
    ).toBeNull();
  });

  it("the two fields stack in one column below 720px", () => {
    const css = readFileSync(
      "src/ui/options/PreferencesSection.svelte",
      "utf8",
    );
    expect(css).toMatch(
      /@media \(max-width: 719px\)\s*{\s*\.fields\s*{\s*grid-template-columns: minmax\(0, 1fr\)/,
    );
  });

  it("default status select lists labels and None; value is the resolved label", () => {
    renderSection(PreferencesSection, {
      snapshot: snap({ defaultStatus: "applied" }),
      rpc: vi.fn(),
    });
    const s = sel(/Default status/);
    expect(opts(s)[0]).toEqual(["", "None"]);
    expect(opts(s).map((o) => o[0])).toContain("Applied");
    expect(s.value).toBe("Applied");
  });

  it("no stored default selects Saved; empty selects None", () => {
    const { unmount } = renderSection(PreferencesSection, {
      snapshot: snap(),
      rpc: vi.fn(),
    });
    expect(sel(/Default status/).value).toBe("Saved");
    unmount();
    renderSection(PreferencesSection, {
      snapshot: snap({ defaultStatus: "" }),
      rpc: vi.fn(),
    });
    expect(sel(/Default status/).value).toBe("");
  });

  it("an invalid stored status shows the note and selects None", () => {
    renderSection(PreferencesSection, {
      snapshot: snap({ defaultStatus: "Nope" }),
      rpc: vi.fn(),
    });
    expect(
      screen.getByText('"Nope" in the Settings tab is not a status label.'),
    ).not.toBeNull();
    expect(sel(/Default status/).value).toBe("");
  });

  it("fresh select has the presets; default is 12 hours", () => {
    renderSection(PreferencesSection, { snapshot: snap(), rpc: vi.fn() });
    const s = sel(/Fresh posts/);
    expect(opts(s)).toEqual([
      ["6", "6 hours"],
      ["12", "12 hours"],
      ["24", "24 hours"],
      ["48", "48 hours"],
      ["72", "72 hours"],
      ["168", "7 days"],
    ]);
    expect(s.value).toBe("12");
  });

  it("a valid non-preset value is an extra option", () => {
    renderSection(PreferencesSection, {
      snapshot: snap({ freshHours: "30" }),
      rpc: vi.fn(),
    });
    const s = sel(/Fresh posts/);
    expect(opts(s)).toContainEqual(["30", "30 hours"]);
    expect(s.value).toBe("30");
  });

  it("an invalid stored window shows the note and uses 12", () => {
    renderSection(PreferencesSection, {
      snapshot: snap({ freshHours: "abc" }),
      rpc: vi.fn(),
    });
    expect(
      screen.getByText(
        '"abc" in the Settings tab is not a number of hours from 1 to 168; using 12.',
      ),
    ).not.toBeNull();
    expect(sel(/Fresh posts/).value).toBe("12");
  });

  it("changing a select sends tracker.setSetting", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(PreferencesSection, { snapshot: snap(), rpc });
    fireEvent.change(sel(/Fresh posts/), { target: { value: "24" } });
    expect(rpc).toHaveBeenCalledWith("tracker.setSetting", {
      key: "freshHours",
      value: "24",
    });
    await waitFor(() => expect(sel(/Fresh posts/).disabled).toBe(false));
    fireEvent.change(sel(/Default status/), { target: { value: "" } });
    expect(rpc).toHaveBeenCalledWith("tracker.setSetting", {
      key: "defaultStatus",
      value: "",
    });
  });

  it("a failed write shows the reason and restores the value", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "ReadOnly", message: "This spreadsheet is view-only." },
    }));
    renderSection(PreferencesSection, { snapshot: snap(), rpc });
    fireEvent.change(sel(/Fresh posts/), { target: { value: "24" } });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "Could not save: This spreadsheet is view-only.",
      ),
    );
    expect(sel(/Fresh posts/).value).toBe("12");
  });

  it("a queued write says it will be saved later and keeps the value", async () => {
    const rpc = vi.fn(async () => ({
      status: "queued",
      error: { code: "Network", message: "offline" },
    }));
    renderSection(PreferencesSection, { snapshot: snap(), rpc });
    fireEvent.change(sel(/Fresh posts/), { target: { value: "24" } });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "will be saved when the tracker is reachable",
      ),
    );
    expect(sel(/Fresh posts/).value).toBe("24");
  });

  it("read-only shows plain text and no selects", () => {
    renderSection(PreferencesSection, {
      snapshot: snap({ freshHours: "12" }, { readOnly: true }),
      rpc: vi.fn(),
    });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Default status: Saved")).not.toBeNull();
    expect(screen.getByText("Fresh posts: 12 hours")).not.toBeNull();
  });

  it("read-only shows None for an empty default", () => {
    renderSection(PreferencesSection, {
      snapshot: snap({ defaultStatus: "" }, { readOnly: true }),
      rpc: vi.fn(),
    });
    expect(screen.getByText("Default status: None")).not.toBeNull();
  });

  it("a pick follows later snapshots and does not outlive a tracker switch", async () => {
    const rpc = vi.fn(async () => done);
    const r = renderSection(PreferencesSection, { snapshot: snap(), rpc });
    fireEvent.change(sel(/Fresh posts/), { target: { value: "24" } });
    await waitFor(() => expect(sel(/Fresh posts/).disabled).toBe(false));
    expect(sel(/Fresh posts/).value).toBe("24");
    await r.rerender({
      snapshot: snap({ freshHours: "48" }, { loadedAt: 2 }),
    } as never);
    expect(sel(/Fresh posts/).value).toBe("48");
    await r.rerender({
      snapshot: snap(undefined, {
        loadedAt: 3,
        source: { name: "Other", id: "sheet2" },
      }),
    } as never);
    expect(sel(/Fresh posts/).value).toBe("12");
  });

  it("a pick stays while the save is in flight", async () => {
    let finish!: (v: unknown) => void;
    const rpc = vi.fn(() => new Promise((r) => (finish = r)));
    const r = renderSection(PreferencesSection, { snapshot: snap(), rpc });
    fireEvent.change(sel(/Default status/), { target: { value: "Offer" } });
    await r.rerender({ snapshot: snap() } as never);
    expect(sel(/Default status/).value).toBe("Offer");
    finish(done);
    await waitFor(() => expect(sel(/Default status/).disabled).toBe(false));
    await r.rerender({
      snapshot: snap({ defaultStatus: "Offer" }, { loadedAt: 2 }),
    } as never);
    expect(sel(/Default status/).value).toBe("Offer");
    expect(sel(/Fresh posts/).value).toBe("12");
  });
});
