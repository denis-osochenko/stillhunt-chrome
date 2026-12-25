import { expect, test } from "./fixtures";
import { workbookParts, zipOf } from "@@/test/helpers/xlsx";
import {
  ExcelFile,
  HEADER,
  defaultFileName,
  rowOf,
  openBoard,
  setUpNewTracker,
  statusesIn,
  trackerBytes,
  watchWeb,
} from "./pages/excel-file";

for (const mode of ["history", "single"] as const) {
  test(`a new Excel tracker in ${mode === "history" ? "status history" : "one status per job"} mode, with no request to Google`, async ({
    context,
    serviceWorker,
    onboarding,
  }) => {
    test.slow(); // a long flow: set-up, then saves that each wait for the file
    const web = watchWeb(context);
    const excel = await ExcelFile.install(context, serviceWorker);
    const name = defaultFileName();

    await test.step("set-up starts at the storage choice, with Excel file first and recommended", async () => {
      await onboarding.open();
      await expect(onboarding.heading).toHaveText(
        "Where should your tracker live?",
      );
      await expect(onboarding.choiceCards.first()).toContainText("Excel file");
      await expect(onboarding.choiceCards.first()).toContainText("Recommended");
    });

    await onboarding.chooseExcel();
    await onboarding.chooseCreate();
    await onboarding.statusMode(mode);

    await test.step("closing the save dialog changes nothing and stays on the form", async () => {
      await ExcelFile.answerPicker(onboarding.browserPage, { closed: true });
      await onboarding.chooseWhereToSave.click();
      await expect(onboarding.heading).toHaveText("New tracker");
      expect(await excel.read(name)).toBeNull();
    });

    await test.step("saving suggests the default name and creates the tracker", async () => {
      await ExcelFile.answerPicker(onboarding.browserPage, {});
      await onboarding.chooseWhereToSave.click();
      await expect(onboarding.heading).toHaveText(
        "Show your tracker on job sites",
      );
      expect(await ExcelFile.suggestedName(onboarding.browserPage)).toBe(name);
      await onboarding.continueButton.click();
      await expect(onboarding.heading).toHaveText("All set");
      await expect(
        onboarding.browserPage.getByText(`Tracker: ${name}`),
      ).toBeVisible();
    });

    const board = await openBoard(onboarding);

    await test.step("the file is a four-tab tracker with the standard header", async () => {
      const book = await excel.book(name);
      expect(book.titles()).toEqual([
        "Tracker",
        "Statuses",
        "Categories",
        "Settings",
      ]);
      expect(book.rows()[0]).toEqual(HEADER);
      expect(book.rows("Settings").flat()).toContain(
        mode === "history" ? "History" : "Single",
      );
    });

    await test.step("the board shows the file name as plain text and no request went to Google", async () => {
      await expect(board.tab.getByText(name, { exact: true })).toBeVisible();
      expect(await ExcelFile.identityCalls(board.tab)).toBe(0);
      expect(await excel.workerIdentityCalls()).toBe(0);
      expect(web).toEqual([]);
    });
  });
}

test("an existing tracker file opens at once, with its jobs on the board", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = "Earlier tracker.xlsx";
  await excel.put(
    name,
    await trackerBytes([
      ["Acme", "Engineer", "", "Applied"],
      ["Globex", "Analyst", "", "Offer"],
    ]),
  );

  await onboarding.open();
  await onboarding.chooseExcel();
  await ExcelFile.answerPicker(onboarding.browserPage, { name });
  await onboarding.chooseOpen();

  await test.step("a file with Company and Title goes straight to job sites, with no preview", async () => {
    await expect(onboarding.heading).toHaveText(
      "Show your tracker on job sites",
    );
    await expect(onboarding.useThisFile).toHaveCount(0);
  });

  await onboarding.continueButton.click();
  const board = await openBoard(onboarding);

  await test.step("the board shows the jobs the file holds", async () => {
    await expect(board.card("Acme")).toBeVisible();
    await expect(board.card("Globex")).toBeVisible();
    await expect(board.tab.getByText(name, { exact: true })).toBeVisible();
  });
});

