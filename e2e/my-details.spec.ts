import { baseTables } from "../test/contracts/backend/harness";
import type { TrackerTables } from "../src/tracker/parse";
import { expect, test } from "./fixtures";
import { OptionsPage } from "./pages/options.page";

const SEEDED = [
  ["Name", "Value"],
  ["Full name"],
  ["Email"],
  ["Phone"],
  ["LinkedIn"],
  ["GitHub"],
  ["Website"],
];

const withDetails = (rows: string[][]): TrackerTables => ({
  ...baseTables(),
  details: [["Name", "Value"], ...rows],
});

const FILLED = withDetails([
  ["Full name", "Alex Morgan"],
  ["Email", "alex@example.com"],
  ["Phone", "+48 555 010 199"],
  ["LinkedIn", "https://linkedin.com/in/alex-morgan-example"],
  ["Website", ""],
  ["Formula", "=1+1"],
]);

test("a click in the popup copies a detail and leaves the job form alone", async ({
  popup,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  await popup.stubClipboard();
  await popup.open();
  await expect(popup.company).toBeFocused();
  await popup.company.fill("Globex");
  await expect(popup.copyButtons).toHaveText([
    "Full name",
    "Email",
    "Phone",
    "LinkedIn",
    "Formula",
  ]);

  await popup.copyButton("Phone").click();
  await expect(popup.announced).toHaveText("Phone copied");
  await expect(popup.editDetails).toBeHidden();
  await expect(popup.copyButton("Phone")).toBeFocused();
  await popup.copyButton("Formula").click();
  await expect(popup.announced).toHaveText("Formula copied");
  expect(await popup.copied()).toEqual(["+48 555 010 199", "=1+1"]);
  await expect(popup.editDetails).toBeVisible();
  await expect(popup.company).toHaveValue("Globex");

  await popup.title.fill("Engineer");
  await popup.addButton.click();
  await expect.poll(() => google.api.tables().main.length).toBe(5);
  expect(JSON.stringify(google.api.tables().main)).not.toMatch(
    /Morgan|555|alex@/,
  );
});

test("a refused clipboard is said in words", async ({
  popup,
  connectGoogle,
}) => {
  await connectGoogle(FILLED);
  await popup.stubClipboard(true);
  await popup.open();
  await popup.copyButton("Email").click();
  await expect(popup.announced).toHaveText("Couldn't copy Email");
});

test("the band sits below the footer, and many details scroll inside it", async ({
  popup,
  connectGoogle,
}) => {
  await connectGoogle(
    withDetails(Array.from({ length: 40 }, (_, i) => [`Detail ${i}`, "x"])),
  );
  await popup.open();
  await expect(popup.copyButtons).toHaveCount(40);
  await popup.fitToContent();
  expect(await popup.heightOf(popup.copyButton("Detail 0"))).toBe(32);
  const footer = await popup.addButton.boundingBox();
  const band = await popup.details.boundingBox();
  if (footer === null || band === null) throw new Error("not on screen");
  expect(band.y).toBeGreaterThan(footer.y + footer.height);
  expect(band.y + band.height).toBeLessThanOrEqual(600);
  await popup.copyButton("Detail 39").scrollIntoViewIfNeeded();
  await expect(popup.copyButton("Detail 39")).toBeInViewport();
  await expect(popup.addButton).toBeInViewport({ ratio: 1 });
});

test("Add and Edit open Settings at My details, in the page that is already open", async ({
  context,
  extensionId,
  appTabs,
  popup,
  connectGoogle,
}) => {
  await connectGoogle(withDetails([["Phone", ""]]));
  await appTabs.closeAll();
  await popup.open();
  const opened = context.waitForEvent("page");
  await popup.addDetails.click();
  const settings = new OptionsPage(await opened, extensionId);
  await expect(settings.detailsHeading).toBeFocused();
  const gap = await settings.detailsBelowBar();
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(40);

  await settings.detailValue("Phone").fill("+48 1");
  await settings.detailValue("Phone").press("Enter");
  await expect(settings.details.getByText("Phone saved.")).toBeVisible();

  const again = await context.newPage();
  await again.goto(`chrome-extension://${extensionId}/popup.html`);
  await again.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(settings.detailsHeading).toBeFocused();
  expect(appTabs.count()).toBe(1);
});

test("a new tracker is created with the tab and the predefined names", async ({
  onboarding,
  signInToGoogle,
}) => {
  const google = await signInToGoogle(baseTables());
  await onboarding.openSignedIn();
  await onboarding.createTracker();
  await expect.poll(() => google.connectedId()).toBeDefined();
  expect(google.details(await google.connectedId())).toEqual(SEEDED);
});

test("the first change creates the tab; opening and reading does not", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(baseTables());
  await options.open();
  await expect(options.detailNames).toHaveCount(6);
  expect(google.details()).toBeUndefined();
  await options.detailValue("Phone").fill("+48555");
  await options.detailValue("Phone").press("Tab");
  await expect(options.details.getByText("Phone saved.")).toBeVisible();
  expect(google.details()).toEqual(
    SEEDED.map((r) => (r[0] === "Phone" ? ["Phone", "+48555"] : r)),
  );
});

