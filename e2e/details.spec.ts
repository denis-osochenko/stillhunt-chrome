import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";

const PHONE = "+44 20 7946 0000";

/** A configured tracker whose My details tab has three values and one empty detail. */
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
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
  details: [
    { name: "Full name", value: "Ada Lovelace" },
    { name: "Email", value: "" },
    { name: "Phone", value: PHONE },
    { name: "LinkedIn", value: "https://www.linkedin.com/in/ada" },
  ],
};

test("the popup copies a detail on one click, says so for two seconds, and keeps the form", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await popup.standInClipboard();
  await popup.open();
  await expect(popup.copyButtons).toHaveText([
    "Full name",
    "Phone",
    "LinkedIn",
  ]);
  expect(await popup.bandIsLast()).toBe(true);
  await expect(popup.company).toBeFocused();
  await popup.company.fill("Globex");

  await popup.copyButton("Phone").click();
  await expect(popup.outcome("Phone copied")).toHaveCount(1);
  expect(await popup.copied()).toEqual([PHONE]);
  await expect(popup.copyButton("Phone")).toBeFocused();
  await expect(popup.detailsLink("Edit")).toHaveCount(0);

  // The next copy replaces the outcome at once.
  await popup.copyButton("LinkedIn").click();
  await expect(popup.outcome("LinkedIn copied")).toHaveCount(1);
  await expect(popup.outcome("Phone copied")).toHaveCount(0);
  // Then the band returns to rest.
  await expect(popup.outcome("LinkedIn copied")).toHaveCount(0);
  await expect(popup.detailsLink("Edit")).toBeVisible();
  await expect(popup.company).toHaveValue("Globex");
});

test("a copy the browser refuses is said in words", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await popup.standInClipboard(true);
  await popup.open();
  await popup.copyButton("LinkedIn").click();
  await expect(popup.outcome("Couldn't copy LinkedIn")).toHaveCount(1);
  expect(await popup.copied()).toEqual([]);
});

