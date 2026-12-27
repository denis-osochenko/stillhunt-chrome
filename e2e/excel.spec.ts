import { FakeFile, fakeHandles } from "../test/fakes/excel/file";
import { workbookBytes } from "../test/fakes/excel/workbook";
import { ExcelBackend } from "../src/backends/excel/backend";
import { TrackerFile } from "../src/backends/excel/file";
import { newWorkbook } from "../src/backends/excel/new-workbook";
import { Workbook } from "../src/backends/excel/workbook";
import { expect, launch, test as base } from "./fixtures";
import { BoardPage } from "./pages/board.page";
import { ExcelFiles } from "./pages/excel-files";
import { OnboardingPage } from "./pages/onboarding.page";

const FILE = "Jobs.xlsx";

const test = base.extend<{ files: ExcelFiles; nothingSent: string[] }>({
  files: async ({ context, serviceWorker }, use) => {
    await use(await ExcelFiles.install(context, serviceWorker));
  },
  /** With an Excel tracker no request leaves the browser (Excel storage PRD §14.1 M14). */
  nothingSent: [
    async ({ context }, use) => {
      const urls: string[] = [];
      context.on("request", (r) => {
        if (/^https?:/.test(r.url())) urls.push(r.url());
      });
      await use(urls);
      expect(urls).toEqual([]);
    },
    { auto: true },
  ],
});

/** The job rows of the file: company, status, and the other cells by header. */
async function jobs(
  files: ExcelFiles,
  name = FILE,
): Promise<Record<string, unknown>[]> {
  const { doc } = await Workbook.open(await files.read(name));
  const [header = [], ...rows] = doc.tables.main;
  return rows.map((r) =>
    Object.fromEntries(
      header.flatMap((h, i) =>
        (r[i] ?? "") === "" ? [] : [[String(h), r[i]]],
      ),
    ),
  );
}
const list = async (files: ExcelFiles): Promise<string[]> =>
  (await jobs(files)).map((j) => `${j.Company}: ${j.Status}`);

/** What another program would save: the file with a change made to it. */
async function edited(
  bytes: Uint8Array,
  change: (b: ExcelBackend) => Promise<unknown>,
): Promise<Uint8Array> {
  const file = new FakeFile(bytes);
  await change(
    new ExcelBackend(new TrackerFile(fakeHandles({ a: file }), "a")),
  );
  return file.bytes;
}
const job = (company: string, status = "Saved") => ({
  company,
  title: "Dev",
  status,
  addedOn: "2026-01-02",
  updatedOn: "2026-01-02",
});
/** Opens the board in front: a tab behind another one is slowed down by the browser. */
async function show(board: BoardPage): Promise<void> {
  await board.open();
  await board.toFront();
}
/** A tracker with Acme (Saved) and Globex (Applied). */
const twoJobs = async (): Promise<Uint8Array> =>
  edited(await newWorkbook("single"), async (b) => {
    await b.insertRow(job("Globex", "Applied"));
    await b.insertRow(job("Acme"));
  });

test("a new tracker: from the storage choice to the first saved jobs", async ({
  board,
  files,
  onboarding,
  popup,
}) => {
  await test.step("closing the dialog changes nothing and returns to the form", async () => {
    await files.pick(null);
    await onboarding.open();
    await onboarding.excelCard.click();
    await onboarding.button(/^Create a new tracker/).click();
    await onboarding.button("Choose where to save").click();
    await expect(onboarding.button("Choose where to save")).toBeEnabled();
    expect(await files.names()).toEqual([]);
  });

  await test.step("the file is created without any sign-in", async () => {
    await files.pick(FILE);
    await onboarding.createExcel("Status history (several labels)");
    await expect(onboarding.text("All set")).toBeVisible();
    await expect(onboarding.text(FILE)).toBeVisible();
    const { doc } = await Workbook.open(await files.read(FILE));
    expect(doc.tables.settings).toContainEqual(["Status mode", "History"]);
  });

  await test.step("a job added in the popup is in the file when the popup says so", async () => {
    await popup.open();
    await popup.toFront();
    await popup.company.fill("Acme");
    await popup.title.fill("Engineer");
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    expect(await list(files)).toEqual(["Acme: Saved"]);
  });

  await test.step("moving it on the board adds to its history", async () => {
    await show(board);
    await board.move("Acme", "Applied");
    await expect(board.cardIn("Applied", "Acme")).toBeVisible();
    await expect.poll(() => list(files)).toEqual(["Acme: Saved, Applied"]);
  });
});

