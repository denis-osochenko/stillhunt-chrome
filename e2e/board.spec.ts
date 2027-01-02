import { expect, test } from "./fixtures";
import { E2E_SHEET_ID, E2E_SHEET_NAME } from "./pages/extension-worker";
import type { TrackerSnapshot } from "../src/service/contract/snapshot";
import type { TrackerRow } from "../src/tracker/types";

const row = (n: number, company: string, title: string, label: string) =>
  ({
    ref: {
      key: `${company.toLowerCase()}\u0000${title.toLowerCase()}`,
      rowNumber: n,
    },
    company,
    title,
    status: [label],
    addedOn: "2026-12-10",
    updatedOn: "2026-12-10",
    extra: {},
  }) satisfies TrackerRow;

/** A configured tracker: Saved, Applied and Closed (the last column), one or two cards each. */
const SEED: TrackerSnapshot = {
  backend: "google-sheets",
  source: { id: E2E_SHEET_ID, name: E2E_SHEET_NAME },
  schema: {
    columns: {
      Company: 0,
      Title: 1,
      Link: 2,
      Status: 3,
      "Added on": 4,
      "Updated on": 5,
      Salary: 6,
      Notes: 7,
    },
    extraHeaders: [],
    statusMode: "single",
    labels: [
      { label: "Saved", category: "Saved" },
      { label: "Applied", category: "Applied" },
      { label: "Interviewing", category: "Applied" },
      { label: "Rejected", category: "Closed" },
    ],
    categories: [
      { name: "Saved", color: null, meaning: "" },
      { name: "Applied", color: null, meaning: "" },
      { name: "Closed", color: null, meaning: "" },
    ],
    settings: {},
  },
  rows: [
    row(2, "Acme", "Staff Engineer", "Saved"),
    row(3, "Globex", "Platform Engineer", "Applied"),
    row(4, "Hooli", "Backend Engineer", "Applied"),
    row(5, "Initech", "Developer", "Rejected"),
  ],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.now(),
  stale: false,
  pendingWrites: 0,
};

// A background tab gets throttled frames (rAF at 1 Hz), which breaks motion and focus checks; the install's onboarding tab must not take the front.
test("the board a test opens is the active tab", async ({ board, worker }) => {
  await board.open();
  await expect.poll(() => worker.activeTabUrls()).toEqual([board.tab.url()]);
});

test("moving a card with its menu while offline queues a setStatus and shows Waiting to save", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.open();
  await board.card("Acme").hover();
  await board.menuButton("Acme").click();
  await expect(board.mostUsedHeading).toBeVisible();
  await board.menuItem("Applied").click();
  await expect
    .poll(
      async () => {
        const queue = await worker.storageGet("local", "sh:queue");
        if (!Array.isArray(queue)) return 0;
        return queue.filter((entry) => {
          const op = (entry as { op?: { type?: string; label?: string } }).op;
          return op?.type === "setStatus" && op.label === "Applied";
        }).length;
      },
      { timeout: 10_000 },
    )
    .toBe(1);
  await expect(board.card("Acme")).toContainText("Waiting to save");
  await expect(board.cardIn("Applied", "Acme")).toBeVisible();
});

test("Appearance Dark applies to the board", async ({ board, worker }) => {
  await worker.seedTracker(SEED);
  await board.open();
  const before = await board.pageBackground();
  await board.settingsButton.click();
  await board.settings.themeChoice("Dark").click();
  await expect.poll(() => board.settings.theme()).toBe("dark");
  await board.settings.backToBoard.click();
  await expect(board.card("Acme")).toBeVisible();
  await expect.poll(() => board.theme()).toBe("dark");
  expect(await board.pageBackground()).not.toBe(before);
});

