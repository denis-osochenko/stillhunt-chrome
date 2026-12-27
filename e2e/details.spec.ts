import { expect, test } from "./fixtures";

const SEEDED = [
  ["Name", "Value"],
  ["Full name"],
  ["Email"],
  ["Phone"],
  ["LinkedIn"],
  ["GitHub"],
  ["Website"],
];
const NAMES = SEEDED.slice(1).map((r) => r[0] ?? "");
const FILLED = [
  ["Name", "Value", "Notes"],
  ["GitHub", "https://github.com/alex", "work"],
  ["", "no name", "keep"],
  ["Phone", "+48 555 010 199"],
  ["Email"],
  ["github", "https://example.com/other"],
  ["Formula-like", "=1+1", "x"],
];

test.describe("copying from the popup", () => {
  test("one button per filled detail, in sheet order; a click copies the value and keeps the form", async ({
    google,
    popup,
  }) => {
    const sheet = await google(FILLED);
    await popup.stubClipboard();
    await popup.open();
    await expect(popup.copyButton("GitHub")).toBeVisible();
    expect(await popup.copyButtonNames()).toEqual([
      "GitHub",
      "Phone",
      "Formula-like",
    ]);
    await popup.company.fill("Globex");
    await popup.copyButton("Phone").click();
    await expect(popup.announced.first()).toContainText("Phone copied");
    await expect(popup.copyButton("Phone")).toBeFocused();
    await popup.copyButton("Formula-like").click();
    await expect(popup.announced.first()).toContainText("Formula-like copied");
    await expect(popup.announced.first()).not.toContainText("Phone copied");
    expect(await popup.copied()).toEqual(["+48 555 010 199", "=1+1"]);
    await expect(popup.editDetails).toBeHidden();
    // The unit tests check the 2 seconds; here only that it comes back.
    await expect(popup.editDetails).toBeVisible({ timeout: 10_000 });
    await expect(popup.company).toHaveValue("Globex");
    expect(sheet.detailWrites()).toEqual([]);
  });

  test("a refused copy says so", async ({ google, popup }) => {
    await google(FILLED);
    await popup.stubClipboard("refuse");
    await popup.open();
    await popup.copyButton("GitHub").click();
    await expect(popup.announced.first()).toContainText("Couldn't copy GitHub");
  });

  test("after the sign-in lapsed, the last good copy can still be copied, without Edit", async ({
    google,
    popup,
    worker,
  }) => {
    await google(FILLED);
    await popup.open();
    await expect(popup.editDetails).toBeVisible();
    await worker.stubToken(null);
    await popup.stubClipboard();
    await popup.askForFreshCopy();
    await popup.open();
    await expect(popup.signInButton).toBeVisible();
    await expect(popup.editDetails).toBeHidden();
    await popup.copyButton("Phone").click();
    expect(await popup.copied()).toEqual(["+48 555 010 199"]);
  });

  test("on a view-only tracker there is no Edit", async ({
    google,
    popup,
    options,
  }) => {
    const sheet = await google(FILLED);
    await options.open();
    await expect(options.details.value("Phone")).toBeVisible();
    // The page still offers to edit: the file turned view-only meanwhile.
    sheet.set("view-only");
    await options.details.value("Phone").fill("1");
    await options.press("Enter");
    await expect(
      options.details.message("Could not save: This spreadsheet is view-only"),
    ).toBeVisible();
    await popup.open();
    await expect(popup.copyButton("Phone")).toBeVisible();
    await expect(popup.editDetails).toBeHidden();
  });

  test("adding a job writes none of the details", async ({ google, popup }) => {
    const sheet = await google(FILLED);
    await popup.open();
    await popup.company.fill("Globex");
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    await expect(popup.copyButton("Phone")).toBeVisible();
    expect(JSON.stringify(sheet.jobs())).toContain("Globex");
    expect(JSON.stringify(sheet.jobs())).not.toContain("555");
    expect(sheet.detailWrites()).toEqual([]);
  });

  test("job sites get nothing of the details", async ({
    google,
    popup,
    worker,
  }) => {
    await google(FILLED);
    await popup.open();
    await expect(popup.copyButton("Phone")).toBeVisible();
    const page = JSON.stringify(await worker.storageGet("session", "sh:page"));
    expect(page).toContain("Acme");
    expect(page).not.toMatch(/555|github|GitHub/);
  });
});

test.describe("from the popup to Settings", () => {
  test("Add and Edit go to the section, in the page that is already open", async ({
    google,
    popup,
    appTabs,
  }) => {
    await google();
    await appTabs.closeAll();
    await popup.open();
    await popup.addDetails.click();
    await expect.poll(() => appTabs.count()).toBe(1);
    const options = appTabs.only();
    await expect(options.details.heading).toBeFocused();
    expect(await options.detailsBelowHeader()).toBeGreaterThanOrEqual(0);
    expect(await options.detailsBelowHeader()).toBeLessThan(60);
    expect(options.address()).toBe("#settings");

    await options.details.value("GitHub").fill("gh");
    await options.press("Enter");
    await expect(options.details.message("GitHub saved.")).toBeVisible();
    for (const view of ["settings", "board"]) {
      if (view === "board") await options.backToBoard.click();
      const again = await popup.again();
      await again.editDetails.click();
      await expect(options.details.heading).toBeFocused();
      expect(appTabs.count()).toBe(1);
    }
  });
});

