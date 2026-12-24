/** excel LLD §12.6: an Excel tracker from set-up to a browser restart, in a real browser. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readDocument } from "../src/backends/excel/tables";
import { openWorkbook } from "../src/xlsx/workbook";
import {
  buildPackage,
  fixture,
  MINIMAL_STYLES,
} from "../test/fakes/excel/workbook";
import {
  launchExcel,
  PICKED,
  readPicked,
  writePicked,
} from "./pages/file-stubs";

const COLUMNS = ["Company", "Title", "Status", "Salary"];

/** The jobs as the file holds them. */
async function jobsInFile(page: Page): Promise<string[][]> {
  const wb = await openWorkbook(await readPicked(page));
  const [header = [], ...rows] = readDocument(wb).doc.tables.main;
  return rows.map((r) =>
    COLUMNS.map((c) => String(r[header.indexOf(c)] ?? "")),
  );
}

/** Renames a company in the file, as a spreadsheet program would. */
async function renameOutside(page: Page, from: string, to: string) {
  const wb = await openWorkbook(await readPicked(page));
  const { main, doc } = readDocument(wb);
  const header = doc.tables.main[0] ?? [];
  const column = header.indexOf("Company");
  const row = doc.tables.main.findIndex((r) => r[column] === from);
  wb.worksheet(main).setValue(row + 1, column + 1, to);
  await writePicked(page, await wb.save());
}

const card = (page: Page | Locator, company: string) =>
  page.getByRole("article").filter({ hasText: company });
const column = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });

test("an Excel tracker, from set-up to a browser restart", async () => {
  const profile = mkdtempSync(path.join(tmpdir(), "e2e-excel-"));
  let session = await launchExcel(profile);
  try {
    const page = await session.open("options.html?onboarding=1");

    await test.step("create", async () => {
      await page.getByRole("button", { name: "Excel file" }).click();
      await page.getByRole("button", { name: "Create a new tracker" }).click();
      await page.getByRole("button", { name: "Choose where to save" }).click();
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByText(PICKED)).toBeVisible();
      await page.getByRole("button", { name: "Open board" }).click();
    });

    await test.step("add from the popup", async () => {
      const popup = await session.open("popup.html");
      await popup.getByLabel("Company").fill("Northwind");
      await popup.getByLabel("Title").fill("Designer");
      await popup.getByRole("button", { name: "Add to tracker" }).click();
      await expect(
        popup.getByRole("heading", { name: `Added to ${PICKED}.` }),
      ).toBeVisible();
      await popup.close();
      await expect(card(page, "Northwind")).toBeVisible();
    });

    await test.step("add from the board", async () => {
      await page.getByRole("button", { name: "Add job" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Company").fill("Contoso");
      await dialog.getByRole("button", { name: "Add to tracker" }).click();
      await expect(card(page, "Contoso")).toBeVisible();
    });

    await test.step("move", async () => {
      await card(page, "Northwind")
        .getByRole("button", { name: "Card menu" })
        .click();
      await page.getByRole("menuitem", { name: /^All statuses/ }).click();
      await page
        .getByRole("menu", { name: "All statuses" })
        .getByRole("menuitem", { name: "Applied", exact: true })
        .click();
      await expect(card(column(page, "Applied"), "Northwind")).toBeVisible();
    });

    await test.step("edit", async () => {
      await card(page, "Northwind").locator("button.body").click();
      const panel = page.getByRole("dialog", { name: "Job details" });
      await panel.getByLabel("Salary").fill("90k");
      await panel.getByLabel("Salary").press("Enter");
    });

    await test.step("the file holds it all", async () => {
      await expect
        .poll(() => jobsInFile(page))
        .toContainEqual(["Northwind", "Designer", "Saved, Applied", "90k"]);
      expect(await jobsInFile(page)).toHaveLength(2);
      await page.keyboard.press("Escape");
    });

    await test.step("an outside edit appears within 2 seconds", async () => {
      await renameOutside(page, "Contoso", "Fabrikam");
      await expect(card(page, "Fabrikam")).toBeVisible({ timeout: 2_000 });
    });

    await test.step("withdrawn access, then Allow", async () => {
      await session.withdrawAccess();
      const allow = page.getByRole("button", { name: "Allow" });
      await expect(allow).toBeVisible();
      await expect(page.getByRole("button", { name: "Add job" })).toBeHidden();
      await expect(card(page, "Northwind")).toBeVisible();
      await allow.click();
      await expect(allow).toBeHidden();
      await expect(page.getByRole("button", { name: "Add job" })).toBeVisible();
    });

    expect(await session.googleCalls()).toEqual([]);

    await test.step("the tracker is still there after a restart", async () => {
      await session.context.close();
      session = await launchExcel(profile);
      const board = await session.open("options.html#board");
      await expect(card(board, "Northwind")).toBeVisible();
      await expect(card(board, "Fabrikam")).toBeVisible();
      await expect(
        board.getByRole("button", { name: "Add job" }),
      ).toBeVisible();
      expect(await session.googleCalls()).toEqual([]);
    });
  } finally {
    await session.context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("opening files: refused, previewed, and a Google Sheets download", async () => {
  const profile = mkdtempSync(path.join(tmpdir(), "e2e-excel-"));
  const session = await launchExcel(profile);
  try {
    const page = await session.open("options.html?onboarding=1");
    await page.getByRole("button", { name: "Excel file" }).click();
    const bytesNow = async () => Array.from(await readPicked(page));
    const open = () =>
      page.getByRole("button", { name: "Open an existing tracker" }).click();

    await test.step("a file that is no xlsx is refused and unchanged", async () => {
      const junk = new TextEncoder().encode("Company,Title\nAcme,Engineer\n");
      await writePicked(page, junk);
      await open();
      await expect(page.getByRole("alert")).toContainText(
        "isn't an Excel file",
      );
      expect(await bytesNow()).toEqual(Array.from(junk));
    });

    await test.step("another spreadsheet is previewed before anything is written", async () => {
      const budget = await buildPackage({
        sheets: [
          {
            name: "Budget",
            rows: [
              ["Item", "Cost"],
              ["Rent", 900],
            ],
          },
        ],
        styles: MINIMAL_STYLES,
      });
      await writePicked(page, budget);
      await page.getByRole("button", { name: "Pick another" }).click();
      await expect(
        page.getByRole("button", { name: "Use this file" }),
      ).toBeVisible();
      expect(await bytesNow()).toEqual(Array.from(budget));
      await page.getByRole("button", { name: "Pick another" }).click();
    });

    await test.step("a Google Sheets download opens with its jobs", async () => {
      await writePicked(page, await fixture("google-sheets"));
      await open();
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("button", { name: "Open board" }).click();
      for (const company of ["Hooli", "Globex", "Acme"])
        await expect(card(page, company).first()).toBeVisible();
    });

    expect(await session.googleCalls()).toEqual([]);
  } finally {
    await session.context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
