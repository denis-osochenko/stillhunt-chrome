import type { BrowserContext } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { FakeGoogle } from "./fake-google";
import {
  E2E_SHEET_ID,
  E2E_SHEET_NAME,
  type ExtensionWorker,
} from "./pages/extension-worker";
import { OptionsPage } from "./pages/options.page";

const HEADER = ["Name", "Value"];
const SEED_NAMES = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
];
const LINKEDIN = "https://linkedin.com/in/alex-morgan-example";
const GITHUB = "https://github.com/alex-morgan-example";

/** Connects a tracker holding this My details tab, or none. */
async function connect(
  {
    context,
    google,
    worker,
  }: {
    context: BrowserContext;
    google: FakeGoogle;
    worker: ExtensionWorker;
  },
  details?: string[][],
): Promise<void> {
  google.addSpreadsheet(E2E_SHEET_ID, E2E_SHEET_NAME, {
    Tracker: [
      [
        "Company",
        "Title",
        "Link",
        "Status",
        "Added on",
        "Updated on",
        "Salary",
        "Notes",
      ],
    ],
    Statuses: [],
    Categories: [],
    Settings: [],
    ...(details ? { "My details": details } : {}),
  });
  await worker.connectTracker(context);
}

const detailsRows = (google: FakeGoogle, width = 2) =>
  google.tab(E2E_SHEET_ID, "My details")?.rows(width);

test("copying from the popup keeps the typed form, says so, and rests after 2 seconds", async ({
  context,
  google,
  worker,
  popup,
}) => {
  await connect({ context, google, worker }, [HEADER, ["LinkedIn", LINKEDIN]]);
  await popup.open();
  await popup.standInClipboard();
  await popup.company.fill("Globex");
  await popup.title.fill("Engineer");

  const clickedAt = Date.now();
  await popup.copyButton("LinkedIn").click();
  await expect(popup.outcome("LinkedIn copied")).toBeVisible();
  await expect(popup.editDetailsButton).toBeHidden();
  expect(await popup.copied()).toEqual([LINKEDIN]);
  await expect(popup.company).toHaveValue("Globex");
  await expect(popup.title).toHaveValue("Engineer");

  await expect(popup.outcome("LinkedIn copied")).toHaveCount(0, {
    timeout: 4000,
  });
  expect(Date.now() - clickedAt).toBeGreaterThanOrEqual(1900);
  await expect(popup.editDetailsButton).toBeVisible();
});

test("Edit uses the open Stillhunt page and puts the focus on the My details heading", async ({
  context,
  extensionId,
  google,
  worker,
  appTabs,
  popup,
}) => {
  await connect({ context, google, worker }, [HEADER, ["LinkedIn", LINKEDIN]]);
  await appTabs.closeAll();
  const open = await context.newPage();
  await open.goto(`chrome-extension://${extensionId}/options.html#board`);
  await expect(open).toHaveTitle(/board/);
  await popup.open();

  await popup.editDetailsButton.click();

  const options = new OptionsPage(open, extensionId);
  const heading = options.section("My details");
  await expect(heading).toBeFocused();
  await expect
    .poll(() => options.gapBelowHeader(heading))
    .toBeGreaterThanOrEqual(0);
  await expect
    .poll(() => options.gapBelowHeader(heading))
    .toBeLessThanOrEqual(48);
  expect(appTabs.count()).toBe(1);
});

test("the first change on a tracker without the tab creates it with the predefined names and the change", async ({
  context,
  google,
  worker,
  details,
}) => {
  await connect({ context, google, worker });
  await details.open();
  await expect(details.names).toHaveCount(SEED_NAMES.length);
  for (const [i, name] of SEED_NAMES.entries())
    await expect(details.names.nth(i)).toHaveValue(name);
  expect(google.tab(E2E_SHEET_ID, "My details")).toBeUndefined();

  await details.saveValue("GitHub", GITHUB);

  await expect(details.message("GitHub saved.")).toBeVisible();
  await expect
    .poll(() => detailsRows(google))
    .toEqual([
      HEADER,
      ...SEED_NAMES.map((name) => [name, name === "GitHub" ? GITHUB : ""]),
    ]);
});

test("values that look like numbers or formulas are stored as text and come back unchanged", async ({
  context,
  google,
  worker,
  details,
  popup,
}) => {
  const typed = [
    { name: "Phone", value: "+48 555 010 199" },
    { name: "Full name", value: "007" },
    { name: "Email", value: "=1+1" },
  ];
  await connect({ context, google, worker }, [
    HEADER,
    ...typed.map((d) => [d.name, ""]),
  ]);
  await details.open();
  for (const d of typed) {
    await details.saveValue(d.name, d.value);
    await expect(details.message(`${d.name} saved.`)).toBeVisible();
  }
  await expect
    .poll(() =>
      typed.map((_, i) =>
        google.tab(E2E_SHEET_ID, "My details")?.enteredValue(i + 1, 1),
      ),
    )
    .toEqual(typed.map((d) => ({ stringValue: d.value })));

  await worker.refreshTracker(context);
  await details.reload();
  for (const d of typed)
    await expect(details.value(d.name)).toHaveValue(d.value);
  await popup.open();
  await popup.standInClipboard();
  for (const d of typed) {
    await popup.copyButton(d.name).click();
    await expect(popup.outcome(`${d.name} copied`)).toBeVisible();
  }
  expect(await popup.copied()).toEqual(typed.map((d) => d.value));
});

