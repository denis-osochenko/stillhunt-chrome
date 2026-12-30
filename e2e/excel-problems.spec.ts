/** What happens when an Excel tracker cannot be used (excel PRD §14.1, M5, M8, M11, M12, M14). */
import type { Page } from "@playwright/test";
import { trackerBook } from "../test/fakes/excel/tracker-book";
import { expect, test } from "./fixtures";
import { BoardPage } from "./pages/board.page";
import type { ExcelFiles } from "./pages/excel-file";
import type { OnboardingPage } from "./pages/onboarding.page";

const NAME = "Jobs.xlsx";

test.afterEach(({ requests }) => {
  expect(requests).toEqual([]);
});

/** A connected tracker file with the board on screen. */
async function connected(
  files: ExcelFiles,
  onboarding: OnboardingPage,
): Promise<{ page: Page; board: BoardPage }> {
  await files.write(NAME, trackerBook());
  const page = onboarding.tab;
  await page.bringToFront(); // a page behind another draws once a second
  await onboarding.open();
  await onboarding.storage("Excel file").click();
  await files.answer(page, { file: NAME });
  await onboarding.button("Open an existing tracker").click();
  await onboarding.finish();
  const board = new BoardPage(page, "");
  await expect(board.card("Acme")).toBeVisible();
  await expect(board.addJobButton).toBeVisible();
  return { page, board };
}

const has = async (files: ExcelFiles, company: string) =>
  (await files.jobs(NAME)).some((j) => j["Company"] === company);

test("files that are refused stay byte for byte the same", async ({
  files,
  onboarding,
}) => {
  const encrypted = Buffer.concat([
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0]),
    Buffer.alloc(508),
    Buffer.from("EncryptedPackage", "utf16le"),
    Buffer.alloc(64),
  ]);
  const chart = trackerBook({
    book: {
      parts: [
        {
          path: "xl/charts/chart1.xml",
          type: "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
          data: `<c:chartSpace xmlns:c="c"><c:f>Tracker!$A$2:$A$4</c:f></c:chartSpace>`,
        },
      ],
    },
  });
  await onboarding.tab.bringToFront();
  await onboarding.open();
  await onboarding.storage("Excel file").click();
  let next = "Open an existing tracker";
  for (const [name, bytes, message] of [
    ["Locked.xlsx", encrypted, /^“Locked.xlsx” has a password, so/],
    ["Text.xlsx", Buffer.from("a,b"), /^“Text.xlsx” isn't an Excel file/],
    ["Chart.xlsx", chart, /^“Chart.xlsx” contains a chart that covers only/],
  ] as const) {
    await files.write(name, bytes);
    await files.answer(onboarding.tab, { file: name });
    await onboarding.button(next).click();
    await expect(onboarding.alert).toHaveText(message);
    const { bytes: after } = await files.read(name);
    expect(after.equals(Buffer.from(bytes)), name).toBe(true);
    next = "Pick another";
  }
});

test("withdrawn access: the board waits for Allow, the popup asks as it adds", async ({
  files,
  onboarding,
  popup,
}) => {
  const { page, board } = await connected(files, onboarding);
  const notice = page.getByText(`Allow access to “${NAME}” to see`);

  await test.step("the board shows the last copy, read-only", async () => {
    await files.withdraw();
    await expect(notice).toBeVisible();
    await expect(board.card("Acme")).toBeVisible();
    await expect(board.addJobButton).toBeHidden();
  });

  await test.step("the popup keeps what was typed when Chrome says no", async () => {
    await popup.tab.bringToFront();
    await popup.open();
    await files.whenAsked(popup.tab, "denied");
    await popup.company.fill("Umbrella");
    await popup.addButton.click();
    await expect(
      popup.tab
        .getByRole("paragraph")
        .filter({ hasText: "needs access to “Jobs.xlsx” to add this job" }),
    ).toBeVisible();
    await expect(popup.company).toHaveValue("Umbrella");
    expect(await has(files, "Umbrella")).toBe(false);
  });

  await test.step("and adds when it says yes", async () => {
    await files.whenAsked(popup.tab, "granted");
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    expect(await has(files, "Umbrella")).toBe(true);
  });

  await test.step("Allow on the board brings editing back", async () => {
    await page.bringToFront();
    await files.withdraw();
    await expect(notice).toBeVisible();
    await page.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(notice).toBeHidden();
    await expect(board.addJobButton).toBeVisible();
    await expect(board.card("Umbrella")).toBeVisible();
  });
});

test("a file that is gone, damaged or in use: the reason, and back when it is well", async ({
  files,
  onboarding,
}) => {
  const { page, board } = await connected(files, onboarding);
  const problem = (why: string) =>
    page.getByText(`Can't use “${NAME}”: ${why}. Showing the copy from`);
  const editable = async (yes: boolean) => {
    await expect(board.card("Acme")).toBeVisible();
    await expect(board.addJobButton).toBeVisible({ visible: yes });
  };

  await test.step("deleted, then restored", async () => {
    await files.remove(NAME);
    await expect(problem("it was moved, renamed or deleted")).toBeVisible();
    await editable(false);
    await files.write(NAME, trackerBook());
    await editable(true);
  });

  await test.step("damaged, then restored", async () => {
    await files.write(NAME, Buffer.from("oops"));
    await expect(problem("it isn't a readable Excel file")).toBeVisible();
    await editable(false);
    await files.write(NAME, trackerBook());
    await editable(true);
  });

  await test.step("a change made while the file is in use waits, and is saved after", async () => {
    const before = await files.read(NAME);
    await files.lock(true);
    await board.addJobButton.click();
    await page.getByLabel("Company").fill("Umbrella");
    await page.getByLabel("Title").fill("Researcher");
    await page.getByRole("button", { name: "Add to tracker" }).click();
    await expect(problem("another program is using it")).toBeVisible();
    await expect(page.getByText("1 change waiting to be saved.")).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(board.card("Umbrella")).toBeVisible();
    await editable(false);
    const after = await files.read(NAME);
    expect(after.bytes.equals(before.bytes)).toBe(true);
    await files.lock(false);
    await editable(true); // by itself
    await expect(board.card("Umbrella")).toBeVisible();
    expect(await has(files, "Umbrella")).toBe(true);
  });

  await test.step("Set up again starts at the storage choice", async () => {
    await files.remove(NAME);
    await page.getByRole("button", { name: "Set up again" }).click();
    await expect(onboarding.storage("Excel file")).toBeVisible();
    await expect(onboarding.button("Cancel")).toBeVisible();
  });
});
