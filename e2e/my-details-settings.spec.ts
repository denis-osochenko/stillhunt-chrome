import type { Google } from "./pages/google";
import { expect, test } from "./fixtures";

const MAIN = [
  ["Company", "Title", "Link", "Status", "Added on", "Updated on"],
  ["Acme", "Staff Engineer", "", "Applied", "2026-10-30", "2026-10-30"],
];
const PREDEFINED = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
];
/** As a user may leave it: an extra column in front, a row without a name, a repeated name. */
const MESSY = [
  ["Note", "Name", "Value", "More"],
  ["n1", "Phone", "+48 555 010 199", "m1"],
  ["n2", "", "no name", "m2"],
  ["n3", "GitHub", "gh", "m3"],
  ["n4", " github ", "second", "m4"],
  ["n5", "Site", "site.example", "m5"],
];
const TITLE = "My details";

const cells = (rows: unknown[][]) =>
  rows.map((r) => r.map((c) => String(c ?? "")));
/** The tab as it is now, cells that hold nothing as "". */
const tab = (google: Google) => cells(google.api.tables().details ?? []);
/** Requests that changed the spreadsheet. */
const writes = (google: Google) =>
  google.api.calls.filter((c) => c.path.endsWith(":batchUpdate"));

test("a new tracker has the tab with the predefined names (M5)", async ({
  google,
  onboarding,
}) => {
  google.start();
  await onboarding.openSignedIn();
  await onboarding.createTracker();
  await expect(onboarding.continueButton).toBeVisible();
  const id = "fake-sheet-1";
  expect(google.api.sheetTitles(id)).toContain(TITLE);
  expect(cells(google.api.tables(id).details ?? [])).toEqual([
    ["Name", "Value"],
    ...PREDEFINED.map((name) => [name, ""]),
  ]);
});

test("a tracker without the tab gets it with the first change, not before (M6)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(6);
  expect((await details.shown()).map((d) => d.name)).toEqual(PREDEFINED);
  const reads = google.api.calls.length;
  await options.refresh();
  await expect.poll(() => google.api.calls.length).toBeGreaterThan(reads);
  await options.reload();
  await expect(details.names).toHaveCount(6);
  expect(google.api.sheetTitles()).not.toContain(TITLE);

  await details.value("Phone").fill("+48 555");
  await details.value("Phone").press("Enter");
  await expect(details.message("Phone saved.")).toBeVisible();
  expect(tab(google)).toEqual([
    ["Name", "Value"],
    ...PREDEFINED.map((name) => [name, name === "Phone" ? "+48 555" : ""]),
  ]);
});

test("a blank tab counts as missing; one with only its header stays empty (M6)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: [["Name", "Value"]] });
  const { details } = options;
  await options.open();
  await expect(details.addButton).toBeVisible();
  await expect(details.names).toHaveCount(0);
  google.api.sheet(TITLE).values = [["", ""]];
  await options.refresh();
  await expect(details.names).toHaveCount(6);
  expect(tab(google).flat().join("")).toBe("");
  await details.removeButton("Email").click();
  await expect
    .poll(() => tab(google).map((r) => r[0]))
    .toEqual(["Name", ...PREDEFINED.filter((name) => name !== "Email")]);
});

