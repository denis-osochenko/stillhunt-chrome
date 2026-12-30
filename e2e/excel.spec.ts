/** An Excel tracker in a real browser (excel PRD §14.1, M1–M4, M6–M10, M13, M14). */
import type { Page } from "@playwright/test";
import {
  googleDownload,
  JOBS,
  trackerBook,
  trackerSpec,
} from "../test/fakes/excel/tracker-book";
import { makeBook } from "../test/fakes/excel/make-book";
import { unzip } from "../test/helpers/check-xlsx";
import { expect, launch, test, workerOf } from "./fixtures";
import { BoardPage } from "./pages/board.page";
import type { ExcelFiles } from "./pages/excel-file";
import type { OnboardingPage } from "./pages/onboarding.page";

const NAME = "Jobs.xlsx";
const today = () => {
  const d = new Date();
  return String(
    Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000 + 25_569,
  );
};

/** Set-up with a file that is already there. */
async function openTracker(
  files: ExcelFiles,
  onboarding: OnboardingPage,
  bytes: Uint8Array,
  name = NAME,
): Promise<void> {
  await files.write(name, bytes);
  await onboarding.tab.bringToFront(); // a page behind another draws once a second
  await onboarding.open();
  await onboarding.storage("Excel file").click();
  await files.answer(onboarding.tab, { file: name });
  await onboarding.button("Open an existing tracker").click();
  await onboarding.finish();
}

const companies = async (files: ExcelFiles) =>
  (await files.jobs(NAME)).map((j) => j["Company"]);
const job = async (files: ExcelFiles, company: string) =>
  (await files.jobs(NAME)).find((j) => j["Company"] === company) ?? {};

async function edit(page: Page, label: string, text: string): Promise<void> {
  const field = page
    .getByRole("dialog", { name: "Job details" })
    .getByLabel(label);
  await field.fill(text);
  await field.blur();
}

// M14: nothing in these tests talks to Google, whatever else they check.
test.afterEach(({ requests }) => {
  expect(requests).toEqual([]);
});

for (const mode of ["history", "single"] as const)
  test(`a new tracker, ${mode}: from the storage choice to a saved file`, async ({
    files,
    onboarding,
  }) => {
    await onboarding.open();
    await onboarding.storage("Excel file").click();
    await onboarding.button("Create a new tracker").click();
    if (mode === "single")
      await onboarding.tab.getByLabel(/One status per job/).check();
    await onboarding.fileName.fill("My jobs");

    await test.step("a closed dialog keeps the form", async () => {
      await files.answer(onboarding.tab, "close");
      await onboarding.button("Choose where to save").click();
      await expect
        .poll(() => files.suggestedName(onboarding.tab))
        .toBe("My jobs.xlsx");
      await expect(onboarding.button("Choose where to save")).toBeEnabled();
      await expect(onboarding.fileName).toHaveValue("My jobs");
      expect(await files.names()).toEqual([]);
    });

    await files.answer(onboarding.tab, "suggested");
    await onboarding.button("Choose where to save").click();
    await onboarding.button("Continue").click();
    await expect(onboarding.heading).toHaveText("All set");
    await expect(onboarding.tab.getByText("My jobs.xlsx")).toBeVisible();
    await expect(onboarding.tab.getByRole("link")).toHaveCount(0);
    await onboarding.button("Open board").click();
    await expect(onboarding.button("Add job")).toBeVisible();

    expect(await files.problems("My jobs.xlsx")).toEqual([]);
    const parts = unzip((await files.read("My jobs.xlsx")).bytes);
    const book = parts.get("xl/workbook.xml")?.toString() ?? "";
    expect(
      [...book.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => m[1]),
    ).toEqual(["Tracker", "Statuses", "Categories", "Settings", "My details"]);
    const main = parts.get("xl/worksheets/sheet1.xml")?.toString() ?? "";
    for (const block of ["autoFilter", "conditionalFormatting"])
      expect(main).toContain(`<${block}`);
    // The Status list is for one status per job; a history holds several labels in a cell.
    expect(main.includes("<dataValidation")).toBe(mode === "single");
  });

