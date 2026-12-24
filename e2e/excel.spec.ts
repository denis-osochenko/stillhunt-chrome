import type { BrowserContext, Page } from "@playwright/test";
import { buildXlsx, readXlsx } from "../test/helpers/xlsx";
import { JOBS, trackerDisk } from "../test/helpers/excel-tracker";
import { expect, test } from "./fixtures";
import { ExcelFiles } from "./pages/excel-files";

const NAME = "Jobs.xlsx";
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name });

/** Requests that left the extension for the web: none may (Excel PRD §1). */
function webRequests(context: BrowserContext): string[] {
  const urls: string[] = [];
  context.on("request", (r) => {
    if (/^https?:/.test(r.url())) urls.push(r.url());
  });
  return urls;
}

test("set up, use and reopen a new Excel tracker", async ({
  context,
  serviceWorker,
  onboarding,
  board,
  popup,
}) => {
  const files = await ExcelFiles.install(context, serviceWorker);
  const requests = webRequests(context);
  const page = onboarding.tab;
  await onboarding.open();

  await test.step("the storage choice comes first, Excel recommended", async () => {
    await expect(page.locator("button.choice")).toHaveText([
      /^\s*Excel file\s*Recommended/,
      /^\s*Google Sheets/,
    ]);
    await button(page, "Excel file").click();
    await button(page, "Create a new tracker").click();
  });

  await test.step("closing the dialog returns to the form", async () => {
    await page.getByLabel("File name").fill("My jobs");
    await button(page, "Choose where to save").click();
    await expect
      .poll(async () => (await files.state()).proposed)
      .toEqual(["My jobs.xlsx"]);
    await expect(page.getByLabel("File name")).toHaveValue("My jobs");
  });

  await test.step("saving creates the tracker", async () => {
    await files.set({ picked: NAME });
    await button(page, "Choose where to save").click();
    await button(page, "Continue").click();
    await expect(onboarding.heading).toHaveText("All set");
    await expect(page.getByText(`Tracker: ${NAME}`)).toBeVisible();
    await expect(page.getByRole("link")).toHaveCount(0);
    const { file } = await readXlsx(await files.bytes(NAME));
    expect(file.book.sheets.map((s) => s.name)).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
  });

  await test.step("a job added on the popup and moved on the board is in the file", async () => {
    await popup.open();
    await popup.company.fill("Acme");
    await popup.title.fill("Engineer");
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    await expect(button(popup.tab, "Open sheet")).toHaveCount(0);
    await board.open();
    await board.moveTo("Acme", "Applied");
    await expect
      .poll(async () => (await files.rows(NAME))[1]?.[3])
      .toBe("Saved, Applied");
    expect((await files.rows(NAME))[1]?.slice(0, 2)).toEqual([
      "Acme",
      "Engineer",
    ]);
  });

  await test.step("a job added on the board, quick moves and an edit are all saved, in order", async () => {
    await board.addJobButton.click();
    const dialog = board.tab.getByRole("dialog");
    await dialog.getByLabel("Company").fill("Globex");
    await dialog.getByRole("button", { name: "Add to tracker" }).click();
    await expect(board.card("Globex")).toBeVisible();
    // No waiting between these: each must land on what the one before wrote.
    await board.moveTo("Acme", "Tech interview");
    await board.moveTo("Globex", "Applied");
    await board.moveTo("Acme", "Offer");
    await board.moveTo("Globex", "Rejected");
    await board.cardBody("Acme").click();
    const panel = board.tab.getByRole("dialog", { name: "Job details" });
    await panel.getByLabel("Notes").fill("Call on Friday");
    await panel.getByLabel("Notes").blur();
    const saved = async () =>
      (await files.rows(NAME))
        .slice(1)
        .map((r) => [r[0], r[3], r[7] ?? ""])
        .sort();
    await expect.poll(saved).toEqual([
      ["Acme", "Saved, Applied, Tech interview, Offer", "Call on Friday"],
      ["Globex", "Saved, Applied, Rejected", ""],
    ]);
  });

  await test.step("the tracker is there after a reload; nothing went to the web", async () => {
    await board.tab.reload();
    await expect(board.card("Acme")).toBeVisible();
    expect(requests).toEqual([]);
  });
});