test("the board: add, edit, several quick moves and Undo", async ({
  board,
  files,
  onboarding,
}) => {
  await files.write(FILE, await twoJobs());
  await files.pick(FILE);
  await onboarding.pickExcel();
  await expect(onboarding.button("Continue")).toBeVisible();
  await show(board);

  await board.addJobButton.click();
  await board.addDialog.getByLabel("Company").fill("Initech");
  await board.addDialog.getByLabel("Title").fill("Analyst");
  await board.addDialog.getByRole("button", { name: "Add to tracker" }).click();
  await expect(board.card("Initech")).toBeVisible();
  expect(await list(files)).toEqual([
    "Initech: Saved",
    "Acme: Saved",
    "Globex: Applied",
  ]);

  await board.move("Acme", "Applied");
  await board.move("Globex", "Rejected");
  await board.move("Initech", "Applied");
  await expect
    .poll(async () => (await list(files)).sort())
    .toEqual(["Acme: Applied", "Globex: Rejected", "Initech: Applied"]);

  await board.button("Undo").last().click();
  await expect
    .poll(async () => (await list(files)).sort())
    .toEqual(["Acme: Applied", "Globex: Rejected", "Initech: Saved"]);

  await board.cardBody("Acme").click();
  await board.panel.getByLabel("Notes").fill("call back");
  await board.panel.getByLabel("Company").click();
  await expect
    .poll(async () => (await jobs(files)).find((j) => j.Company === "Acme"))
    .toMatchObject({ Notes: "call back", Title: "Dev" });
});

test("an existing file: preview first, refusals leave it as it was", async ({
  files,
  onboarding,
}) => {
  await test.step("a file without the columns is previewed, then changed", async () => {
    const plain = await workbookBytes({
      sheets: [{ title: "Jobs", rows: [["Firm"], ["Acme"]] }],
    });
    await files.write(FILE, plain);
    await files.pick(FILE);
    await onboarding.pickExcel();
    await expect(onboarding.button("Use this file")).toBeVisible();
    expect(await files.read(FILE)).toEqual(plain);
    await onboarding.button("Use this file").click();
    await expect(onboarding.button("Continue")).toBeVisible();
    const { doc } = await Workbook.open(await files.read(FILE));
    expect(doc.tables.main[0]).toEqual([
      "Firm",
      "Company",
      "Title",
      "Link",
      "Status",
      "Added on",
      "Updated on",
      "Salary",
      "Notes",
    ]);
  });

  const locked = [
    ...[0xd0, 0xcf, 0x11, 0xe0],
    ...[..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]),
  ];
  const summed = await workbookBytes({
    sheets: [
      { title: "Tracker", rows: [["Company", "Title"], ["a"], ["b"], ["c"]] },
      { title: "Sum", rows: [[{ v: 1, f: "COUNTA(Tracker!A2:A3)" }]] },
    ],
  });
  for (const [bytes, message] of [
    [Uint8Array.from(locked), "“Bad.xlsx” has a password, so"],
    [new TextEncoder().encode("a,b"), "“Bad.xlsx” isn't an Excel file"],
    [
      summed,
      "“Bad.xlsx” contains a formula that uses only some of the job rows",
    ],
  ] as const)
    await test.step(message, async () => {
      await files.write("Bad.xlsx", bytes);
      await files.pick("Bad.xlsx");
      await onboarding.pickExcel();
      await expect(onboarding.text(message)).toBeVisible();
      expect(await files.read("Bad.xlsx")).toEqual(bytes);
    });
});

/** Connects the file with two jobs and opens the board. */
const ready = test.extend({
  files: async ({ files, onboarding }, use) => {
    await files.write(FILE, await twoJobs());
    await files.pick(FILE);
    await onboarding.pickExcel();
    await expect(onboarding.button("Continue")).toBeVisible();
    await use(files);
  },
});

