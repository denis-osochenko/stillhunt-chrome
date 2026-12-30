// My details: copied from the popup, kept in Settings (my-details LLD §9.1).
import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import { Google } from "./pages/google";
import { PopupPage } from "./pages/popup.page";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";
import { SEED_CATEGORIES } from "../src/tracker/categories";
import { STANDARD_COLUMNS } from "../src/tracker/columns";
import type { Detail } from "../src/tracker/details";
import { SEED_LABELS } from "../src/tracker/labels";

const DETAILS: Detail[] = [
  { name: "Full name", value: "Ann Lee" },
  { name: "Email", value: "ann@example.test" },
  { name: "Phone", value: "+48 555 010 203" },
  { name: "LinkedIn", value: "https://www.linkedin.com/in/ann-lee?a=1&b=ż" },
  { name: "GitHub", value: "https://github.com/ann-lee" },
];

/** A stored tracker with these details; `loadedAt: 1` makes a page that opens read the sheet again. */
const tracker = (
  details: Detail[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { id: E2E_SHEET_ID, name: E2E_SHEET_NAME },
  schema: {
    columns: {},
    extraHeaders: [],
    statusMode: "single",
    labels: [...SEED_LABELS],
    categories: [...SEED_CATEGORIES],
    settings: {},
  },
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
  details,
  ...over,
});

test("ten filled details, a note and the footer fit in the largest popup; only the form and the buttons scroll", async ({
  popup,
  worker,
}) => {
  const more = ["Website", "Portfolio", "City", "Notice period", "Work permit"];
  await worker.seedTracker(
    tracker([...DETAILS, ...more.map((name) => ({ name, value: "x" }))]),
  );
  await popup.fitToChrome();
  await popup.open();
  await expect(popup.copyButtons).toHaveCount(10);
  await popup.addNoteButton.click();
  await expect(popup.notes).toBeVisible();
  const l = await popup.layout();
  expect(l.popup).toBeLessThanOrEqual(600);
  expect(l.footer.bottom).toBeLessThanOrEqual(l.band.top);
  expect(l.band.bottom).toBeLessThanOrEqual(600);
  expect(l.buttonRows.shown).toBe(3);
  expect(l.buttonRows.all).toBeGreaterThan(3);
  expect(l.scrolls).toEqual({ page: false, form: true, band: true });
});

test("a copy puts the exact value on the clipboard, says so for two seconds and leaves the form alone", async ({
  popup,
  worker,
}) => {
  await worker.seedTracker(tracker(DETAILS));
  await popup.open();
  await popup.company.fill("Acme");
  const button = popup.copyButton("LinkedIn");
  const before = await button.boundingBox();

  await test.step("the outcome shows in words, and nothing moves", async () => {
    await button.click();
    await expect(popup.copyOutcome("LinkedIn copied")).toBeVisible();
    await expect(popup.announcement).toHaveText("LinkedIn copied");
    await expect(popup.editDetailsButton).toBeHidden();
    expect(await button.boundingBox()).toEqual(before);
    await expect(button).toBeFocused();
  });

  await test.step("it goes after two seconds", async () => {
    const shown = Date.now();
    await expect(popup.editDetailsButton).toBeVisible();
    // The clock starts a little after the copy; the upper bound leaves room for a slow machine.
    expect(Date.now() - shown).toBeGreaterThan(1000);
    expect(Date.now() - shown).toBeLessThan(4000);
    await expect(popup.announcement).toHaveText("");
  });

  await test.step("the value is on the clipboard and the form is as it was", async () => {
    expect(await popup.pastedText()).toBe(DETAILS[3]?.value);
    await expect(popup.company).toHaveValue("Acme");
  });

  await test.step("a refused copy says so", async () => {
    await popup.breakClipboard();
    await popup.copyButton("Email").click();
    await expect(popup.copyOutcome("Couldn't copy Email")).toBeVisible();
    await expect(popup.announcement).toHaveText("Couldn't copy Email");
  });
});

test("Edit shows the section in the open Stillhunt tab, also in one that is still on the set-up page", async ({
  appTabs,
  context,
  extensionId,
  popup,
  worker,
}) => {
  // The tab the install opened is on the set-up page.
  await worker.seedTracker(tracker(DETAILS));
  await popup.open();
  await popup.closedBy(() => popup.editDetailsButton.click());
  const settings = appTabs.only();
  await expect(settings.myDetails.heading).toBeFocused();
  const gap = await settings.belowHeader(settings.myDetails.heading);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(40);

  await test.step("again, from the board", async () => {
    await settings.backToBoard.click();
    await expect(settings.myDetails.heading).toBeHidden();
    const again = new PopupPage(await context.newPage(), extensionId);
    await again.open();
    await again.closedBy(() => again.editDetailsButton.click());
    expect(appTabs.count()).toBe(1);
    await expect(settings.myDetails.heading).toBeFocused();
  });
});

