/** The Excel tracker, end to end: the built extension, checked on screen and in the file (excel PRD §14). */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserContext, Worker } from "@playwright/test";
import { expect, launchExtension, test as base } from "./fixtures";
import { BoardPage } from "./pages/board.page";
import { ExcelDisk, excelLayer, type ExcelLayer } from "./pages/excel-file";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import { OnboardingPage } from "./pages/onboarding.page";
import { OptionsPage } from "./pages/options.page";
import { PopupPage } from "./pages/popup.page";

const GOOGLE =
  /(^|\.)(google\.com|googleapis\.com|gstatic\.com|googleusercontent\.com)$/;
const PROBE = "https://recorder.invalid/";

/** The default name of a new tracker, "Job tracker 2026-12.xlsx" for December 2026. */
const month = new Date();
const NEW_FILE = `Job tracker ${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}.xlsx`;

/** Every http(s) address the browser asks for from now on, from pages and the worker. */
function recordRequests(context: BrowserContext): string[] {
  const urls: string[] = [];
  context.on("request", (r) => {
    if (r.url().startsWith("http")) urls.push(r.url());
  });
  return urls;
}

const googleRequests = (urls: string[]) =>
  urls.filter((u) => GOOGLE.test(new URL(u).hostname));

/** Fails unless the recorder sees what the worker asks for, so that an empty list means something. */
async function proveRecorder(worker: Worker, urls: string[]): Promise<void> {
  await worker.evaluate((url) => fetch(url).catch(() => undefined), PROBE);
  await expect.poll(() => urls).toContain(PROBE);
}

interface ExcelFixtures {
  disk: ExcelDisk;
  layer: ExcelLayer;
  requests: string[];
}

const test = base.extend<ExcelFixtures>({
  disk: async ({ context, serviceWorker, appTabs }, use) => {
    // The install tab would watch the file with the real functions.
    await appTabs.closeAll();
    await use(await ExcelDisk.install(context, serviceWorker));
  },
  layer: async ({}, use) => use(await excelLayer()),
  requests: async ({ context, serviceWorker }, use) => {
    const urls = recordRequests(context);
    await proveRecorder(serviceWorker, urls);
    await use(urls);
  },
});

// Long walks through the product, and the machine runs them side by side.
test.describe.configure({ timeout: 90_000 });

/** The job rows of a tracker file as one object per row, keyed by the header. */
async function jobs(disk: ExcelDisk, name = NEW_FILE) {
  const { tracker } = await excelLayer();
  const bytes = await disk.read(name);
  if (bytes === null) return [];
  const [header = [], ...rows] = (await tracker.readTables(bytes)).main;
  return rows.map((row) =>
    Object.fromEntries(header.map((h, i) => [String(h), row[i] ?? ""])),
  );
}

/** "Company: Status" of every row, in the file's order. */
const statuses = async (disk: ExcelDisk, name = NEW_FILE) =>
  (await jobs(disk, name)).map((j) => `${j["Company"]}: ${j["Status"]}`);

/** Today as the serial number a date cell holds. */
const today = () => {
  const d = new Date();
  return (
    Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000 + 25_569
  );
};

/** A tracker with the given `[company, title, status]` rows, as a new one of ours looks. */
function trackerFile(
  layer: ExcelLayer,
  rows: [string, string, string][],
): Promise<Uint8Array> {
  const wb = layer.created.newTrackerWorkbook("history");
  const main = wb.sheets[0];
  if (!main) throw new Error("no tracker tab");
  rows.forEach(([company, title, status], i) => {
    main.set(i + 2, 0, company);
    main.set(i + 2, 1, title);
    main.set(i + 2, 3, status);
  });
  return wb.save();
}

/** One part of a workbook as text. */
function partXml(
  layer: ExcelLayer,
  wb: Awaited<ReturnType<ExcelLayer["workbook"]["Workbook"]["open"]>>,
  end: string,
): string {
  const name = wb.parts.names().find((n) => n.endsWith(end));
  return layer.xml.serializeXml(wb.parts.xml(name ?? ""));
}

/** Connects a file that is already on the disk, through set-up. */
async function connect(
  onboarding: OnboardingPage,
  disk: ExcelDisk,
  name: string,
): Promise<void> {
  await disk.control({ open: name });
  await onboarding.open();
  await onboarding.excelCard.click();
  await onboarding.openExistingCard.click();
  await onboarding.finish();
  await disk.control({});
}

