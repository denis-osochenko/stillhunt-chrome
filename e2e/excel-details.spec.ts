/** My details and waiting changes of an Excel tracker (excel PRD §14.1, M12, M14, M16). */
import type { BrowserContext, Page } from "@playwright/test";
import type { BookSpec, SheetSpec } from "../test/fakes/excel/make-book";
import { trackerBook } from "../test/fakes/excel/tracker-book";
import { unzip } from "../test/helpers/check-xlsx";
import { expect, test } from "./fixtures";
import { BoardPage } from "./pages/board.page";
import type { ExcelFiles } from "./pages/excel-file";
import type { OnboardingPage } from "./pages/onboarding.page";
import type { OptionsPage } from "./pages/options.page";

const NAME = "Jobs.xlsx";
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PART = "application/vnd.openxmlformats-officedocument.spreadsheetml";
/** The fill of the test book's cell style 2. */
const YELLOW = 2;

const filled = (v: string) => ({ v, s: YELLOW });

/** A tab with an own column; the GitHub row has a fill and a note. */
const DETAILS: SheetSpec = {
  name: "My details",
  rows: [
    ["Name", "Value", "My notes"],
    ["Email", "ann@example.test", "work"],
    [filled("GitHub"), filled(""), filled("since 2015")],
    ["Phone", "+48 555", "mobile"],
  ],
  after: `<legacyDrawing r:id="rId1"/>`,
  rels: [
    { id: "rId1", kind: "vmlDrawing", target: "../drawings/vmlDrawing1.vml" },
    { id: "rId2", kind: "comments", target: "../comments1.xml" },
  ],
};
const NOTE: Partial<BookSpec> = {
  parts: [
    {
      path: "xl/drawings/vmlDrawing1.vml",
      data: `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"/><v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute;visibility:hidden"><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 0, 2, 4, 15, 5, 4</x:Anchor><x:Row>2</x:Row><x:Column>1</x:Column></x:ClientData></v:shape></xml>`,
    },
    {
      path: "xl/comments1.xml",
      type: `${PART}.comments+xml`,
      data: `<comments xmlns="${NS}"><authors><author>me</author></authors><commentList><comment ref="B3" authorId="0"><text><t>use the new one</t></text></comment></commentList></comments>`,
    },
  ],
};

/** Set-up with a file that is already there, then Settings in the same tab. */
async function connected(
  files: ExcelFiles,
  onboarding: OnboardingPage,
  bytes: Uint8Array,
): Promise<Page> {
  await files.write(NAME, bytes);
  const page = onboarding.tab;
  await page.bringToFront(); // a page behind another draws once a second
  await onboarding.open();
  await onboarding.storage("Excel file").click();
  await files.answer(page, { file: NAME });
  await onboarding.button("Open an existing tracker").click();
  await onboarding.finish();
  await expect(new BoardPage(page, "").card("Acme")).toBeVisible();
  return page;
}

async function openSettings(
  options: OptionsPage,
  value: string,
): Promise<void> {
  await options.open();
  await expect(options.myDetails.value("Email")).toHaveValue(value);
}

