import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserContext } from "@playwright/test";
import { expect, launchBrowser, test, workerOf } from "./fixtures";
import { BoardPage } from "./pages/board.page";
import { OnboardingPage } from "./pages/onboarding.page";
import { TrackerDiskFile } from "./pages/tracker-file";

const FILE = "My jobs.xlsx";

/** Hosts of Google asked for by any page or by the worker. */
function googleRequests(context: BrowserContext): string[] {
  const seen: string[] = [];
  context.on("request", (r) => {
    const host = new URL(r.url()).host;
    if (/(^|\.)google(apis)?\.com$/.test(host)) seen.push(r.url());
  });
  return seen;
}

test("an Excel tracker, from set-up to saved changes, without Google", async ({
  context,
  serviceWorker,
  onboarding,
  board,
  popup,
}) => {
  const google = googleRequests(context);
  const disk = new TrackerDiskFile(context, serviceWorker);
  await disk.install();
  await onboarding.open();
  await onboarding.toFront();

  await test.step("closing the save dialog returns to the form; saving creates the tracker", async () => {
    await onboarding.button("Excel file").click();
    await onboarding.button("Create a new tracker").click();
    await onboarding.fileName.fill("My jobs");
    await disk.choose(null);
    await onboarding.button("Choose where to save").click();
    await expect(onboarding.fileName).toHaveValue("My jobs");
    await disk.choose(FILE);
    await onboarding.button("Choose where to save").click();
    await onboarding.button("Continue").click();
    await expect(onboarding.text(FILE)).toBeVisible();
    await onboarding.button("Open board").click();
    const tables = await disk.tables(FILE);
    expect(tables.main[0]?.slice(0, 2)).toEqual(["Company", "Title"]);
    expect(tables.statuses?.length).toBeGreaterThan(5);
    expect(tables.settings).toContainEqual(["Status mode", "History"]);
  });

  await test.step("a job added on the board is in the file; moves are saved in order", async () => {
    await board.open();
    await board.toFront();
    await board.addJob("Globex", "Engineer");
    await expect(board.card("Globex")).toBeVisible();
    for (const to of ["Applied", "Recruiter screen", "Tech interview"]) {
      await board.moveTo("Globex", to);
    }
    await expect
      .poll(async () => (await disk.row(FILE, "Globex"))?.[3])
      .toBe("Saved, Applied, Recruiter screen, Tech interview");
  });

  await test.step("a change by another program shows within 2 s and is kept by the next save", async () => {
    const tables = await disk.tables(FILE);
    tables.main.push(["Initech", "Analyst", "", "Applied"]);
    await disk.writeTables(FILE, tables);
    await expect(board.card("Initech")).toBeVisible({ timeout: 2_500 });
    await board.moveTo("Globex", "Offer");
    await expect
      .poll(async () => (await disk.row(FILE, "Globex"))?.[3])
      .toContain("Offer");
    expect(await disk.row(FILE, "Initech")).toBeDefined();
  });

  await test.step("withdrawn access: read-only until Allow", async () => {
    await disk.withdraw("denied");
    await expect(board.notice).toContainText(
      `Allow access to “${FILE}” to see the latest copy and make changes.`,
    );
    await expect(board.addJobButton).toHaveCount(0);
    await board.noticeButton("Allow").click();
    await expect(board.addJobButton).toHaveCount(0);
    await disk.setAnswer("granted");
    await board.noticeButton("Allow").click();
    await expect(board.addJobButton).toBeVisible();
  });

  await test.step("the popup asks as part of Add and keeps the text when refused", async () => {
    await popup.open();
    await popup.toFront();
    await disk.withdraw("denied");
    await popup.company.fill("Hooli");
    await popup.addButton.click();
    await expect(popup.failure).toContainText("access");
    await expect(popup.company).toHaveValue("Hooli");
    await disk.setAnswer("granted");
    await popup.tryAgainButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    expect(await disk.row(FILE, "Hooli")).toBeDefined();
  });

  await test.step("a file that is gone: the reason and Set up again; it recovers once it is back", async () => {
    const saved = await disk.bytes(FILE);
    await board.toFront();
    await disk.remove(FILE);
    await expect(board.notice).toContainText(
      `Can't use “${FILE}”: it was moved, renamed or deleted. Showing the copy from`,
    );
    await expect(board.noticeButton("Set up again")).toBeVisible();
    await expect(board.card("Globex")).toBeVisible();
    await disk.write(FILE, saved);
    await expect(board.addJobButton).toBeVisible();
    expect(Buffer.from(await disk.bytes(FILE))).toEqual(Buffer.from(saved));
  });

  expect(google).toEqual([]);
});

