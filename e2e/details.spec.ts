/** My details in the built extension (my-details LLD §11). */
import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";

const LINKEDIN = "linkedin.com/in/ada";

function seed(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { id: E2E_SHEET_ID, name: E2E_SHEET_NAME },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [{ label: "Saved", category: "" }],
      categories: [],
      settings: {},
    },
    rows: [],
    unknownLabels: [],
    details: [
      { name: "Full name", value: "Ada Lovelace" },
      { name: "LinkedIn", value: LINKEDIN },
    ],
    readOnly: false,
    loadedAt: Date.now(),
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

test("copying a detail fills the clipboard and keeps the typed job", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(seed());
  await popup.open();
  await popup.company.fill("Northwind Labs");
  const button = popup.copyButton("LinkedIn");
  const before = await button.boundingBox();
  await button.click();
  await expect(popup.announcement).toContainText("LinkedIn copied");
  expect(await button.boundingBox()).toEqual(before);
  await expect(popup.company).toHaveValue("Northwind Labs");
  expect(await popup.clipboardText()).toBe(LINKEDIN);
});

test("with twelve details the popup stays within 600 px, footer and band in view", async ({
  popup,
  worker,
}) => {
  const details = Array.from({ length: 12 }, (_, i) => ({
    name: `Portfolio link ${i + 1}`,
    value: "x",
  }));
  await worker.seedTracker(seed({ details }));
  await popup.open();
  await popup.useLargestSize();
  await expect(popup.copyButton("Portfolio link 1")).toBeVisible();
  await expect(popup.addButton).toBeInViewport({ ratio: 1 });
  const edges = await popup.footEdges();
  expect(edges.footerBottom).toBeLessThanOrEqual(edges.bandTop);
  expect(edges.bandBottom).toBeLessThanOrEqual(600);
});

test("Edit brings the open page to My details, its heading focused below the bar", async ({
  appTabs,
  options,
  popup,
  worker,
}) => {
  await appTabs.closeAll();
  await worker.seedTracker(seed());
  await options.open();
  await options.scrollToEnd();
  await popup.open();
  await popup.editDetailsButton.click();
  await expect(options.section("My details")).toBeFocused();
  await expect.poll(() => options.hash).toBe("#settings");
  expect(appTabs.count()).toBe(1);
  const gap = await options.gapBelowHeader("My details");
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(24);
});

test("Add opens a new page at My details when none is open", async ({
  appTabs,
  popup,
  worker,
}) => {
  await appTabs.closeAll();
  await worker.seedTracker(seed({ details: null }));
  await popup.open();
  const opened = appTabs.nextOptions();
  await popup.addDetailsButton.click();
  const options = await opened;
  await expect(options.section("My details")).toBeFocused();
  await expect.poll(() => options.hash).toBe("#settings");
  const gap = await options.gapBelowHeader("My details");
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(24);
});

test("a value changed while Google is out of reach waits in the queue and is what the popup copies", async ({
  options,
  popup,
  worker,
}) => {
  await worker.seedTracker(seed());
  await options.open();
  const field = options.detailValue("LinkedIn");
  await field.fill("linkedin.com/in/countess");
  await field.press("Enter");
  await expect
    .poll(async () => {
      const queue = (await worker.storageGet("local", "sh:queue")) as
        unknown[] | undefined;
      return queue?.length;
    })
    .toBe(1);
  await popup.open();
  await popup.copyButton("LinkedIn").click();
  await expect(popup.announcement).toContainText("LinkedIn copied");
  expect(await popup.clipboardText()).toBe("linkedin.com/in/countess");
});

test("after the sign-in lapsed the popup still shows the details, without Edit", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(
    seed({ error: { code: "AuthExpired", message: "expired" } }),
  );
  await popup.open();
  await expect(popup.copyButton("LinkedIn")).toBeVisible();
  await expect(popup.detailsBand).toBeVisible();
  await expect(popup.editDetailsButton).toHaveCount(0);
});
