import { readFileSync } from "node:fs";
// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "../../service/snapshot";
import type { TrackerRow } from "../../tracker/types";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { SEED_LABELS } from "../../tracker/labels";
import { renderSection } from "../../../test/helpers/services";
import StatusModeSection from "./StatusModeSection.svelte";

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

describe("StatusModeSection styles", () => {
  it("never resets the margin of its alert, so the History to Single warning keeps its gap below the choices", () => {
    const source = readFileSync(
      "src/ui/options/StatusModeSection.svelte",
      "utf8",
    );
    const style = /<style>([\s\S]*?)<\/style>/.exec(source)?.[1] ?? "";
    // A bare `p { margin: 0 }` is more specific than the global [role="alert"] rule and glues the warning to the choices.
    expect(style).not.toMatch(/(^|\n)\s*p\s*{/);
  });
});
