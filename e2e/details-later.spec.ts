import { expect, test } from "./fixtures";

/** Phone's row has a note of the user; a lower row repeats GitHub's name. */
const TAB = [
  ["Name", "Value", "Notes"],
  ["GitHub", "gh", "mine"],
  ["", "no name", "keep"],
  ["Phone", "+48 555", "work"],
  ["github", "lower", "old"],
];

test.describe("a change that ran after the page stopped waiting", () => {
  for (const name of ["GitHub", "Phone"])
    test(`Undo brings ${name} back as it was after an offline removal went through`, async ({
      google,
      options,
    }) => {
      const sheet = await google(TAB);
      await options.open();
      await expect(options.details.value(name)).toBeVisible();
      sheet.set("down");
      await options.details.remove(name).click();
      await expect(options.details.message("Not saved yet")).toBeVisible({
        timeout: 20_000,
      });
      sheet.set("up");
      await options.askForFreshCopy();
      expect(sheet.details()).toHaveLength(TAB.length - 1);
      await expect(options.details.message("Not saved yet")).toHaveCount(0);
      await expect(options.details.message(`${name} removed.`)).toBeVisible();
      await options.details.undo.click();
      await expect(options.details.message(`${name} is back.`)).toBeVisible();
      expect(sheet.details()).toEqual(TAB);
    });

  test("Remove, Undo and closing the page at once leave the tab as it was", async ({
    google,
    options,
    popup,
  }) => {
    const sheet = await google(TAB);
    await options.open();
    await expect(options.details.value("GitHub")).toBeVisible();
    sheet.set("held");
    await options.details.remove("GitHub").click();
    await options.details.undo.click();
    await options.close();
    sheet.set("up");
    await popup.open();
    await expect(popup.copyButton("GitHub")).toBeVisible();
    await expect
      .poll(() => sheet.detailWrites())
      .toEqual(["deleteDimension", "insertDimension", "updateCells"]);
    expect(sheet.details()).toEqual(TAB);
  });

  test("Undo of a waiting removal is sent when the page closes at once, while the removal is being written", async ({
    google,
    options,
    popup,
  }) => {
    const sheet = await google(TAB);
    await options.open();
    await expect(options.details.value("Phone")).toBeVisible();
    sheet.set("down");
    await options.details.remove("Phone").click();
    await expect(options.details.message("Not saved yet")).toBeVisible({
      timeout: 20_000,
    });
    sheet.set("held");
    // Starts the queue; it is not answered before the page is gone.
    void options.askForFreshCopy().catch(() => {});
    await expect.poll(() => sheet.waiting()).toBeGreaterThan(0);
    await options.details.undo.click();
    await options.close();
    sheet.set("up");
    await popup.open();
    await expect
      .poll(() => sheet.detailWrites())
      .toEqual(["deleteDimension", "insertDimension", "updateCells"]);
    expect(sheet.details()).toEqual(TAB);
  });

  test("a value typed after a rename never reaches another row that took the name", async ({
    google,
    options,
  }) => {
    const sheet = await google(TAB);
    await options.open();
    const field = await options.nameField("Phone");
    sheet.set("down");
    await field.fill("Mobile");
    await options.press("Enter");
    await expect(options.details.message("Not saved yet")).toBeVisible({
      timeout: 20_000,
    });
    await options.details.value("Mobile").fill("111");
    await options.press("Enter");
    await expect(options.details.message("Not saved yet")).toBeVisible({
      timeout: 20_000,
    });
    sheet.edit((rows) => rows.push(["Mobile", "999 precious"]));
    sheet.set("up");
    await options.askForFreshCopy();
    await expect(
      options.details.message("“Mobile” is already in the list."),
    ).toBeVisible();
    expect(sheet.details()?.[3]).toEqual(["Phone", "111", "work"]);
    expect(sheet.details()?.at(-1)).toEqual(["Mobile", "999 precious"]);
  });
});

test("a rename whose answer was lost is followed by the value typed after it", async ({
  google,
  options,
}) => {
  const sheet = await google(TAB);
  await options.open();
  const field = await options.nameField("GitHub");
  sheet.set("lost");
  await field.fill("Code");
  await options.press("Enter");
  await expect(options.details.message("Not saved yet")).toBeVisible({
    timeout: 20_000,
  });
  sheet.set("up");
  await options.details.value("Code").fill("new");
  await options.press("Enter");
  await expect(options.details.message("Code saved.")).toBeVisible();
  expect(sheet.details()?.[1]).toEqual(["Code", "new", "mine"]);
  expect(sheet.details()?.at(-1)).toEqual(["github", "lower", "old"]);
  await expect(options.details.message("Could not save")).toHaveCount(0);
});

