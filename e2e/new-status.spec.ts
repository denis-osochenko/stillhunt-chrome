/** A new status from each place that sets one, checked in an Excel file (any-status PRD M1–M8). */
import { JOBS, trackerBook } from "../test/fakes/excel/tracker-book";
import { SEED_LABELS } from "../src/tracker/labels";
import { job, NAME, openTracker } from "./excel-tracker";
import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures";
import { BoardPage } from "./pages/board.page";
import type { ExcelFiles } from "./pages/excel-file";
import type { OnboardingPage } from "./pages/onboarding.page";

/** The `Statuses` tab of `trackerBook()`. */
const LISTED = SEED_LABELS.map(({ label, category }) => ({ label, category }));

/** A history-mode Excel tracker with `JOBS`, on its board. */
async function openBoard(
  files: ExcelFiles,
  onboarding: OnboardingPage,
): Promise<BoardPage> {
  await openTracker(files, onboarding, trackerBook());
  const board = new BoardPage(onboarding.tab, "");
  for (const [company] of JOBS) await expect(board.card(company)).toBeVisible();
  return board;
}

/** The job's cell and the whole `Statuses` tab, and a file that is still a good one. */
async function expectSaved(
  files: ExcelFiles,
  company: string,
  status: string,
  added: { label: string; category: string }[],
): Promise<void> {
  // One save holds both, so once the cell is there the list is too.
  await expect
    .poll(() => job(files, company))
    .toMatchObject({ Status: status });
  expect(await files.statuses(NAME)).toEqual([...LISTED, ...added]);
  expect(await files.problems(NAME)).toEqual([]);
}

/** For a change that must not happen: there is nothing to wait for, so the save gets time to arrive. */
async function expectUntouched(
  files: ExcelFiles,
  board: BoardPage,
  before: { bytes: Buffer },
): Promise<void> {
  await board.tab.waitForTimeout(1500);
  expect((await files.read(NAME)).bytes.equals(before.bytes)).toBe(true);
}

test("a new status by keyboard alone, from the card panel, and Undo", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  const { keyboard } = board.tab;
  const status = board.panelStatus;

  await test.step("open the job, then its status field", async () => {
    await board.tabTo(board.cardBody("Acme"));
    await keyboard.press("Enter");
    await expect(board.panel).toBeVisible();
    await board.tabTo(status.button);
    await keyboard.press("Enter");
    await expect(status.box).toBeFocused();
  });

  await test.step("type the name and pick a category with the arrows", async () => {
    await keyboard.type("Phone screen");
    const inProgress = status.addRow("Phone screen", "In progress");
    await expect(inProgress).toHaveAttribute("aria-selected", "true");
    await keyboard.press("ArrowUp");
    await expect(status.addRow("Phone screen", "Applied")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await keyboard.press("ArrowDown");
    await expect(inProgress).toHaveAttribute("aria-selected", "true");
    await keyboard.press("Enter");
    await expect(status.button).toBeFocused();
    await expect(status.button).toContainText("Phone screen");
  });

  await test.step("the card has moved, and the file has the job and the status", async () => {
    await expect(board.cardIn("In progress", "Acme")).toContainText(
      "Phone screen",
    );
    await expect(
      board.message(
        "Moved Acme to Phone screen, a new status under In progress",
      ),
    ).toBeVisible();
    await expectSaved(files, "Acme", "Applied, Phone screen", [
      { label: "Phone screen", category: "In progress" },
    ]);
  });

  await test.step("Undo takes back the move and the status", async () => {
    // Tab stays inside the panel: close it to reach the message.
    await keyboard.press("Escape");
    await expect(board.panel).toBeHidden();
    await board.tabTo(board.undoButton);
    await keyboard.press("Enter");
    await expect(board.cardIn("Applied", "Acme")).toBeVisible();
    await expectSaved(files, "Acme", "Applied", []);
  });
});

