/** My details in the built extension, against the fake Google: popup band, Settings, the sheet. */
import { STANDARD_COLUMNS } from "../src/tracker/columns";
import { SEED_LABELS } from "../src/tracker/labels";
import { settingsTable, statusesTable } from "../src/tracker/tabs";
import type { Cell, TrackerTables } from "../src/tracker/parse";
import { must } from "../test/helpers/must";
import { expect, test, type Fixtures } from "./fixtures";
import { connectFakeGoogle } from "./pages/fake-google";

const HEADER = ["Name", "Value"];

const tables = (details?: Cell[][]): TrackerTables => ({
  main: [[...STANDARD_COLUMNS]],
  statuses: statusesTable([...SEED_LABELS]),
  settings: settingsTable({ statusMode: "single" }),
  ...(details ? { details } : {}),
});

const SAVED: Cell[][] = [
  HEADER,
  ["Full name", "Alex Doe"],
  ["Phone", "+48 0555 010 199"],
  ["Email", ""],
  ["LinkedIn", "https://www.linkedin.example/in/alex-doe-with-a-long-address"],
];

test("the popup copies a saved detail and its Edit opens the section", async ({
  context,
  serviceWorker,
  worker,
  popup,
  appTabs,
}) => {
  await connectFakeGoogle(context, serviceWorker, worker, tables(SAVED));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await popup.open();
  const page = must(context.pages().at(-1));

  const phone = page.getByRole("button", { name: "Copy Phone" });
  await expect(phone).toHaveAttribute("title", "+48 0555 010 199");
  await expect(page.getByRole("button", { name: "Copy Email" })).toHaveCount(0);
  await expect(popup.company).toBeFocused();
  expect((await phone.boundingBox())?.height).toBe(32);
  await popup.title.fill("Engineer");

  const before = await phone.boundingBox();
  await phone.click();
  await expect(page.getByRole("status")).toHaveText("Phone copied");
  expect(await phone.boundingBox()).toEqual(before);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "+48 0555 010 199",
  );
  await expect(phone).toBeFocused();
  await expect(popup.title).toHaveValue("Engineer");
  const edit = page.getByRole("button", { name: "Edit" });
  await expect(edit).toBeVisible();

  const opened = context.pages().length;
  await edit.click();
  // The install tab is the open Stillhunt page: it is reused, its set-up giving way.
  await expect.poll(() => appTabs.count()).toBe(1);
  expect(context.pages().length).toBeLessThanOrEqual(opened);
  const app = must(
    context.pages().find((p) => p.url().includes("/options.html")),
  );
  const heading = app.getByRole("heading", { name: "My details" });
  await expect(heading).toBeFocused();
  const header = await app.getByRole("banner").boundingBox();
  await expect
    .poll(async () => must(await heading.boundingBox()).y - must(header).height)
    .toBeLessThan(40);
  expect(must(await heading.boundingBox()).y).toBeGreaterThanOrEqual(
    must(header).height,
  );
});

test("Settings saves field by field, creating the tab on the first change", async ({
  context,
  serviceWorker,
  worker,
  options,
}) => {
  const { api } = await connectFakeGoogle(
    context,
    serviceWorker,
    worker,
    tables(),
  );
  await options.open();
  const page = must(context.pages().at(-1));
  const region = page.getByRole("region", { name: "My details" });
  const names = region.getByRole("textbox", { name: "Name", exact: true });
  const rows = () => api.tables().details?.map((r) => [r[0], r[1] ?? ""]);
  await expect(names).toHaveCount(6);
  expect(api.sheetTitles()).not.toContain("My details");

  const phone = region.getByRole("textbox", { name: "Phone value" });
  await phone.fill("+48 0555");
  await phone.press("Tab");
  await expect(region.getByText("Phone saved.")).toBeVisible();
  expect(rows()).toEqual([
    HEADER,
    ["Full name", ""],
    ["Email", ""],
    ["Phone", "+48 0555"],
    ["LinkedIn", ""],
    ["GitHub", ""],
    ["Website", ""],
  ]);

  // A click straight from a field to a button saves the field and presses the button.
  await region.getByRole("textbox", { name: "Email value" }).fill("=a@b");
  await region.getByRole("button", { name: "Add a detail" }).click();
  await expect(names).toHaveCount(7);
  await expect(names.last()).toBeFocused();
  // A press as long as a person's: the empty row stays, with the cursor in it.
  for (let i = 0; i < 2; i++) {
    await region
      .getByRole("button", { name: "Add a detail" })
      .click({ delay: 90 });
    await expect(names.last()).toBeFocused();
    await expect(names).toHaveCount(7);
  }
  await names.last().fill("Portfolio");
  await region.getByRole("textbox", { name: "Value", exact: true }).click();
  await expect(region.getByText("Portfolio saved.")).toBeVisible();
  await region.getByRole("textbox", { name: "Portfolio value" }).fill("p");
  await region.getByRole("textbox", { name: "Portfolio value" }).press("Enter");
  await expect.poll(rows).toContainEqual(["Portfolio", "p"]);
  expect(rows()).toContainEqual(["Email", "=a@b"]);

  await region.getByRole("button", { name: "Remove Phone" }).click();
  const undo = region.getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  await expect.poll(rows).not.toContainEqual(["Phone", "+48 0555"]);
  await undo.click();
  await expect(region.getByText("Phone restored.")).toBeVisible();
  expect(rows()?.[3]).toEqual(["Phone", "+48 0555"]);

  await names.nth(1).fill("phone");
  await names.nth(1).press("Enter");
  await expect(
    region.getByText("“Phone” is already in the list."),
  ).toBeVisible();
  expect(rows()?.[2]).toEqual(["Email", "=a@b"]);
});

