import type { TrackerSnapshot } from "../src/service/contract/snapshot";
import type { Detail } from "../src/tracker/details";
import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";

const LINKEDIN = "https://linkedin.com/in/alex-morgan-example";

/** `[name, value]` pairs as the details of a tab, in sheet order. */
const details = (...pairs: [string, string][]): Detail[] =>
  pairs.map(([name, value], i) => ({ name, value, row: i + 2 }));

const DETAILS = details(
  ["Full name", "Alex Morgan"],
  ["Email", ""],
  ["Phone", "+48 555 010 199"],
  ["LinkedIn", LINKEDIN],
);

/** A connected tracker with one row and these details. */
const seed = (list: Detail[] = DETAILS): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { id: E2E_SHEET_ID, name: E2E_SHEET_NAME },
  schema: {
    columns: { Company: 0, Title: 1, Status: 2, "Added on": 3 },
    extraHeaders: [],
    statusMode: "single",
    labels: [{ label: "Saved", category: "Saved" }],
    categories: [{ name: "Saved", color: null, meaning: "" }],
    settings: {},
  },
  rows: [
    {
      ref: { key: "acme\u0000staff engineer", rowNumber: 2 },
      company: "Acme",
      title: "Staff Engineer",
      status: ["Saved"],
      addedOn: "2026-10-30",
      extra: {},
    },
  ],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
  details: list,
});

test("the band lists details with a value in sheet order, below the footer", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(seed());
  await popup.open();
  await expect(popup.copyButtons).toHaveCount(3);
  for (const [i, name] of ["Full name", "Phone", "LinkedIn"].entries())
    await expect(popup.copyButtons.nth(i)).toHaveAccessibleName(`Copy ${name}`);
  const band = await popup.band.boundingBox();
  const footer = await popup.footer.boundingBox();
  if (!band || !footer) throw new Error("band or footer not shown");
  expect(band.y).toBeGreaterThanOrEqual(footer.y + footer.height);
});

test("a click copies the exact stored value, says “LinkedIn copied”, and keeps the typed Company", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(seed());
  await popup.standInClipboard("record");
  await popup.open();
  await popup.company.fill("Globex");
  await popup.copyButton("LinkedIn").click();
  await expect(popup.announced("LinkedIn copied")).toHaveCount(1);
  expect(await popup.copied()).toEqual([LINKEDIN]);
  await expect(popup.company).toHaveValue("Globex");
  // The outcome lasts 2 s; the default timeout leaves room for a slow machine.
  await expect(popup.announced("LinkedIn copied")).toHaveCount(0);
});

test("a refused clipboard write says “Couldn't copy LinkedIn”", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(seed());
  await popup.standInClipboard("refuse");
  await popup.open();
  await popup.copyButton("LinkedIn").click();
  await expect(popup.announced("Couldn't copy LinkedIn")).toHaveCount(1);
});

test("forty details keep the popup within 600px with the footer in view", async ({
  popup,
  worker,
}) => {
  const forty = Array.from({ length: 40 }, (_, i): [string, string] => [
    `Detail ${i + 1}`,
    "x",
  ]);
  await worker.seedTracker(seed(details(...forty)));
  // Taller than the cap, so the popup itself has to hold the 600px.
  await popup.resize(360, 800);
  await popup.open();
  await expect(popup.copyButtons).toHaveCount(40);
  const content = await popup.content.boundingBox();
  const footer = await popup.footer.boundingBox();
  const band = await popup.band.boundingBox();
  if (!content || !footer || !band) throw new Error("popup parts not shown");
  expect(content.height).toBeLessThanOrEqual(600);
  expect(band.y).toBeGreaterThanOrEqual(footer.y + footer.height);
  expect(band.y + band.height).toBeLessThanOrEqual(600);
  await expect(popup.addButton).toBeInViewport({ ratio: 1 });
  expect(await popup.bandScrolls()).toBe(true);
});

test("Edit opens Settings with the My details heading focused, just below the header, at options.html#settings", async ({
  popup,
  worker,
  appTabs,
}) => {
  await worker.seedTracker(seed());
  await appTabs.closeAll();
  await popup.open();
  const opened = appTabs.nextBoard();
  await popup.editDetailsButton.click();
  const { settings } = await opened;
  await expect(settings.detailsHeading).toBeFocused();
  await expect.poll(() => settings.url).toMatch(/options\.html#settings$/);
  const gap = await settings.tokenLength("--sh-space-4");
  await expect
    .poll(async () => {
      const header = await settings.header.boundingBox();
      const heading = await settings.detailsHeading.boundingBox();
      if (!header || !heading) return NaN;
      const below = heading.y - (header.y + header.height);
      return below >= 0 && below <= gap + 1 ? "just below" : below;
    })
    .toBe("just below");
});

test("Edit uses a page of the extension that is already open", async ({
  popup,
  worker,
  appTabs,
  board,
}) => {
  await worker.seedTracker(seed());
  await appTabs.closeAll();
  await board.open();
  await popup.open();
  await popup.editDetailsButton.click();
  await expect(board.settings.detailsHeading).toBeFocused();
  await expect.poll(() => board.tab.url()).toMatch(/options\.html#settings$/);
  expect(appTabs.count()).toBe(1);
});

test("a value changed in Settings is queued and reported", async ({
  options,
  worker,
}) => {
  await worker.seedTracker(seed());
  await options.open();
  const email = options.detailValue("Email");
  await email.fill("alex@example.com");
  await email.blur();
  await expect(options.notSavedYet).toHaveCount(1);
  await expect
    .poll(async () => {
      const queue = await worker.storageGet("local", "sh:queue");
      return (Array.isArray(queue) ? queue : []).map(
        (entry) => (entry as { op: unknown }).op,
      );
    })
    .toEqual([
      {
        type: "changeDetails",
        change: {
          kind: "setValue",
          name: "Email",
          value: "alex@example.com",
        },
      },
    ]);
});

test("sh:page holds no detail value", async ({ linkedin, worker }) => {
  await worker.seedTracker(seed());
  await linkedin.goto();
  // The seed wrote only storage.local. A refresh cannot reach Google, so the worker stores the
  // seeded copy again, and with it derives `sh:page` from a snapshot that holds the details.
  await linkedin.refreshButton.click();
  await expect
    .poll(() => linkedin.isolatedPageSnapshot(), { timeout: 10_000 })
    .toContain("Acme");
  const page = await linkedin.isolatedPageSnapshot();
  expect(page).not.toContain("details");
  for (const { value } of DETAILS)
    if (value !== "") expect(page).not.toContain(value);
  expect(await worker.storageGet("local", "sh:snapshot")).toMatchObject({
    details: DETAILS,
  });
});