test("Edit opens Settings at My details, with focus on its heading, in the page that is already open", async ({
  appTabs,
  options,
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  // The install tab (onboarding) is also an app tab; only the settings page may remain.
  await appTabs.closeAll();
  await options.open();
  await expect(options.section("Tracker")).toBeVisible();
  await popup.open();
  await popup.detailsLink("Edit").click();
  const heading = options.section("My details");
  await expect.poll(() => options.hasFocus(heading)).toBe(true);
  expect(appTabs.count()).toBe(1);
  expect(options.path()).toBe("options.html#settings");
  // Just below the fixed header: not under it, and not a screen further down.
  const gap = await options.gapBelowBar("My details");
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(48);
  await expect(options.detailNames).toHaveCount(4);
  await expect(options.detailValue("Phone")).toHaveValue(PHONE);
});

test("with two pages open, the page Edit brings to the front is the one that goes to My details", async ({
  appTabs,
  board,
  options,
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await appTabs.closeAll();
  // One page on the board, another already on Settings: the request must not go to the page left behind.
  await board.open();
  await options.open();
  await expect(options.section("Tracker")).toBeVisible();
  await popup.open();
  await popup.detailsLink("Edit").click();
  const focusedIn = (tab: typeof board.tab) =>
    tab.evaluate(() => document.activeElement?.id ?? "");
  await expect
    .poll(async () => [
      await focusedIn(board.tab),
      await focusedIn(options.tab),
    ])
    .toContain("section-my-details");
  const broughtToFront = board.tab.url().endsWith("#settings")
    ? board.tab
    : options.tab;
  const leftBehind = broughtToFront === board.tab ? options.tab : board.tab;
  expect(await focusedIn(broughtToFront)).toBe("section-my-details");
  expect(await focusedIn(leftBehind)).not.toBe("section-my-details");
  expect(appTabs.count()).toBe(2);
});

test("Edit opens Settings at My details in a new tab when the only open page is in set-up", async ({
  appTabs,
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  // The install tab stays open on set-up (?onboarding=1): it cannot show the section.
  expect(appTabs.count()).toBe(1);
  await popup.open();
  const opened = appTabs.nextOptions();
  await popup.detailsLink("Edit").click();
  const options = await opened;
  const heading = options.section("My details");
  await expect.poll(() => options.hasFocus(heading)).toBe(true);
  expect(options.path()).toBe("options.html#settings");
  expect(appTabs.count()).toBe(2);
});

test("Add opens Settings at My details in a new tab when no page is open", async ({
  appTabs,
  popup,
  worker,
}) => {
  await worker.seedTracker({
    ...SEED,
    details: [{ name: "Email", value: "" }],
  });
  await appTabs.closeAll();
  await popup.open();
  await expect(popup.copyButtons).toHaveCount(0);
  const opened = appTabs.nextOptions();
  await popup.detailsLink("Add").click();
  const options = await opened;
  const heading = options.section("My details");
  await expect.poll(() => options.hasFocus(heading)).toBe(true);
  expect(options.path()).toBe("options.html#settings");
});

test("a new row left with the Tab key is noticed: a value without a name is said, an empty row goes", async ({
  options,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await options.open();
  const rows = await options.detailNames.count();
  await options.addDetail.click();
  await expect(options.detailNames).toHaveCount(rows + 1);
  const keys = options.tab.keyboard;
  // Name, Value, the row's Remove, then out of the row.
  await keys.press("Tab");
  await keys.type("https://typed");
  await keys.press("Tab");
  await keys.press("Tab");
  await expect(options.alert("Give this detail a name.")).toHaveCount(1);
  await expect(options.detailNames).toHaveCount(rows + 1);
  await options.newDetailValue.fill("");
  await keys.press("Tab");
  await keys.press("Tab");
  await expect(options.detailNames).toHaveCount(rows);
});

test("a change that cannot reach Google is reported in the section", async ({
  options,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await options.open();
  await options.detailValue("Email").fill("ada@example.com");
  await options.detailValue("Email").press("Enter");
  await expect(
    options.detailsMessage(
      /saved when the tracker is reachable|Could not save/,
    ),
  ).toHaveCount(1);
});

test("the details stay out of what a content script can read", async ({
  options,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await options.open();
  await expect(options.detailValue("Phone")).toHaveValue(PHONE);
  const page = JSON.stringify(
    (await worker.storageGet("session", "sh:page")) ?? null,
  );
  expect(page).not.toContain(PHONE);
  expect(page).not.toContain("Ada Lovelace");
});

test("the whole way to the sheet: the first change makes the tab, values stay text, a removed detail comes back", async ({
  google,
  options,
  popup,
  worker,
}) => {
  // A tracker made before the feature: no My details tab in the sheet, none in the stored copy.
  const sheetId = await google.install();
  const before: TrackerSnapshot = { ...SEED };
  delete before.details;
  await worker.seedTracker({
    ...before,
    source: { id: sheetId, name: "Job tracker" },
  });
  await options.open();
  await options.refresh.click();
  await expect(options.detailNames).toHaveCount(6);
  await expect(options.detailValue("GitHub")).toHaveValue("");
  // Opening and reading wrote nothing of it.
  expect(await google.details()).toBeNull();

  // The first change creates the tab with the predefined names and that change.
  await options.detailValue("Phone").fill("+44 020 7946 0000");
  await options.detailValue("Phone").press("Enter");
  await expect(options.detailsMessage("Phone saved.")).toHaveCount(1);
  expect(await google.details()).toEqual([
    ["Name", "Value"],
    ["Full name", null],
    ["Email", null],
    ["Phone", "+44 020 7946 0000"],
    ["LinkedIn", null],
    ["GitHub", null],
    ["Website", null],
  ]);

  // Text that a sheet would read as a formula or a number stays as typed.
  await options.detailValue("Website").fill("=1+1");
  await options.detailValue("Website").press("Tab");
  await expect(options.detailsMessage("Website saved.")).toHaveCount(1);
  await options.detailValue("Email").fill("00123");
  await options.detailValue("Email").press("Enter");
  await expect(options.detailsMessage("Email saved.")).toHaveCount(1);

  // A new detail goes after the last row, once it has a name.
  await options.addDetail.click();
  await expect(options.detailNames.last()).toBeFocused();
  await options.detailNames.last().fill("Portfolio");
  await options.detailNames.last().press("Tab");
  await expect(options.detailsMessage("Portfolio saved.")).toHaveCount(1);
  await options.detailValue("Portfolio").fill("https://ada.dev");
  await options.detailValue("Portfolio").press("Enter");
  await expect(options.detailsMessage("Portfolio saved.")).toHaveCount(1);
  expect((await google.details())?.slice(6)).toEqual([
    ["Website", "=1+1"],
    ["Portfolio", "https://ada.dev"],
  ]);
  expect((await google.details())?.[2]).toEqual(["Email", "00123"]);

  // A name already in the list is refused, and nothing is written.
  const writes = (await google.writes()).length;
  await options.detailNames.nth(4).fill(" phone ");
  await options.detailNames.nth(4).press("Enter");
  await expect(options.alert("“phone” is already in the list.")).toHaveCount(1);
  await expect(options.detailNames.nth(4)).toHaveValue(" phone ");
  expect((await google.writes()).length).toBe(writes);
  await options.detailNames.nth(4).fill("GitHub");
  await options.detailNames.nth(4).press("Enter");

  // Remove takes the row out; Undo puts it back in its place with its value.
  await options.removeDetail("Phone").click();
  await expect(options.detailsMessage("Phone removed.")).toHaveCount(1);
  await expect(options.undoDetail).toBeFocused();
  expect((await google.details())?.map((r) => r[0])).not.toContain("Phone");
  await options.undoDetail.click();
  await expect
    .poll(() => options.detailNameValues())
    .toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
      "Portfolio",
    ]);
  expect((await google.details())?.[3]).toEqual(["Phone", "+44 020 7946 0000"]);

  // The popup offers the values, and copies exactly what the sheet stores.
  await popup.standInClipboard();
  await popup.open();
  await expect(popup.copyButtons).toHaveText([
    "Email",
    "Phone",
    "Website",
    "Portfolio",
  ]);
  await popup.copyButton("Phone").click();
  await popup.copyButton("Website").click();
  await expect(popup.outcome("Website copied")).toHaveCount(1);
  expect(await popup.copied()).toEqual(["+44 020 7946 0000", "=1+1"]);
});
