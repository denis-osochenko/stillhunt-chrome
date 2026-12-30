// @vitest-environment happy-dom
/** Excel PRD §7 and §8: the board shows the file name, no links, and is read-only when the file cannot be used. */
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { fileProblem } from "@/backends/excel/problem";
import { toErrorInfo } from "@/errors";
import {
  ACME,
  card,
  mountPanel,
  NOW,
  panelField,
  panelRow,
  snap,
} from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";

const NAME = "Job tracker 2026-12.xlsx";
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  reduceMotion();
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const file = (over = {}, rows = [ACME()]) =>
  snap(rows, {
    backend: "excel",
    source: { id: "f1", name: NAME },
    mainTabId: 1,
    ...over,
  });
const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });
const shown = () => waitFor(() => card("Acme"));

it("the header has the file name as text, with the full name as tooltip", async () => {
  mountPanel(file());
  await shown();
  expect(screen.getByText(NAME).getAttribute("title")).toBe(NAME);
  expect(screen.queryByRole("link")).toBeNull();
  expect(button("Refresh")?.getAttribute("data-tip")).toBe("Reload from file");
});

it("the card menu and the panel have no link to the row", async () => {
  mountPanel(file());
  await shown();
  await fireEvent.click(
    within(card("Acme")).getByRole("button", { name: /Actions|menu|More/i }),
  );
  const items = screen
    .getAllByRole("menuitem")
    .map((i) => i.textContent?.trim());
  expect(items).toContain("Open details");
  expect(items.join()).not.toMatch(/sheet/);
  await fireEvent.click(within(card("Acme")).getByText("Engineer"));
  await screen.findByRole("dialog", { name: "Job details" });
  expect(screen.queryByText(/Open row/)).toBeNull();
});

it("a problem with the file leaves a board to look at", async () => {
  mountPanel(
    file({ error: toErrorInfo(fileProblem(NAME, "missing")), stale: true }),
  );
  await shown();
  expect(
    screen.getByText(
      `Can't use “${NAME}”: it was moved, renamed or deleted. Showing the copy from 14:05.`,
    ),
  ).toBeTruthy();
  expect(button("Set up again")).toBeTruthy();
  expect(button("Add job")).toBeNull();
  expect(card("Acme").getAttribute("draggable")).toBeNull();
  await fireEvent.click(within(card("Acme")).getByText("Engineer"));
  await screen.findByRole("dialog", { name: "Job details" });
  expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
  expect(button(/Change updated date/)).toBeNull();
});

it("the notes in the panel speak of the file", async () => {
  mountPanel(
    file({}, [{ ...ACME(), formulas: ["Salary"], typed: ["Source"] }]),
    {
      "tracker.updateCells": () => ({
        status: "failed",
        error: { code: "Conflict", message: "x", current: { Notes: "theirs" } },
      }),
    },
  );
  await shown();
  await fireEvent.click(within(card("Acme")).getByText("Engineer"));
  await screen.findByRole("dialog", { name: "Job details" });
  expect(
    screen.getByText(
      "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
    ),
  ).toBeTruthy();
  expect(screen.getByText("Number or date in the file")).toBeTruthy();
  const notes = panelField("Notes");
  await fireEvent.input(notes, { target: { value: "mine" } });
  await fireEvent.blur(notes);
  expect(await screen.findByText("Changed in the file.")).toBeTruthy();
});

it("a duplicate: the card's tooltip and the add dialog's hint, without Open sheet", async () => {
  mountPanel(
    file({}, [ACME(), panelRow("Acme", ["Saved"], 3, { title: "Engineer" })]),
  );
  await waitFor(() => screen.getAllByText("Acme"));
  expect(screen.getAllByText("Duplicate row")[0]?.getAttribute("title")).toBe(
    "Two rows share this company and title. Edit one of them here or in the file.",
  );
  await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
  await fireEvent.input(await screen.findByLabelText(/^Company/), {
    target: { value: "Acme" },
  });
  await fireEvent.input(screen.getByLabelText("Title"), {
    target: { value: "Engineer" },
  });
  expect(
    screen.getByText(
      "Change the company or title to add a different role. To update this one, close this and open its card.",
    ),
  ).toBeTruthy();
  expect(button("Open sheet")).toBeNull();
});
