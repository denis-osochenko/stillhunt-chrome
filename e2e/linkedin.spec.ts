import { must } from "../test/helpers/must";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";
import { toneFromColour } from "../src/tracker/tone";
import { expect, test } from "./fixtures";
import {
  E2E_SHEET_ID,
  E2E_SHEET_NAME,
  type ExtensionWorker,
} from "./pages/extension-worker";
import type { LinkedInJobsPage } from "./pages/linkedin-jobs.page";

interface Row {
  company: string;
  title: string;
  status: string[];
  addedOn: string;
}

/**
 * Connects a tracker holding `rows`, then opens the page. Seeded before the page exists, so its one
 * startup load returns these rows from the stored snapshot and no load overwrites the seed.
 * `colours`: sheet colour per label.
 */
async function showTracker(
  linkedin: LinkedInJobsPage,
  worker: ExtensionWorker,
  rows: Row[],
  colours: Record<string, string> = {},
): Promise<void> {
  const labels = [...new Set(rows.flatMap((r) => r.status))];
  const snapshot: TrackerSnapshot = {
    backend: "google-sheets",
    source: { id: E2E_SHEET_ID, name: E2E_SHEET_NAME },
    schema: {
      columns: { Company: 0, Title: 1, Status: 2, "Added on": 3 },
      extraHeaders: [],
      statusMode: "single",
      labels: labels.map((label) => ({ label, category: label })),
      categories: labels.map((name) => ({
        name,
        color: colours[name] ?? null,
        meaning: "",
      })),
      settings: {},
    },
    rows: rows.map((r, i) => ({
      ...r,
      ref: {
        key: `${r.company}\u0000${r.title}`.toLowerCase(),
        rowNumber: i + 2,
      },
      extra: {},
    })),
    unknownLabels: [],
    readOnly: false,
    loadedAt: Date.now(),
    stale: false,
    pendingWrites: 0,
    details: null,
  };
  await worker.seedTracker(snapshot);
  await linkedin.goto();
}

/** rgb() of a #rrggbb colour, as getComputedStyle reports it. */
const rgb = (hex: string): string =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

test("an unseeded LinkedIn results page", async ({ linkedin, worker }) => {
  await linkedin.goto();
  await expect(linkedin.refreshButton).toBeVisible();

  await test.step("the content script decorates a results page", async () => {
    // Viewed and Saved marks LinkedIn renders dim a card with no tracker at all (the fixture has 6 and 2).
    await expect
      .poll(() => linkedin.strongDimmed.count())
      .toBeGreaterThanOrEqual(6);
    await expect(linkedin.container).toHaveCount(1);
    const orders = await linkedin.listOrders();
    expect(orders.some((o) => o !== "0")).toBe(true);
    expect(linkedin.errors).toEqual([]);
  });

  await test.step("the page cannot see the tracker", async () => {
    await expect(linkedin.reasons.first()).toBeAttached();
    // Pill text lives in closed shadow roots, so it is not in the page's text.
    const text = await linkedin.bodyText();
    expect(text).not.toMatch(
      /Viewed on LinkedIn|In tracker|Company in tracker/,
    );
  });

  await test.step("flag-only badges are a quiet chip: no fill, no dot", async () => {
    const chips = await linkedin.chips();
    const flagged = chips.filter((c) => c.kind === "site");
    expect(flagged.length).toBeGreaterThanOrEqual(6);
    for (const c of flagged) {
      expect(c.status).toMatch(/ on LinkedIn$/);
      expect(c.details).toBe("");
      expect(c.sentence).toBe(c.status);
      expect(c.partsHidden).toBe(true);
      expect(c.statusBackground).toBe("rgba(0, 0, 0, 0)"); // outline only, no fill
    }
  });

  await test.step("the content script's world cannot read the tracker storage", async () => {
    // The worker stamps sh:version after it tried to restrict storage, so it is written here once it ran.
    await expect.poll(() => worker.storageGet("local", "sh:version")).toBe(1);

    for (const area of ["local", "sync"] as const) {
      const value = await linkedin.isolatedStorageKeys(area);
      expect(value.keys ?? [], `storage.${area}`).toEqual([]);
    }
    // Its page copy in storage.session stays readable: that is what the content script is for.
    expect(await linkedin.isolatedSessionReadable()).toBe("ok");
  });
});

