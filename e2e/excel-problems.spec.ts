// Excel PRD §7: withdrawn access (M11) and every other file problem (M12).
import { expect, test } from "./excel-fixtures";
import { job, jobs, trackerBytes } from "./pages/tracker-file";

const NAME = "Search.xlsx";
const ACCESS = `Allow access to “${NAME}” to see the latest copy and make changes.`;

test.beforeEach(async ({ files, onboarding }) => {
  await onboarding.open();
  await files.write(
    NAME,
    trackerBytes([
      { company: "Acme", title: "Staff Engineer", status: "Applied" },
    ]),
  );
  await files.pickOnOpen(NAME);
  await onboarding.openExcelTracker();
  await expect(onboarding.heading).toHaveText("All set");
});

test("withdrawn access makes the board read-only until Allow", async ({
  files,
  board,
}) => {
  await board.open();
  await expect(board.addJobButton).toBeVisible();
  await files.withdraw();
  await expect(board.notice(ACCESS)).toBeVisible();
  await expect(board.card("Acme")).toBeVisible();
  await expect(board.addJobButton).toBeHidden();
  await board.openMenu("Acme");
  await expect(board.menuItems).toHaveText(["Open details"]);
  await board.tab.keyboard.press("Escape");
  await board.allowButton.click();
  await expect(board.notice(ACCESS)).toBeHidden();
  await expect(board.addJobButton).toBeVisible();
  expect((await files.state()).asked).toBe(1);
  await board.moveViaMenu("Acme", "Tech interview");
  await expect
    .poll(async () => job((await files.read(NAME)) ?? Buffer.alloc(0), "Acme"))
    .toMatchObject({ Status: "Applied, Tech interview" });
});

test("the popup asks for access with Add to tracker and keeps what was typed when refused", async ({
  files,
  popup,
}) => {
  const before = await files.read(NAME);
  await files.withdraw("refuse");
  await popup.open();
  await popup.company.fill("Globex");
  await popup.title.fill("Engineer");

  await test.step("refused", async () => {
    await popup.addButton.click();
    await expect(popup.text(ACCESS).first()).toBeVisible();
    await expect(popup.company).toHaveValue("Globex");
    await expect(popup.title).toHaveValue("Engineer");
    expect((await files.state()).asked).toBe(1);
    expect(await files.read(NAME)).toEqual(before);
  });

  await test.step("granted on the next click", async () => {
    await files.answerWith("grant");
    await popup.addButton.click();
    await expect(popup.addedHeading).toBeVisible();
    expect(
      await job((await files.read(NAME)) ?? Buffer.alloc(0), "Globex"),
    ).toMatchObject({ Title: "Engineer" });
  });
});

test("a missing or damaged file is reported and read-only until a good one is back", async ({
  files,
  board,
  popup,
}) => {
  const good = await files.read(NAME);
  if (good === null) throw new Error("no tracker file");
  await board.open();
  await expect(board.addJobButton).toBeVisible();
  const notice = (reason: string) =>
    board.notice(
      new RegExp(
        `Can't use “${NAME}”: ${reason}\\. Showing the copy from \\d\\d:\\d\\d\\.`,
      ),
    );

  await test.step("removed", async () => {
    await files.remove(NAME);
    await expect(notice("it was moved, renamed or deleted")).toBeVisible();
    await expect(board.card("Acme")).toBeVisible();
    await expect(board.addJobButton).toBeHidden();
    await expect(board.setUpAgainButton).toBeVisible();
  });

  await test.step("replaced by something else, which stays as it is", async () => {
    const garbage = Buffer.from("not a workbook at all");
    await files.write(NAME, garbage);
    await expect(notice("it isn't a readable Excel file")).toBeVisible();
    await expect(board.addJobButton).toBeHidden();
    await popup.open();
    await expect(popup.alert).toContainText("it isn't a readable Excel file");
    await expect(popup.setUpAgainButton).toBeVisible();
    await expect(popup.company).toHaveCount(0);
    expect(await files.read(NAME)).toEqual(garbage);
  });

  await test.step("Set up again opens the storage choice", async () => {
    await board.tab.bringToFront();
    await board.setUpAgainButton.click();
    await expect(board.storageChoice).toBeVisible();
    await board.cancelButton.click();
    await expect(board.setUpAgainButton).toBeVisible();
  });

  await test.step("a good file again, and Refresh makes the board editable", async () => {
    await files.write(NAME, good);
    await board.refreshButton.click();
    await expect(board.addJobButton).toBeVisible();
    await expect(board.setUpAgainButton).toBeHidden();
    await board.addJob("Globex", "Engineer");
    await expect
      .poll(async () => (await jobs((await files.read(NAME)) ?? good)).length)
      .toBe(2);
  });
});