test("adding, changing, removing and Undo reach the sheet", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  const start = google.details();
  await options.open();

  await test.step("a renamed detail is one written cell", async () => {
    await expect(options.detailNames).toHaveCount(6);
    const before = google.writes().length;
    await options.detailNames.nth(4).fill("Portfolio");
    await options.detailNames.nth(4).press("Enter");
    await expect(options.details.getByText("Portfolio saved.")).toBeVisible();
    expect(google.writes().slice(before)).toEqual(["updateCells"]);
    expect(google.details()?.[5]).toEqual(["Portfolio"]);
  });

  await test.step("a used name is refused and nothing is written", async () => {
    const before = google.writes().length;
    await options.detailNames.nth(4).fill("  EMAIL ");
    await options.detailNames.nth(4).press("Enter");
    await expect(
      options.details.getByText("“Email” is already in the list."),
    ).toBeVisible();
    await expect(options.detailNames.nth(4)).toHaveValue("  EMAIL ");
    expect(google.writes()).toHaveLength(before);
    await options.detailNames.nth(4).fill("Website");
    await options.detailNames.nth(4).press("Enter");
    await expect(options.details.getByText("Website saved.")).toBeVisible();
    expect(google.details()).toEqual(start);
  });

  await test.step("Remove takes the row out, Undo puts it back", async () => {
    await options.detailButton("Remove Phone").click();
    await expect(options.details.getByText("Phone removed.")).toBeVisible();
    await expect(options.detailButton("Undo")).toBeFocused();
    expect(google.details()).toEqual(start?.filter((r) => r[0] !== "Phone"));
    await options.detailButton("Undo").click();
    await expect(options.detailValue("Phone")).toHaveValue("+48 555 010 199");
    await expect.poll(() => google.details()).toEqual(start);
  });

  await test.step("a new detail goes after the last row once it has a name", async () => {
    await options.detailButton("Add a detail").click();
    await expect(options.detailNames.nth(6)).toBeFocused();
    await options.typeText("GitHub");
    await options.pressKey("Tab");
    await options.typeText("github.com/alex");
    await options.pressKey("Enter");
    await expect
      .poll(() => google.details()?.at(-1))
      .toEqual(["GitHub", "github.com/alex"]);
    expect(google.details()).toHaveLength(8);
  });
});

test("a change of a detail that left the sheet meanwhile writes nothing and shows the current list", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  await options.open();
  await expect(options.detailNames).toHaveCount(6);
  // The user deletes the Phone row in the sheet.
  await google.deleteDetailRow("Phone");
  const before = google.details();
  await options.detailValue("Phone").fill("+1");
  await options.detailValue("Phone").press("Enter");
  await expect(
    options.details.getByText("“Phone” is no longer in your sheet."),
  ).toBeVisible();
  await expect(options.detailNames).toHaveCount(5);
  expect(google.details()).toEqual(before);
});

test("leaving Settings with a click still saves the field being edited", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  await options.open();
  await options.detailValue("Website").fill("alex.example");
  await options.backToBoard.click();
  await expect
    .poll(() => google.details()?.[5])
    .toEqual(["Website", "alex.example"]);
});

test("leaving Settings while changes wait their turn saves all of them", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  await options.open();
  await expect(options.detailNames).toHaveCount(6);
  google.setDelay(150);
  await options.detailValue("Phone").fill("9");
  await options.detailValue("Phone").press("Enter");
  await options.detailButton("Add a detail").click();
  await options.typeText("GitHub");
  await options.pressKey("Tab");
  await options.typeText("octo");
  await options.backToBoard.click();
  await expect
    .poll(() => google.details()?.at(-1), { timeout: 10_000 })
    .toEqual(["GitHub", "octo"]);
  expect(google.details()?.[3]).toEqual(["Phone", "9"]);
});

test("a click on Remove saves the field being edited first, and Undo stays", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  const start = google.details();
  await options.open();
  await options.detailValue("Email").fill("new@example.com");
  await options.detailButton("Remove Phone").click();
  await expect(options.details.getByText("Phone removed.")).toBeVisible();
  const edited = start?.map((r) =>
    r[0] === "Email" ? ["Email", "new@example.com"] : r,
  );
  await expect
    .poll(() => google.details())
    .toEqual(edited?.filter((r) => r[0] !== "Phone"));
  await options.detailButton("Undo").click();
  await expect(options.detailValue("Phone")).toHaveValue("+48 555 010 199");
  await expect.poll(() => google.details()).toEqual(edited);
});

