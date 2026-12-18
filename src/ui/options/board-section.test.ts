// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { toneFromColour } from "../../tracker/tone";
import { SEED_LABELS } from "../../tracker/labels";
import { must } from "../../../test/helpers/must";
import { renderSection } from "../../../test/helpers/services";
import BoardSection from "./BoardSection.svelte";
import Options from "./Options.svelte";

function snap(
  settings?: { boardColumns?: string; staleDays?: string },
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
const rows = () => Array.from(document.querySelectorAll(".order .orow"));
const names = () =>
  rows().map((r) => r.querySelector(".name")?.textContent?.trim() ?? "");
const sel = () =>
  screen.getByLabelText(/Mark a job stale after/) as HTMLSelectElement;
const move = (label: RegExp) =>
  fireEvent.click(screen.getByRole("button", { name: label }));

describe("BoardSection", () => {
  it("shows the section, its lead and the column order list", () => {
    renderSection(BoardSection, { snapshot: snap(), rpc: vi.fn() });
    expect(screen.getByRole("heading", { name: "Board" })).not.toBeNull();
    expect(
      screen.getByText(
        "Column order and when a job needs a nudge. Saved in your sheet.",
      ),
    ).not.toBeNull();
    expect(names()).toEqual([
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ]);
  });

  it("each row has its category colour square; the last row carries the tag", () => {
    renderSection(BoardSection, { snapshot: snap(), rpc: vi.fn() });
    const swatch = (name: string) =>
      rows()
        .find((r) => r.querySelector(".name")?.textContent === name)
        ?.querySelector<HTMLElement>(".swatch");
    const saved = must(SEED_CATEGORIES.find((c) => c.name === "Saved"));
    const tone = must(toneFromColour(saved.color));
    for (const mode of ["light", "dark"] as const)
      expect(
        swatch("Saved")?.style.getPropertyValue(`--tone-dot-${mode}`),
      ).toBe(tone[mode].dot);
    // Applied has no sheet colour: the neutral dot, no custom properties.
    expect(swatch("Applied")?.getAttribute("style")).toBeNull();
    const last = rows()[rows().length - 1];
    expect(last?.querySelector(".tag")?.textContent?.trim()).toBe(
      "Done column",
    );
    expect(rows()[0]?.querySelector(".tag")).toBeNull();
    const hint = must(document.getElementById("board-order-hint"));
    expect(hint.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "The last column is your done column: it starts folded on the board, and its jobs are never marked stale.",
    );
    expect(
      screen
        .getByRole("list", { name: "Column order" })
        .getAttribute("aria-describedby"),
    ).toBe("board-order-hint");
  });

  it("the first up and the last down are disabled", () => {
    renderSection(BoardSection, { snapshot: snap(), rpc: vi.fn() });
    expect(
      (
        screen.getByRole("button", {
          name: "Move Saved up",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Move Closed down",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Move Saved down",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      (
        screen.getByRole("button", {
          name: "Move Closed up",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("an arrow sends the whole new order", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(BoardSection, { snapshot: snap(), rpc });
    move(/Move Saved down/);
    expect(rpc).toHaveBeenCalledWith("tracker.setSetting", {
      key: "boardColumns",
      value: "Applied, Saved, In progress, Offer, Closed",
    });
    await waitFor(() =>
      expect(names()).toEqual([
        "Applied",
        "Saved",
        "In progress",
        "Offer",
        "Closed",
      ]),
    );
  });

  it("a failed write puts the order back", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "ReadOnly", message: "This spreadsheet is view-only." },
    }));
    renderSection(BoardSection, { snapshot: snap(), rpc });
    move(/Move Saved down/);
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "Could not save: This spreadsheet is view-only.",
      ),
    );
    expect(names()).toEqual([
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ]);
  });

  it("a drag row sends the whole order with the dragged row at the drop", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(BoardSection, { snapshot: snap(), rpc });
    const first = must(rows()[0]);
    const last = must(rows()[rows().length - 1]);
    const dataTransfer = {
      setData: vi.fn(),
      getData: vi.fn(() => ""),
      dropEffect: "",
    };
    fireEvent.dragStart(first, { dataTransfer });
    fireEvent.dragOver(last, { dataTransfer });
    fireEvent.drop(last, { dataTransfer });
    expect(rpc).toHaveBeenCalledWith("tracker.setSetting", {
      key: "boardColumns",
      value: "Applied, In progress, Offer, Closed, Saved",
    });
  });

  it("the stale select offers the choices and sends the value", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(BoardSection, { snapshot: snap(), rpc });
    expect(
      Array.from(sel().options).map((o) => [o.value, o.textContent]),
    ).toEqual([
      ["7", "7 days"],
      ["14", "14 days"],
      ["21", "21 days"],
      ["30", "30 days"],
      ["60", "60 days"],
    ]);
    expect(sel().value).toBe("14");
    fireEvent.change(sel(), { target: { value: "30" } });
    expect(rpc).toHaveBeenCalledWith("tracker.setSetting", {
      key: "staleDays",
      value: "30",
    });
  });

  it("a pick stays while the save is in flight", async () => {
    let finish!: (v: unknown) => void;
    const rpc = vi.fn(() => new Promise((r) => (finish = r)));
    const r = renderSection(BoardSection, { snapshot: snap(), rpc });
    fireEvent.change(sel(), { target: { value: "30" } });
    await r.rerender({ snapshot: snap() } as never);
    expect(sel().value).toBe("30");
    finish(done);
    await waitFor(() => expect(sel().disabled).toBe(false));
    expect(sel().value).toBe("30");
    await r.rerender({
      snapshot: snap({ staleDays: "30" }, { loadedAt: 2 }),
    } as never);
    expect(sel().value).toBe("30");
    await r.rerender({
      snapshot: snap({ staleDays: "7" }, { loadedAt: 3 }),
    } as never);
    expect(sel().value).toBe("7");
  });

  it("a failed stale save drops the pick and shows the message", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "ReadOnly", message: "This spreadsheet is view-only." },
    }));
    renderSection(BoardSection, { snapshot: snap(), rpc });
    fireEvent.change(sel(), { target: { value: "30" } });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("view-only"),
    );
    expect(sel().value).toBe("14");
  });

  it("a category with a comma is sent quoted and listed whole", async () => {
    const rpc = vi.fn(async () => done);
    const categories = [
      ...SEED_CATEGORIES,
      { name: "Rejected, ghosted", color: "" },
    ];
    const s = snap();
    renderSection(BoardSection, {
      snapshot: {
        ...s,
        schema: { ...must(s.schema), categories },
      },
      rpc,
    });
    expect(names()).toContain("Rejected, ghosted");
    move(/Move Saved down/);
    const call = rpc.mock.calls[0] as unknown as [
      string,
      { key: string; value: string },
    ];
    expect(call[1].key).toBe("boardColumns");
    expect(call[1].value).toContain('"Rejected, ghosted"');
    await waitFor(() => expect(names()).toContain("Rejected, ghosted"));
    expect(names()).toHaveLength(6);
  });

  it("a valid sheet value outside the choices is an extra option", () => {
    renderSection(BoardSection, {
      snapshot: snap({ staleDays: "10" }),
      rpc: vi.fn(),
    });
    expect(Array.from(sel().options).map((o) => o.value)).toEqual([
      "7",
      "10",
      "14",
      "21",
      "30",
      "60",
    ]);
    expect(sel().value).toBe("10");
  });

  it("an invalid sheet value shows the note and selects 14", () => {
    renderSection(BoardSection, {
      snapshot: snap({ staleDays: "abc" }),
      rpc: vi.fn(),
    });
    expect(
      screen.getByText(
        '"abc" in the Settings tab is not a number of days from 1 to 365; using 14.',
      ),
    ).not.toBeNull();
    expect(sel().value).toBe("14");
  });

  it("read-only shows plain text and no controls", () => {
    renderSection(BoardSection, {
      snapshot: snap({ staleDays: "21" }, { readOnly: true }),
      rpc: vi.fn(),
    });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(
      screen.getByText(
        "Column order: Saved, Applied, In progress, Offer, Closed",
      ),
    ).not.toBeNull();
    expect(screen.getByText("Mark a job stale after: 21 days")).not.toBeNull();
  });
});

describe("Settings view order", () => {
  it("mounts Appearance right after Tracker and Board right after Adding jobs", () => {
    renderSection(Options, {
      snapshot: snap(),
      layoutChangedOn: null,
      onSwitch: vi.fn(),
      onDisconnected: vi.fn(),
      rpc: vi.fn(),
    });
    const headings = Array.from(document.querySelectorAll("h2")).map((h) =>
      (h.textContent ?? "").trim(),
    );
    const jobs = headings.indexOf("Adding jobs");
    expect(jobs).toBeGreaterThanOrEqual(0);
    expect(headings[jobs + 1]).toBe("Board");
    expect(headings[headings.indexOf("Tracker") + 1]).toBe("Appearance");
  });
});