test("each change writes only its own cells of a tab edited by hand (M7, M8, M9, M11)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  expect(await details.shown()).toEqual([
    { name: "Phone", value: "+48 555 010 199" },
    { name: "GitHub", value: "gh" },
    { name: "Site", value: "site.example" },
  ]);
  const want = MESSY.map((r) => [...r]);
  const row = (i: number) => {
    const cells = want[i];
    if (cells === undefined) throw new Error(`no row ${i}`);
    return cells;
  };

  await test.step("a value, on leaving the field", async () => {
    for (const text of ["0048", "=1+1", "2026-01-02", "007"]) {
      await details.value("GitHub").fill(text);
      await details.name(0).focus();
      row(3)[2] = text;
      await expect.poll(() => tab(google)).toEqual(want);
    }
    await expect(details.message("GitHub saved.")).toBeVisible();
  });

  await test.step("a name, with Enter", async () => {
    await details.name(2).fill("  Website ");
    await details.name(2).press("Enter");
    row(5)[1] = "Website";
    await expect(details.message("Website saved.")).toBeVisible();
    expect(tab(google)).toEqual(want);
    await expect(details.value("Website")).toHaveValue("site.example");
  });

  await test.step("a new detail, once it has a name", async () => {
    const before = writes(google).length;
    await details.addButton.click();
    await expect(details.name(3)).toBeFocused();
    await details.value().fill("+1");
    await details.name(3).focus();
    expect(writes(google)).toHaveLength(before);
    await details.name(3).fill("Fax");
    await details.value().focus();
    want.push(["", "Fax", "+1", ""]);
    await expect(details.message("Fax saved.")).toBeVisible();
    expect(tab(google).map((r) => [...r, "", ""].slice(0, 4))).toEqual(want);
    await expect(details.value("Fax")).toBeFocused();
  });

  await test.step("Remove and Undo", async () => {
    await details.removeButton("Phone").click();
    await expect(details.message("Phone removed.")).toBeVisible();
    await expect(details.undoButton).toBeFocused();
    await expect(details.names).toHaveCount(3);
    await expect.poll(() => tab(google)[1]?.[1]).toBe("");
    await details.undoButton.click();
    await expect(details.name(0)).toHaveValue("Phone");
    await expect(details.name(0)).toBeFocused();
    await expect(details.message("Phone restored.")).toBeVisible();
    expect(tab(google).map((r) => [...r, "", ""].slice(0, 4))).toEqual(want);
  });

  await options.reload();
  await expect(details.value("GitHub")).toHaveValue("007");
});

test("a field saves after a right-click in it, with Enter and with Tab (M7)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await details.openMenuOn(details.value("GitHub"));
  await details.value("GitHub").fill("pasted");
  await details.value("GitHub").press("Enter");
  await expect(details.message("GitHub saved.")).toBeVisible();
  await details.openMenuOn(details.value("Phone"));
  await details.value("Phone").fill("1");
  await details.value("Phone").press("Tab");
  await expect(details.message("Phone saved.")).toBeVisible();
  expect(tab(google)[1]?.[2]).toBe("1");
  expect(tab(google)[3]?.[2]).toBe("pasted");
});

test("a click on Remove saves the text of a field first, and keeps Undo (M7, M8)", async ({
  google,
  options,
}) => {
  const rows = [
    ["Name", "Value"],
    ["Phone", "1"],
    ["GitHub", "gh"],
  ];
  await google.connect({ main: MAIN, details: rows });
  const { details } = options;
  await options.open();

  for (const [field, phone, github] of [
    ["Phone", "2", "gh"],
    ["GitHub", "2", "new"],
  ] as const) {
    await details.value(field).fill(field === "Phone" ? phone : github);
    await details.removeButton("GitHub").click();
    await expect
      .poll(() => tab(google))
      .toEqual([
        ["Name", "Value"],
        ["Phone", phone],
      ]);
    await expect(details.message("GitHub removed.")).toBeVisible();
    await expect(details.undoButton).toBeFocused();
    await details.undoButton.click();
    await expect(details.message("GitHub restored.")).toBeVisible();
    expect(tab(google)).toEqual([
      ["Name", "Value"],
      ["Phone", phone],
      ["GitHub", github],
    ]);
    await expect(details.value("GitHub")).toHaveValue(github);
  }
});

test("a name that is empty or taken is refused, and the click that left the field still counts (M10)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  const before = tab(google);
  await details.name(0).fill("  GITHUB ");
  await details.name(0).press("Enter");
  await expect(
    details.message("“GitHub” is already in the list."),
  ).toBeVisible();
  await expect(details.name(0)).toHaveValue("  GITHUB ");
  await details.name(1).fill(" ");
  // The error line appears under the row; the button must still get this click.
  await details.addButton.click();
  await expect(details.message("Give this detail a name.")).toBeVisible();
  await expect(details.names).toHaveCount(4);
  await expect(details.name(1)).toHaveValue(" ");
  expect(tab(google)).toEqual(before);
});