test("existing files: a tracker opens at once, any other after a look", async ({
  files,
  onboarding,
  board,
}) => {
  await test.step("a closed dialog stays on the choice", async () => {
    await onboarding.tab.bringToFront();
    await onboarding.open();
    await onboarding.storage("Excel file").click();
    await files.answer(onboarding.tab, "close");
    await onboarding.button("Open an existing tracker").click();
    await expect(onboarding.button("Create a new tracker")).toBeEnabled();
  });

  await test.step("a download from Google Sheets opens with its labels", async () => {
    await openTracker(files, onboarding, googleDownload());
    const tab = new BoardPage(onboarding.tab, "");
    await expect(tab.cardIn("Applied", "Acme")).toBeVisible();
    await expect(tab.card("Globex")).toBeVisible();
    expect(await files.problems(NAME)).toEqual([]);
  });

  await test.step("a second opening writes nothing", async () => {
    const before = await files.read(NAME);
    await board.tab.bringToFront();
    await board.open();
    await expect(board.card("Acme")).toBeVisible();
    await board.refreshButton.click();
    await board.tab.waitForTimeout(1500); // two rounds of the watch
    const after = await files.read(NAME);
    expect(after.modified).toBe(before.modified);
    expect(after.bytes.equals(before.bytes)).toBe(true);
  });

  await test.step("a plain file is previewed, and only written after Use this file", async () => {
    const plain = makeBook({
      sheets: [
        {
          name: "Notes",
          rows: [
            ["Topic", "Text"],
            ["a", "b"],
          ],
        },
      ],
    });
    await files.write("Plain.xlsx", plain);
    await onboarding.tab.bringToFront();
    await onboarding.open();
    await onboarding.storage("Excel file").click();
    await expect(
      onboarding.tab.getByText(/on every computer that uses this Chrome/),
    ).toBeVisible();
    await files.answer(onboarding.tab, { file: "Plain.xlsx" });
    await onboarding.button("Open an existing tracker").click();
    await expect(
      onboarding.tab.getByText(/will add to the tab “Notes”/),
    ).toBeVisible();
    const seen = (await files.read("Plain.xlsx")).bytes;
    expect(seen.equals(Buffer.from(plain))).toBe(true);
    await onboarding.button("Use this file").click();
    await onboarding.finish();
    expect(await files.problems("Plain.xlsx")).toEqual([]);
  });
});

test("adding, moving and editing are saved at once, beside what is the user's own", async ({
  files,
  onboarding,
  popup,
}) => {
  const own = trackerBook({
    // Shuffled and without a tab: the first read puts both right.
    jobs: [...JOBS].reverse(),
    without: ["Categories"],
    extra: [
      { name: "Source", cell: () => "Referral" },
      { name: "Length", cell: (r) => ({ f: `LEN(A${r})`, v: 4 }) },
    ],
    tabs: [
      { name: "Mine", rows: [["keep me"], [{ f: "Tracker!A2", v: "x" }]] },
    ],
    book: {
      names: `<definedName name="initech">Tracker!$A$2</definedName>`,
    },
  });
  await openTracker(files, onboarding, own);
  const page = onboarding.tab;
  const board = new BoardPage(page, "");
  await expect.poll(() => companies(files)).toEqual(JOBS.map((j) => j[0]));

  await test.step("from the board", async () => {
    await board.addJobButton.click();
    await page.getByLabel("Company").fill("Umbrella");
    await page.getByRole("button", { name: "Add to tracker" }).click();
    await expect(board.card("Umbrella")).toBeVisible();
    // The card is there before the file is written.
    await expect
      .poll(() => job(files, "Umbrella"))
      .toMatchObject({ Status: "Saved", "Added on": today() });
  });

  await test.step("from the popup", async () => {
    await popup.tab.bringToFront();
    await popup.open();
    await popup.company.fill("Stark");
    await popup.title.fill("Engineer");
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    expect(await companies(files)).toContain("Stark");
    await expect(board.card("Stark")).toBeVisible();
  });

  await page.bringToFront();
  await test.step("a move keeps the history and dates the row", async () => {
    await board.menuButton("Acme").click();
    await board.menuItem("Rejected").or(board.menuItem("All")).first().click();
    const target = page
      .getByRole("menu", { name: "All statuses" })
      .getByRole("menuitem", { name: "Offer", exact: true });
    if (await target.isVisible()) await target.click();
    await expect(page.getByText(/^Moved Acme to/)).toBeVisible();
    await expect
      .poll(() => job(files, "Acme"))
      .toMatchObject({
        Status: expect.stringMatching(/^Applied, (Offer|Rejected)$/),
        "Updated on": today(),
      });
  });

  await test.step("an edit in the panel", async () => {
    await board.cardBody("Hooli").click();
    await edit(page, "Notes", "call back <soon> & =1+1");
    await expect
      .poll(() => job(files, "Hooli"))
      .toMatchObject({ Notes: "call back <soon> & =1+1", Source: "Referral" });
  });

  await test.step("what is not the tracker's is still right", async () => {
    expect(await files.problems(NAME)).toEqual([]);
    const jobs = await files.jobs(NAME);
    const at = jobs.findIndex((j) => j["Company"] === "Initech") + 2;
    const parts = unzip((await files.read(NAME)).bytes);
    expect(parts.get("xl/workbook.xml")?.toString()).toContain(
      `name="initech">Tracker!$A$${at}<`,
    );
    const all = [...parts.values()].map((p) => p.toString()).join("");
    expect(all).toContain("keep me");
    expect(all).toContain(`<f>Tracker!A${at}</f>`);
    for (const [i, j] of jobs.entries())
      if (j["Source"] === "Referral")
        expect(all).toContain(`<f>LEN(A${i + 2})</f>`);
  });
});

