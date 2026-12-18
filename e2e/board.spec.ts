import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/snapshot";
import type { TrackerRow } from "../src/tracker/types";

const row = (n: number, company: string, title: string, label: string) =>
  ({
    ref: {
      key: `${company.toLowerCase()}\u0000${title.toLowerCase()}`,
      rowNumber: n,
    },
    company,
    title,
    status: [label],
    addedOn: "2026-12-10",
    updatedOn: "2026-12-10",
    extra: {},
  }) satisfies TrackerRow;

/** A configured tracker: Saved, Applied and Closed (the last column), one or two cards each. */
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
    row(2, "Acme", "Staff Engineer", "Saved"),
    row(3, "Globex", "Platform Engineer", "Applied"),
    row(4, "Hooli", "Backend Engineer", "Applied"),
    row(5, "Initech", "Developer", "Rejected"),
  ],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
};

test("a seeded tracker shows its columns and the last one collapsed", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.open();
  await expect(board.columnHeadings).toHaveText(["Saved", "Applied"]);
  await expect(board.card("Acme")).toBeVisible();
  await expect(board.card("Globex")).toBeVisible();
  await expect(board.collapsed("Closed")).toBeVisible();
  await expect(board.card("Initech")).toBeHidden();
  await board.collapsed("Closed").click();
  await expect(board.column("Closed")).toBeVisible();
  await expect(board.card("Initech")).toBeVisible();
});

test("search filters the cards", async ({ board, worker }) => {
  await worker.seedTracker(SEED);
  await board.open();
  await board.search.fill("globex");
  await expect(board.card("Globex")).toBeVisible();
  await expect(board.card("Acme")).toBeHidden();
  await expect(board.card("Hooli")).toBeHidden();
});

test("moving a card with its menu while offline queues a setStatus and shows Waiting to save", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.open();
  await board.card("Acme").hover();
  await board.menuButton("Acme").click();
  await expect(board.mostUsedHeading).toBeVisible();
  await board.menuItem("Applied").click();
  await expect
    .poll(
      async () => {
        const queue = await worker.storageGet("local", "sh:queue");
        if (!Array.isArray(queue)) return 0;
        return queue.filter((entry) => {
          const op = (entry as { op?: { type?: string; label?: string } }).op;
          return op?.type === "setStatus" && op.label === "Applied";
        }).length;
      },
      { timeout: 10_000 },
    )
    .toBe(1);
  await expect(board.card("Acme")).toContainText("Waiting to save");
  await expect(board.cardIn("Applied", "Acme")).toBeVisible();
});

test("the gear opens Settings and ← Board returns to the board", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.open();
  await board.settingsButton.click();
  await expect(board.settings.section("Appearance")).toBeVisible();
  await expect(board.tab).toHaveURL(/#settings$/);
  await board.settings.backToBoard.click();
  await expect(board.tab).toHaveURL(/#board$/);
  await expect(board.card("Acme")).toBeVisible();
});

test("the theme choices sit evenly spaced inside one track", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.open();
  await board.settingsButton.click();
  const [inset, ...rest] = await board.settings.themeSpacing();
  expect(inset).toBeGreaterThan(0);
  expect(rest).toEqual([inset, inset, inset]);
});

test("Appearance Dark applies to the board", async ({ board, worker }) => {
  await worker.seedTracker(SEED);
  await board.open();
  const before = await board.pageBackground();
  await board.settingsButton.click();
  await board.settings.themeChoice("Dark").click();
  await expect.poll(() => board.settings.theme()).toBe("dark");
  await board.settings.backToBoard.click();
  await expect(board.card("Acme")).toBeVisible();
  await expect.poll(() => board.theme()).toBe("dark");
  expect(await board.pageBackground()).not.toBe(before);
});

test("the popup's Open board focuses the existing board tab instead of opening another", async ({
  appTabs,
  board,
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  // The install tab (onboarding) is also an app tab; only the board's may remain.
  await appTabs.closeAll();
  await board.open();
  await board.settingsButton.click();
  await expect(board.tab).toHaveURL(/#settings$/);
  expect(appTabs.count()).toBe(1);
  await popup.open();
  await popup.openBoardButton.click();
  await expect(board.tab).toHaveURL(/#board$/);
  await expect(board.card("Acme")).toBeVisible();
  expect(appTabs.count()).toBe(1);
});

test("the popup's Open board opens the board in a new tab when none is open", async ({
  appTabs,
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await appTabs.closeAll();
  await popup.open();
  const opened = appTabs.nextBoard();
  await popup.openBoardButton.click();
  const board = await opened;
  await expect(board.tab).toHaveURL(/#board$/);
  await expect(board.card("Acme")).toBeVisible();
});

test("opening the panel as an overlay never scrolls or widens the page", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.tab.setViewportSize({ width: 1512, height: 860 });
  await board.open();
  await board.card("Acme").waitFor();
  await board.tab.evaluate(() => {
    const w = window as unknown as { frames_: number[][] };
    w.frames_ = [];
    const tick = () => {
      w.frames_.push([
        scrollX,
        document.documentElement.scrollWidth - innerWidth,
      ]);
      if (w.frames_.length < 40) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await board.card("Acme").getByText("Acme").click();
  await expect(
    board.tab.getByRole("dialog", { name: "Job details" }),
  ).toBeVisible();
  await board.tab.waitForTimeout(500);
  const frames = await board.tab.evaluate(
    () => (window as unknown as { frames_: number[][] }).frames_,
  );
  expect(Math.max(...frames.map((f) => f[0] ?? 0))).toBe(0);
  expect(Math.max(...frames.map((f) => f[1] ?? 0))).toBeLessThanOrEqual(0);
});