test("the popup's Open board focuses the existing board tab instead of opening another", async ({
  appTabs,
  board,
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  // The install tab (onboarding) is also an app tab; only the board's may remain.
  await appTabs.closeAll();
  await board.open();
  await board.settingsButton.click();
  await expect(board.tab).toHaveURL(/#settings$/);
  expect(appTabs.count()).toBe(1);
  await popup.open();
  await popup.openBoardButton.click();
  await expect(board.tab).toHaveURL(/#board$/);
  await expect(board.card("Acme")).toBeVisible();
  expect(appTabs.count()).toBe(1);
});

test("the popup's Open board opens the board in a new tab when none is open", async ({
  appTabs,
  popup,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await appTabs.closeAll();
  await popup.open();
  const opened = appTabs.nextBoard();
  await popup.openBoardButton.click();
  const board = await opened;
  await expect(board.tab).toHaveURL(/#board$/);
  await expect(board.card("Acme")).toBeVisible();
});

test("opening the panel as an overlay never scrolls or widens the page", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.tab.setViewportSize({ width: 1512, height: 860 });
  await board.open();
  await board.card("Acme").waitFor();
  await board.tab.evaluate(() => {
    const w = window as unknown as { frames_: number[][] };
    w.frames_ = [];
    const tick = () => {
      w.frames_.push([
        scrollX,
        document.documentElement.scrollWidth - innerWidth,
      ]);
      if (w.frames_.length < 40) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await board.card("Acme").getByText("Acme").click();
  await expect(
    board.tab.getByRole("dialog", { name: "Job details" }),
  ).toBeVisible();
  // The collector runs for 40 frames, through the whole slide.
  await expect
    .poll(() =>
      board.tab.evaluate(
        () => (window as unknown as { frames_: number[][] }).frames_.length,
      ),
    )
    .toBeGreaterThanOrEqual(40);
  const frames = await board.tab.evaluate(
    () => (window as unknown as { frames_: number[][] }).frames_,
  );
  expect(Math.max(...frames.map((f) => f[0] ?? 0))).toBe(0);
  expect(Math.max(...frames.map((f) => f[1] ?? 0))).toBeLessThanOrEqual(0);
});

test("the board is laid out once when the docked panel or the last column opens and closes", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.tab.setViewportSize({ width: 1920, height: 1000 });
  await board.open();
  await board.card("Acme").waitFor();
  const steps: [string, () => Promise<void>][] = [
    ["open the panel", () => board.cardBody("Acme").click()],
    ["close the panel", () => board.tab.keyboard.press("Escape")],
    ["expand the last column", () => board.collapsed("Closed").click()],
    ["collapse the last column", () => board.collapseButton("Closed").click()],
  ];
  for (const [name, act] of steps)
    await test.step(name, async () => {
      const seen = await board.followColumn("Applied", act);
      // Its width before and after, and none in between: a width per frame is a layout of every card per frame.
      expect(seen.widths).toHaveLength(2);
      // It still moves there step by step.
      expect(seen.rights.length).toBeGreaterThan(4);
      expect(seen.strays).toBe(0);
      expect(seen.leftovers).toBe(0);
    });
});

test("the board stays still while a card is dragged over the folded last column and the open panel", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.tab.setViewportSize({ width: 1920, height: 1000 });
  await board.open();
  await board.cardBody("Acme").click();
  await expect(board.panel).toBeVisible();
  await board.tab.waitForTimeout(400); // the panel has slid in
  await board.dragCardOver("Globex", "Saved");
  const seen = await board.dragAcrossRail();
  expect(seen.zones.length).toBeGreaterThan(1); // it opened and closed
  expect(seen.overflow).toEqual([0]);
  expect(seen.scrolled).toEqual([0]);
  expect(seen.heights).toHaveLength(1);
  expect(seen.lefts).toHaveLength(1);
  await board.endDrag();
});

test("the zone under a dragged card stays highlighted across its label", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.tab.setViewportSize({ width: 1512, height: 860 });
  await board.open();
  await board.dragCardOver("Globex", "Saved");
  const seen = await board.crossZone("Saved");
  expect(seen.frames).toBeGreaterThan(20);
  expect(seen.off).toBe(0);
  await board.endDrag();
});

test("in a small window the panel scrolls instead of laying its fields over each other", async ({
  board,
  worker,
}) => {
  const [first, ...rest] = SEED.rows;
  if (!first) throw new Error("no job to open");
  const long = { ...first, status: ["Saved", "Applied", "Interviewing"] };
  await worker.seedTracker({ ...SEED, rows: [long, ...rest] });
  await board.tab.setViewportSize({ width: 900, height: 600 });
  await board.open();
  await board.cardBody("Acme").click();
  await expect(board.panel.getByText("Status history")).toBeVisible();
  const { notesEnd, historyStart } = await board.notesAndHistory();
  expect(historyStart).toBeGreaterThanOrEqual(notesEnd);
});

test("the board bar, columns, menus and cards keep their layout", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  // Wide enough for the bar's two flexible zones to be equal (they share what the filter group leaves).
  await board.tab.setViewportSize({ width: 1920, height: 1000 });
  await board.open();
  await board.card("Acme").waitFor();

  await test.step("the filter group stays centred and does not shift when a search adds Clear and the count", async () => {
    const before = await board.filterGroupBox();
    expect(Math.abs(before.centre - before.rowCentre)).toBeLessThanOrEqual(1);
    await board.search.fill("globex");
    await expect(board.clearButton).toBeVisible();
    await expect(board.count).toContainText("1 of 4");
    const after = await board.filterGroupBox();
    expect(after.left).toBe(before.left);
    expect(Math.abs(after.centre - after.rowCentre)).toBeLessThanOrEqual(1);
    await board.clearButton.click();
    await expect(board.clearButton).toBeHidden();
  });

  await test.step("the first card sits directly under its column header", async () => {
    for (const name of ["Saved", "Applied"]) {
      const gaps = await board.columnGaps(name);
      // No padding or hairline above the header; the card is only the list's own top padding below it.
      expect(gaps.headerOffset, `${name} header offset`).toBe(0);
      expect(gaps.cardOffset, `${name} card offset`).toBe(gaps.listPadding);
    }
  });

  await test.step("the collapse button does not make the last column's header taller", async () => {
    await board.collapsed("Closed").click();
    await expect(board.collapseButton("Closed")).toBeVisible();
    const saved = await board.headerHeight("Saved");
    // The 28 px button overhangs the padding; its 20 px row may exceed the text line by under a pixel, not by the button's 8 px.
    await expect
      .poll(async () => Math.abs((await board.headerHeight("Closed")) - saved))
      .toBeLessThan(1);
  });

  await test.step("drop zones fill the column's height and share one left edge", async () => {
    await board.dragCardOver("Acme", "Applied");
    const zones = await board.dropZones("Applied");
    // One per status of the column, then "+ New status".
    expect(zones.lefts.length).toBe(3);
    expect(new Set(zones.lefts).size).toBe(1);
    // The statuses' zones are taller than their 44 px minimum: nothing caps them below the column.
    expect(Math.min(...zones.heights.slice(0, -1))).toBeGreaterThan(88);
    // The last one keeps its own lower height (any-status PRD §4.3).
    expect(zones.heights.at(-1)).toBe(52);
    await board.endDrag();
  });

  await test.step("the card menu's items share one left edge", async () => {
    await board.card("Acme").hover();
    await board.menuButton("Acme").click();
    await expect(board.mostUsedHeading).toBeVisible();
    const lefts = await board.menuItemLefts();
    expect(lefts.length).toBeGreaterThan(2);
    expect(new Set(lefts).size).toBe(1);
    await board.tab.keyboard.press("Escape");
    await expect(board.mostUsedHeading).toBeHidden();
  });

  await test.step("the date options share one left edge and the toggle halves touch", async () => {
    await board.dateChip.click();
    await expect(board.datePopover).toBeVisible();
    const lefts = await board.dateOptionLefts();
    expect(lefts.length).toBeGreaterThan(2);
    expect(new Set(lefts).size).toBe(1);
    // The halves overlap by one border, never leave a gap.
    const gap = await board.dateToggleGap();
    expect(gap).toBeLessThanOrEqual(0);
    expect(gap).toBeGreaterThanOrEqual(-1);
    // An option hovers with a fill, never a border box.
    await expect(board.dateOption(1)).toHaveAttribute("aria-pressed", "false");
    await board.dateOption(1).hover();
    const option = await board.paint(board.dateOption(1));
    expect(option.border).toBe("rgba(0, 0, 0, 0)");
    expect(option.background).not.toBe("rgba(0, 0, 0, 0)");
    await board.tab.keyboard.press("Escape");
    await expect(board.datePopover).toBeHidden();
  });

  await test.step("the ⋮ button is borderless and clear at rest and fills with its own tint on hover", async () => {
    await board.tab.mouse.move(0, 0);
    expect(await board.opacityOf(board.menuButton("Globex"))).toBe("0");
    const rest = await board.paint(board.menuButton("Globex"));
    expect(rest.width).toBe("0px");
    expect(rest.background).toBe("rgba(0, 0, 0, 0)");
    await board.card("Globex").hover();
    await board.menuButton("Globex").hover();
    const hovered = await board.paint(board.menuButton("Globex"));
    expect(hovered.width).toBe("0px");
    expect(hovered.background).not.toBe("rgba(0, 0, 0, 0)");
    // The page's own button hover fill is a different, flatter colour.
    expect(hovered.background).not.toBe(await board.tokenColour("--sh-hover"));
  });

  await test.step("a hidden ⋮ button shows when keyboard focus reaches it", async () => {
    await board.tab.mouse.move(0, 0);
    await board.cardBody("Globex").focus();
    await board.tabTo(board.menuButton("Globex"));
    await expect
      .poll(() => board.opacityOf(board.menuButton("Globex")))
      .toBe("1");
  });

  await test.step("a header bar control's hover border is the bar's text colour", async () => {
    const barText = await board.barTextColour();
    const pageHover = await board.tokenColour("--sh-hover");
    await board.search.hover();
    expect((await board.paint(board.search)).border).toBe(barText);
    await board.dateChip.hover();
    expect((await board.paint(board.dateChip)).border).toBe(barText);
    const solidRest = await board.paint(board.addJobButton);
    await board.addJobButton.hover();
    const solid = await board.paint(board.addJobButton);
    expect(solid.background).not.toBe(solidRest.background);
    expect(solid.background).not.toBe(pageHover);
  });

  await test.step("a class-styled button owns its hover: the card body is clear at rest and fills with the page hover colour", async () => {
    await board.tab.mouse.move(0, 0);
    const rest = await board.paint(board.cardBody("Globex"));
    expect(rest.background).toBe("rgba(0, 0, 0, 0)");
    await board.cardBody("Globex").hover();
    const hovered = await board.paint(board.cardBody("Globex"));
    expect(hovered.background).toBe(await board.tokenColour("--sh-hover"));
  });

  await test.step("every bar control is as tall as --sh-control", async () => {
    const control = await board.tokenLength("--sh-control");
    expect(control).toBeGreaterThan(0);
    for (const c of board.barControls)
      expect(await board.heightOf(c)).toBe(control);
  });

  await test.step("a bar tooltip hangs below the bar and is painted there", async () => {
    await board.tab.mouse.move(0, 0);
    await board.search.focus();
    const rest = await board.belowBarShot(board.refreshButton);
    await board.tabTo(board.refreshButton);
    await expect
      .poll(async () =>
        (await board.belowBarShot(board.refreshButton)).equals(rest),
      )
      .toBe(false);
  });

  await test.step("the active date chip keeps its height, padding, border and font", async () => {
    const before = await board.boxStyle(board.dateChipAny);
    await board.dateChipAny.click();
    await board.dateOption(1).click();
    await expect(board.clearButton).toBeVisible();
    await board.tab.keyboard.press("Escape");
    await board.tab.mouse.move(0, 0);
    // Its left edge moves (Clear and the count take room); its own box does not.
    expect({ ...(await board.boxStyle(board.dateChipAny)), left: 0 }).toEqual({
      ...before,
      left: 0,
    });
    await board.clearButton.click();
    await expect(board.clearButton).toBeHidden();
  });

  await test.step("a selected card's ring lies inside the column's visible area", async () => {
    await board.card("Acme").getByText("Acme").click();
    await expect(
      board.tab.getByRole("dialog", { name: "Job details" }),
    ).toBeVisible();
    const ring = await board.ringOverhang("Acme");
    expect(
      Math.max(ring.top, ring.right, ring.bottom, ring.left),
    ).toBeLessThanOrEqual(0);
  });

  await test.step("under reduced motion the bar tooltip does not fade", async () => {
    const before = await board.tooltipTransition(board.refreshButton);
    expect(before).not.toBe("0s");
    await board.reduceMotion();
    expect(await board.tooltipTransition(board.refreshButton)).toBe("0s");
  });
});

test("the Settings controls are aligned: theme choices and control widths", async ({
  board,
  worker,
}) => {
  await worker.seedTracker(SEED);
  await board.open();
  await board.settingsButton.click();

  await test.step("the theme choices sit evenly spaced inside one track", async () => {
    const [inset, ...rest] = await board.settings.themeSpacing();
    expect(inset).toBeGreaterThan(0);
    expect(rest).toEqual([inset, inset, inset]);
  });

  await test.step("Settings controls line up", async () => {
    await board.tab.setViewportSize({ width: 1280, height: 900 });
    const settings = board.settings;
    await expect(settings.section("Board")).toBeVisible();
    const stale = (await settings.selectBox("stale-days")).width;
    expect(stale).toBeGreaterThan(0);
    expect((await settings.selectBox("default-status")).width).toBe(stale);
    const track = await settings.themeTrackBox();
    expect(track.width).toBe(stale);
    // The Theme track is as tall as a select.
    expect(track.height).toBe((await settings.selectBox("stale-days")).height);
    // Column order takes both grid columns, so it is at least twice a select.
    expect(await settings.columnOrderWidth()).toBeGreaterThanOrEqual(2 * stale);
  });
});