test("a file that is not a tracker is previewed, and nothing is written before Use this file", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = "Contacts.xlsx";
  // A workbook without Company and Title.
  const bytes = await zipOf(
    workbookParts({
      sheets: [
        {
          title: "Contacts",
          rows: [
            ["Name", "Role"],
            ["Acme", "Engineer"],
          ],
        },
      ],
    }),
  );
  await excel.put(name, bytes);

  await onboarding.open();
  await onboarding.chooseExcel();
  await ExcelFile.answerPicker(onboarding.browserPage, { name });
  await onboarding.chooseOpen();

  await test.step("the preview names the file and offers Use this file", async () => {
    await expect(onboarding.heading).toHaveText(
      `Use “${name}” as your tracker?`,
    );
    await expect(onboarding.useThisFile).toBeVisible();
  });

  await test.step("nothing is written before Use this file", async () => {
    expect(Buffer.from((await excel.read(name)) ?? [])).toEqual(
      Buffer.from(bytes),
    );
  });

  await onboarding.useThisFile.click();
  await expect(onboarding.heading).toHaveText("Show your tracker on job sites");
  await onboarding.continueButton.click();
  await expect(onboarding.heading).toHaveText("All set");
  await expect(
    onboarding.browserPage.getByText(`Tracker: ${name}`),
  ).toBeVisible();
  const opened = await excel.book(name);
  expect(opened.rows(opened.titles()[0])[0]).toContain("Company");
  expect(rowOf(opened, "Acme", opened.titles()[0])).toBe(2);
});

test("adding from the popup and the board, moving a card and editing a field all reach the file", async ({
  context,
  serviceWorker,
  onboarding,
  popup,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = defaultFileName();
  const board = await setUpNewTracker(onboarding);

  await test.step("a job added from the board is saved to the file", async () => {
    await board.addJob("Acme", "Engineer");
    expect(rowOf(await excel.book(name), "Acme")).toBeGreaterThan(0);
  });

  await test.step("a job added from the popup is saved to the file", async () => {
    await popup.open();
    await popup.addJob("Globex", "Analyst");
    await expect(popup.addAnotherButton).toBeVisible();
    // The popup took the front; the board is a background tab until it comes back.
    await board.tab.bringToFront();
    expect(rowOf(await excel.book(name), "Globex")).toBeGreaterThan(0);
  });

  await test.step("moving a card changes the Status in the file", async () => {
    await board.moveTo("Acme", "Applied");
    await expect(board.card("Acme")).toContainText("Applied");
    await expect
      .poll(async () => statusesIn(await excel.book(name))["Acme"])
      .toBe("Applied");
  });

  await test.step("editing a field in the card panel saves it to the file", async () => {
    await board.cardBody("Acme").click();
    await board.tab.getByLabel("Notes").fill("Referred by Ann");
    await board.tab.getByLabel("Notes").press("Tab");
    await expect
      .poll(
        async () =>
          (await excel.book(name)).rows().find((row) => row[0] === "Acme")?.[7],
      )
      .toBe("Referred by Ann");
  });
});

test("a change made in the file by another program shows within 2 s and is not overwritten", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = defaultFileName();
  const board = await setUpNewTracker(onboarding);
  await board.addJob("Acme", "Engineer");
  await board.addJob("Globex", "Analyst");

  await test.step("an outside edit of Acme's status shows on the card within 2 s", async () => {
    await excel.change(name, (book) => {
      const row = rowOf(book, "Acme");
      book.set("Tracker", row, 3, "Offer");
    });
    await expect(board.card("Acme")).toContainText("Offer", {
      timeout: 2_000,
    });
  });

  await test.step("the next save keeps the outside edit", async () => {
    await board.moveTo("Globex", "Applied");
    await expect(board.card("Globex")).toContainText("Applied");
    await expect
      .poll(async () => statusesIn(await excel.book(name)))
      .toEqual({ Acme: "Offer", Globex: "Applied" });
  });
});

test("ten quick moves are all saved, in the file", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  test.slow(); // a long flow: set-up, then saves that each wait for the file
  const excel = await ExcelFile.install(context, serviceWorker);
  const name = defaultFileName();
  const board = await setUpNewTracker(onboarding);
  const companies = Array.from(
    { length: 10 },
    (_, i) => `Firm ${"ABCDEFGHIJ"[i]}`,
  );
  const targets = [
    "Applied",
    "Recruiter screen",
    "HR screening",
    "Tech interview",
    "Take-home",
    "Final interview",
    "References",
    "Offer",
    "Applied",
    "Recruiter screen",
  ];

  // A taller window, so the card menus' status fly-out is on screen for every card.
  await board.tab.setViewportSize({ width: 1280, height: 1100 });
  for (const company of companies) await board.addJob(company, "Engineer");

  await test.step("ten status moves in a row, without waiting between them", async () => {
    for (const [i, company] of companies.entries()) {
      await board.moveTo(company, targets[i] ?? "");
    }
  });

  await test.step("every move is in the file", async () => {
    const expected = Object.fromEntries(
      companies.map((c, i) => [c, targets[i]]),
    );
    await expect
      .poll(async () => statusesIn(await excel.book(name)), { timeout: 20_000 })
      .toEqual(expected);
  });
});
