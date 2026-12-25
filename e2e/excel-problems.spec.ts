import { expect, launchExtension, test } from "./fixtures";
import { BoardPage } from "./pages/board.page";
import {
  ExcelFile,
  defaultFileName,
  rowOf,
  setUpNewTracker,
  statusesIn,
} from "./pages/excel-file";

/** A file that is not a zip package: the first bytes of a text file. */
const DAMAGED = new TextEncoder().encode("This is not a spreadsheet at all.\n");

/** An Office file encrypted with a password: the compound-file header and the EncryptedPackage stream. */
function passwordProtected(): Uint8Array {
  const header = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  const stream = [..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]);
  return new Uint8Array([...header, ...new Array(512).fill(0), ...stream]);
}

test("a damaged file and a password-protected file are refused, and stay byte for byte the same", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);

  for (const [name, bytes, message] of [
    [
      "Damaged.xlsx",
      DAMAGED,
      "isn't an Excel file Stillhunt can read. In Excel, save it as .xlsx and try again.",
    ],
    [
      "Locked.xlsx",
      passwordProtected(),
      "has a password, so Stillhunt can't read it. Remove the password in Excel, or pick another file.",
    ],
  ] as const) {
    await test.step(`${name} is refused with its message and nothing is written`, async () => {
      await excel.put(name, bytes);
      await onboarding.open();
      await onboarding.chooseExcel();
      await ExcelFile.answerPicker(onboarding.browserPage, { name });
      await onboarding.chooseOpen();

      await expect(onboarding.heading).toHaveText("Can't use this file");
      await expect(onboarding.browserPage.getByRole("alert")).toContainText(
        `“${name}” ${message}`,
      );
      await expect(
        onboarding.browserPage.getByRole("button", { name: "Pick another" }),
      ).toBeVisible();
      expect(Buffer.from((await excel.read(name)) ?? [])).toEqual(
        Buffer.from(bytes),
      );
    });
  }
});

test("access withdrawn: the board shows the last copy with Allow, and one click brings editing back", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = defaultFileName();
  const board = await setUpNewTracker(onboarding);
  await board.addJob("Acme", "Engineer");

  await test.step("the notice asks for access and the board is read-only", async () => {
    await excel.setAccess(board.tab, "prompt");
    await expect(
      board.tab.getByText(
        `Allow access to “${name}” to see the latest copy and make changes.`,
      ),
    ).toBeVisible({ timeout: 5_000 });
    await expect(board.allowButton).toBeVisible();
    await expect(board.card("Acme")).toBeVisible();
  });

  await test.step("Allow restores access with one click and editing works again", async () => {
    await board.allowButton.click();
    await expect.poll(() => ExcelFile.accessOf(board.tab)).toBe("granted");
    await excel.setWorkerAccess("granted");
    await expect(board.allowButton).toHaveCount(0);
    await board.moveTo("Acme", "Applied");
    await expect
      .poll(async () => statusesIn(await excel.book(name))["Acme"])
      .toBe("Applied");
  });
});

test("popup refused: the add fails with the notice and what was typed is kept", async ({
  context,
  serviceWorker,
  onboarding,
  popup,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = defaultFileName();
  await setUpNewTracker(onboarding);

  await popup.open();
  await excel.setAccess(popup.browserPage, "prompt");
  await ExcelFile.answerRequest(popup.browserPage, "denied");
  await popup.addJob("Globex", "Analyst");

  await test.step("the popup says access is needed and keeps the typed job", async () => {
    await expect(
      popup.refusal(
        `Allow access to “${name}” to add jobs. What you typed is kept.`,
      ),
    ).toBeVisible();
    await expect(popup.company).toHaveValue("Globex");
    await expect(popup.title).toHaveValue("Analyst");
  });

  await test.step("the file is not changed", async () => {
    expect(statusesIn(await excel.book(name))["Globex"]).toBeUndefined();
  });
});

test("a file removed while open shows the notice with Set up again, and the board works again when it returns", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = defaultFileName();
  const board: BoardPage = await setUpNewTracker(onboarding);
  await board.addJob("Acme", "Engineer");
  const saved = await excel.read(name);
  if (saved === null) throw new Error("the tracker file is missing");

  await test.step("the file is removed: the notice says why and offers Set up again", async () => {
    await excel.remove(name);
    await expect(
      board.tab.getByText(
        /^Can't use “Job tracker \d{4}-\d{2}\.xlsx”: it was moved, renamed or deleted\. Showing the copy from \d{2}:\d{2}\.$/,
      ),
    ).toBeVisible({ timeout: 5_000 });
    await expect(board.setUpAgainButton).toBeVisible();
  });

  await test.step("the file comes back: Refresh makes the board editable again", async () => {
    await excel.put(name, saved);
    await board.refresh();
    await expect(board.setUpAgainButton).toHaveCount(0);
    await board.moveTo("Acme", "Applied");
    await expect
      .poll(async () => statusesIn(await excel.book(name))["Acme"])
      .toBe("Applied");
  });
});

test("Set up again in the popup shows set-up on the open board tab, not in a new one", async ({
  context,
  serviceWorker,
  onboarding,
  popup,
  appTabs,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = defaultFileName();
  // The install's onboarding tab would be the first open page the popup finds: close it first.
  await appTabs.closeAll();
  const board = await setUpNewTracker(onboarding);
  await board.addJob("Acme", "Engineer");
  const tabsBefore = appTabs.count();

  await excel.remove(name);
  await expect(
    board.tab.getByText(
      /^Can't use “Job tracker \d{4}-\d{2}\.xlsx”: it was moved, renamed or deleted\./,
    ),
  ).toBeVisible({ timeout: 5_000 });

  await popup.open();
  await popup.setUpAgainButton.click();
  await expect(board.setupHeading).toBeVisible({ timeout: 5_000 });
  expect(appTabs.count()).toBe(tabsBefore);
});

test("the tracker is still there after the browser restarts on the same profile", async ({
  context,
  profileDir,
  serviceWorker,
  onboarding,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = defaultFileName();
  const board = await setUpNewTracker(onboarding);
  await board.addJob("Acme", "Engineer");
  expect(rowOf(await excel.book(name), "Acme")).toBeGreaterThan(0);

  await context.close();
  const restarted = await launchExtension(profileDir);
  try {
    const worker =
      restarted.serviceWorkers()[0] ??
      (await restarted.waitForEvent("serviceworker", { timeout: 10_000 }));
    const extensionId = new URL(worker.url()).host;
    const page = await restarted.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html#board`);
    const reopened = new BoardPage(page, extensionId);
    await expect(reopened.card("Acme")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  } finally {
    await restarted.close();
  }
});