test("set-up creates a tracker in both status modes", async ({
  disk,
  onboarding,
  board,
  options,
  requests,
  layer,
}) => {
  await test.step("the storage choice comes first, without a sign-in", async () => {
    await onboarding.open();
    await expect(
      onboarding.stepHeading("Where should your tracker live?"),
    ).toBeVisible();
    await expect(onboarding.signInButton).toBeHidden();
    await onboarding.excelCard.click();
  });

  await test.step("a closed dialog changes nothing", async () => {
    await disk.control({ save: null });
    await onboarding.openExistingCard.click();
    await expect(onboarding.openExistingCard).toBeEnabled();
    await onboarding.createNewCard.click();
    await onboarding.button("Choose where to save").click();
    await expect(onboarding.button("Choose where to save")).toBeEnabled();
    await expect(onboarding.stepHeading("New tracker")).toBeVisible();
    expect(await disk.read(NEW_FILE)).toBeNull();
  });

  await test.step("status history: the four tabs, the seed and the layout", async () => {
    await disk.control({});
    await expect(onboarding.fileName).toHaveValue(NEW_FILE.slice(0, -5));
    await onboarding.button("Choose where to save").click();
    await onboarding.finish();
    await expect(board.addJobButton).toBeHidden(); // another tab, not opened
    const bytes = await disk.read(NEW_FILE);
    if (bytes === null) throw new Error("no file");
    const tables = await layer.tracker.readTables(bytes);
    expect(tables.main).toEqual([
      [
        "Company",
        "Title",
        "Link",
        "Status",
        "Added on",
        "Updated on",
        "Salary",
        "Notes",
      ],
    ]);
    expect(tables.statuses?.[1]).toEqual(["Saved", "Saved"]);
    expect(tables.categories?.[1]?.[1]).toMatch(/^#[0-9A-F]{6}$/);
    expect(tables.settings).toContainEqual(["Status mode", "History"]);
    expect((await layer.tracker.readRules(bytes)).ours).toBeGreaterThan(0);
    const wb = await layer.workbook.Workbook.open(bytes);
    expect(wb.sheets.map((s) => s.title)).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
    const xml = partXml(layer, wb, "worksheets/sheet1.xml");
    expect(xml).toContain("<autoFilter");
    expect(xml).toMatch(/<c r="A1"[^>]* s="[1-9]/); // the header's style
    // The Category dropdown of the Statuses tab.
    expect(partXml(layer, wb, "worksheets/sheet2.xml")).toContain(
      "<dataValidation",
    );
  });

  await test.step("after Disconnect, one status per job", async () => {
    await options.open();
    await expect(options.text("· Excel file")).toBeVisible();
    await options.button("Disconnect").click();
    await expect(options.text("Where should your tracker live?")).toBeVisible();
    await onboarding.open();
    await onboarding.excelCard.click();
    await onboarding.createNewCard.click();
    await onboarding.statusMode(/One status per job/).check();
    await onboarding.fileName.fill("Single");
    await onboarding.button("Choose where to save").click();
    await onboarding.finish();
    const bytes = await disk.read("Single.xlsx");
    if (bytes === null) throw new Error("no file");
    const tables = await layer.tracker.readTables(bytes);
    expect(tables.settings).not.toContainEqual(["Status mode", "History"]);
    const wb = await layer.workbook.Workbook.open(bytes);
    expect(wb.sheets).toHaveLength(4);
    // The Status dropdown of this mode.
    expect(partXml(layer, wb, "worksheets/sheet1.xml")).toContain(
      "<dataValidation",
    );
  });

  expect(googleRequests(requests)).toEqual([]);
});

test("an existing file is previewed or refused, and nothing is written before it is used", async ({
  disk,
  onboarding,
  layer,
  requests,
}) => {
  const password = new Uint8Array(1024);
  password.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  // What an encrypted workbook holds, named in UTF-16.
  password.set(Buffer.from("EncryptedPackage", "utf16le"), 512);
  const merged = layer.created.newTrackerWorkbook("history");
  const sheet = merged.sheets[0];
  if (!sheet) throw new Error("no tracker tab");
  for (const row of [2, 3]) {
    sheet.set(row, 0, `Company ${row}`);
    sheet.set(row, 1, "Title");
  }
  const section = sheet.section("mergeCells");
  section.children.push(layer.xml.make(section, "mergeCell", { ref: "A2:A3" }));
  const shopping = layer.workbook.Workbook.blank();
  const list = shopping.addSheet("Shopping");
  list.set(1, 0, "Item");
  list.set(2, 0, "Milk");

  const refused: [string, Uint8Array, string][] = [
    [
      "locked.xlsx",
      password,
      "“locked.xlsx” has a password, so Stillhunt can't read it. Remove the password in Excel, or pick another file.",
    ],
    [
      "text.xlsx",
      new TextEncoder().encode("Company,Title\n"),
      "“text.xlsx” isn't an Excel file Stillhunt can read. In Excel, save it as .xlsx and try again.",
    ],
    [
      "merged.xlsx",
      await merged.save(),
      "“merged.xlsx” contains merged cells across job rows, which Stillhunt can't keep safely. Pick another file, or create a new tracker.",
    ],
  ];

  await onboarding.open();
  await onboarding.excelCard.click();
  for (const [name, bytes, message] of refused) {
    await test.step(`${name} is refused and stays as it was`, async () => {
      await disk.write(name, bytes);
      await disk.control({ open: name });
      await onboarding.openExistingCard.click();
      await expect(onboarding.alert).toHaveText(message);
      expect(await disk.read(name)).toEqual(new Uint8Array(bytes));
      await onboarding.button("Back").click();
    });
  }

  await test.step("a file without Company and Title is previewed", async () => {
    const bytes = await shopping.save();
    await disk.write("shopping.xlsx", bytes);
    await disk.control({ open: "shopping.xlsx" });
    await onboarding.openExistingCard.click();
    await expect(onboarding.button("Use this file")).toBeVisible();
    expect(await disk.read("shopping.xlsx")).toEqual(new Uint8Array(bytes));
    await onboarding.button("Use this file").click();
    await onboarding.finish();
    const [header] = (
      await layer.tracker.readTables(
        (await disk.read("shopping.xlsx")) ?? new Uint8Array(),
      )
    ).main;
    expect(header).toEqual(
      expect.arrayContaining(["Item", "Company", "Title"]),
    );
  });

  expect(googleRequests(requests)).toEqual([]);
});

test("a tracker opens with its own labels and colours", async ({
  disk,
  onboarding,
  board,
  layer,
}) => {
  await disk.write(
    "mine.xlsx",
    await layer.tracker.seedFile({
      tables: {
        main: [
          ["Company", "Title", "Status"],
          ["Acme", "Engineer", "Dreaming"],
        ],
        statuses: [
          ["Label", "Category"],
          ["Dreaming", "Wishes"],
          ["Done", "Over"],
        ],
        categories: [
          ["Category", "Color", "Meaning"],
          ["Wishes", "#FF00AA", ""],
          ["Over", "#00AAFF", ""],
        ],
        settings: [
          ["Key", "Value"],
          ["Board columns", "Over, Wishes"],
        ],
      },
    }),
  );
  await connect(onboarding, disk, "mine.xlsx");
  await board.open();
  // The last column of the file's order is collapsed; its count is the card.
  await expect(board.column("Over")).toBeVisible();
  await expect(board.collapsed("Wishes, 1")).toBeVisible();
  const tables = await layer.tracker.readTables(
    (await disk.read("mine.xlsx")) ?? new Uint8Array(),
  );
  expect(tables.categories).toEqual([
    ["Category", "Color", "Meaning"],
    ["Wishes", "#FF00AA"],
    ["Over", "#00AAFF"],
  ]);
  expect(tables.settings).toContainEqual(["Board columns", "Over, Wishes"]);
});

test("what is not the tracker's own follows its job when rows move", async ({
  disk,
  onboarding,
  board,
  layer,
}) => {
  const original = new Uint8Array(
    readFileSync(path.resolve("test/fixtures/excel/rich.xlsx")),
  );
  await disk.write("rich.xlsx", original);
  await connect(onboarding, disk, "rich.xlsx");
  await board.open();
  await board.moveTo("Acme", "Offer");
  await expect
    .poll(async () => (await statuses(disk, "rich.xlsx")).join())
    .toMatch(/Acme: (Applied, )?Offer/);

  const rows = await jobs(disk, "rich.xlsx");
  const rowOf = (company: string) =>
    rows.findIndex((r) => r["Company"] === company) + 2;
  expect(rows.map((r) => r["Mine"])).toEqual(
    rows.map((r) => `${r["Company"]} / ${r["Title"]}`),
  );
  const wb = await layer.workbook.Workbook.open(
    (await disk.read("rich.xlsx")) ?? new Uint8Array(),
  );
  const part = (end: string) => partXml(layer, wb, end);
  const comments = part("comments1.xml");
  expect(comments).toMatch(
    new RegExp(`<comment ref="A${rowOf("Bolt")}"[^]*Call Bolt back`),
  );
  expect(comments).toMatch(
    new RegExp(`<comment ref="B${rowOf("Dune")}"[^]*Dune is slow`),
  );
  expect(part("worksheets/sheet1.xml")).toContain(
    `<hyperlink ref="A${rowOf("Core")}"`,
  );
  expect(part("worksheets/sheet1.xml")).toContain("$C2=&quot;Offer&quot;");
  const notes = part("worksheets/sheet2.xml");
  expect(notes).toContain(`<f>Tracker!A${rowOf("Acme")}</f>`);
  expect(notes).toContain(`<f>Tracker!B${rowOf("Dune")}</f>`);
  expect(notes).toContain("<f>COUNTA(Tracker!A2:A6)</f>");
  const names = part("xl/workbook.xml");
  expect(names).toContain(`Tracker!$B$${rowOf("Bolt")}<`);
  expect(names).toContain("Tracker!$A$2:$A$6<");
});

test("jobs are added, moved, edited and undone in the file", async ({
  disk,
  onboarding,
  board,
  popup,
  requests,
  layer,
}) => {
  await disk.write(NEW_FILE, await trackerFile(layer, []));
  await connect(onboarding, disk, NEW_FILE);

  await test.step("from the popup", async () => {
    await popup.open();
    await popup.company.fill("Acme");
    await popup.title.fill("Engineer");
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    expect(await jobs(disk)).toMatchObject([
      {
        Company: "Acme",
        Title: "Engineer",
        Status: "Saved",
        "Added on": today(),
        "Updated on": today(),
      },
    ]);
  });

  await board.open();
  await test.step("from the board", async () => {
    await board.addJob("Globex", "Analyst");
    await expect.poll(() => statuses(disk)).toContain("Globex: Saved");
  });

  await test.step("a move writes the history, and Undo takes it back", async () => {
    await board.moveTo("Acme", "Applied");
    await expect.poll(() => statuses(disk)).toContain("Acme: Saved, Applied");
    await board.undoButton.click();
    await expect.poll(() => statuses(disk)).toContain("Acme: Saved");
  });

  await test.step("an edit", async () => {
    await board.editField("Globex", "Salary", "90k");
    expect(await jobs(disk)).toContainEqual(
      expect.objectContaining({ Company: "Globex", Salary: "90k" }),
    );
  });

  await test.step("ten quick moves are all saved, in order", async () => {
    const labels = [
      "Applied",
      "Contacted by Recruiter",
      "Recruiter screen",
      "HR screening",
      "Tech interview",
      "Take-home",
      "Final interview",
      "References",
      "Offer",
      "Accepted",
    ];
    // Slower than the clicks, so that moves wait for the ones before them.
    await disk.control({ slow: 400 });
    for (const label of labels) await board.moveTo("Acme", label);
    await expect
      .poll(() => statuses(disk), { timeout: 15_000 })
      .toContain(`Acme: Saved, ${labels.join(", ")}`);
    await expect(board.cardIn("Offer", "Acme")).toBeVisible();
  });

  expect(googleRequests(requests)).toEqual([]);
});

test("a change from outside, lost access and an unusable file", async ({
  disk,
  onboarding,
  board,
  popup,
  requests,
  layer,
}) => {
  const rows: [string, string, string][] = [["Acme", "Engineer", "Saved"]];
  await disk.write(NEW_FILE, await trackerFile(layer, rows));
  await connect(onboarding, disk, NEW_FILE);
  await board.open();
  await expect(board.cardIn("Saved", "Acme")).toBeVisible();

  await test.step("another program's change shows, sorted and completed", async () => {
    const wb = layer.workbook.Workbook.blank();
    const main = wb.addSheet("Tracker");
    [
      ["Company", "Title", "Status"],
      ["Initech", "Writer", "Saved"],
      ["Acme", "Engineer", "Offer"],
    ].forEach((row, r) => row.forEach((v, c) => main.set(r + 1, c, v)));
    await disk.write(NEW_FILE, await wb.save());
    await expect(board.cardIn("Offer", "Acme")).toBeVisible();
    await expect
      .poll(() => statuses(disk))
      .toEqual(["Acme: Offer", "Initech: Saved"]);
    const bytes = (await disk.read(NEW_FILE)) ?? new Uint8Array();
    const tables = await layer.tracker.readTables(bytes);
    expect(tables.statuses).toBeDefined();
    expect(tables.categories).toBeDefined();
    expect(tables.settings).toBeDefined();
    expect((await layer.tracker.readRules(bytes)).ours).toBeGreaterThan(0);
  });

  await test.step("a file with nothing out of place is not written", async () => {
    const before = await disk.stamp(NEW_FILE);
    await popup.open();
    await expect(popup.company).toBeVisible();
    await board.tab.bringToFront(); // the board reads when it is seen again
    await board.refreshButton.click();
    await board.addJobButton.click(); // still editable once the read is done
    await board.button("Close").click();
    expect(await disk.stamp(NEW_FILE)).toBe(before);
  });

  await test.step("a change not seen yet is kept, and a move over it is refused", async () => {
    // The other extension pages watch the file too.
    for (const other of [onboarding, popup])
      await other.tab.goto("about:blank");
    await board.blindFileWatch();
    await disk.write(
      NEW_FILE,
      await trackerFile(layer, [
        ["Acme", "Engineer", "Rejected"],
        ["Initech", "Writer", "Saved"],
        ["Umbrella", "Chemist", "Saved"],
      ]),
    );
    await board.moveTo("Acme", "Accepted");
    await expect(
      board.message("Acme changed in the file. Showing its current status."),
    ).toBeVisible();
    expect(await statuses(disk)).toContain("Acme: Rejected");
    expect(await statuses(disk)).toContain("Umbrella: Saved");
    await board.open();
    await board.tab.reload();
  });

  await test.step("without access the board is read-only until Allow", async () => {
    await disk.control({ access: "prompt" });
    const notice = `Allow access to “${NEW_FILE}” to see the latest copy and make changes.`;
    await expect(board.tab.getByText(notice)).toBeVisible();
    await expect(board.card("Umbrella")).toBeVisible();
    await expect(board.addJobButton).toBeHidden();
    await board.button("Allow").click();
    await expect(board.addJobButton).toBeVisible();
    await expect(board.tab.getByText(notice)).toBeHidden();
  });

  await test.step("the popup asks with Add to tracker and keeps what was typed", async () => {
    await board.tab.goto("about:blank"); // only the popup is open
    await disk.control({ access: "prompt", answer: "denied" });
    await popup.open();
    await popup.company.fill("Hooli");
    await popup.title.fill("Designer");
    await popup.addButton.click();
    await expect(popup.messages.filter({ hasText: /access/i })).toBeVisible();
    await expect(popup.company).toHaveValue("Hooli");
    await expect(popup.title).toHaveValue("Designer");
    expect(await statuses(disk)).not.toContain("Hooli: Saved");

    await disk.control({ access: "prompt" });
    await popup.addButton.click();
    await expect(popup.addAnotherButton).toBeVisible();
    expect(await statuses(disk)).toContain("Hooli: Saved");
  });

  await board.open();
  await test.step("a save that fails leaves the file as it was and is reported", async () => {
    await expect(board.addJobButton).toBeVisible();
    const before = await disk.read(NEW_FILE);
    await disk.control({ busy: true });
    await board.moveTo("Hooli", "Applied");
    await expect(
      board.message("Can't use the file: another program is using it."),
    ).toBeVisible();
    await expect(board.cardIn("Saved", "Hooli")).toBeVisible();
    expect(await disk.read(NEW_FILE)).toEqual(before);

    // The file can still be read, so the board is editable again at once.
    await disk.control({});
    await expect(board.addJobButton).toBeVisible();
    await board.moveTo("Hooli", "Applied");
    await expect.poll(() => statuses(disk)).toContain("Hooli: Saved, Applied");
  });

  await test.step("a deleted file is a problem until it is back", async () => {
    const bytes = (await disk.read(NEW_FILE)) ?? new Uint8Array();
    await disk.remove(NEW_FILE);
    await expect(board.alert).toContainText(
      `Can't use “${NEW_FILE}”: it was moved, renamed or deleted. Showing the copy from`,
    );
    await expect(board.tab.getByText("Set up again")).toBeVisible();
    await expect(board.card("Hooli")).toBeVisible();
    await expect(board.addJobButton).toBeHidden();
    await popup.open();
    await expect(popup.button("Set up again")).toBeVisible();
    await expect(popup.company).toBeHidden();

    await board.tab.bringToFront();
    await disk.write(NEW_FILE, bytes);
    await expect(board.addJobButton).toBeVisible();
    await expect(board.alert).toBeHidden();
  });

  expect(googleRequests(requests)).toEqual([]);
});

test("switching from Google Sheets to Excel signs out, and back asks for the sign-in", async ({
  disk,
  worker,
  context,
  extensionId,
  requests,
}) => {
  // The seed waits for a first load; the install tab may have been closed before its own.
  const first = new OptionsPage(await context.newPage(), extensionId);
  await first.open();
  await worker.seedTracker({
    backend: "google-sheets",
    source: { name: E2E_SHEET_NAME, id: E2E_SHEET_ID },
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: Date.now(),
    stale: false,
    pendingWrites: 0,
  });
  await first.tab.close();
  const settings = new OptionsPage(await context.newPage(), extensionId);
  const setup = await settings.signedIn();
  await settings.open();
  await settings.switchButton.click();
  await expect(setup.excelCard).toBeVisible();
  expect(googleRequests(requests)).toEqual([]);
  await setup.excelCard.click();
  await setup.createNewCard.click();
  await setup.button("Choose where to save").click();
  await setup.finish();
  // The one request to Google: the token is given back.
  await expect.poll(() => googleRequests(requests)).toHaveLength(1);
  expect(await disk.read(NEW_FILE)).not.toBeNull();

  const later = new OptionsPage(await context.newPage(), extensionId);
  await later.open();
  await expect(later.text("· Excel file")).toBeVisible();
  await later.switchButton.click();
  const back = new OnboardingPage(later.tab, extensionId);
  await back.googleCard.click();
  await expect(back.signInButton).toBeVisible();
});

test("the tracker is still there after a browser restart", async () => {
  const profile = mkdtempSync(path.join(tmpdir(), "stillhunt-e2e-restart-"));
  const layer = await excelLayer();
  /** One run of the browser on the profile. */
  const run = async (
    use: (b: {
      disk: ExcelDisk;
      onboarding: OnboardingPage;
      board: BoardPage;
      popup: PopupPage;
      requests: string[];
    }) => Promise<void>,
  ) => {
    const context = await launchExtension(profile);
    try {
      const worker =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker"));
      const id = new URL(worker.url()).host;
      const requests = recordRequests(context);
      await proveRecorder(worker, requests);
      for (const p of context.pages())
        if (p.url().includes("options.html")) await p.close();
      const disk = await ExcelDisk.install(context, worker);
      await use({
        disk,
        onboarding: new OnboardingPage(await context.newPage(), id),
        board: new BoardPage(await context.newPage(), id),
        popup: new PopupPage(await context.newPage(), id),
        requests,
      });
      expect(googleRequests(requests)).toEqual([]);
    } finally {
      await context.close();
    }
  };

  try {
    await run(async ({ disk, onboarding }) => {
      await disk.write(
        NEW_FILE,
        await trackerFile(layer, [["Acme", "Engineer", "Saved"]]),
      );
      await connect(onboarding, disk, NEW_FILE);
    });
    await run(async ({ disk, board, popup }) => {
      // Chrome drops access when the browser closes.
      await disk.control({ access: "prompt" });
      await board.open();
      await expect(board.card("Acme")).toBeVisible();
      await expect(board.button("Allow")).toBeVisible();
      await expect(board.addJobButton).toBeHidden();
      await board.tab.goto("about:blank");
      // Open board asks as part of the click; the popup closes itself.
      await popup.open();
      await expect(popup.company).toBeVisible();
      const next = board.tab.context().waitForEvent("page");
      await popup.openBoardButton.click();
      const opened = await next;
      await expect(
        opened.getByRole("button", { name: "Add job" }),
      ).toBeVisible();
      expect(await statuses(disk)).toEqual(["Acme: Saved"]);
    });
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});
