import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";

const SEED: TrackerSnapshot = {
  backend: "google-sheets",
  source: { id: E2E_SHEET_ID, name: E2E_SHEET_NAME },
  schema: {
    columns: {
      Company: 0,
      Title: 1,
      Link: 2,
      Status: 3,
      "Added on": 4,
      "Updated on": 5,
      Salary: 6,
      Notes: 7,
    },
    extraHeaders: [],
    statusMode: "single",
    labels: [
      { label: "Saved", category: "Saved" },
      { label: "Applied", category: "Applied" },
      { label: "Rejected", category: "Closed" },
    ],
    categories: [
      { name: "Saved", color: null, meaning: "" },
      { name: "Applied", color: null, meaning: "" },
      { name: "Closed", color: null, meaning: "" },
    ],
    settings: {},
  },
  rows: [
    {
      ref: { key: "acme\u0000staff engineer", rowNumber: 2 },
      company: "Acme",
      title: "Staff Engineer",
      status: ["Saved"],
      addedOn: "2026-12-10",
      updatedOn: "2026-12-10",
      extra: {},
    },
  ],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
};

const panel = (page: Page) => page.getByRole("dialog", { name: "Job details" });

/** The board with Acme's panel open. */
async function openPanel(page: Page) {
  await page.getByRole("article").filter({ hasText: "Acme" }).click();
  await expect(panel(page)).toBeVisible();
}

test.beforeEach(async ({ board, worker }) => {
  await worker.seedTracker(SEED);
  await board.open();
});

test("Esc in the add dialog closes only the dialog; a second Esc closes the panel", async ({
  board,
}) => {
  const page = board.tab;
  await openPanel(page);
  await page.getByRole("button", { name: "Add job" }).click();
  const add = page.locator("dialog.add-dialog");
  await expect(add).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(add).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
});

test("Esc in the Updated on field does not close the panel", async ({
  board,
}) => {
  const page = board.tab;
  await openPanel(page);
  await page.getByRole("button", { name: "Change updated date" }).click();
  const input = page.getByLabel("Updated", { exact: true });
  await expect(input).toBeVisible();
  // The pencil opens the browser's calendar too; the first Esc closes only the calendar.
  await page.keyboard.press("Escape");
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await expect(panel(page)).toBeVisible();
});

test("Esc with the add dialog's status list open closes only the list", async ({
  board,
}) => {
  const page = board.tab;
  await board.addJobButton.click();
  await expect(board.addDialog).toBeVisible();
  const status = board.addDialogStatus;
  await status.open();
  await expect(status.box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(status.list).toBeHidden();
  await expect(status.button).toBeFocused();
  await expect(board.addDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(board.addDialog).toBeHidden();
});

test("Esc with the panel's status list open closes only the list", async ({
  board,
}) => {
  const page = board.tab;
  await openPanel(page);
  const status = board.panelStatus;
  await status.open();
  await expect(status.box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(status.list).toBeHidden();
  await expect(status.button).toBeFocused();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
});
