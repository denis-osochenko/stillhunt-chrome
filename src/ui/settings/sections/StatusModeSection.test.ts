import { readFileSync } from "node:fs";
// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { TrackerRow } from "@/tracker/types";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { renderSection } from "@@/test/helpers/services";
import {
  clickButton,
  doneOutcome,
  settingsSnap,
} from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import StatusModeSection from "./StatusModeSection.svelte";

// The page view comes from the hash; each test starts on Settings.
beforeEach(() => {
  location.hash = "";
});

const done = doneOutcome();

const row = (status: string[], n: number): TrackerRow => ({
  ref: { key: `c${n}|t`, rowNumber: n + 1 } as never,
  company: `c${n}`,
  title: "t",
  status,
  extra: {},
});

const withMode = (statusMode: "single" | "history", rows: TrackerRow[] = []) =>
  ({
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode,
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
    },
    rows,
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
  }) as TrackerSnapshot;

describe("StatusModeSection", () => {
  it("shows an example Status cell for each mode", () => {
    renderSection(StatusModeSection, {
      snapshot: withMode("single"),
      rpc: vi.fn(),
    });
    const single = screen.getByLabelText(/Replace/)
      .parentElement as HTMLElement;
    const history = screen.getByLabelText(/Keep history/)
      .parentElement as HTMLElement;
    expect(single.textContent).toContain("Tech interview");
    expect(history.textContent).toContain(
      "Applied, Recruiter screen, Tech interview",
    );
  });

  it("lists Keep history first", () => {
    renderSection(StatusModeSection, {
      snapshot: withMode("single"),
      rpc: vi.fn(),
    });
    const first = screen.getAllByRole("radio")[0] as HTMLInputElement;
    expect(first.closest("label")?.textContent).toContain("Keep history");
  });

  it("re-selecting History hides the Single warning", () => {
    const rpc = vi.fn();
    renderSection(StatusModeSection, {
      snapshot: withMode("history", [row(["Applied", "HR screening"], 1)]),
      rpc,
    });
    fireEvent.click(screen.getByLabelText(/Replace/));
    expect(
      screen.queryByRole("button", { name: /Switch to one status per job/ }),
    ).not.toBeNull();
    fireEvent.click(screen.getByLabelText(/Keep history/));
    expect(
      screen.queryByRole("button", { name: /Switch to one status per job/ }),
    ).toBeNull();
    expect(screen.queryByText(/has a status history/)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    expect(
      (screen.getByLabelText(/Keep history/) as HTMLInputElement).checked,
    ).toBe(true);
    fireEvent.click(screen.getByLabelText(/Replace/));
    expect(
      screen.getByRole("button", { name: /Switch to one status per job/ }),
    ).not.toBeNull();
  });
});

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
    await clickButton(/Switch to one status per job/);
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
    await clickButton(/Cancel/);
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
      snapshot: settingsSnap({ schema: null }),
      rpc: vi.fn(),
    });
    expect(
      (screen.getByLabelText(/Replace/) as HTMLInputElement).disabled,
    ).toBe(true);
  });

  it("the radio stays on the new mode after a successful change", async () => {
    const rpc = vi.fn(async () => done);
    renderSection(StatusModeSection, { snapshot: settingsSnap(), rpc });
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    await until(() => expect(rpc).toHaveBeenCalled());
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
    renderSection(StatusModeSection, { snapshot: settingsSnap(), rpc });
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    await until(() =>
      expect(
        (screen.getByLabelText(/Replace/) as HTMLInputElement).checked,
      ).toBe(true),
    );
  });

  it("the status and alert regions exist before any message", () => {
    renderSection(StatusModeSection, {
      snapshot: settingsSnap(),
      rpc: vi.fn(),
    });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("");
  });
});

describe("raw error text never reaches the page", () => {
  const RAW = "fetch failed: https://sheets.example/v4/x";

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
    renderSection(StatusModeSection, { snapshot: settingsSnap(), rpc });
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    await until(() =>
      expect(screen.getByRole("status").textContent).toMatch(/refused access/),
    );
    expect(document.body.textContent).not.toContain(RAW);
    await fireEvent.click(screen.getByLabelText(/Keep history/));
    await until(() =>
      expect(screen.getByRole("status").textContent).toMatch(/Not saved yet/),
    );
    expect(document.body.textContent).not.toContain(RAW);
  });
});

describe("read-only tracker (add-page HLD §8)", () => {
  const ro = () => settingsSnap({ readOnly: true });

  it("status mode shows nothing for an unknown mode", () => {
    renderSection(StatusModeSection, {
      snapshot: settingsSnap({ readOnly: true, schema: null }),
      rpc: vi.fn(),
    });
    expect(screen.queryByText(/one status per job/)).toBeNull();
  });

  it("status mode hides the radios and shows the mode as text", () => {
    renderSection(StatusModeSection, { snapshot: ro(), rpc: vi.fn() });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText(/Replace: one status per job/)).not.toBeNull();
  });
});

describe("StatusModeSection styles", () => {
  it("never resets the margin of its alert, so the History to Single warning keeps its gap below the choices", () => {
    const source = readFileSync(
      "src/ui/settings/sections/StatusModeSection.svelte",
      "utf8",
    );
    const style = /<style>([\s\S]*?)<\/style>/.exec(source)?.[1] ?? "";
    // A bare `p { margin: 0 }` is more specific than the global [role="alert"] rule and glues the warning to the choices.
    expect(style).not.toMatch(/(^|\n)\s*p\s*{/);
  });
});