test("another program, withdrawn access and a lost file", async ({
  context,
  serviceWorker,
  onboarding,
  board,
  popup,
}) => {
  const files = await ExcelFiles.install(context, serviceWorker);
  await files.write(NAME, (await trackerDisk()).bytes);
  await files.set({ picked: NAME });
  const page = onboarding.tab;
  await onboarding.open();
  await button(page, "Excel file").click();
  await button(page, "Open an existing tracker").click();
  await button(page, "Continue").click();
  await button(page, "Open board").click();
  await page.close();
  await board.open();
  await expect(board.card("Globex")).toBeVisible();

  await test.step("a change by another program shows within 2 s", async () => {
    const rows = JOBS.map((r) =>
      r.map((v) => (v === "Designer" ? "Architect" : v)),
    );
    await files.write(NAME, (await trackerDisk({ rows })).bytes);
    await expect(board.card("Globex")).toContainText("Architect", {
      timeout: 2500,
    });
  });

  const notice = board.tab.getByRole("status").filter({ hasText: NAME });

  await test.step("without access the board is read-only until Allow", async () => {
    await files.set({ permission: "prompt" });
    await expect(notice).toContainText(`Allow access to “${NAME}”`);
    await expect(button(board.tab, "Add job")).toHaveCount(0);
    await notice.getByRole("button", { name: "Allow" }).click();
    await expect(button(board.tab, "Add job")).toBeVisible();
    await expect(notice).toHaveCount(0);
  });

  await test.step("the popup asks as part of the click and keeps what was typed", async () => {
    await popup.open();
    await popup.company.fill("Hooli");
    await files.set({ permission: "prompt", answer: "denied" });
    await popup.addButton.click();
    await expect(popup.tab.getByText(/needs access to/).first()).toBeVisible();
    await expect(popup.company).toHaveValue("Hooli");
    await files.set({ answer: "granted" });
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    await expect(board.card("Hooli")).toBeVisible();
    await popup.tab.close();
    await board.tab.bringToFront();
  });

  await test.step("a save that fails is reported, and a refresh recovers", async () => {
    const before = await files.bytes(NAME);
    await files.set({ failSave: "NoModificationAllowedError" });
    await board.moveTo("Hooli", "Applied");
    await expect(notice).toContainText("another program is using it");
    await expect(
      notice.getByRole("button", { name: "Set up again" }),
    ).toBeVisible();
    expect(await files.bytes(NAME)).toEqual(before);
    await files.set({ failSave: "" });
    await button(board.tab, "Refresh").click();
    await expect(button(board.tab, "Add job")).toBeVisible();
  });

  await test.step("a lost file says so and leads to set-up", async () => {
    await files.remove(NAME);
    await expect(notice).toContainText("it was moved, renamed or deleted");
    await expect(board.card("Globex")).toBeVisible();
    await notice.getByRole("button", { name: "Set up again" }).click();
    await expect(board.heading).toHaveText("Where should your tracker live?");
  });
});

test("files that are no tracker", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  const files = await ExcelFiles.install(context, serviceWorker);
  const page = onboarding.tab;
  await onboarding.open();
  await button(page, "Excel file").click();

  await test.step("a broken file is refused and stays as it was", async () => {
    const junk = new TextEncoder().encode("Company,Title");
    await files.write("list.xlsx", junk);
    await files.set({ picked: "list.xlsx" });
    await button(page, "Open an existing tracker").click();
    await expect(page.getByRole("alert")).toContainText(
      "“list.xlsx” isn't an Excel file",
    );
    expect(await files.bytes("list.xlsx")).toEqual(junk);
  });

  await test.step("any other workbook is previewed; nothing is written before Use this file", async () => {
    const other = await buildXlsx({
      sheets: [{ name: "Leads", rows: [["Firm"], ["Acme"]] }],
    });
    await files.write("leads.xlsx", other);
    await files.set({ picked: "leads.xlsx", permission: "prompt" });
    await files.set({ permission: "granted" });
    await button(page, "Open an existing tracker").click();
    await expect(
      page.getByText(/It doesn't look like a tracker yet/),
    ).toBeVisible();
    expect(await files.bytes("leads.xlsx")).toEqual(other);
    await button(page, "Use this file").click();
    await expect(button(page, "Continue")).toBeVisible();
    const [header, row] = await files.rows("leads.xlsx");
    expect(header?.slice(0, 3)).toEqual(["Firm", "Company", "Title"]);
    expect(row?.[0]).toBe("Acme");
  });
});
