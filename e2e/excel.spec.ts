import { ExcelBackend } from "../src/backends/excel/backend";
import { createFakeFile } from "../test/fakes/fake-file";
import { tablesOf } from "../test/helpers/excel-files";
import { expect, test } from "./fixtures";

const NAME = "E2E tracker.xlsx";

/** What another program does: opens the bytes, adds a job and saves. */
async function addElsewhere(
  bytes: Uint8Array,
  company: string,
): Promise<Uint8Array> {
  const file = createFakeFile(bytes, NAME);
  const backend = new ExcelBackend(async () => file, NAME);
  await backend.insertRow({ company, title: "Analyst" });
  return file.bytes();
}

test("an Excel tracker, from set-up to a lost file, without Google", async ({
  serviceWorker,
  onboarding,
  popup,
  board,
}) => {
  // Every request and sign-in of the worker, to show Google is never asked.
  await serviceWorker.evaluate(() => {
    const g = globalThis as unknown as {
      asked: string[];
      chrome: { identity: { getAuthToken: (...a: unknown[]) => unknown } };
    };
    g.asked = [];
    const request = fetch;
    globalThis.fetch = (input, init) => {
      g.asked.push(String(input instanceof Request ? input.url : input));
      return request(input, init);
    };
    g.chrome.identity.getAuthToken = () => {
      g.asked.push("getAuthToken");
      return Promise.reject(new Error("not expected"));
    };
  });
  const jobsInFile = async () =>
    (await tablesOf(await onboarding.readBrowserFile(NAME))).main
      .slice(1)
      .map((row) => String(row[0]));

  await test.step("set-up creates the file", async () => {
    await onboarding.useBrowserFiles();
    await onboarding.open();
    await onboarding.createExcelTracker("E2E tracker");
    await expect(onboarding.heading).toHaveText("All set");
    await expect(onboarding.fileName(NAME)).toBeVisible();
    expect(await jobsInFile()).toEqual([]);
  });

  await test.step("a job added from the popup is in the file at once", async () => {
    await popup.open();
    await popup.company.fill("Acme");
    await popup.title.fill("Engineer");
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    expect(await jobsInFile()).toEqual(["Acme"]);
  });

  await test.step("the board shows it, and a move is saved to the file", async () => {
    await board.open();
    await expect(board.cardIn("Saved", "Acme")).toBeVisible();
    await board.menuButton("Acme").click();
    await board.menuItem("All statuses").click();
    await board.menuItem("Applied").click();
    await expect(board.cardIn("Applied", "Acme")).toBeVisible();
    await expect
      .poll(async () => {
        const { main } = await tablesOf(await onboarding.readBrowserFile(NAME));
        return String(main[1]?.join("|"));
      })
      .toContain("Applied");
  });

  await test.step("a change made by another program shows up", async () => {
    const bytes = await onboarding.readBrowserFile(NAME);
    await onboarding.writeBrowserFile(
      NAME,
      await addElsewhere(bytes, "Initech"),
    );
    await expect(board.card("Initech")).toBeVisible({ timeout: 4_000 });
    await expect(board.card("Acme")).toBeVisible();
  });

  await test.step("a removed file leaves the last copy, read-only, with a way out", async () => {
    const bytes = await onboarding.readBrowserFile(NAME);
    await onboarding.removeBrowserFile(NAME);
    await expect(
      board.tab.getByText(
        `Can't use “${NAME}”: it was moved, renamed or deleted.`,
      ),
    ).toBeVisible({ timeout: 4_000 });
    await expect(
      board.tab.getByRole("link", { name: "Set up again" }),
    ).toBeVisible();
    await expect(board.card("Acme")).toBeVisible();
    await expect(board.addJobButton).toHaveCount(0);

    await onboarding.writeBrowserFile(NAME, bytes);
    await board.refreshButton.click();
    await expect(board.addJobButton).toBeVisible();
  });

  expect(
    await serviceWorker.evaluate(
      () => (globalThis as unknown as { asked: string[] }).asked,
    ),
  ).toEqual([]);
});
