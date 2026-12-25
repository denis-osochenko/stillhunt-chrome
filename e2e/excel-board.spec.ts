// Excel PRD §5: what the popup and the board do is in the file at once (M6, M9, M10, M14).
import { expect, test } from "./excel-fixtures";
import {
  job,
  jobs,
  todaySerial,
  trackerBytes,
  withCell,
} from "./pages/tracker-file";

const NAME = "Search.xlsx";
const SEED = [
  { company: "Acme", title: "Staff Engineer", status: "Saved" },
  { company: "Globex", title: "Platform Engineer", status: "Applied" },
  { company: "Hooli", title: "Backend Engineer", status: "Applied" },
];

test.beforeEach(async ({ files, onboarding }) => {
  await onboarding.open();
  await files.write(NAME, trackerBytes(SEED));
  await files.pickOnOpen(NAME);
  await onboarding.openExcelTracker();
  await expect(onboarding.heading).toHaveText("All set");
});

/** The file's bytes, which exist. */
const bytesOf = async (read: Promise<Buffer | null>): Promise<Buffer> => {
  const bytes = await read;
  if (bytes === null) throw new Error("the file is gone");
  return bytes;
};

test("adding, moving and editing jobs is saved to the file, in order", async ({
  files,
  googleRequests,
  popup,
  board,
}) => {
  const read = async (company: string) =>
    job(await bytesOf(files.read(NAME)), company);

  await test.step("a job added from the popup", async () => {
    await popup.open();
    await expect(popup.addingTo(NAME)).toBeVisible();
    await popup.company.fill("Initech");
    await popup.title.fill("Developer");
    await popup.status.selectOption("Applied");
    await popup.addButton.click();
    await expect(popup.addedHeading).toBeVisible();
    await expect(popup.openSheetButton).toHaveCount(0);
    expect(await read("Initech")).toMatchObject({
      Title: "Developer",
      Status: "Applied",
      "Added on": todaySerial(),
    });
  });

  await test.step("a job added from the board's dialog", async () => {
    await board.open();
    await board.addJob("Umbrella", "QA Engineer");
    await expect(board.addDialog).toBeHidden();
    await expect(board.card("Umbrella")).toBeVisible();
    await expect
      .poll(() => read("Umbrella"))
      .toMatchObject({
        Title: "QA Engineer",
        "Added on": todaySerial(),
      });
  });

  await test.step("a card moved with its menu keeps the status history", async () => {
    await board.moveViaMenu("Acme", "Applied");
    await expect(board.cardIn("Applied", "Acme")).toBeVisible();
    await expect
      .poll(() => read("Acme"))
      .toMatchObject({
        Status: "Saved, Applied",
        "Updated on": todaySerial(),
      });
  });

  await test.step("a job edited in the panel", async () => {
    await board.openPanel("Globex");
    await board.panel.getByLabel("Salary").fill("6000");
    await board.panel.getByLabel("Notes").fill("Call on Friday");
    await board.panel.getByLabel("Title").click();
    await expect
      .poll(() => read("Globex"))
      .toMatchObject({
        Notes: "Call on Friday",
        Salary: expect.anything(),
      });
    expect(String((await read("Globex"))?.["Salary"])).toBe("6000");
    await board.closePanel();
  });

  await test.step("several moves one right after another are all saved", async () => {
    await board.moveViaMenu("Hooli", "Tech interview");
    await board.moveViaMenu("Globex", "Tech interview");
    await board.moveViaMenu("Initech", "Rejected");
    await board.moveViaMenu("Hooli", "Offer");
    await expect
      .poll(async () =>
        Object.fromEntries(
          (await jobs(await bytesOf(files.read(NAME)))).map((j) => [
            j["Company"],
            j["Status"],
          ]),
        ),
      )
      .toMatchObject({
        Hooli: "Applied, Tech interview, Offer",
        Globex: "Applied, Tech interview",
        Initech: "Applied, Rejected",
        Acme: "Saved, Applied",
      });
    await board.tab.reload();
    await expect(board.cardIn("Offer", "Hooli")).toBeVisible();
    expect(await jobs(await bytesOf(files.read(NAME)))).toHaveLength(5);
  });

  expect(googleRequests).toEqual([]);
  expect((await files.state()).tokenRequests).toBe(0);
});

test("a change made by another program shows up, survives the next save and is not overwritten", async ({
  files,
  board,
}) => {
  await board.open();
  await expect(board.card("Acme")).toBeVisible();
  const outside = async (company: string, column: string, value: string) =>
    files.write(
      NAME,
      await withCell(await bytesOf(files.read(NAME)), company, column, value),
    );

  await test.step("it shows within about 2 s", async () => {
    await outside("Globex", "Title", "Principal Engineer");
    await expect(board.card("Globex")).toContainText("Principal Engineer", {
      timeout: 3_000,
    });
  });

  await test.step("the next save keeps it", async () => {
    await board.moveViaMenu("Acme", "Applied");
    await expect
      .poll(async () => job(await bytesOf(files.read(NAME)), "Acme"))
      .toMatchObject({ Status: "Saved, Applied" });
    expect(await job(await bytesOf(files.read(NAME)), "Globex")).toMatchObject({
      Title: "Principal Engineer",
    });
  });

  await test.step("an edit that conflicts with it is refused and reported", async () => {
    await board.openPanel("Hooli");
    await board.panel.getByLabel("Notes").fill("mine");
    await outside("Hooli", "Notes", "theirs");
    await board.panel.getByLabel("Title").click();
    await expect(board.panel.getByText("Changed in the file.")).toBeVisible();
    await expect(board.panel.getByLabel("Notes")).toHaveValue("theirs");
    expect(await job(await bytesOf(files.read(NAME)), "Hooli")).toMatchObject({
      Notes: "theirs",
    });
  });
});