test("Remove takes the row out of the sheet, and Undo puts it back with its extra column", async ({
  context,
  google,
  worker,
  details,
}) => {
  const table = [
    [...HEADER, "Comment"],
    ["Full name", "Alex Morgan", "as in the passport"],
    ["GitHub", GITHUB, "the work account"],
    ["Website", "https://example.com", "old"],
  ];
  await connect({ context, google, worker }, table);
  await details.open();

  await details.removeButton("GitHub").click();
  await expect(details.message("GitHub removed.")).toBeVisible();
  await expect
    .poll(() => detailsRows(google, 3))
    .toEqual(table.filter((row) => row[0] !== "GitHub"));

  await details.undoButton.click();
  await expect.poll(() => detailsRows(google, 3)).toEqual(table);
  await expect(details.value("GitHub")).toHaveValue(GITHUB);
});

test("a detail is added with the keyboard alone, below the last row", async ({
  context,
  google,
  worker,
  details,
}) => {
  await connect({ context, google, worker }, [HEADER, ["GitHub", GITHUB]]);
  await details.open();

  await details.addDetailButton.press("Enter");
  await expect(details.names).toHaveCount(2);
  await expect(details.names.last()).toBeFocused();
  // Through the empty row and back: it stays while the focus is in it.
  await details.press("Tab");
  await expect(details.newValue).toBeFocused();
  await details.press("Shift+Tab");
  await details.type("Notice period");
  await details.press("Tab");
  await details.type("One month");
  await details.press("Enter");

  await expect(details.message("Notice period saved.")).toBeVisible();
  await expect
    .poll(() => detailsRows(google))
    .toEqual([HEADER, ["GitHub", GITHUB], ["Notice period", "One month"]]);
});

test("a value changed for a detail that was deleted in the sheet writes nothing and says so", async ({
  context,
  google,
  worker,
  details,
}) => {
  await connect({ context, google, worker }, [
    HEADER,
    ["Full name", "Alex Morgan"],
    ["GitHub", GITHUB],
  ]);
  await details.open();
  await expect(details.value("GitHub")).toHaveValue(GITHUB);
  google.tab(E2E_SHEET_ID, "My details")?.deleteRow(2);

  await details.saveValue("GitHub", "https://github.com/someone-else");

  await expect(
    details.message("“GitHub” is no longer in your sheet."),
  ).toBeVisible();
  await expect(details.value("GitHub")).toHaveCount(0);
  expect(detailsRows(google)).toEqual([HEADER, ["Full name", "Alex Morgan"]]);
});

test("a rename to a name that was added in the sheet meanwhile is refused, and the detail keeps its value", async ({
  context,
  google,
  worker,
  details,
}) => {
  await connect({ context, google, worker }, [HEADER, ["GitHub", GITHUB]]);
  await details.open();
  await expect(details.value("GitHub")).toHaveValue(GITHUB);
  google.tab(E2E_SHEET_ID, "My details")?.addRow(["Code", "somebody else's"]);

  await details.names.first().fill("Code");
  await details.names.first().press("Enter");
  await expect(details.message("“Code” is already in the list.")).toBeVisible();
  await expect(details.names.first()).toHaveValue("Code");
  await expect(details.value("GitHub")).toHaveValue(GITHUB);

  await details.names.first().fill("Repositories");
  await details.names.first().press("Enter");
  await expect(details.message("Repositories saved.")).toBeVisible();
  expect(detailsRows(google)).toEqual([
    HEADER,
    ["Repositories", GITHUB],
    ["Code", "somebody else's"],
  ]);
});

test("with 20 details the popup stays within 600px, its footer and band in view", async ({
  context,
  google,
  worker,
  popup,
}) => {
  const rows = Array.from({ length: 20 }, (_, i) => [
    `Detail number ${i + 1}`,
    `value ${i + 1}`,
  ]);
  await connect({ context, google, worker }, [HEADER, ...rows]);
  await popup.useTallestSize();
  await popup.open();

  await expect(popup.copyButtons).toHaveCount(20);
  await expect(popup.addButton).toBeInViewport({ ratio: 1 });
  await expect(popup.detailsTitle).toBeInViewport({ ratio: 1 });
  await expect(popup.editDetailsButton).toBeInViewport({ ratio: 1 });
  await expect(popup.copyButton("Detail number 1")).toBeInViewport({
    ratio: 1,
  });
  expect(await popup.contentHeight()).toBeLessThanOrEqual(600);
});