/** The cells of one row of My details as the file has them. */
async function row(files: ExcelFiles, at: number) {
  const parts = unzip((await files.read(NAME)).bytes);
  const xml = (path: string) => parts.get(path)?.toString("utf8") ?? "";
  const shared = [
    ...xml("xl/sharedStrings.xml").matchAll(/<si>(.*?)<\/si>/gs),
  ].map((m) => m[1] ?? "");
  const text = (s: string) =>
    [...s.matchAll(/<t(?: [^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join("");
  const cells = [
    ...(
      new RegExp(`<row r="${at}"[^>]*>(.*?)</row>`, "s").exec(
        xml("xl/worksheets/sheet5.xml"),
      )?.[1] ?? ""
    ).matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs),
  ];
  return cells.map(([, attrs = "", inner = ""]) => {
    const type = /t="(\w+)"/.exec(attrs)?.[1] ?? "";
    const v = /<v>(.*?)<\/v>/.exec(inner)?.[1];
    return {
      type,
      style: /s="(\d+)"/.exec(attrs)?.[1] ?? "0",
      text:
        type === "s"
          ? text(shared[Number(v)] ?? "")
          : type === "inlineStr"
            ? text(inner)
            : (v ?? ""),
    };
  });
}

const texts = async (files: ExcelFiles, at: number) =>
  (await row(files, at)).map((c) => c.text);

const comments = async (files: ExcelFiles) =>
  [...unzip((await files.read(NAME)).bytes)]
    .filter(([path]) => /comments\d*\.xml$/.test(path))
    .map(([, data]) => data.toString("utf8"))
    .join("");

/** Chrome ends the worker, as it does after a while without work; the next message starts a new one. */
async function restartWorker(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  let stopping = false;
  const stopped = new Promise<void>((resolve) => {
    cdp.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
      for (const { runningStatus } of versions) {
        if (runningStatus === "stopping") stopping = true;
        if (runningStatus === "stopped" && stopping) resolve();
      }
    });
  });
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  // Not the target id: a worker started again at once keeps it.
  await stopped;
  await cdp.detach();
}

test("details are kept in the file as typed, come back whole, and are copied when it cannot be used", async ({
  files,
  onboarding,
  options,
  popup,
}) => {
  await connected(
    files,
    onboarding,
    trackerBook({ tabs: [DETAILS], book: NOTE }),
  );
  await openSettings(options, "ann@example.test");
  const { myDetails, tab } = options;

  await test.step("edit and add: text cells, as typed", async () => {
    await options.fillAndLeave(myDetails.value("GitHub"), "007");
    await expect(myDetails.message("GitHub saved.")).toBeVisible();
    await myDetails.addButton.click();
    await myDetails.names.last().fill("Code");
    await myDetails.newValue.fill("=1+1");
    await myDetails.addButton.focus(); // a new detail is saved when its row is left
    await expect.poll(() => texts(files, 5)).toEqual(["Code", "=1+1"]);
    expect((await row(files, 3))[1]).toMatchObject({
      type: "inlineStr",
      style: String(YELLOW),
      text: "007",
    });
    expect((await row(files, 5)).map((c) => c.type)).toEqual([
      "inlineStr",
      "inlineStr",
    ]);
    expect(await files.problems(NAME)).toEqual([]);
  });

  await test.step("the popup copies it", async () => {
    await popup.tab.bringToFront();
    await popup.open();
    await popup.copyButton("GitHub").click();
    await expect(popup.copyOutcome("GitHub copied")).toBeVisible();
    expect(await popup.pastedText()).toBe("007");
  });

  await test.step("Remove and Undo put the whole row back", async () => {
    await tab.bringToFront();
    const before = await row(files, 3);
    await myDetails.removeButton("GitHub").click();
    await expect(myDetails.message("GitHub removed.")).toBeVisible();
    await expect
      .poll(() => texts(files, 3))
      .toEqual(["Phone", "+48 555", "mobile"]);
    expect(await comments(files)).not.toContain("use the new one");
    expect(await files.problems(NAME)).toEqual([]);
    await myDetails.undoButton.click();
    await expect(myDetails.message("GitHub put back.")).toBeVisible();
    const after = await row(files, 3);
    expect(after.map(({ text, style }) => [text, style])).toEqual(
      before.map(({ text, style }) => [text, style]),
    );
    expect(await texts(files, 4)).toEqual(["Phone", "+48 555", "mobile"]);
    expect(await comments(files)).toMatch(/ref="B3".*use the new one/s);
    expect(await files.problems(NAME)).toEqual([]);
  });

  const listAsText = async (): Promise<void> => {
    await expect(tab.getByRole("cell", { name: "007" })).toBeVisible();
    await expect(myDetails.names).toHaveCount(0);
    await expect(myDetails.removeButton("GitHub")).toHaveCount(0);
  };
  const copiesWithoutEdit = async (): Promise<void> => {
    await popup.tab.bringToFront();
    await popup.open();
    await popup.copyButton("Email").click();
    await expect(popup.copyOutcome("Email copied")).toBeVisible();
    expect(await popup.pastedText()).toBe("ann@example.test");
    await expect(popup.copyButtons).toHaveCount(4);
    await expect(popup.editDetailsButton).toHaveCount(0);
  };

  await test.step("without access", async () => {
    await files.withdraw();
    await copiesWithoutEdit();
    await expect(popup.addButton).toBeVisible();
    await tab.bringToFront();
    await listAsText();
    await tab.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(myDetails.value("GitHub")).toHaveValue("007");
  });

  await test.step("with a file that is gone", async () => {
    await files.remove(NAME);
    await copiesWithoutEdit();
    await expect(popup.tab.getByRole("alert")).toContainText(
      `Can't use “${NAME}”`,
    );
    await tab.bringToFront();
    await listAsText();
  });
});

test("a Remove the file cannot take is refused in words, and the row is back", async ({
  files,
  onboarding,
  options,
}) => {
  const bytes = trackerBook({
    tabs: [
      {
        name: "My details",
        rows: [
          ["Name", "Value"],
          ["Email", "a", { f: `<f t="array" ref="C2:C3">A2:A3</f>`, v: "x" }],
          ["GitHub", "g", "x"],
        ],
      },
    ],
  });
  await connected(files, onboarding, bytes);
  await openSettings(options, "a");
  const { myDetails } = options;
  const before = await files.read(NAME);
  await myDetails.removeButton("GitHub").click();
  // The section says before the reason that nothing was saved, as for any refusal.
  await expect(
    options.tab.getByRole("status").filter({ hasText: "Can't remove" }),
  ).toHaveText(
    "Could not save: Can't remove “GitHub”: the file contains a formula that fills several rows, which Stillhunt can't keep safely. Delete the row in Excel.",
  );
  await expect(myDetails.value("GitHub")).toHaveValue("g");
  expect((await files.read(NAME)).bytes.equals(before.bytes)).toBe(true);
  expect(await files.problems(NAME)).toEqual([]);
});

test("a job added and a detail changed while the file is locked are saved after it, also after a worker restart", async ({
  context,
  files,
  onboarding,
  options,
  popup,
}) => {
  await connected(
    files,
    onboarding,
    trackerBook({ tabs: [DETAILS], book: NOTE }),
  );
  await openSettings(options, "ann@example.test");
  const { myDetails, tab } = options;
  const before = await files.read(NAME);
  const added = async () =>
    (await files.jobs(NAME)).some((j) => j["Company"] === "Umbrella");

  const waiting = (n: number) =>
    tab.getByText(`${n} change${n === 1 ? "" : "s"} waiting to be saved.`);
  const unchanged = async () =>
    expect((await files.read(NAME)).bytes.equals(before.bytes)).toBe(true);

  await test.step("both wait, and the file is as it was", async () => {
    await popup.tab.bringToFront();
    await popup.open();
    await popup.company.fill("Umbrella");
    await popup.title.fill("Researcher");
    await files.hold(NAME);
    // The first save must not end before the second change is made: a shut file has no form to add from.
    await files.stall();
    await tab.bringToFront();
    await options.fillAndLeave(myDetails.value("Phone"), "007");
    await popup.tab.bringToFront();
    await popup.addButton.click();
    await files.resume();
    await expect(popup.queuedConfirmation).toBeVisible();
    await tab.bringToFront();
    await expect(waiting(2)).toBeVisible();
    await expect(tab.getByRole("cell", { name: "007" })).toBeVisible();
    await expect(myDetails.names).toHaveCount(0);
    await unchanged();
  });

  await test.step("they still wait after the worker restarted", async () => {
    // A page that needs the worker at once: Chrome then starts the new one under the old one's target id.
    await tab.evaluate(
      `void setInterval(() => chrome.runtime.sendMessage({ type: "wake" }).catch(() => {}), 1)`,
    );
    await restartWorker(context, tab);
    await tab.reload();
    await expect(waiting(2)).toBeVisible();
    await unchanged();
  });

  await test.step("and are saved once the lock ends", async () => {
    await files.release();
    await expect(myDetails.value("Phone")).toHaveValue("007");
    expect(await added()).toBe(true);
    expect((await row(files, 4))[1]).toMatchObject({
      type: "inlineStr",
      text: "007",
    });
    await expect(waiting(1).or(waiting(2))).toHaveCount(0);
    expect(await files.problems(NAME)).toEqual([]);
  });
});
