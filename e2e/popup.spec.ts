import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";
import { SEED_CATEGORIES } from "../src/tracker/categories";
import { SEED_LABELS } from "../src/tracker/labels";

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

test("a fresh popup reports that no tracker is set up yet", async ({
  popup,
}) => {
  await popup.open();
  await expect(popup.setupMessage).toBeVisible();
});

test("every boxed control of the add form is the same height; the band lines share one left and right edge", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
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
  await popup.statusPicker.open();
  await popup.statusPicker.option("Tech interview").click();
  await expect(popup.status).toContainText("Tech interview");
  await popup.fitToContent();
  await popup.statusPicker.open();
  expect(await popup.statusListCoversField()).toBe(false);
  const hint = await popup.statusPicker.placeholderWidth();
  expect(hint.needs).toBeLessThanOrEqual(hint.has);
  // Chrome then lets the popup grow with its content (any-status HLD §4).
  await popup.fitToContent();
  expect(await popup.statusListCoversField()).toBe(false);
});

test("in a popup with the My details band, a new status is picked from the list, and one click leaves the open list", async ({
  appTabs,
  popup,
  worker,
}) => {
  const labels = [
    ...SEED_LABELS,
    ...[
      "Phone screen",
      "Pair coding",
      "System design",
      "Onsite",
      "Reference call",
    ].map((label) => ({ label, category: "In progress" })),
  ];
  expect(labels).toHaveLength(21);
  const schema = SEED.schema;
  if (schema === null) throw new Error("the seed has a schema");
  await worker.seedTracker({
    ...SEED,
    schema: { ...schema, labels, categories: [...SEED_CATEGORIES] },
    details: [
      { name: "Full name", value: "Ann Lee" },
      { name: "Email", value: "ann@example.test" },
    ],
  });
  await popup.fitToChrome();
  await popup.open();
  await expect(popup.copyButtons).toHaveCount(2);
  const picker = popup.statusPicker;
  const closedHeight = await popup.height();

  // A short list, which leaves the footer free; the open list makes the popup taller.
  const openShortList = async () => {
    await picker.open();
    await picker.box.fill("Offer declined");
    await expect(picker.options).toHaveCount(1);
  };

  await test.step("one click on Clear", async () => {
    await popup.company.fill("Globex");
    const clear = async () => {
      const box = await popup.clearFormButton.boundingBox();
      if (!box) throw new Error("Clear is not shown");
      return box;
    };
    const closed = await clear();
    await openShortList();
    // The button moves when the popup gives its height back, far enough to leave the pointer behind.
    // So the height must wait for the click.
    expect((await clear()).y - closed.y).toBeGreaterThan(closed.height / 2);
    await popup.clickOnce(popup.clearFormButton);
    await expect(popup.company).toHaveValue("");
    await expect(picker.list).toBeHidden();
    await expect.poll(() => popup.height()).toBe(closedHeight);
  });

  await test.step("every row of a long list can be reached, inside the page", async () => {
    await picker.open();
    await picker.box.fill("Re");
    await expect(picker.addRow("Re", "Closed")).toBeAttached();
    const list = await picker.listExtent();
    expect(list.scrolls).toBe(true);
    expect(list.left).toBeGreaterThanOrEqual(0);
    expect(list.top).toBeGreaterThanOrEqual(0);
    expect(list.right).toBeLessThanOrEqual(360);
    expect(list.bottom).toBeLessThanOrEqual(600);
    const last = picker.options.last();
    await expect(last).toHaveAccessibleName("Add Re under Closed");
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await last.click();
    await expect(picker.list).toBeHidden();
    await expect(popup.status).toContainText("Re");
    await expect(popup.newStatusNote).toHaveText(
      "New status. It joins your list under Closed when you add the job.",
    );
  });

  await test.step("one click on Open board", async () => {
    await openShortList();
    await popup.closedBy(() => popup.clickOnce(popup.openBoardButton));
    await expect
      .poll(() => appTabs.only().tab.url())
      .toContain("options.html#board");
  });
});

test("an unreachable tracker queues the row instead of adding it", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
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
