import type { TrackerSnapshot } from "../src/service/contract/snapshot";
import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";

/** A connected tracker with one applied row; enough for the board-backed views to render. */
const snapshot: TrackerSnapshot = {
  backend: "google-sheets",
  source: { id: E2E_SHEET_ID, name: E2E_SHEET_NAME },
  schema: {
    columns: { Company: 0, Title: 1, Status: 2, "Added on": 3 },
    extraHeaders: [],
    statusMode: "single",
    labels: [{ label: "Applied", category: "Applied" }],
    categories: [{ name: "Applied", color: null, meaning: "" }],
    settings: {},
  },
  rows: [
    {
      company: "ALTEN",
      title: "AI Tech Lead",
      status: ["Applied"],
      addedOn: "2026-11-01",
      ref: { key: "alten\u0000ai tech lead", rowNumber: 2 },
      extra: {},
    },
  ],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
  details: null,
};

// The e2e build keeps LinkedIn as a required host permission, so Chrome's revoke cannot run here
// (unit tests cover it); the worker's site switch is what these specs drive.
test("the worker registers the LinkedIn script on a granted build", async ({
  linkedin,
}) => {
  await linkedin.goto();
  await expect(linkedin.refreshButton).toBeVisible();
  await expect(linkedin.reasons.first()).toBeAttached();
});

test("turning access off stops an open LinkedIn tab without a reload", async ({
  linkedin,
  worker,
}) => {
  await worker.seedTracker(snapshot);
  await linkedin.goto();
  await expect(linkedin.refreshButton).toBeVisible();
  await expect(linkedin.reasons.first()).toBeAttached();
  await expect.poll(() => linkedin.strongDimmed.count()).toBeGreaterThan(0);
  await linkedin.markDocument();

  await worker.setSiteOn({ linkedin: false });

  await expect(linkedin.decorations).toHaveCount(0);
  expect(await linkedin.documentMarked()).toBe(true);
});

test("settings show Job sites with LinkedIn on", async ({
  options,
  worker,
}) => {
  await worker.seedTracker(snapshot);
  await options.open();
  const sites = options.jobSites;
  await expect(sites.heading).toBeVisible();
  await expect(sites.linkedinSwitch).toBeChecked();
  await expect(sites.safetyNote).toBeVisible();
  await expect(sites.requestLink).toBeVisible();
  await expect(sites.addLink).toBeVisible();
});
