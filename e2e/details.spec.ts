import { STANDARD_COLUMNS } from "../src/tracker/columns";
import { PREDEFINED_DETAILS } from "../src/tracker/details";
import { SEED_LABELS } from "../src/tracker/labels";
import { settingsTable, statusesTable } from "../src/tracker/tabs";
import { expect, test as base } from "./fixtures";
import { FakeGoogle } from "./pages/fake-google";

/** Edited by hand: an extra column, a row without a name and a repeated name. */
const TAB = [
  ["Name", "Value", "Note"],
  ["Full name", "Alex Morgan", "cv"],
  ["", "nameless", "x"],
  ["Phone", "+48 555 010 199"],
  ["full name", "ignored", "old"],
  ["Website"],
];

/** A connected tracker with the given My details tab, loaded in an open Settings page. */
const test = base.extend<{
  /** An array of its own would read as Playwright's [value, options] pair. */
  sheet: { details?: string[][] };
  google: FakeGoogle;
}>({
  sheet: [{ details: TAB }, { option: true }],
  google: [
    async (
      { context, serviceWorker, worker, appTabs, options, sheet },
      use,
    ) => {
      const google = new FakeGoogle({
        main: [
          [...STANDARD_COLUMNS],
          ["Globex", "Designer", "", "Saved", "", 46083, "", ""],
        ],
        statuses: statusesTable([...SEED_LABELS]),
        settings: settingsTable({ statusMode: "single" }),
        ...structuredClone(sheet),
      });
      await google.install(context, serviceWorker);
      await worker.connect(google.sheets.spreadsheetId, "Job tracker");
      await options.open();
      await expect(options.details.heading).toBeVisible();
      // Only the page the test opened stays: the installer's is a second one.
      await appTabs.closeAllBut(options);
      await use(google);
    },
    { auto: true },
  ],
});

test("the popup copies a value, says so, and keeps the job that was typed", async ({
  popup,
}) => {
  await popup.watchClipboard(["+48 555 010 199"]);
  await popup.open();
  await expect(popup.copyButtons).toHaveCount(2);
  await popup.company.fill("Acme");
  const before = await popup.copyButton("Full name").boundingBox();
  await popup.copyButton("Full name").click();
  await expect(popup.announced).toHaveText("Full name copied");
  await expect(popup.detailsLink("Edit")).toBeHidden();
  expect(await popup.copyButton("Full name").boundingBox()).toEqual(before);
  await popup.copyButton("Phone").click();
  await expect(popup.announced).toHaveText("Couldn't copy Phone");
  await expect(popup.detailsLink("Edit")).toBeVisible({ timeout: 4000 });
  expect(await popup.copied()).toEqual(["Alex Morgan"]);
  await expect(popup.company).toHaveValue("Acme");
});

test("Edit shows the section in the Settings page that is open, every time", async ({
  options,
  appTabs,
}) => {
  for (let i = 0; i < 2; i++) {
    const popup = await appTabs.newPopup();
    await popup.detailsLink("Edit").click();
    await expect(options.details.heading).toBeFocused();
    const gap = await options.detailsBelowHeader();
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(32);
    expect(appTabs.count()).toBe(1);
    await options.details.name(0).focus();
  }
});

test("changes in Settings write only their own cells and rows", async ({
  google,
  options,
}) => {
  const { details } = options;
  const expected = TAB.map((row) => [...row]);
  await expect(details.names).toHaveCount(3);
  await details.value("Phone").fill("=1+1");
  await options.leaveField();
  await expect(details.said).toHaveText("Phone saved.");
  expected[3] = ["Phone", "=1+1"];
  expect(google.details()).toEqual(expected);
  await details.add.click();
  await expect(details.name(3)).toBeFocused();
  await details.name(3).fill("PHONE");
  await details.newValue.fill("007");
  await expect(details.errors).toHaveText("“Phone” is already in the list.");
  await details.name(3).fill("Start date");
  await details.name(3).press("Enter");
  await details.value("Start date").press("Enter");
  await expect
    .poll(() => google.details()?.at(-1)?.slice(0, 2))
    .toEqual(["Start date", "007"]);
  await details.remove("Phone").click();
  await expect(details.said).toHaveText("Phone removed.");
  await expect(details.undo).toBeFocused();
  await expect.poll(() => google.details()?.length).toBe(expected.length);
  await details.undo.click();
  await expect(details.said).toHaveText("Phone restored.");
  expect(google.details()?.slice(0, 6)).toEqual(expected);
});