ready(
  "a change by another program shows on the board and survives the next save",
  async ({ board, files }) => {
    await show(board);
    await expect(board.card("Acme")).toBeVisible();
    await files.write(
      FILE,
      await edited(await files.read(FILE), (b) => b.insertRow(job("Umbrella"))),
    );
    await expect(board.card("Umbrella")).toBeVisible({ timeout: 4000 });
    await board.move("Acme", "Applied");
    await expect
      .poll(() => list(files))
      .toEqual(["Umbrella: Saved", "Acme: Applied", "Globex: Applied"]);
  },
);

ready(
  "withdrawn access: a copy to read, and one click to go on",
  async ({ board, files, popup }) => {
    await show(board);
    await expect(board.card("Acme")).toBeVisible();
    await files.access("prompt", "denied");

    await test.step("the popup keeps what was typed when access is refused", async () => {
      await popup.open();
      await popup.toFront();
      await popup.company.fill("Initech");
      await popup.title.fill("Analyst");
      await popup.addButton.click();
      await expect(popup.addButton).toBeEnabled();
      await expect(popup.company).toHaveValue("Initech");
      expect(await list(files)).toHaveLength(2);
    });

    await test.step("and adds the job when it is given", async () => {
      await files.access("prompt");
      await popup.addButton.click();
      await expect(popup.addAnotherButton).toBeVisible();
      expect(await list(files)).toHaveLength(3);
    });

    await test.step("the board shows the last copy until Allow", async () => {
      await files.access("prompt");
      await board.tab.reload();
      await board.toFront();
      await expect(
        board.text(`Allow access to “${FILE}” to see the latest copy`),
      ).toBeVisible();
      await expect(board.card("Acme")).toBeVisible();
      await expect(board.addJobButton).toBeHidden();
      await board.settingsButton.click();
      const close = board.button("Close settings");
      await expect(close).toBeVisible();
      const right = await board.button("Allow").evaluate((b) => {
        return b.getBoundingClientRect().right;
      });
      expect(right).toBeLessThan((await close.boundingBox())?.x ?? 0);
      await board.settings.backToBoard.click();
      await board.button("Allow").click();
      await expect(board.addJobButton).toBeVisible();
      await board.move("Acme", "Applied");
      await expect.poll(() => list(files)).toContain("Acme: Applied");
    });
  },
);

ready(
  "a file problem: a failed save is reported, the board is read-only until a read works",
  async ({ board, files }) => {
    await show(board);
    const before = await files.read(FILE);
    await files.failSaves("NoModificationAllowedError");
    await board.move("Acme", "Applied");
    const notice = board.text(
      new RegExp(`Can't use “${FILE}”: another program is using it\\. Showing`),
    );
    await expect(notice).toBeVisible();
    await expect(board.cardIn("Saved", "Acme")).toBeVisible();
    await expect(board.addJobButton).toBeHidden();
    await expect(board.button("Set up again")).toBeVisible();
    expect(await files.read(FILE)).toEqual(before);

    await files.failSaves(null);
    await board.refreshButton.click();
    await expect(notice).toBeHidden();
    await board.move("Acme", "Applied");
    await expect.poll(() => list(files)).toContain("Acme: Applied");

    await files.remove(FILE);
    await expect(
      board.text(/it was moved, renamed or deleted\. Showing the copy/),
    ).toBeVisible({ timeout: 4000 });
    await expect(board.card("Acme")).toBeVisible();
    await board.button("Set up again").click();
    await expect(board.text("Where should your tracker live?")).toBeVisible();
  },
);

base("the tracker is still there after a restart", async ({}, info) => {
  const profile = info.outputPath("profile");
  const start = async () => {
    const context = await launch(profile);
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    const files = await ExcelFiles.install(context, worker);
    const id = new URL(worker.url()).host;
    return { context, files, id };
  };
  const first = await start();
  await first.files.write(FILE, await twoJobs());
  await first.files.pick(FILE);
  const setUp = new OnboardingPage(await first.context.newPage(), first.id);
  await setUp.pickExcel();
  await expect(setUp.button("Continue")).toBeVisible();
  // Chrome withdraws access when it is closed.
  await first.files.access("prompt");
  await first.context.close();

  const { context, files, id } = await start();
  const board = new BoardPage(await context.newPage(), id);
  await show(board);
  await expect(board.card("Acme")).toBeVisible();
  await board.button("Allow").click();
  await board.move("Acme", "Offer");
  await expect.poll(() => list(files)).toContain("Acme: Offer");
  await context.close();
});