test("a change finds its row by name in the sheet as it is now (M12)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  const sheet = google.api.sheet(TITLE);
  sheet.values = [
    ["Note", "Name", "Value"],
    ["", "Site", "moved up"],
    ["", "Phone", "1"],
  ];
  const want = cells(sheet.values);
  await details.value("GitHub").fill("x");
  await details.value("GitHub").press("Enter");
  await expect(
    details.message("“GitHub” is no longer in your sheet."),
  ).toBeVisible();
  await expect
    .poll(() => details.shown())
    .toEqual([
      { name: "Site", value: "moved up" },
      { name: "Phone", value: "1" },
    ]);
  expect(tab(google)).toEqual(want);

  google.api.sheet(TITLE).values = [
    ["Name", "Value"],
    ["Phone", "1"],
    ["Site", "moved down"],
  ];
  await details.value("Phone").fill("2");
  await details.value("Phone").press("Enter");
  await expect(details.message("Phone saved.")).toBeVisible();
  expect(tab(google)).toEqual([
    ["Name", "Value"],
    ["Phone", "2"],
    ["Site", "moved down"],
  ]);
});

test("a read-only tracker shows the details as text (M13)", async ({
  google,
  options,
}) => {
  await google.connect({
    main: MAIN,
    details: [
      ["Name", "Value"],
      ["Phone", "007"],
      ["Email", ""],
    ],
  });
  google.viewOnly();
  const { details } = options;
  await options.open();
  await expect(details.rows).toHaveText([/Phone\s*007/, /Email\s*Not set/]);
  await expect(details.fields).toHaveCount(0);
  await expect(details.buttons).toHaveCount(0);
});

test("a change that cannot reach Google waits, and is written later (M13)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  google.offline(true);
  await details.value("GitHub").fill("later");
  await details.value("GitHub").press("Enter");
  // The client retries its reads first.
  await expect(
    details.message("It will be saved when the tracker is reachable again."),
  ).toBeVisible({ timeout: 15_000 });
  await expect(details.value("GitHub")).toHaveValue("later");
  expect(tab(google)).toEqual(MESSY);
  google.offline(false);
  await options.reload();
  await expect.poll(() => tab(google)[3]?.[2]).toBe("later");
});

test("a change that Google refuses is reported, and the typed text stays (M13)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  google.api.failOn(":batchUpdate", 400);
  await details.value("GitHub").fill("no");
  await details.value("GitHub").press("Enter");
  await expect(details.message("Could not save")).toBeVisible();
  await expect(details.value("GitHub")).toHaveValue("no");
  expect(tab(google)).toEqual(MESSY);
});

test("a value set offline behind a new name never lands on a detail that took the name (M12)", async ({
  google,
  options,
}) => {
  test.slow();
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  google.offline(true);
  const waits = details.message("Not saved yet");
  await details.name(1).fill("GitLab");
  await details.name(1).press("Enter");
  await expect(waits).toBeVisible({ timeout: 15_000 });
  await details.value("GitLab").fill("mine");
  await details.value("GitLab").press("Enter");
  await expect(waits).toBeHidden();
  await expect(waits).toBeVisible({ timeout: 15_000 });

  google.api.sheet(TITLE).values.push(["", "GitLab", "theirs"]);
  google.offline(false);
  await options.refresh();
  await expect(
    details.message("“GitLab” is already in the list."),
  ).toBeVisible();
  const want = MESSY.map((r) => [...r]);
  want[3] = ["n3", "GitHub", "mine", "m3"];
  expect(tab(google).slice(0, 6)).toEqual(want);
  expect(tab(google)[6]?.slice(1, 3)).toEqual(["GitLab", "theirs"]);
});