test("a card dropped on New status is named on the card; Esc and Back write nothing", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  const page = board.tab;

  await test.step("drop, type and Enter", async () => {
    await board.dropOnNewStatus("Hooli", "In progress");
    const box = board.nameBox("In progress");
    await expect(box).toBeFocused();
    // The end of the drag and the redraw must not take the focus away again.
    await page.waitForTimeout(300);
    await expect(box).toBeFocused();
    await page.keyboard.type("Pair coding");
    await page.keyboard.press("Enter");
    await expect(box).toBeHidden();
    await expect(board.cardIn("In progress", "Hooli")).toContainText(
      "Pair coding",
    );
    await expect(board.cardBody("Hooli")).toBeFocused();
    await expectSaved(files, "Hooli", "Applied, Pair coding", [
      { label: "Pair coding", category: "In progress" },
    ]);
  });

  await test.step("Esc puts the card back", async () => {
    const before = await files.read(NAME);
    // The message of the last move lies over this column's zone, and must not take the drop.
    await expect(
      board.message(
        "Moved Hooli to Pair coding, a new status under In progress",
      ),
    ).toBeVisible();
    await board.dropOnNewStatus("Globex", "In progress");
    await expect(board.nameBox("In progress")).toBeFocused();
    await page.keyboard.type("Verbal yes");
    await page.keyboard.press("Escape");
    await expect(board.nameBox("In progress")).toBeHidden();
    await expect(board.cardIn("Saved", "Globex")).toBeVisible();
    await expectUntouched(files, board, before);
  });

  await test.step("so does leaving with the browser's Back", async () => {
    // Settings and the board again, so that Back stays in the extension.
    await board.settingsButton.click();
    await board.settings.backToBoard.click();
    await board.dropOnNewStatus("Globex", "Offer");
    await expect(board.nameBox("Offer")).toBeFocused();
    await page.keyboard.type("Verbal yes");
    const before = await files.read(NAME);
    await page.goBack();
    await expect(page).toHaveURL(/#settings$/);
    await expect(board.nameBox("Offer")).toBeHidden();
    await expectUntouched(files, board, before);
    await board.settings.backToBoard.click();
    await expect(board.cardIn("Saved", "Globex")).toBeVisible();
    await expect(board.nameBox("Offer")).toBeHidden();
  });
});

test("in a low window + New status stays in sight, and the other zones scroll", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  await board.tab.setViewportSize({ width: 1280, height: 400 });
  const zone = (name: string) =>
    board.column("In progress").getByRole("button", { name, exact: true });

  await board.dragCardOver("Globex", "In progress");
  await expect(zone("+ New status")).toBeInViewport({ ratio: 1 });
  await expect(zone("References")).not.toBeInViewport({ ratio: 1 });
  await board.holdOverLastZone("In progress");
  await expect(zone("References")).toBeInViewport({ ratio: 0.9 });
  await expect(zone("+ New status")).toBeInViewport({ ratio: 1 });
  await board.endDrag();

  await board.dropOnNewStatus("Globex", "In progress");
  await expect(board.nameBox("In progress")).toBeFocused();
});

test("an open card panel does not cover the card that is being named", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  await board.cardBody("Globex").click();
  await expect(board.panel).toBeVisible();
  await board.dropOnNewStatus("Globex", "Offer");
  // A click arrives only where nothing lies over the box.
  await board.nameBox("Offer").click();
  await board.tab.keyboard.type("Verbal yes");
  await board.tab.keyboard.press("Enter");
  await expectSaved(files, "Globex", "Saved, Verbal yes", [
    { label: "Verbal yes", category: "Offer" },
  ]);
  await expect(board.panel).toBeInViewport({ ratio: 0.9 });
  await expect(board.panel).toContainText("Verbal yes");
});

test("the press that ends a naming reaches a card where the panel comes back", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  const { keyboard } = board.tab;
  // A card in a column that the panel lies over.
  await board.menuButton("Initech").click();
  await board.menuItem("Other status…").click();
  await board.otherStatus.box.fill("Offer");
  await keyboard.press("Enter");
  await expect(board.cardIn("Offer", "Initech")).toBeVisible();

  await test.step("a click opens that card, and the name is saved", async () => {
    await board.cardBody("Globex").click();
    await board.dropOnNewStatus("Globex", "Applied");
    await keyboard.type("Referred");
    await board.cardBody("Initech").click({ delay: 150 }); // as long as a hand takes
    await expect(board.panel).toContainText("Tech interview");
    await expect(board.panel).toBeInViewport({ ratio: 0.9 });
    await expectSaved(files, "Globex", "Saved, Referred", [
      { label: "Referred", category: "Applied" },
    ]);
  });

  await test.step("a drag starts", async () => {
    await board.dropOnNewStatus("Globex", "Applied");
    await expect(board.nameBox("Applied")).toBeFocused();
    await board.cardBody("Initech").hover();
    await board.tab.mouse.down();
    await board.tab.waitForTimeout(150);
    await board.tab.mouse.move(400, 300, { steps: 8 });
    await expect(board.tab.locator("button.zone").first()).toBeVisible();
    await expect(board.panel).not.toBeInViewport();
    await board.endDrag();
    await expect(board.panel).toBeInViewport({ ratio: 0.9 });
  });
});