test("an existing Excel file: a tracker opens at once, another is previewed, a broken one is refused", async ({
  context,
  serviceWorker,
  onboarding,
}) => {
  const disk = new TrackerDiskFile(context, serviceWorker);
  await disk.install();
  await onboarding.open();
  await onboarding.button("Excel file").click();

  await test.step("not an Excel file: refused and left as it was", async () => {
    const bytes = new TextEncoder().encode("Company,Title\n");
    await disk.write("list.xlsx", bytes);
    await disk.choose("list.xlsx");
    await onboarding.button("Open an existing tracker").click();
    await expect(onboarding.alert).toHaveText(
      "“list.xlsx” isn't an Excel file Stillhunt can read. In Excel, save it as .xlsx and try again.",
    );
    expect([...(await disk.bytes("list.xlsx"))]).toEqual([...bytes]);
  });

  await test.step("a foreign workbook: nothing is written before Use this file", async () => {
    await disk.writeTables("budget.xlsx", { main: [["Item"], ["Rent"]] });
    const before = await disk.bytes("budget.xlsx");
    await disk.choose("budget.xlsx");
    await onboarding.button("Pick another").click();
    await expect(onboarding.heading).toHaveText(
      "Use “budget.xlsx” as your tracker?",
    );
    expect([...(await disk.bytes("budget.xlsx"))]).toEqual([...before]);
    await disk.withdraw("denied");
    await onboarding.button("Use this file").click();
    await expect(onboarding.alert).toHaveText(
      "Stillhunt needs to change this file to keep your tracker.",
    );
    await disk.setAnswer("granted");
  });

  await test.step("a tracker opens at once", async () => {
    await disk.writeTables("jobs.xlsx", {
      main: [
        ["Company", "Title", "Status"],
        ["Acme", "Engineer", "Applied"],
      ],
    });
    await disk.choose("jobs.xlsx");
    await onboarding.button("Pick another").click();
    await onboarding.button("Continue").click();
    await expect(onboarding.text("jobs.xlsx")).toBeVisible();
    expect(await disk.row("jobs.xlsx", "Acme")).toBeDefined();
  });
});

test("a long file name is cut short, with the whole name as the tooltip", async ({
  context,
  serviceWorker,
  onboarding,
  board,
  options,
}) => {
  const name = `Job tracker ${"with a very long name ".repeat(6)}2026.xlsx`;
  const disk = new TrackerDiskFile(context, serviceWorker);
  await disk.install();
  await disk.writeTables(name, { main: [["Company", "Title"]] });
  await disk.choose(name);
  await onboarding.open();
  await onboarding.toFront();
  await onboarding.button("Excel file").click();
  await onboarding.button("Open an existing tracker").click();
  await onboarding.button("Continue").click();
  await onboarding.button("Open board").click();

  await board.open();
  await expect(board.trackerName(name)).toBeVisible();
  expect(await board.barOverlap()).toBe(0);
  await options.open();
  await expect(options.fileName(name)).toBeVisible();
  expect(await options.closeOverlap(name)).toBe(0);
  await expect(options.fileKind).toBeInViewport({ ratio: 1 });
});

test("after a browser restart the tracker is still there, and one Allow opens it for editing", async () => {
  const profile = mkdtempSync(path.join(tmpdir(), "stillhunt-e2e-"));
  const start = async () => {
    const context = await launchBrowser(profile);
    const worker = await workerOf(context);
    const disk = new TrackerDiskFile(context, worker);
    await disk.install();
    const id = new URL(worker.url()).host;
    return { context, disk, id };
  };
  const first = await start();
  const onboarding = new OnboardingPage(
    await first.context.newPage(),
    first.id,
  );
  await onboarding.open();
  await onboarding.toFront();
  await first.disk.choose(FILE);
  await onboarding.button("Excel file").click();
  await onboarding.button("Create a new tracker").click();
  await onboarding.button("Choose where to save").click();
  await onboarding.button("Continue").click();
  await onboarding.button("Open board").click();
  const before = new BoardPage(await first.context.newPage(), first.id);
  await before.open();
  await before.toFront();
  await before.addJob("Globex", "Engineer");
  await expect.poll(() => first.disk.row(FILE, "Globex")).toBeDefined();
  await first.context.close();

  const second = await start();
  await second.disk.withdraw("granted"); // Chrome asks again after a restart
  const board = new BoardPage(await second.context.newPage(), second.id);
  await board.open();
  await board.toFront();
  await expect(board.card("Globex")).toBeVisible();
  await expect(board.addJobButton).toHaveCount(0);
  await board.noticeButton("Allow").click();
  await expect(board.addJobButton).toBeVisible();
  await board.moveTo("Globex", "Applied");
  await expect
    .poll(async () => (await second.disk.row(FILE, "Globex"))?.[3])
    .toContain("Applied");
  await second.context.close();
  rmSync(profile, { recursive: true, force: true });
});