test("an error under one row does not swallow the click on another", async ({
  google,
  options,
}) => {
  const { details } = options;
  await details.name(0).fill("");
  await details.remove("Website").click();
  await expect(details.errors).toHaveText("Give this detail a name.");
  await expect(details.said).toHaveText("Website removed.");
  await expect.poll(() => google.details()?.length).toBe(TAB.length - 1);
});

test("the bin clicked straight from an edited field saves the edit and offers Undo", async ({
  google,
  options,
}) => {
  const { details } = options;
  const expected = TAB.map((row) => [...row]);
  expected[3] = ["Phone", "1"];
  await details.value("Phone").fill("1");
  await details.remove("Website").click();
  await expect.poll(() => google.details()?.length).toBe(TAB.length - 1);
  await expect(details.said).toHaveText("Website removed.");
  await expect(details.undo).toBeFocused();
  await details.undo.click();
  await expect(details.said).toHaveText("Website restored.");
  expect(google.details()).toEqual(expected);
});

test("edits made just before the page is closed all reach the sheet", async ({
  google,
  options,
  appTabs,
}) => {
  const { details } = options;
  const expected = TAB.map((row) => [...row]);
  await details.value("Phone").fill("1");
  await options.leaveField();
  await details.value("Website").fill("w");
  await options.leaveField();
  await details.name(0).fill("Legal name");
  await options.leaveField();
  await appTabs.closeAll();
  expected[3] = ["Phone", "1"];
  await expect
    .poll(() => google.details()?.map((r) => r.slice(0, 2)))
    .toEqual(
      expected.map((r) =>
        r[0] === "Website"
          ? ["Website", "w"]
          : r === expected[1]
            ? ["Legal name", ...r.slice(1, 2)]
            : r.slice(0, 2),
      ),
    );
});

test("a detail that is gone from the sheet is reported and the list is current", async ({
  google,
  options,
}) => {
  google.sheets.sheet("My details").values.splice(3, 1);
  await options.details.value("Phone").fill("1");
  await options.leaveField();
  await expect(options.details.said).toHaveText(
    "“Phone” is no longer in your sheet.",
  );
  await expect(options.details.names).toHaveCount(2);
  expect(google.details()).toHaveLength(TAB.length - 1);
});

test("without a network a change waits and the popup already copies it", async ({
  google,
  options,
  popup,
}) => {
  google.offline = true;
  await options.details.value("Website").fill("https://alex.example");
  await options.leaveField();
  await expect(options.details.said).toContainText("It will be saved when");
  await popup.watchClipboard();
  await popup.open();
  await popup.copyButton("Website").click();
  await expect(popup.announced).toHaveText("Website copied");
  expect(await popup.copied()).toEqual(["https://alex.example"]);
});

test.describe("a tracker without the tab", () => {
  test.use({ sheet: {} });

  test("reading writes nothing; the first change adds the tab", async ({
    google,
    options,
    popup,
  }) => {
    await popup.open();
    await expect(popup.copyButtons).toHaveCount(0);
    await popup.detailsLink("Add").click();
    await expect(options.details.heading).toBeFocused();
    await expect(options.details.names).toHaveCount(PREDEFINED_DETAILS.length);
    expect(google.details()).toBeUndefined();
    await options.details.value("Phone").fill("+48 555");
    await options.details.value("Phone").press("Enter");
    await expect(options.details.said).toHaveText("Phone saved.");
    expect(google.details()).toEqual([
      ["Name", "Value"],
      ...PREDEFINED_DETAILS.map((n) => (n === "Phone" ? [n, "+48 555"] : [n])),
    ]);
  });
});

test.describe("many details", () => {
  test.use({
    sheet: {
      details: [
        ["Name", "Value"],
        ...Array.from({ length: 30 }, (_, i) => [
          i === 0 ? "A name of exactly the forty characters x" : `Detail ${i}`,
          `value ${i}`,
        ]),
      ],
    },
  });

  test("the popup stays within 600px: the fields scroll first, the band shows three rows", async ({
    popup,
  }) => {
    await popup.open();
    await expect(popup.copyButtons).toHaveCount(30);
    await popup.addNote.click();
    const layout = await popup.detailsLayout();
    expect(layout.popup).toBeLessThanOrEqual(600);
    expect(layout.fieldsScroll).toBe(true);
    expect(layout.detailsScroll).toBe(true);
    expect(layout.rows).toBeGreaterThan(3);
    expect(layout.bandTop).toBe(layout.footerBottom);
    expect(layout.bandBottom).toBeLessThanOrEqual(600);
    // Three rows of 32px with 8px between them, plus the heading and the padding.
    expect(layout.bandBottom - layout.bandTop).toBeLessThan(180);
  });
});
