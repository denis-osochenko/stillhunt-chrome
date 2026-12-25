// excel PRD §14.1, the must-haves of a tracker file, against the built extension.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { fixtureXlsx, readParts, sheetXml } from "../test/helpers/workbook";
import { miniXlsx } from "../test/helpers/workbook";
import { richXlsx } from "../test/helpers/rich-workbook";
import {
  ExcelFile,
  FILE,
  finishSetUp,
  rowsOf,
  trackerFile,
} from "./pages/excel-file";
import { expect, test } from "./pages/excel-test";

const JOBS = [
  {
    company: "Acme",
    status: "Saved",
    addedOn: "2026-11-01",
    notes: "call Ann",
  },
  { company: "Globex", status: "Applied", addedOn: "2026-11-02" },
  { company: "Initech", status: "Applied", addedOn: "2026-11-03" },
];

const column = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const card = (page: Page, company: string) =>
  page.getByRole("article").filter({ hasText: company });
const move = (page: Page, company: string, to: string) =>
  card(page, company).dragTo(column(page, to));
const names = async (excel: ExcelFile) =>
  (await excel.rows()).map((r) => r["Company"]);
const statusOf = async (excel: ExcelFile, company: string) =>
  (await excel.rows()).find((r) => r["Company"] === company)?.["Status"];
const today = () => new Date().toLocaleDateString("sv");

for (const [mode, label] of [
  ["history", "Status history (several labels)"],
  ["single", "One status per job"],
] as const) {
  test(`M1 and M2: a new ${mode} tracker is created without a sign-in and is a whole workbook`, async ({
    excel,
  }) => {
    const page = await excel.page("options.html?onboarding=1");
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(
      "Where should your tracker live?",
    );
    await page.getByRole("button", { name: /^Excel file/ }).click();
    await page.getByRole("button", { name: "Create a new tracker" }).click();
    await page.getByLabel(label).check();
    await page.getByLabel("File name").fill("My jobs");
    await page.getByRole("button", { name: "Choose where to save" }).click();
    await finishSetUp(page);

    const bytes = await excel.read("My jobs.xlsx");
    const parts = Object.fromEntries(
      Object.entries(unzipSync(bytes)).map(([n, v]) => [n, strFromU8(v)]),
    );
    const broken = await page.evaluate(
      (all) =>
        Object.entries(all)
          .filter(([name]) => /\.(xml|rels|vml)$/.test(name))
          .filter(
            ([, xml]) =>
              new DOMParser()
                .parseFromString(xml, "application/xml")
                .querySelector("parsererror") !== null,
          )
          .map(([name]) => name),
      parts,
    );
    expect(broken).toEqual([]);
    const book = parts["xl/workbook.xml"] ?? "";
    for (const tab of ["Tracker", "Statuses", "Categories", "Settings"])
      expect(book).toContain(`name="${tab}"`);
    const sheet = parts["xl/worksheets/sheet1.xml"] ?? "";
    expect(sheet).toContain("<autoFilter");
    // Several labels per job can't be picked from a list, so the Status
    // dropdown is there with one status per job only.
    expect(sheet.includes("<dataValidations")).toBe(mode === "single");
    expect(parts["xl/worksheets/sheet2.xml"]).toContain("Categories!$A$2");
    expect(sheet).toContain("<conditionalFormatting");
    expect(sheet).toMatch(/<c r="A1"[^>]* s="\d+"/); // the header's style
    const all = Object.values(parts).join("");
    for (const seed of ["Company", "Title", "Status", "Saved", "Rejected"])
      expect(all).toContain(seed);
    expect(await rowsOf(bytes)).toEqual([]);
  });
}

