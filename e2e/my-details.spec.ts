import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";
import type { Detail } from "../src/tracker/types";

const seed = (details: Detail[]): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { id: E2E_SHEET_ID, name: E2E_SHEET_NAME },
  schema: {
    columns: { Company: 0, Title: 1, Status: 2 },
    extraHeaders: [],
    statusMode: "single",
    labels: [{ label: "Saved", category: "Saved" }],
    categories: [{ name: "Saved", color: null, meaning: "" }],
    settings: {},
    details,
  },
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
});

test("the popup copies a detail in one click and keeps the form", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(
    seed([
      { name: "Phone", value: "+48 555 010 199" },
      { name: "Website", value: "" },
      { name: "LinkedIn", value: "https://linkedin.com/in/alex" },
    ]),
  );
  await popup.open();
  const copied = await popup.watchClipboard();
  await popup.company.fill("Globex");
  await popup.copyButton("Phone").click();
  await expect(popup.outcome).toHaveText("Phone copied");
  await popup.copyButton("LinkedIn").click();
  await expect(popup.outcome).toHaveText("LinkedIn copied");
  expect(await copied()).toEqual([
    "+48 555 010 199",
    "https://linkedin.com/in/alex",
  ]);
  await expect(popup.outcome).toHaveText("");
  await expect(popup.company).toHaveValue("Globex");
  await expect(popup.copyButton("Website")).toHaveCount(0);
});

test("the popup stays within 600px and shows three rows of details at most", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(
    seed(
      Array.from({ length: 20 }, (_, i) => ({
        name: `Detail number ${i}`,
        value: "x",
      })),
    ),
  );
  await popup.open();
  await popup.fitToContent();
  const layout = await popup.bandLayout();
  expect(layout.popup).toBeLessThanOrEqual(600);
  expect(layout.firstButton).toBe(32);
  // Three rows and two gaps, plus the room for the focus ring.
  expect(layout.buttons).toBe(3 * 32 + 2 * 8 + 2 * 4);
  expect(layout.inView).toBe(true);
});

test("Edit brings the open page to the My details section", async ({
  appTabs,
  options,
  popup,
  worker,
}) => {
  await worker.seedTracker(seed([{ name: "Phone", value: "1" }]));
  await appTabs.closeAll();
  await options.open();
  await expect(options.detailValue("Phone")).toHaveValue("1");
  await popup.open();
  await popup.editDetailsButton.click();
  await expect.poll(() => options.sectionInFocus("My details")).toBe(true);
  expect(appTabs.count()).toBe(1);
});