test.describe("editing in Settings", () => {
  test("without the tab, nothing is written until the first change creates it", async ({
    google,
    options,
  }) => {
    const sheet = await google();
    await options.open();
    await expect(options.details.names).toHaveCount(6);
    expect(await options.detailNames()).toEqual(NAMES);
    expect(sheet.details()).toBeNull();
    await options.details.value("Phone").fill("+48 555");
    await options.press("Enter");
    await expect(options.details.message("Phone saved.")).toBeVisible();
    const want = structuredClone(SEEDED);
    want[3] = ["Phone", "+48 555"];
    expect(sheet.details()).toEqual(want);
  });

  test("a name, a value and a new detail are each written on their own", async ({
    google,
    options,
  }) => {
    const sheet = await google(FILLED);
    await options.open();
    await (await options.nameField("GitHub")).fill("Code");
    // Straight on to the value: it waits for the rename and goes to the same row.
    await options.press("Tab");
    await options.details.value("GitHub").fill("0048");
    await options.press("Tab");
    await expect(options.details.message("Code saved.")).toBeVisible();
    await expect(options.details.value("Code")).toHaveValue("0048");
    const want = structuredClone(FILLED);
    want[1] = ["Code", "0048", "work"];
    await expect.poll(() => sheet.details()).toEqual(want);

    await options.details.add.click();
    await expect(options.details.names.last()).toBeFocused();
    await options.press("Shift+Tab");
    await options.details.add.click();
    await options.details.names.last().fill("  Portfolio ");
    await options.press("Tab");
    await expect(options.details.message("Portfolio saved.")).toBeVisible();
    expect(sheet.details()).toEqual([...want, ["Portfolio"]]);
    expect(sheet.detailWrites().every((k) => k === "updateCells")).toBe(true);
  });

  test("Remove takes the row out, Undo puts it back in its place", async ({
    google,
    options,
  }) => {
    const sheet = await google(FILLED);
    await options.open();
    await options.details.remove("Phone").click();
    await expect(options.details.message("Phone removed.")).toBeVisible();
    await expect(options.details.undo).toBeFocused();
    await expect.poll(() => sheet.details()?.length).toBe(FILLED.length - 1);
    await options.press("Enter");
    await expect.poll(() => sheet.details()).toEqual(FILLED);
    await expect(options.details.value("Phone")).toHaveValue("+48 555 010 199");
  });

  test("an empty or used name is refused and the text stays", async ({
    google,
    options,
  }) => {
    const sheet = await google(FILLED);
    await options.open();
    const field = await options.nameField("Email");
    await field.fill("");
    await options.press("Enter");
    await expect(
      options.details.message("Give this detail a name."),
    ).toBeVisible();
    await field.fill("  GITHUB ");
    await options.press("Tab");
    await expect(
      options.details.message("“GitHub” is already in the list."),
    ).toBeVisible();
    await expect(field).toHaveValue("  GITHUB ");
    expect(sheet.detailWrites()).toEqual([]);
  });

  test("a row that moved is followed, a row that is gone is told", async ({
    google,
    options,
  }) => {
    const sheet = await google(FILLED);
    await options.open();
    await expect(options.details.value("Phone")).toBeVisible();
    sheet.edit((rows) => rows.splice(1, 0, ["New", "n"]));
    await options.details.value("Phone").fill("1");
    await options.press("Enter");
    await expect(options.details.message("Phone saved.")).toBeVisible();
    expect(sheet.details()?.[4]).toEqual(["Phone", "1"]);

    sheet.edit((rows) => rows.splice(4, 1));
    await options.details.value("Phone").fill("2");
    await options.press("Enter");
    await expect(
      options.details.message("“Phone” is no longer in your sheet."),
    ).toBeVisible();
    await expect(options.details.value("Phone")).toHaveCount(0);
    expect(JSON.stringify(sheet.details())).not.toContain("Phone");
  });
});

test.describe("when Google does not answer", () => {
  test("a change waits, survives a reload of the page, and is saved later", async ({
    google,
    options,
  }) => {
    const sheet = await google(FILLED);
    await options.open();
    await expect(options.details.value("Phone")).toBeVisible();
    sheet.set("down");
    await options.details.value("Phone").fill("1");
    await options.press("Enter");
    await expect(options.details.message("Not saved yet")).toBeVisible({
      timeout: 20_000,
    });
    await options.reload();
    await expect(options.details.value("Phone")).toHaveValue("1");
    expect(sheet.details()).toEqual(FILLED);
    sheet.set("up");
    await options.reload();
    await expect.poll(() => sheet.details()?.[3]).toEqual(["Phone", "1"]);
  });

  test("a removal whose answer was lost is undone with its value", async ({
    google,
    options,
  }) => {
    const sheet = await google(FILLED);
    await options.open();
    await expect(options.details.value("Phone")).toBeVisible();
    sheet.set("lost");
    await options.details.remove("Phone").click();
    await expect(options.details.message("Not saved yet")).toBeVisible({
      timeout: 20_000,
    });
    expect(JSON.stringify(sheet.details())).not.toContain("555");
    sheet.set("up");
    await options.details.undo.click();
    await expect.poll(() => sheet.details()).toEqual(FILLED);
  });

  test("text typed just before the page closes is saved", async ({
    google,
    options,
    popup,
  }) => {
    const sheet = await google(FILLED);
    await options.open();
    await (await options.nameField("Email")).fill("Mail");
    await options.press("Tab");
    await options.details.value("Email").fill("a@b.c");
    await options.close();
    await popup.open();
    await expect.poll(() => sheet.details()?.[4]).toEqual(["Mail", "a@b.c"]);
  });
});