test("a browser that never read the details offers none to change", async ({
  google,
  options,
  popup,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  await google.signOut();
  const { details } = options;
  await options.open();
  await expect(details.heading).toBeVisible();
  await expect(details.fields).toHaveCount(0);
  await expect(details.buttons).toHaveCount(0);
  await popup.open();
  await expect(popup.signInMessage).toBeVisible();
  await expect(popup.details.heading).toHaveCount(0);
});

test("a change is made once, and not called failed, when the worker stops before it answers", async ({
  google,
  options,
}) => {
  const sheet = MESSY.filter((r) => r[0] !== "n4");
  await google.connect({ main: MAIN, details: sheet });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  google.stopWorkerAfterWrite();
  await details.name(1).fill("GitLab");
  await details.name(1).press("Enter");
  // The new worker may start before the stand-in for sign-in is back; then the change waits for the next read.
  await expect(details.message(/GitLab saved\.|Not saved yet/)).toBeVisible({
    timeout: 15_000,
  });
  await expect(details.message("Could not save")).toHaveCount(0);
  await options.reload();
  await expect(details.name(1)).toHaveValue("GitLab");
  await expect(details.names).toHaveCount(3);
  const renamed = sheet.map((r) => [...r]);
  renamed[3] = ["n3", "GitLab", "gh", "m3"];
  expect(tab(google)).toEqual(renamed);

  google.stopWorkerAfterWrite();
  await details.removeButton("Phone").click();
  await expect.poll(() => tab(google)[1]?.[1]).toBe("");
  await expect(details.message("Phone removed.")).toBeVisible();
  await details.undoButton.click();
  await expect(details.message("Phone restored.")).toBeVisible({
    timeout: 15_000,
  });
  await options.reload();
  await expect.poll(() => tab(google)).toEqual(renamed);
});

test("a waiting change that the user discards is not called saved", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  google.offline(true);
  await details.removeButton("Phone").click();
  await expect(details.message("Not saved yet")).toBeVisible({
    timeout: 15_000,
  });
  google.offline(false);
  await options.discardWaiting();
  await expect(details.names).toHaveCount(3);
  await expect(details.undoButton).toHaveCount(0);
  await expect(details.message("Phone removed.")).toHaveCount(0);
  expect(tab(google)).toEqual(MESSY);
});

test("a refusal after the page was left is shown when Settings opens again (M12, M13)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  google.api.sheet(TITLE).values = [
    ["Name", "Value"],
    ["Phone", "1"],
  ];
  await details.value("GitHub").fill("x");
  await options.leave();
  await options.open();
  await expect(
    details.message("“GitHub” is no longer in your sheet."),
  ).toBeVisible({ timeout: 10_000 });
  await expect(details.names).toHaveCount(1);
});

test("a refusal after the user went to the board is shown when they come back (M13)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  google.api.failOn(":batchUpdate", 400);
  await details.value("GitHub").fill("x");
  await options.backToBoard.click();
  await expect(details.heading).toHaveCount(0);
  await expect.poll(() => writes(google).length).toBeGreaterThan(1);
  await options.openSettings();
  await expect(details.message("Could not save GitHub")).toBeVisible();
  await options.reload();
  await expect(details.names).toHaveCount(3);
  await expect(details.message("Could not save GitHub")).toHaveCount(0);
});

test("Undo after the tab was deleted brings the value back (M8)", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY.slice(0, 4) });
  const { details } = options;
  await options.open();
  await details.removeButton("GitHub").click();
  await expect.poll(() => tab(google)).toHaveLength(3);
  google.api.deleteSheet(TITLE);
  await details.undoButton.click();
  await expect(details.message("GitHub restored.")).toBeVisible();
  expect(tab(google)).toEqual([
    ["Name", "Value"],
    ...PREDEFINED.map((name) => [name, name === "GitHub" ? "gh" : ""]),
  ]);
});

test("a removal keeps its Undo when the worker stops and a repeat of the name shows up", async ({
  google,
  options,
}) => {
  await google.connect({ main: MAIN, details: MESSY });
  const { details } = options;
  await options.open();
  await expect(details.names).toHaveCount(3);
  google.stopWorkerAfterWrite();
  await details.removeButton("GitHub").click();
  await expect(details.value("github")).toHaveValue("second", {
    timeout: 15_000,
  });
  await expect(details.message("Could not save")).toHaveCount(0);
  await expect(details.undoButton).toBeVisible();
  expect(tab(google).map((r) => r[1])).toEqual([
    "Name",
    "Phone",
    "",
    " github ",
    "Site",
  ]);
});