test("a change that cannot reach Google is said so and saved later", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  await options.open();
  await expect(options.detailValue("Phone")).toHaveValue("+48 555 010 199");
  google.setOnline(false);
  await options.detailValue("Phone").fill("007");
  await options.detailValue("Phone").press("Enter");
  await expect(options.details.getByText(/when the tracker is/)).toBeVisible();
  await expect(options.detailValue("Phone")).toHaveValue("007");
  expect(google.details()?.[3]).toEqual(["Phone", "+48 555 010 199"]);

  google.setOnline(true);
  await options.refresh.click();
  await expect.poll(() => google.details()?.[3]).toEqual(["Phone", "007"]);
  await expect(options.detailValue("Phone")).toHaveValue("007");
});

test("Undo brings the whole row back although the answer to its removal got lost", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(
    withDetails([
      ["Email", "a@b.c"],
      [],
      ["Phone", "1", "work"],
      ["phone", "2"],
    ]),
  );
  const start = google.details();
  await options.open();
  await expect(options.detailValue("Phone")).toHaveValue("1");
  google.loseAnswerTo("deleteDimension");
  await options.detailButton("Remove Phone").click();
  await expect(options.details.getByText(/when the tracker is/)).toBeVisible();
  expect(google.details()).toEqual(start?.filter((r) => r[0] !== "Phone"));

  google.setOnline(true);
  await options.detailButton("Undo").click();
  await expect(
    options.details.getByText("Phone is back in the list."),
  ).toBeVisible();
  await expect(options.detailValue("Phone")).toHaveValue("1");
  await expect.poll(() => google.details()).toEqual(start);
});

test("a waiting change that the sheet refuses later is said so", async ({
  options,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  await options.open();
  await expect(options.detailNames).toHaveCount(6);
  google.setOnline(false);
  await options.detailValue("Phone").fill("007");
  await options.detailValue("Phone").press("Enter");
  await expect(options.details.getByText(/when the tracker is/)).toBeVisible();
  await google.deleteDetailRow("Phone");
  google.setOnline(true);
  await options.refresh.click();
  await expect(
    options.details.getByText("“Phone” is no longer in your sheet."),
  ).toBeVisible();
  await expect(options.detailNames).toHaveCount(5);
  await expect(options.details.getByText(/when the tracker is/)).toHaveCount(0);
});

test("an update from a version without My details: the popup loads them, and Edit takes over an open set-up page", async ({
  context,
  extensionId,
  appTabs,
  popup,
  worker,
  connectGoogle,
}) => {
  await connectGoogle(FILLED);
  await popup.open();
  await expect(popup.editDetails).toBeVisible();
  const old = await worker.storageGet("local", "sh:snapshot");
  delete (old as { details?: unknown }).details;
  await worker.set("local", "sh:snapshot", old);
  await popup.open();
  await expect(popup.copyButton("Phone")).toBeVisible();

  // The page the install opened still shows set-up.
  const setUp = context.pages().find((p) => p.url().includes("onboarding=1"));
  if (setUp === undefined) throw new Error("no set-up page");
  await popup.editDetails.click();
  await expect(
    new OptionsPage(setUp, extensionId).detailsHeading,
  ).toBeFocused();
  expect(appTabs.count()).toBe(1);
});

test("a view-only tracker shows its details as text, and the popup copies without Edit", async ({
  options,
  popup,
  connectGoogle,
}) => {
  const google = await connectGoogle(FILLED);
  await google.makeViewOnly();
  await options.open();
  await expect(options.details.getByText("+48 555 010 199")).toBeVisible();
  await expect(options.details.getByText("Not set")).toBeVisible();
  await expect(options.details.getByRole("textbox")).toHaveCount(0);
  await expect(options.details.getByRole("button")).toHaveCount(0);
  await popup.open();
  await expect(popup.copyButton("Phone")).toBeVisible();
  await expect(popup.editDetails).toHaveCount(0);
});

test("what the content script can read holds no detail", async ({
  popup,
  worker,
  connectGoogle,
}) => {
  await connectGoogle(FILLED);
  await popup.open();
  await expect(popup.copyButton("Phone")).toBeVisible();
  const page = JSON.stringify(await worker.storageGet("session", "sh:page"));
  expect(page).toContain("Globex");
  expect(page).not.toMatch(/Morgan|555 010|alex@|details/);
});