test("a rename of a row that is gone is refused, also when another row has the new name", async ({
  google,
  options,
}) => {
  const sheet = await google(TAB);
  await options.open();
  const field = await options.nameField("Phone");
  sheet.edit((rows) => rows.splice(3, 1, ["Mobile", "999 precious"]));
  const now = sheet.details();
  await field.fill("Mobile");
  await options.press("Enter");
  await expect(
    options.details.message("“Phone” is no longer in your sheet."),
  ).toBeVisible();
  await expect(options.details.message("Mobile saved.")).toHaveCount(0);
  await expect(options.details.value("Mobile")).toHaveValue("999 precious");
  await expect(options.details.value("Phone")).toHaveCount(0);
  expect(sheet.details()).toEqual(now);
});

test("a waiting rename of a row that is gone by then is not told to be saved", async ({
  google,
  options,
}) => {
  const sheet = await google(TAB);
  await options.open();
  const field = await options.nameField("Phone");
  sheet.set("down");
  await field.fill("Mobile");
  await options.press("Enter");
  await expect(options.details.message("Not saved yet")).toBeVisible({
    timeout: 20_000,
  });
  sheet.edit((rows) => rows.splice(3, 1, ["Mobile", "999 precious"]));
  const now = sheet.details();
  sheet.set("up");
  await options.askForFreshCopy();
  await expect(
    options.details.message("“Phone” is no longer in your sheet."),
  ).toBeVisible();
  await expect(options.details.message("Mobile saved.")).toHaveCount(0);
  await expect(options.details.value("Mobile")).toHaveValue("999 precious");
  expect(sheet.details()).toEqual(now);
});

test("a disconnect ends the Undo offer, also when the same sheet is connected again", async ({
  google,
  options,
}) => {
  const sheet = await google(TAB);
  await options.open();
  await options.details.remove("Phone").click();
  await expect.poll(() => sheet.details()?.length).toBe(TAB.length - 1);
  await expect(options.details.undo).toBeVisible();
  await options.disconnect();
  await expect(options.details.heading).toHaveCount(0);
  await sheet.reconnect();
  await options.goToMyDetails();
  await expect(options.details.value("GitHub")).toBeVisible();
  await expect(options.details.undo).toHaveCount(0);
});

test("Undo puts every cell under its heading after the columns moved", async ({
  google,
  options,
}) => {
  const sheet = await google(TAB);
  await options.open();
  await options.details.remove("Phone").click();
  await expect.poll(() => sheet.details()?.length).toBe(TAB.length - 1);
  sheet.edit((rows) => {
    for (const r of rows) [r[0], r[1]] = [r[1], r[0]];
  });
  await options.details.undo.click();
  await expect
    .poll(() => sheet.details()?.[3])
    .toEqual(["+48 555", "Phone", "work"]);
});

test.describe("leaving Settings for the board", () => {
  test("a change refused meanwhile is told on the board", async ({
    google,
    options,
  }) => {
    const sheet = await google(TAB);
    await options.open();
    await expect(options.details.value("Phone")).toBeVisible();
    sheet.edit((rows) => rows.splice(3, 1));
    // Refused only once the board is there.
    sheet.set("held");
    await options.details.value("Phone").fill("1");
    await options.backToBoard.click();
    await expect(options.details.heading).toHaveCount(0);
    sheet.set("up");
    await expect(
      options.details.message("“Phone” is no longer in your sheet."),
    ).toBeVisible();
  });

  test("Undo is still offered on the way back", async ({ google, options }) => {
    const sheet = await google(TAB);
    await options.open();
    await options.details.remove("Phone").click();
    await expect.poll(() => sheet.details()?.length).toBe(TAB.length - 1);
    await options.backToBoard.click();
    await expect(options.details.heading).toHaveCount(0);
    await options.goBack();
    await expect(options.details.heading).toBeVisible();
    await options.details.undo.click();
    await expect.poll(() => sheet.details()).toEqual(TAB);
  });
});

test("the list takes the sheet's new order once focus leaves it", async ({
  google,
  options,
}) => {
  const sheet = await google(TAB);
  await options.open();
  await options.details.value("GitHub").focus();
  sheet.edit((rows) => rows.splice(1, 0, ...rows.splice(3, 1)));
  await options.askForFreshCopy();
  expect(await options.detailNames()).toEqual(["GitHub", "Phone"]);
  await options.themeChoice("System").focus();
  await expect.poll(() => options.detailNames()).toEqual(["Phone", "GitHub"]);
});