test("another program's changes are picked up, and quick moves all arrive", async ({
  files,
  onboarding,
}) => {
  await openTracker(files, onboarding, trackerBook());
  const page = onboarding.tab;
  const board = new BoardPage(page, "");
  await expect(board.card("Globex")).toBeVisible();

  await test.step("a change from outside shows within two seconds and stays", async () => {
    await files.write(
      NAME,
      trackerBook({
        jobs: [["Wayne", "Pilot", "Saved", "2026-03-09"], ...JOBS],
      }),
    );
    await expect(board.card("Wayne")).toBeVisible({ timeout: 2500 });
  });

  await test.step("five moves without waiting", async () => {
    const names = ["Wayne", ...JOBS.map((j) => j[0])];
    // The board's own request, five at once; the clicks of five menus would wait for each other.
    const answers = await page.evaluate(async () => {
      const api = (
        globalThis as unknown as {
          chrome: {
            runtime: { sendMessage(m: unknown): Promise<unknown> };
            storage: {
              local: { get(k: string): Promise<Record<string, unknown>> };
            };
          };
        }
      ).chrome;
      const { rows } = (await api.storage.local.get("sh:snapshot"))[
        "sh:snapshot"
      ] as { rows: { ref: unknown; status: string[] }[] };
      return Promise.all(
        rows.map((r) =>
          api.runtime.sendMessage({
            rpc: "tracker.setStatus",
            params: { ref: r.ref, label: "Offer", expected: r.status },
          }),
        ),
      );
    });
    expect(answers).toHaveLength(5);
    const jobs = await files.jobs(NAME);
    expect(jobs.map((j) => j["Company"]).sort()).toEqual([...names].sort());
    for (const j of jobs) expect(j["Status"]).toMatch(/Offer$/);
    expect(await files.problems(NAME)).toEqual([]);
  });

  await test.step("a change that conflicts is refused and reported", async () => {
    await board.cardBody("Acme").click();
    const notes = page
      .getByRole("dialog", { name: "Job details" })
      .getByLabel("Notes");
    await notes.fill("mine");
    // Somebody else wrote notes for the same job meanwhile.
    const spec = trackerSpec();
    const acme = spec.sheets[0]?.rows?.find((r) => r[0] === "Acme");
    if (acme) acme[7] = "theirs";
    await files.write(NAME, makeBook(spec));
    await notes.blur();
    await expect(page.getByText("Changed in the file.")).toBeVisible();
    const saved = async () =>
      (await files.jobs(NAME)).find((j) => j["Company"] === "Acme")?.["Notes"];
    expect(await saved()).toBe("theirs");
    await page.getByRole("button", { name: "Use my text" }).click();
    await expect.poll(saved).toBe("mine");
  });
});

test("the tracker is still there after a browser restart", async ({
  files,
  onboarding,
  context,
  extensionId,
  profile,
}) => {
  await openTracker(files, onboarding, trackerBook());
  await expect(onboarding.button("Add job")).toBeVisible();
  await context.close();

  const again = await launch(profile);
  try {
    await workerOf(again);
    const page = await again.newPage();
    const board = new BoardPage(page, extensionId);
    await board.open();
    await board.addJobButton.click();
    await page.getByLabel("Company").fill("Umbrella");
    await page.getByRole("button", { name: "Add to tracker" }).click();
    await expect(board.card("Umbrella")).toBeVisible();
    await expect(page.getByText(/^Can't use|^Allow access/)).toHaveCount(0);
  } finally {
    await again.close();
  }
});

test("settings synced after a start without them: set-up names the file", async ({
  appTabs,
  onboarding,
  worker,
}) => {
  await test.step("the install tab finds no tracker, and that is stored", async () => {
    await expect
      .poll(async () => {
        const stored = await worker.storageGet("local", "sh:snapshot");
        return (stored as { error?: { code: string } } | undefined)?.error
          ?.code;
      })
      .toBe("NotConfigured");
    await appTabs.closeAll();
  });

  await worker.set("sync", "sh:backend", {
    type: "excel",
    sheetId: "of-another-computer",
    sheetName: NAME,
  });
  await onboarding.open();
  await expect(
    onboarding.tab.getByText(`Your tracker is the Excel file “${NAME}”.`),
  ).toBeVisible();
  await expect(onboarding.button("Open an existing tracker")).toBeVisible();
});
