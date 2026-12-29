// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  card,
  mount,
  mountPanel,
  openAcme,
  panelRow,
  snap,
} from "@@/test/helpers/board";
import { renderSection } from "@@/test/helpers/services";
import { reduceMotion } from "@@/test/helpers/motion";
import { until } from "@@/test/helpers/until";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { TrackerRow } from "@/tracker/types";
import Toasts from "./Toasts.svelte";

beforeEach(async () => {
  reduceMotion();
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NAME = "Job tracker 2026-12.xlsx";
const excel = (
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot =>
  snap(rows, { backend: "excel", source: { name: NAME, id: "f1" }, ...over });
const rows = () => [panelRow("Acme", ["Saved"], 2, { title: "Engineer" })];
const noCopy = (error: TrackerSnapshot["error"]) =>
  excel([], {
    schema: null,
    loadedAt: null,
    stale: true,
    readOnly: true,
    error,
  });

describe("Board of an Excel tracker", () => {
  it("shows the file name as plain text and reloads from the file", async () => {
    mount(excel(rows()));
    const name = await screen.findByText(NAME);
    expect(name.getAttribute("title")).toBe(NAME);
    expect(screen.queryByRole("link", { name: new RegExp(NAME) })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Refresh" }).getAttribute("data-tip"),
    ).toBe("Reload from file");
  });

  it("offers Allow after a first load without access or a copy", async () => {
    mount(noCopy({ code: "FileAccess", message: "x" }));
    await screen.findByRole("button", { name: "Allow" });
    expect(screen.queryByText(/your sheet|view-only/)).toBeNull();
  });

  it("offers Set up again after a failed first load", async () => {
    mount(
      noCopy({
        code: "FileProblem",
        message: "x",
        problem: { kind: "missing" },
      }),
    );
    await screen.findByRole("link", { name: "Set up again" });
    expect(screen.getByRole("alert").textContent).toContain(
      `Can't use “${NAME}”: it was moved, renamed or deleted.`,
    );
    expect(screen.queryByText(/your sheet|view-only/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
  });

  it("offers no link to a sheet in the card menu or the panel", async () => {
    mount(excel(rows()));
    await screen.findByText("Acme");
    await fireEvent.click(
      card("Acme").querySelector('[aria-label="Card menu"]') as HTMLElement,
    );
    await screen.findByRole("menuitem", { name: "Open details" });
    expect(screen.queryByText(/Open row in sheet/)).toBeNull();
    await openAcme();
    expect(screen.queryByText(/Open row in sheet/)).toBeNull();
  });

  it("says file for a duplicate row", async () => {
    mount(
      excel([...rows(), panelRow("Acme", ["Saved"], 3, { title: "Engineer" })]),
    );
    const marks = await screen.findAllByText("Duplicate row");
    expect(marks[0]?.getAttribute("title")).toBe(
      "Two rows share this company and title. Edit one of them here or in the file.",
    );
  });

  it("says file in the panel's cell notes", async () => {
    mountPanel(
      excel([
        panelRow("Acme", ["Saved"], 2, {
          extra: { Score: "3", Sum: "4" },
          typed: ["Score"],
          formulas: ["Sum"],
        }),
      ]),
    );
    await openAcme();
    expect(screen.getByText("Number or date in the file")).toBeTruthy();
    expect(
      screen.getByText(
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      ),
    ).toBeTruthy();
  });

  it("says the file changed on a panel conflict, and keeps typed text when the file fails", async () => {
    const s = excel(rows());
    let answer: unknown = {
      status: "failed",
      error: {
        code: "Conflict",
        message: "c",
        current: { Salary: "200k" },
      },
    };
    const h = mountPanel(s, { "tracker.updateCells": () => answer });
    await openAcme();
    const salary = () => screen.getByLabelText("Salary") as HTMLInputElement;
    await fireEvent.input(salary(), { target: { value: "150k" } });
    await fireEvent.blur(salary());
    await screen.findByText("Changed in the file.");

    h.set({
      ...s,
      readOnly: true,
      stale: true,
      error: { code: "FileProblem", message: "x", problem: { kind: "busy" } },
    });
    answer = {
      status: "failed",
      error: { code: "FileProblem", message: "another program is using it" },
    };
    await fireEvent.input(salary(), { target: { value: "175k" } });
    await fireEvent.blur(salary());
    await screen.findByText(
      "Can't use the file: another program is using it.",
      {
        selector: "p",
      },
    );
    await until(() =>
      expect(screen.getByRole("dialog").textContent).toContain("175k"),
    );
  });

  it("says the file changed when a move meets a conflict", async () => {
    mountPanel(excel(rows()), {
      "tracker.setStatus": () => ({
        status: "failed",
        error: { code: "Conflict", message: "c" },
      }),
    });
    await screen.findByText("Acme");
    await fireEvent.click(
      card("Acme").querySelector('[aria-label="Card menu"]') as HTMLElement,
    );
    await fireEvent.click(
      await screen.findByRole("menuitem", { name: /All statuses/ }),
    );
    await fireEvent.click(
      await screen.findByRole("menuitem", { name: /^Applied/ }),
    );
    await screen.findByText(
      "Acme changed in the file. Showing its current status.",
    );
  });
});

describe("Toasts of an Excel tracker", () => {
  it.each([
    [false, 1],
    [true, 0],
  ])("read-only %s: %i Undo buttons", (readOnly, count) => {
    renderSection(Toasts as never, {
      ctl: {
        snapshot: excel([], { readOnly }),
        toast: { id: 1, text: "Moved Acme to Applied", undo: true },
      },
    });
    expect(screen.queryAllByRole("button", { name: "Undo" })).toHaveLength(
      count,
    );
  });
});
