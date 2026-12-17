import { expect, test } from "./fixtures";
import {
  E2E_SHEET_ID,
  E2E_SHEET_NAME,
  type ExtensionWorker,
} from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/snapshot";

/** A configured tracker with one row, for the seeded-popup tests. */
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
    ],
    categories: [
      { name: "Saved", color: null, meaning: "" },
      { name: "Applied", color: null, meaning: "" },
    ],
    settings: {},
  },
  rows: [
    {
      ref: { key: "acme\u0000staff engineer", rowNumber: 2 },
      company: "Acme",
      title: "Staff Engineer",
      status: ["Applied"],
      addedOn: "2026-10-30",
      extra: {},
    },
  ],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
};

/**
 * Seeds the tracker once the worker's storage migration has stamped sh:version,
 * so the seeded snapshot is not dropped by the migration that follows a fresh start.
 */
async function seed(worker: ExtensionWorker): Promise<void> {
  await expect.poll(() => worker.storageGet("local", "sh:version")).toBe(1);
  await worker.seedTracker(SEED);
}

test("a fresh popup reports that no tracker is set up yet", async ({
  popup,
}) => {
  await popup.open();
  await expect(popup.setupMessage).toBeVisible();
});

test("a seeded tracker shows the form with the default status", async ({
  popup,
  worker,
}) => {
  await seed(worker);
  await popup.open();
  await expect(popup.company).toBeVisible();
  await expect(popup.status).toHaveValue("Saved");
});

test("every boxed control of the add form is the same height; the band lines share one left and right edge", async ({
  popup,
  worker,
}) => {
  await seed(worker);
  await popup.open();
  const heights = await popup.formControlHeights();
  const status = heights["Status"];
  expect(status).toBeGreaterThan(0);
  expect(heights).toEqual(
    Object.fromEntries(Object.keys(heights).map((name) => [name, status])),
  );
  const edges = Object.values(await popup.bandEdges());
  expect(edges).toHaveLength(3);
  expect(edges[0]?.left).toBeGreaterThan(0);
  for (const e of edges) expect(e).toEqual(edges[0]);
});

test("in a popup sized to its content, the open status list never covers the field", async ({
  popup,
  worker,
}) => {
  await expect.poll(() => worker.storageGet("local", "sh:version")).toBe(1);
  const stages = [
    "Recruiter screen",
    "Hiring manager",
    "Take-home",
    "Tech interview",
    "System design",
    "Onsite",
    "Final round",
    "Reference check",
  ];
  const labels = [
    { label: "Saved", category: "Saved" },
    { label: "Applied", category: "Applied" },
    ...stages.map((label) => ({ label, category: "In progress" })),
    { label: "Offer", category: "Offer" },
    { label: "Rejected", category: "Closed" },
  ];
  const schema = SEED.schema;
  if (schema === null) throw new Error("the seed has a schema");
  await worker.seedTracker({
    ...SEED,
    schema: {
      ...schema,
      labels,
      categories: [...new Set(labels.map((l) => l.category))].map((name) => ({
        name,
        color: null,
        meaning: "",
      })),
    },
  });
  await popup.open();
  await popup.status.selectOption("Tech interview");
  await popup.fitToContent();
  expect(await popup.statusListCoversField()).toBe(false);
});

test("a company and title already in the tracker disable Add", async ({
  popup,
  worker,
}) => {
  await seed(worker);
  await popup.open();
  await popup.company.fill("Acme");
  await popup.title.fill("Staff Engineer");
  await expect(popup.statusLine).toContainText("Already in tracker");
  await expect(popup.duplicateNotice).toContainText("Applied");
  await expect(popup.duplicateNotice).toContainText("added 30 Oct");
  await expect(popup.openSheetButton).toBeVisible();
  await expect(popup.addButton).toBeDisabled();
});

test("an unreachable tracker queues the row instead of adding it", async ({
  popup,
  worker,
}) => {
  await seed(worker);
  await popup.open();
  await popup.company.fill("Globex");
  await popup.title.fill("Engineer");
  await popup.addButton.click();
  await expect(popup.queuedConfirmation).toBeVisible();
  await expect(popup.addAnotherButton).toBeVisible();
  await expect
    .poll(
      async () => {
        const queue = await worker.storageGet("local", "sh:queue");
        if (!Array.isArray(queue)) return 0;
        return queue.filter((entry) => {
          const op = (
            entry as { op?: { type?: string; fields?: { company?: string } } }
          ).op;
          return op?.type === "insertRow" && op.fields?.company === "Globex";
        }).length;
      },
      { timeout: 10_000 },
    )
    .toBe(1);
});

test("the Settings button opens the options page", async ({
  context,
  popup,
}) => {
  await popup.open();
  const opened = context.waitForEvent("page", {
    predicate: (p) => p.url().includes("options.html"),
  });
  await popup.settingsButton.click();
  const page = await opened;
  await page.waitForLoadState();
  expect(page.url()).toMatch(/options\.html/);
});
