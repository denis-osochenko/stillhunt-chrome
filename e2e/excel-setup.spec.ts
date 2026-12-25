// Excel PRD §4, §6: set-up with a tracker file (M1-M5, M13, M14) and Disconnect.
import { expect, test } from "./excel-fixtures";
import {
  cells,
  otherBytes,
  passwordProtectedBytes,
  tabNames,
  trackerBytes,
} from "./pages/tracker-file";

const NAME = "My jobs.xlsx";

test("a new Excel tracker is created without Google, stays after a reload and is forgotten on Disconnect", async ({
  files,
  googleRequests,
  onboarding,
  board,
  options,
  worker,
}) => {
  await onboarding.chooseExcel();
  await onboarding.createNew.click();

  await test.step("closing the save dialog returns to the form and changes nothing", async () => {
    await files.closeDialogs();
    await onboarding.fileName.fill("My jobs");
    await onboarding.button("Choose where to save").click();
    await expect
      .poll(async () => (await files.state()).suggested)
      .not.toBeNull();
    await expect(onboarding.button("Choose where to save")).toBeEnabled();
    await expect(onboarding.heading).toHaveText("New tracker");
    await expect(onboarding.fileName).toHaveValue("My jobs");
    expect(await files.read(NAME)).toBeNull();
    expect(await worker.storageGet("sync", "sh:backend")).toBeUndefined();
  });

  await test.step("saving creates the file with its tabs and ends on the Done step", async () => {
    await files.saveNormally();
    await onboarding.statusMode("Status history").check();
    await onboarding.button("Choose where to save").click();
    await onboarding.button("Continue").click();
    await expect(onboarding.heading).toHaveText("All set");
    await expect(onboarding.text(NAME)).toBeVisible();
    await expect(onboarding.text("Good to know")).toBeVisible();
    await expect(onboarding.text(/Allow on every visit/)).toBeVisible();
    await expect(onboarding.text("Open sheet")).toHaveCount(0);
    const bytes = await files.read(NAME);
    expect(bytes).not.toBeNull();
    expect(await tabNames(bytes ?? Buffer.alloc(0))).toHaveLength(4);
  });

  await test.step("the board opens, and still has the tracker after a reload", async () => {
    await onboarding.button("Open board").click();
    await board.open();
    await expect(board.trackerName(NAME)).toBeVisible();
    await expect(board.addJobButton).toBeVisible();
    await board.tab.reload();
    await expect(board.trackerName(NAME)).toBeVisible();
    await expect(board.addJobButton).toBeVisible();
  });

  await test.step("Settings names the file, and Disconnect returns to set-up leaving it as it is", async () => {
    const before = await files.read(NAME);
    await options.open();
    await expect(options.text("· Excel file")).toBeVisible();
    await expect(
      options.text(
        "Stillhunt forgets this file. The file itself is not changed.",
      ),
    ).toBeVisible();
    await options.disconnectButton.click();
    await expect(options.storageChoice).toBeVisible();
    await expect
      .poll(() => worker.storageGet("sync", "sh:backend"))
      .toBeFalsy();
    expect(await files.read(NAME)).toEqual(before);
  });

  expect(googleRequests).toEqual([]);
  expect((await files.state()).tokenRequests).toBe(0);
});

test("a tracker created with one status per job", async ({
  files,
  onboarding,
}) => {
  await onboarding.chooseExcel();
  await onboarding.createNew.click();
  await onboarding.statusMode("One status per job").check();
  await onboarding.fileName.fill("Single");
  await onboarding.button("Choose where to save").click();
  await onboarding.button("Continue").click();
  await expect(onboarding.heading).toHaveText("All set");
  expect(await files.read("Single.xlsx")).not.toBeNull();
});

test("an existing tracker opens at once; other files are previewed or refused without a byte changed", async ({
  files,
  googleRequests,
  onboarding,
  board,
  worker,
}) => {
  const refused = {
    "secret.xlsx": [
      passwordProtectedBytes(),
      "“secret.xlsx” has a password, so Stillhunt can't read it. Remove the password in Excel, or pick another file.",
    ],
    "notes.xlsx": [
      Buffer.from("just some text, not a workbook"),
      "“notes.xlsx” isn't an Excel file Stillhunt can read. In Excel, save it as .xlsx and try again.",
    ],
  } as const;
  const other = otherBytes();
  const tracker = trackerBytes(
    [{ company: "Acme", title: "Staff Engineer", status: "Chatting" }],
    { labels: [["Chatting", "Offer"]] },
  );
  await onboarding.chooseExcel();
  for (const [name, [bytes]] of Object.entries(refused))
    await files.write(name, bytes);
  await files.write("ideas.xlsx", other);
  await files.write("tracker.xlsx", tracker);

  await test.step("closing the open dialog stays on the choice", async () => {
    await files.closeDialogs();
    await onboarding.openExisting.click();
    await expect(onboarding.openExisting).toBeEnabled();
    await expect(onboarding.heading).toHaveText(
      "Start a new tracker or use one you already have?",
    );
    expect(await worker.storageGet("sync", "sh:backend")).toBeUndefined();
  });

  for (const [name, [bytes, message]] of Object.entries(refused)) {
    await test.step(`${name} is refused`, async () => {
      await files.pickOnOpen(name);
      await onboarding.openExisting.click();
      await expect(onboarding.alert).toHaveText(message);
      expect(await files.read(name)).toEqual(bytes);
      await onboarding.button("Back").click();
    });
  }

  await test.step("a file without Company and Title is previewed and written only on Use this file", async () => {
    await files.pickOnOpen("ideas.xlsx");
    await onboarding.openExisting.click();
    await expect(onboarding.heading).toHaveText(
      "Use “ideas.xlsx” as your tracker?",
    );
    expect(await files.read("ideas.xlsx")).toEqual(Buffer.from(other));
    expect(await worker.storageGet("sync", "sh:backend")).toBeUndefined();
    await onboarding.button("Use this file").click();
    await onboarding.button("Continue").click();
    await expect(onboarding.heading).toHaveText("All set");
    expect(await files.read("ideas.xlsx")).not.toEqual(Buffer.from(other));
  });

  await test.step("a tracker file opens at once with its labels and jobs, keeping its other tabs", async () => {
    await files.pickOnOpen("tracker.xlsx");
    await onboarding.openExcelTracker();
    await expect(onboarding.heading).toHaveText("All set");
    await board.open();
    await expect(board.trackerName("tracker.xlsx")).toBeVisible();
    // The file's own label and its category.
    await expect(board.cardIn("Offer", "Acme")).toContainText("Staff Engineer");
    const after = (await files.read("tracker.xlsx")) ?? Buffer.alloc(0);
    expect(await tabNames(after)).toEqual(
      expect.arrayContaining(["Tracker", "Statuses", "Settings", "My stats"]),
    );
    expect(await cells(after, "My stats")).toEqual([["Sent this week", 3]]);
  });

  expect(googleRequests).toEqual([]);
  expect((await files.state()).tokenRequests).toBe(0);
});