test("M3: closing a file dialog changes nothing and returns to the step before it", async ({
  excel,
}) => {
  await excel.set({ "e2e:save": "close", "e2e:open": "close" });
  const page = await excel.setUp();
  const heading = page.getByRole("heading", { level: 2 });
  const choose = "Start a new tracker or use one you already have?";

  await page.getByRole("button", { name: "Open an existing tracker" }).click();
  await expect(heading).toHaveText(choose);
  await page.getByRole("button", { name: "Create a new tracker" }).click();
  await page.getByRole("button", { name: "Choose where to save" }).click();
  await expect(heading).toHaveText("New tracker");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("M4: a tracker file opens at once with its labels, colours and settings", async ({
  excel,
}) => {
  const page = await excel.connect(
    await trackerFile(JOBS),
    "Existing tracker.xlsx",
  );
  await expect(column(page, "Saved").getByRole("article")).toHaveCount(1);
  await expect(column(page, "Applied").getByRole("article")).toHaveCount(2);
});

test("M4: an Excel download of a Google Sheet opens like any other", async ({
  excel,
}) => {
  const page = await excel.connect(fixtureXlsx("google-export"), "Export.xlsx");
  await expect(page.getByTitle("Export.xlsx")).toBeVisible();
  await expect(page.getByRole("article").first()).toBeVisible();
});

test("M4: a plain workbook is previewed and nothing is written before Use this file", async ({
  excel,
}) => {
  const plain = miniXlsx({
    sheets: {
      List: sheetXml([
        ["Company", "Position"],
        ["Hooli", "Dev"],
      ]),
    },
  });
  await excel.write(plain, "list.xlsx");
  await excel.set({ "e2e:open": "list.xlsx" });
  const page = await excel.setUp();
  await page.getByRole("button", { name: "Open an existing tracker" }).click();
  const use = page.getByRole("button", { name: "Use this file" });
  await expect(use).toBeVisible();
  expect(await excel.read("list.xlsx")).toEqual(plain);
  await use.click();
  await finishSetUp(page);
  await expect(card(page, "Hooli")).toBeVisible();
  expect(await excel.read("list.xlsx")).not.toEqual(plain);
});

test("M6: adds, moves and edits are saved at once with the right row, dates and history", async ({
  excel,
}) => {
  const board = await excel.connect(await trackerFile(JOBS));

  const popup = await excel.page("popup.html");
  await popup.getByLabel("Company").fill("Umbrella");
  await popup.getByLabel("Title").fill("Ops");
  await popup.getByRole("button", { name: "Add to tracker" }).click();
  await expect(
    popup.getByRole("button", { name: "Add another" }),
  ).toBeVisible();
  const added = (await excel.rows()).find((r) => r["Company"] === "Umbrella");
  expect(added).toMatchObject({ Title: "Ops", "Added on": today() });
  await popup.close();

  await board.bringToFront();
  await board.getByRole("button", { name: "Add job" }).click();
  const dialog = board.getByRole("dialog");
  await dialog.getByLabel("Company").fill("Stark");
  await dialog.getByLabel("Title").fill("Eng");
  await dialog.getByRole("button", { name: "Add to tracker" }).click();
  await expect(card(board, "Stark")).toBeVisible();
  expect(await names(excel)).toContain("Stark");

  await move(board, "Acme", "Applied");
  await expect.poll(() => statusOf(excel, "Acme")).toBe("Saved, Applied");
  const moved = (await excel.rows()).find((r) => r["Company"] === "Acme");
  expect(moved?.["Updated on"]).toBe(today());

  await card(board, "Globex").locator("button.body").click();
  const notes = board.getByRole("textbox", { name: "Notes" });
  await notes.fill("second round");
  await notes.blur();
  await expect
    .poll(
      async () =>
        (await excel.rows()).find((r) => r["Company"] === "Globex")?.["Notes"],
    )
    .toBe("second round");
});

test("M7: a read sorts an untidy file, and a tidy one is not written", async ({
  excel,
}) => {
  const untidy = miniXlsx({
    sheets: {
      Tracker: sheetXml([
        ["Company", "Title", "Status"],
        ["Old", "Dev", "Rejected"],
        ["New", "Dev", "Offer"],
      ]),
    },
  });
  const page = await excel.connect(untidy);
  expect(await names(excel)).toEqual(["New", "Old"]);
  const tidy = await excel.read();
  const stamp = await excel.modified();
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.reload();
  await expect(card(page, "New")).toBeVisible();
  expect(await excel.read()).toEqual(tidy);
  expect(await excel.modified()).toBe(stamp);
});

test("M8: a save keeps what is not the extension's", async ({ excel }) => {
  const rich = richXlsx({
    rows: [
      ["Company", "Title", "Status", "Mine"],
      ["Old", "Dev", "Saved", { f: "A2&B2", v: "OldDev", t: "str" }],
      ["New", "Dev", "Offer", { f: "A3&B3", v: "NewDev", t: "str" }],
    ],
    after:
      '<conditionalFormatting sqref="B2:B3"><cfRule type="expression" priority="1"><formula>LEN(B2)&gt;99</formula></cfRule></conditionalFormatting>',
    others: { Extra: sheetXml([["keep me"]]) },
    comments: ["A2"],
    chart: ["Tracker!$A$2:$A$3"],
    links: ["https://example.com/"],
  });
  const page = await excel.connect(rich);
  await move(page, "Old", "Applied");
  await expect.poll(() => statusOf(excel, "Old")).toBe("Applied");

  const parts = readParts(await excel.read());
  const sheet = parts["xl/worksheets/sheet1.xml"] ?? "";
  const rows = await excel.rows();
  expect(rows.map((r) => r["Company"])).toEqual(["New", "Old"]);
  // Each formula still reads its own row, and the comment went with its job.
  expect(sheet).toMatch(/<c r="D2"[^>]*><f>A2&amp;B2<\/f><v>NewDev<\/v><\/c>/);
  expect(sheet).toMatch(/<c r="D3"[^>]*><f>A3&amp;B3<\/f><v>OldDev<\/v><\/c>/);
  expect(sheet).toContain("LEN(B2)&gt;99");
  expect(parts["xl/comments1.xml"]).toContain('ref="A3"');
  expect(parts["xl/charts/chart1.xml"]).toContain("Tracker!$A$2:$A$3");
  expect(parts["xl/worksheets/_rels/sheet1.xml.rels"]).toContain(
    "https://example.com/",
  );
  expect(Object.values(parts).join("")).toContain("keep me");
});

test("M9: another program's change is picked up and not overwritten, and a conflict is refused", async ({
  excel,
}) => {
  const page = await excel.connect(await trackerFile(JOBS));
  await expect(card(page, "Globex")).toBeVisible();

  const elsewhere = await trackerFile([
    ...JOBS,
    { company: "Hooli", status: "Saved" },
  ]);
  await excel.write(elsewhere);
  await expect(card(page, "Hooli")).toBeVisible({ timeout: 2000 });

  await move(page, "Acme", "Applied");
  await expect.poll(() => statusOf(excel, "Acme")).toBe("Saved, Applied");
  expect(await names(excel)).toContain("Hooli");

  // The page stops looking, so that the move meets a file that changed under it.
  await page.evaluate(() => {
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: () => new Promise(() => {}),
    });
  });
  await page.waitForTimeout(1100);
  await excel.write(
    await trackerFile(
      JOBS.map((j) => (j.company === "Globex" ? { ...j, status: "Offer" } : j)),
    ),
  );
  // One message shows at a time, and the move's would be in front.
  await page.getByRole("button", { name: "Dismiss" }).click();
  await move(page, "Globex", "Saved");
  await expect(
    page.getByText("Globex changed in the file. Showing its current status."),
  ).toBeVisible();
  expect(await statusOf(excel, "Globex")).toBe("Offer");
});