test("an offline change waits, then reaches the sheet", async ({
  context,
  serviceWorker,
  worker,
  options,
}) => {
  const fake = await connectFakeGoogle(
    context,
    serviceWorker,
    worker,
    tables(SAVED),
  );
  await options.open();
  const page = must(context.pages().at(-1));
  const phone = page.getByRole("textbox", { name: "Phone value" });
  await expect(phone).toHaveValue("+48 0555 010 199");
  fake.state.offline = true;
  await phone.fill("123");
  await phone.press("Enter");
  await expect(page.getByText(/will be saved when the tracker/)).toBeVisible();
  await expect(phone).toHaveValue("123");
  fake.state.offline = false;
  await page.reload();
  await expect.poll(() => fake.api.tables().details?.[2]?.[1]).toBe("123");
  await expect(phone).toHaveValue("123");
});

/** Settings open on a tracker whose Google can be taken away. */
async function openSettings(
  { context, serviceWorker, worker, options }: Fixtures,
  details: Cell[][],
) {
  const fake = await connectFakeGoogle(
    context,
    serviceWorker,
    worker,
    tables(details),
  );
  await options.open();
  const page = must(context.pages().at(-1));
  const region = page.getByRole("region", { name: "My details" });
  await expect(
    region.getByRole("textbox", { name: "Phone value" }),
  ).toHaveValue("1");
  const refresh = () => page.getByRole("button", { name: "Refresh" }).click();
  return { ...fake, region, refresh };
}

const SMALL: Cell[][] = [
  ["Name", "Value", "Mine"],
  ["Phone", "1", "work"],
  ["GitHub", "g", "note"],
];

test("a queued change that is refused is reported in the section", async ({
  context,
  serviceWorker,
  worker,
  options,
}) => {
  const { api, state, region, refresh } = await openSettings(
    { context, serviceWorker, worker, options } as Fixtures,
    SMALL,
  );
  state.offline = true;
  const value = region.getByRole("textbox", { name: "GitHub value" });
  await value.fill("new");
  await value.press("Enter");
  await expect(region.getByText(/will be saved when/)).toBeVisible();
  // Someone removes the row in the sheet before Google is back.
  await api.fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${api.spreadsheetId}:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: "Bearer e2e" },
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: api.sheetId("My details"),
                dimension: "ROWS",
                startIndex: 2,
                endIndex: 3,
              },
            },
          },
        ],
      }),
    },
  );
  state.offline = false;
  await refresh();
  await expect(
    region.getByText("“GitHub” is no longer in your sheet."),
  ).toBeVisible();
  await expect(value).toHaveCount(0);
});

test("Undo of a removal written later brings the whole row back", async ({
  context,
  serviceWorker,
  worker,
  options,
}) => {
  const { api, state, region, refresh } = await openSettings(
    { context, serviceWorker, worker, options } as Fixtures,
    SMALL,
  );
  state.offline = true;
  await region.getByRole("button", { name: "Remove Phone" }).click();
  await expect(region.getByText(/will be saved when/)).toBeVisible();
  state.offline = false;
  await refresh();
  await expect.poll(() => api.tables().details?.length).toBe(2);
  await region.getByRole("button", { name: "Undo" }).click();
  await expect(region.getByText("Phone restored.")).toBeVisible();
  expect(api.tables().details).toEqual(SMALL);
});

test("a refused new name never writes into the row that has it", async ({
  context,
  serviceWorker,
  worker,
  options,
}) => {
  const { api, state, region, refresh } = await openSettings(
    { context, serviceWorker, worker, options } as Fixtures,
    SMALL,
  );
  state.offline = true;
  await region.getByRole("button", { name: "Add a detail" }).click();
  const name = region.getByRole("textbox", { name: "Name" }).last();
  await name.fill("Portfolio");
  await name.press("Tab");
  const value = region.getByRole("textbox", { name: "Portfolio value" });
  await value.fill("mine");
  await value.press("Enter");
  // The value waits behind the add's own offline tries.
  await expect(region.getByText(/will be saved when/)).toBeVisible({
    timeout: 20_000,
  });
  // Someone adds a row of that name in the sheet before Google is back.
  const theirs = ["Portfolio", "THEIRS"];
  await api.fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${api.spreadsheetId}:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: "Bearer e2e" },
      body: JSON.stringify({
        requests: [
          {
            updateCells: {
              start: {
                sheetId: api.sheetId("My details"),
                rowIndex: SMALL.length,
                columnIndex: 0,
              },
              rows: [
                {
                  values: theirs.map((stringValue) => ({
                    userEnteredValue: { stringValue },
                  })),
                },
              ],
              fields: "userEnteredValue",
            },
          },
        ],
      }),
    },
  );
  state.offline = false;
  await refresh();
  await expect(
    region.getByText("“Portfolio” is already in the list.").first(),
  ).toBeVisible();
  // The typed text stays in a row of its own, beside theirs.
  await expect(
    region.getByRole("textbox", { name: "Portfolio value" }),
  ).toHaveValue("THEIRS");
  await expect(
    region.getByRole("textbox", { name: "Value", exact: true }),
  ).toHaveValue("mine");
  expect(api.tables().details).toEqual([...SMALL, theirs]);
});