test("a coloured label tints the status part of its chip", async ({
  linkedin,
  worker,
}) => {
  const colour = "#2f8f4e";
  await showTracker(
    linkedin,
    worker,
    [
      {
        company: "ALTEN",
        title: "AI Tech Lead",
        status: ["Applied"],
        addedOn: "2026-11-01",
      },
    ],
    { Applied: colour },
  );
  await expect
    .poll(async () => (await linkedin.chips()).map((c) => c.status))
    .toContain("Applied");
  const chip = (await linkedin.chips()).find((c) => c.status === "Applied");
  expect(chip).toMatchObject({
    kind: "tracked",
    details: "added 1 Nov",
    sentence: "In tracker: Applied · added 1 Nov",
    partsHidden: true,
    statusBackground: rgb(must(toneFromColour(colour)).light.bg),
  });
});

test("a long chip stays one line, fades at the edge and shows its full text on hover", async ({
  linkedin,
  worker,
}) => {
  const row = {
    company: "ALTEN",
    title: "AI Tech Lead",
    status: ["Applied"],
    addedOn: "2026-11-01",
  };
  await showTracker(linkedin, worker, [row]);
  await expect
    .poll(async () => (await linkedin.chips()).map((c) => c.status))
    .toContain("Applied");
  const tracked = async () =>
    must((await linkedin.chips()).find((c) => c.status === "Applied"));
  const flagged = async () =>
    must((await linkedin.chips()).find((c) => c.kind === "site"));

  await linkedin.setListWidth(null);
  const wide = await tracked();
  expect(wide).toMatchObject({ clipped: false, title: "" });
  const oneLine = wide.height;

  await linkedin.setListWidth(150);
  await expect.poll(async () => (await tracked()).clipped).toBe(true);
  const narrow = await tracked();
  expect(narrow.height).toBe(oneLine);
  expect(narrow.title).toBe("Applied · added 1 Nov");
  expect(narrow.sentence).toBe("In tracker: Applied · added 1 Nov");
  await expect.poll(async () => (await flagged()).clipped).toBe(true);
  const quiet = await flagged();
  expect(quiet.height).toBe(oneLine);
  expect(quiet.title).toBe(quiet.status);

  await linkedin.setListWidth(null);
  await expect.poll(async () => (await tracked()).clipped).toBe(false);
  expect((await tracked()).title).toBe("");
  expect((await flagged()).title).toBe("");
});

test("in a grid column sized by its content (LinkedIn), a long chip stays inside its card and fades", async ({
  linkedin,
  worker,
}) => {
  // Same company, another title: the "Same company" chip carries this long title as its details.
  const row = {
    company: "ALTEN",
    title:
      "Senior Manager, Software Engineering (Card Platform, Payments Infrastructure, Risk and Fraud Prevention)",
    status: ["Rejected"],
    addedOn: "2026-11-01",
  };
  await showTracker(linkedin, worker, [row]);
  await expect
    .poll(async () => (await linkedin.chips()).map((c) => c.kind))
    .toContain("company");
  // Narrower than the chip, still wider than the fixture card's own content.
  await linkedin.setListWidth(420);
  await linkedin.putChipsInAutoGrid();
  const company = async () =>
    must((await linkedin.chips()).find((c) => c.kind === "company"));
  await expect.poll(async () => (await company()).clipped).toBe(true);

  // No chip stretched its card: each sits 16px in from both sides and fits inside its box.
  const chips = await linkedin.chips();
  const boxes = await linkedin.chipHostWidths();
  expect(boxes).toHaveLength(chips.length);
  boxes.forEach((b, i) => {
    expect(b.host).toBeLessThanOrEqual(b.card - 32 + 0.5);
    expect(must(chips[i]).width).toBeLessThanOrEqual(b.host + 0.5);
  });
  expect((await company()).title).toContain(
    "Senior Manager, Software Engineering",
  );
});

test("the date filter offers 3 and 2 days, and a click opens that search", async ({
  linkedin,
}) => {
  await linkedin.goto("?keywords=cto&currentJobId=1&f_TPR=r86400");
  await expect(linkedin.refreshButton).toBeVisible();
  await linkedin.openDateFilter();
  await expect(linkedin.dateChoices).toHaveText([
    "Past month",
    "Past week",
    "Past 3 days",
    "Past 2 days",
    "Past 24 hours",
  ]);
  await linkedin.dateChoices.getByText("Past 2 days").click();
  await expect
    .poll(() => Object.fromEntries(linkedin.search))
    .toEqual({ keywords: "cto", f_TPR: "r172800" });
  await expect(linkedin.refreshButton).toBeVisible();
});
