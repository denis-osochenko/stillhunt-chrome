import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";
import type { ExtensionWorker } from "./pages/extension-worker";

/** A configured tracker with one detail, for the Settings test. */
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
    labels: [{ label: "Saved", category: "Saved" }],
    categories: [{ name: "Saved", color: null, meaning: "" }],
    settings: {},
  },
  rows: [],
  unknownLabels: [],
  details: [{ name: "Phone", value: "+48 1" }],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
};

/** The queued detail writes of the given type, as the worker stores them. */
async function queuedDetailWrites(
  worker: ExtensionWorker,
  type: string,
): Promise<number> {
  const queue = await worker.storageGet("local", "sh:queue");
  if (!Array.isArray(queue)) return 0;
  return queue.filter(
    (entry) => (entry as { op?: { type?: string } }).op?.type === type,
  ).length;
}

test("Tab out of a value saves it: the change is queued while the sheet is unreachable", async ({
  options,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await options.openMyDetails();
  const value = options.detailValue("Phone");
  await value.fill("+48 2");
  await value.press("Tab");
  await expect
    .poll(() => queuedDetailWrites(worker, "setDetailValue"), {
      timeout: 10_000,
    })
    .toBe(1);
  await expect(
    options.statusWith("It will be saved when the tracker is reachable again."),
  ).toBeVisible();
});
