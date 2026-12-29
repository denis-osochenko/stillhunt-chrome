import { expect, test } from "./fixtures";

const TABLES = {
  main: [
    ["Company", "Title", "Link", "Status", "Added on", "Updated on"],
    ["Acme", "Staff Engineer", "", "Applied", "2026-10-30", "2026-10-30"],
  ],
};

test("Settings loads a seeded tracker from the fake and shows its name", async ({
  google,
  options,
}) => {
  await google.connect(TABLES, { title: "Hunt 2026" });
  await options.open();
  await expect(options.trackerLink("Hunt 2026")).toBeVisible();
  expect(google.api.calls.map((c) => c.path)).toContain(
    "spreadsheets/fake-sheet-0",
  );
});

test("a job added in the popup is written to the fake sheet", async ({
  google,
  popup,
}) => {
  await google.connect(TABLES);
  await popup.open();
  await popup.company.fill("Globex");
  await popup.title.fill("Engineer");
  await popup.addButton.click();
  await expect
    .poll(() => google.api.tables().main.map((row) => row.slice(0, 2)))
    .toContainEqual(["Globex", "Engineer"]);
  await expect(popup.addAnotherButton).toBeVisible();
});

test("offline, the added job is queued and the sheet is unchanged", async ({
  google,
  popup,
}) => {
  await google.connect(TABLES);
  await popup.open();
  await expect(popup.company).toBeVisible();
  google.offline(true);
  await popup.company.fill("Globex");
  await popup.title.fill("Engineer");
  await popup.addButton.click();
  // The extension retries its reads with backoff before it queues the write.
  await expect(popup.queuedConfirmation).toBeVisible({ timeout: 15_000 });
  expect(google.api.tables().main).toHaveLength(2);
});

test("after sign-out the popup asks to sign in", async ({ google, popup }) => {
  await google.connect(TABLES);
  await google.signOut();
  await popup.open();
  await expect(popup.signInMessage).toBeVisible();
  expect(google.api.calls).toEqual([]);
});
