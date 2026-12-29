import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";

/** The harness itself: the built extension works against the stand-in for Google. */
test("a tracker in the stand-in is connected, read and written to", async ({
  context,
  google,
  worker,
  popup,
}) => {
  google.addSpreadsheet(E2E_SHEET_ID, E2E_SHEET_NAME, {
    Tracker: [
      ["Company", "Title", "Link", "Status", "Added on", "Updated on"],
      ["Acme", "Staff Engineer", "", "Applied", "2026-10-30"],
    ],
    Statuses: [],
    Categories: [],
    Settings: [],
  });
  await worker.connectTracker(context);
  await expect
    .poll(() => worker.storageGet("local", "sh:snapshot"))
    .toMatchObject({
      readOnly: false,
      rows: [{ company: "Acme", title: "Staff Engineer" }],
    });

  await popup.open();
  await popup.company.fill("Globex");
  await popup.title.fill("=1+1");
  await popup.addButton.click();

  await expect
    .poll(() => google.tab(E2E_SHEET_ID, "Tracker")?.rows())
    .toEqual(
      expect.arrayContaining([
        expect.arrayContaining(["Globex", "=1+1", "Saved"]),
        expect.arrayContaining(["Acme", "Staff Engineer"]),
      ]),
    );
});