test("leaving the box by mouse reaches the card under the pointer, although the board changes", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  const { mouse, keyboard } = board.tab;
  /** Drops the card and leaves the box empty: on the next press elsewhere it goes back. */
  const name = async (company: string, column: string) => {
    await board.dropOnNewStatus(company, column);
    await expect(board.nameBox(column)).toBeFocused();
  };

  await test.step("a press on the background with an open panel drags no card", async () => {
    const before = await files.read(NAME);
    await board.cardBody("Globex").click();
    await expect(board.panel).toBeVisible();
    await name("Acme", "Saved");
    const hooli = await board.cardBody("Hooli").boundingBox();
    if (!hooli) throw new Error("Hooli not shown");
    // Where Hooli will be once Acme is back above it, with a hand that is not still.
    const y = hooli.y + hooli.height + 40;
    await mouse.move(hooli.x + 60, y);
    await mouse.down();
    await board.tab.waitForTimeout(80);
    await mouse.move(hooli.x + 65, y + 5, { steps: 5 });
    await board.tab.waitForTimeout(80);
    await expect(board.nameBox("Saved")).toBeVisible();
    await mouse.up();
    await expect(board.nameBox("Saved")).toBeHidden();
    await expect(board.panel).toBeHidden();
    await expectUntouched(files, board, before);
  });

  await test.step("a drag takes the card that was pressed", async () => {
    await name("Acme", "Offer");
    await board.dragCardOver("Hooli", "Offer");
    const zone = board
      .column("Offer")
      .getByRole("button", { name: "Accepted", exact: true });
    const at = await zone.boundingBox();
    if (!at) throw new Error("the column shows no zone for Accepted");
    await mouse.move(at.x + 50, at.y + 20, { steps: 4 });
    await mouse.up();
    await expectSaved(files, "Hooli", "Applied, Accepted", []);
    await expect(board.nameBox("Offer")).toBeHidden();
    await expect(board.cardIn("Applied", "Acme")).toBeVisible();
    expect(await job(files, "Acme")).toMatchObject({ Status: "Applied" });
  });

  await test.step("a card menu opens beside its button", async () => {
    await name("Globex", "Applied");
    await board.menuButton("Acme").click({ delay: 150 });
    await expect(board.nameBox("Applied")).toBeHidden();
    const button = await board.menuButton("Acme").boundingBox();
    const menu = await board.tab
      .getByRole("menu", { name: "Card menu" })
      .boundingBox();
    if (!button || !menu) throw new Error("no menu");
    expect(Math.abs(menu.y - button.y - button.height - 8)).toBeLessThan(2);
    await keyboard.press("Escape");
  });

  await test.step("a click opens the card that was pressed, with the focus in the panel", async () => {
    await name("Globex", "Applied");
    await board.cardBody("Acme").click({ delay: 150 });
    await expect(board.panel.getByLabel("Company")).toHaveValue("Acme");
    await expect(board.panel).toBeFocused();
    await name("Globex", "Saved");
    await board.cardBody("Initech").click({ delay: 150 });
    await expect(board.panel.getByLabel("Company")).toHaveValue("Initech");
    await expect(board.panel).toBeFocused();
    await keyboard.press("Escape");
  });

  await test.step("a click on Settings saves the name", async () => {
    await name("Globex", "Offer");
    await keyboard.type("Verbal yes");
    await board.settingsButton.click({ delay: 150 });
    await expect(board.settings.backToBoard).toBeVisible();
    await expectSaved(files, "Globex", "Saved, Verbal yes", [
      { label: "Verbal yes", category: "Offer" },
    ]);
  });
});

test("a new status from the card menu", async ({ files, onboarding }) => {
  const board = await openBoard(files, onboarding);
  await board.menuButton("Initech").click();
  await board.menuItem("Other status…").click();
  const status = board.otherStatus;
  await expect(status.box).toBeFocused();
  await status.box.fill("Team lunch");
  await status.addRow("Team lunch", "In progress").click();
  await expect(board.cardIn("In progress", "Initech")).toContainText(
    "Team lunch",
  );
  await expectSaved(files, "Initech", "Tech interview, Team lunch", [
    { label: "Team lunch", category: "In progress" },
  ]);

  // Into another column, by keyboard: the focus goes there with the card.
  await expect(board.menuButton("Initech")).toBeFocused();
  await board.tab.keyboard.press("Enter");
  await board.menuItem("Other status…").press("Enter");
  await expect(status.box).toBeFocused();
  await board.tab.keyboard.type("Offer");
  await board.tab.keyboard.press("Enter");
  await expect(board.cardIn("Offer", "Initech")).toBeVisible();
  await expect
    .poll(() => job(files, "Initech"))
    .toMatchObject({ Status: "Tech interview, Team lunch, Offer" });
  await expect(board.menuButton("Initech")).toBeFocused();

  // The longest name there can be, without a space to wrap at: the message keeps its Undo in sight, also in a small window.
  await board.tab.keyboard.press("Enter");
  await board.menuItem("Other status…").press("Enter");
  await status.box.fill("W".repeat(100));
  await board.tab.keyboard.press("Enter");
  await expect(board.cardIn("In progress", "Initech")).toBeVisible();
  await expect(board.tab.getByText(/^Moved Initech to W+,/)).toBeVisible();
  await board.tab.setViewportSize({ width: 800, height: 700 });
  await expect(board.undoButton).toBeInViewport({ ratio: 1 });
});