test("M10: several quick changes are all saved, in order", async ({
  excel,
}) => {
  const page = await excel.connect(await trackerFile(JOBS));
  // Through the card menu: each pick is a change made while the ones before it
  // are still being saved, and cards that move meanwhile don't derail a click.
  const pick = async (company: string, label: string) => {
    await card(page, company)
      .getByRole("button", { name: "Card menu" })
      .click();
    await page.getByRole("menuitem", { name: /^All statuses/ }).click();
    await page
      .getByRole("menu", { name: "All statuses" })
      .getByRole("menuitem", { name: label, exact: true })
      .click();
  };
  await pick("Acme", "Applied");
  await pick("Acme", "Offer");
  await pick("Globex", "Offer");
  await pick("Initech", "Offer");
  await pick("Acme", "Applied");
  await expect
    .poll(() => statusOf(excel, "Acme"))
    .toBe("Saved, Applied, Offer, Applied");
  await expect.poll(() => statusOf(excel, "Globex")).toBe("Applied, Offer");
  await expect.poll(() => statusOf(excel, "Initech")).toBe("Applied, Offer");
});

test("M13: the tracker is still there after a browser restart", async ({}) => {
  const dir = mkdtempSync(path.join(tmpdir(), "stillhunt-e2e-restart-"));
  const extension = path.resolve(
    process.env.EXTENSION_DIR ?? ".output/chrome-mv3",
  );
  const launch = async () => {
    const context = await chromium.launchPersistentContext(dir, {
      channel: "chromium",
      args: [
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
      ],
    });
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker", { timeout: 10_000 }));
    const excel = new ExcelFile(context, worker, new URL(worker.url()).host);
    await excel.install();
    return { context, excel };
  };
  try {
    const first = await launch();
    await first.excel.connect(await trackerFile(JOBS));
    const bytes = await first.excel.read();
    await first.context.close();

    const second = await launch();
    const page = await second.excel.page("options.html#board");
    await expect(card(page, "Globex")).toBeVisible();
    await expect(page.getByTitle(FILE)).toBeVisible();
    expect(await second.excel.read()).toEqual(bytes);
    await second.excel.expectNoGoogle();
    await second.context.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