test("a value typed in Settings reaches one cell and the popup; Undo brings a removed row back whole", async ({
  context,
  options,
  popup,
  worker,
}) => {
  const table = [
    ["Name", "Value", "My notes"],
    ["Email", "ann@example.test", "work"],
    ["GitHub", "", "since 2015"],
    ["Phone", "+48 555", "mobile"],
  ];
  const google = new Google({ main: [[...STANDARD_COLUMNS]], details: table });
  await google.install(context);
  await worker.seedTracker(
    tracker([], {
      source: { id: google.sheetId, name: E2E_SHEET_NAME },
      loadedAt: 1,
    }),
    google.sheetId,
  );
  await worker.signIn();
  await options.open();
  const { myDetails } = options;
  await expect(myDetails.value("Email")).toHaveValue("ann@example.test");

  await test.step("one cell is written, as text", async () => {
    const before = google.writes.length;
    await worker.signIn();
    await options.fillAndLeave(myDetails.value("GitHub"), "=ann");
    await expect(myDetails.message("GitHub saved.")).toBeVisible();
    expect(google.writes.slice(before)).toEqual([
      {
        updateCells: {
          rows: [{ values: [{ userEnteredValue: { stringValue: "=ann" } }] }],
          fields: "userEnteredValue",
          start: expect.objectContaining({ rowIndex: 2, columnIndex: 1 }),
        },
      },
    ]);
  });

  await test.step("the popup offers it", async () => {
    await popup.open();
    await expect(popup.copyButtons).toHaveText(["Email", "GitHub", "Phone"]);
  });

  await test.step("Remove and Undo", async () => {
    await worker.signIn();
    await myDetails.removeButton("GitHub").click();
    await expect(myDetails.message("GitHub removed.")).toBeVisible();
    await expect(myDetails.undoButton).toBeFocused();
    await expect
      .poll(() => google.details)
      .toEqual([table[0], table[1], table[3]]);
    await expect(popup.copyButtons).toHaveText(["Email", "Phone"]);
    await myDetails.undoButton.click();
    await expect(myDetails.message("GitHub put back.")).toBeVisible();
    await expect(myDetails.names.nth(1)).toBeFocused();
    expect(google.details).toEqual([
      table[0],
      table[1],
      ["GitHub", "=ann", "since 2015"],
      table[3],
    ]);
  });

  await test.step("a click on Undo that leaves a changed field saves it and undoes", async () => {
    await worker.signIn();
    await myDetails.removeButton("Phone").click();
    await expect(myDetails.message("Phone removed.")).toBeVisible();
    await expect.poll(() => google.details).toHaveLength(3);
    await myDetails.value("Email").fill("lee@example.test");
    // As slow as a hand: the field is left on the press, the click comes with the release.
    await myDetails.undoButton.click({ delay: 80 });
    await expect(myDetails.message("Phone put back.")).toBeVisible();
    expect(google.details).toEqual([
      table[0],
      ["Email", "lee@example.test", "work"],
      ["GitHub", "=ann", "since 2015"],
      table[3],
    ]);
  });
});

test("a value typed while a rename waits is kept across the board and reaches the renamed row", async ({
  context,
  options,
  worker,
}) => {
  const google = new Google({
    main: [[...STANDARD_COLUMNS]],
    details: [
      ["Name", "Value"],
      ["Phone", "+48 555"],
    ],
  });
  await google.install(context);
  await worker.seedTracker(
    tracker([], {
      source: { id: google.sheetId, name: E2E_SHEET_NAME },
      loadedAt: 1,
    }),
    google.sheetId,
  );
  await worker.signIn();
  await options.open();
  const { myDetails } = options;
  await expect(myDetails.value("Phone")).toHaveValue("+48 555");

  google.offline = true;
  await worker.signIn();
  await options.fillAndLeave(myDetails.names.first(), "Mobile");
  const value = myDetails.value("Phone");
  await expect(value).toBeFocused();
  await options.fillAndLeave(value, "+48 777");
  const note = myDetails.message("Saved once the name is saved.");
  await expect(note).toBeVisible();

  await options.backToBoard.click();
  await expect(myDetails.heading).toBeHidden();
  await options.reopenSettings();
  await expect(note).toBeVisible();
  await expect(value).toHaveValue("+48 777");

  // The next change takes along what waits. A new detail goes out when its row is left.
  google.offline = false;
  await worker.signIn();
  await myDetails.addButton.click();
  await expect(myDetails.names.nth(1)).toBeFocused();
  await options.fillAndLeave(myDetails.names.nth(1), "Site");
  // A new row has no name of its own yet: its value is just "Value".
  await myDetails.newValue.fill("ann.test");
  await myDetails.addButton.focus();
  await expect
    .poll(() => google.details)
    .toEqual([
      ["Name", "Value"],
      ["Mobile", "+48 777"],
      ["Site", "ann.test"],
    ]);
  await expect(note).toBeHidden();
});

for (const over of ["Settings", "the board"])
  test(`closing the tab on ${over} during a save loses neither the changes that wait nor the text in the field`, async ({
    context,
    options,
    popup,
    worker,
  }) => {
    const table = [
      ["Name", "Value"],
      ["Full name", "Alex"],
      ["Phone", "+48 555"],
      ["Website", "w"],
    ];
    const google = new Google({
      main: [[...STANDARD_COLUMNS]],
      details: table,
    });
    await google.install(context);
    await worker.seedTracker(
      tracker([], {
        source: { id: google.sheetId, name: E2E_SHEET_NAME },
        loadedAt: 1,
      }),
      google.sheetId,
    );
    await worker.signIn();
    await options.open();
    const { myDetails } = options;
    await expect(myDetails.value("Phone")).toHaveValue("+48 555");
    await popup.open(); // the browser stays open
    await worker.signIn();
    google.delayMs = 300;
    await options.fillAndLeave(myDetails.value("Full name"), "One");
    await options.fillAndLeave(myDetails.value("Phone"), "2");
    await myDetails.value("Website").fill("3");
    // Settings goes first, then the whole page.
    if (over === "the board") {
      await options.backToBoard.click();
      await expect(myDetails.heading).toBeHidden();
    }
    await options.closeTab();
    await expect
      .poll(() => google.details, { timeout: 10_000 })
      .toEqual([
        table[0],
        ["Full name", "One"],
        ["Phone", "2"],
        ["Website", "3"],
      ]);
  });