test("the focus stays with a card when the saved copy sorts it into another place", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  const { keyboard } = board.tab;
  const status = board.otherStatus;
  /** The companies in the column, top first. */
  const applied = () =>
    board.column("Applied").locator("[data-key] .co").allTextContents();
  const openPicker = async (company: string) => {
    await board.menuButton(company).focus();
    await keyboard.press("Enter");
    await board.menuItem("Other status…").press("Enter");
    await expect(status.box).toBeFocused();
    await keyboard.type("Referred");
  };

  await openPicker("Acme");
  await status.addRow("Referred", "Applied").click();
  await expectSaved(files, "Acme", "Applied, Referred", [
    { label: "Referred", category: "Applied" },
  ]);

  // A moved card is shown on top at once. Jobs of the same day keep the sheet's order, so it is saved below Acme.
  await openPicker("Hooli");
  await keyboard.press("Enter");
  await expect
    .poll(() => job(files, "Hooli"))
    .toMatchObject({ Status: "Applied, Referred" });
  await expect.poll(applied).toEqual(["Acme", "Hooli"]);
  await expect(board.menuButton("Hooli")).toBeFocused();

  // The same for a card that was named: its body has the focus.
  await board.dropOnNewStatus("Initech", "Applied");
  await expect(board.nameBox("Applied")).toBeFocused();
  await keyboard.type("Referred");
  await keyboard.press("Enter");
  await expect.poll(applied).toEqual(["Acme", "Hooli", "Initech"]);
  await expect(board.cardBody("Initech")).toBeFocused();
});

test("a long status stays inside its card, its drop zone and the card menu", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  const status = board.otherStatus;
  await board.menuButton("Initech").click();
  await board.menuItem("Other status…").click();
  await status.box.fill("W".repeat(100));
  await board.tab.keyboard.press("Enter");
  await expect(board.cardIn("In progress", "Initech")).toContainText("WWW");

  /** The widest thing in `el` ends no further right than `el` itself. */
  const inside = (el: Locator) =>
    el.evaluate((e) => {
      const { right } = e.getBoundingClientRect();
      const all = [...e.querySelectorAll("*")];
      return all.every((c) => c.getBoundingClientRect().right <= right + 1);
    });
  expect(await inside(board.cardIn("In progress", "Initech"))).toBe(true);

  await board.menuButton("Acme").click();
  await expect(board.menuItem("W".repeat(100))).toBeVisible();
  await expect(board.menuItem("W".repeat(100))).toBeInViewport({ ratio: 1 });
  expect(await inside(board.menuItem("W".repeat(100)))).toBe(true);
  await board.tab.keyboard.press("Escape");

  await board.dragCardOver("Globex", "In progress");
  // A column that gets narrower shows its old outline until it has arrived.
  await expect.poll(() => inside(board.column("In progress"))).toBe(true);
  await board.endDrag();
});

test("the add dialog adds a job together with its new status", async ({
  files,
  onboarding,
}) => {
  const board = await openBoard(files, onboarding);
  await board.addJobButton.click();
  await board.addDialog.getByLabel("Company").fill("Stark");
  const status = board.addDialogStatus;
  await status.open();
  // Pasted text can bring along a character nobody sees, and an Excel file cannot hold it.
  await status.box.fill("Cold\u0002 outreach");
  await status.addRow("Cold outreach", "Saved").click();
  await board.addDialog.getByRole("button", { name: "Add to tracker" }).click();
  await expect(board.cardIn("Saved", "Stark")).toContainText("Cold outreach");
  await expectSaved(files, "Stark", "Cold outreach", [
    { label: "Cold outreach", category: "Saved" },
  ]);
});

test("the popup adds a job together with its new status", async ({
  files,
  onboarding,
  popup,
}) => {
  await openBoard(files, onboarding);
  await popup.tab.bringToFront();
  await popup.open();
  await popup.company.fill("Stark");
  const before = await files.read(NAME);
  const status = popup.statusPicker;
  await status.open();
  await status.box.fill("Cold outreach");
  await status.addRow("Cold outreach", "Saved").click();
  await expect(popup.status).toContainText("Cold outreach");
  await expect(popup.newStatusNote).toHaveText(
    "New status. It joins your list under Saved when you add the job.",
  );
  // Picking it wrote nothing: it waits for the job.
  expect((await files.read(NAME)).bytes.equals(before.bytes)).toBe(true);

  await popup.addButton.click();
  await expect(popup.addAnotherButton).toBeVisible();
  await expectSaved(files, "Stark", "Cold outreach", [
    { label: "Cold outreach", category: "Saved" },
  ]);
});
