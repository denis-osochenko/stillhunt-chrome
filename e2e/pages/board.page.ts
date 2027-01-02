import type { Locator, Page } from "@playwright/test";
import { ExtensionPage } from "./extension-page";
import { OptionsPage } from "./options.page";
import { StatusPicker } from "./status-picker";

/** The board view of the app page (`options.html#board`): columns, cards, the card menu and the header. */
export class BoardPage extends ExtensionPage {
  /** Opens the board view. */
  override async open(): Promise<void> {
    await super.open("options.html#board");
  }

  /** The Settings view of this same tab (the gear switches views in place). */
  get settings(): OptionsPage {
    return new OptionsPage(this.page, this.extensionId);
  }

  /** The browser page itself, for waiting on navigation events. */
  get tab(): Page {
    return this.page;
  }

  get search(): Locator {
    return this.page.getByLabel("Search jobs");
  }
  get settingsButton(): Locator {
    return this.page.getByRole("button", { name: "Settings" });
  }
  /** A column by its name. */
  column(name: string): Locator {
    return this.page.getByRole("region", { name, exact: true });
  }
  /** The collapsed strip of the last column. */
  collapsed(name: string): Locator {
    return this.page.getByRole("button", {
      name: new RegExp(`^Expand ${name}`),
    });
  }
  /** One card, by company, anywhere on the board. */
  card(company: string): Locator {
    return this.page.getByRole("article").filter({ hasText: company });
  }
  /** One card inside a named column. */
  cardIn(column: string, company: string): Locator {
    return this.column(column)
      .getByRole("article")
      .filter({ hasText: company });
  }
  /** The card's main button (its body), the keyboard stop before the ⋮ button. */
  cardBody(company: string): Locator {
    return this.card(company).locator("button.body");
  }
  /** The card's ⋮ button. */
  menuButton(company: string): Locator {
    return this.card(company).getByRole("button", { name: "Card menu" });
  }
  /** An item of the open card menu (the fixed layer), matched by the start of its name. */
  menuItem(name: string): Locator {
    return this.page
      .getByRole("menu", { name: "Card menu" })
      .getByRole("menuitem", { name: new RegExp(`^${name}`) });
  }
  /** The "Move to · most used" heading of the open card menu. */
  get mostUsedHeading(): Locator {
    return this.page.getByText("Move to · most used");
  }
  /** The theme the page paints with (`data-theme` on <html>). */
  async theme(): Promise<string | undefined> {
    return this.page.evaluate(() => document.documentElement.dataset["theme"]);
  }
  /** The board's computed background colour, to compare light with dark. */
  async pageBackground(): Promise<string> {
    return this.page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
  }

  // The header bar and its filter group

  /** The header bar's computed text colour (the colour a bar control's hover border takes). */
  async barTextColour(): Promise<string> {
    return this.page
      .locator("header.bar")
      .evaluate((bar) => getComputedStyle(bar).color);
  }
  /** The filter group (search, date, status, Clear, count). */
  get filterGroup(): Locator {
    return this.page.locator(".filters");
  }
  /** Left edge and centre of the filter group, and the centre of the row that holds it. */
  async filterGroupBox(): Promise<{
    left: number;
    centre: number;
    rowCentre: number;
  }> {
    return this.filterGroup.evaluate((group) => {
      const g = group.getBoundingClientRect();
      const row = (group.parentElement ?? group).getBoundingClientRect();
      return {
        left: g.left,
        centre: g.left + g.width / 2,
        rowCentre: row.left + row.width / 2,
      };
    });
  }
  /** The filter group's "n of m jobs" count. */
  get count(): Locator {
    return this.filterGroup.locator(".count");
  }
  /** The bar's Clear button (shown while a filter is on). */
  get clearButton(): Locator {
    return this.page.getByRole("button", { name: "Clear", exact: true });
  }
  /** The bar's controls that share the bar control height. */
  get barControls(): Locator[] {
    return [
      this.search,
      this.filterGroup.locator("button.chip").nth(0),
      this.filterGroup.locator("button.chip").nth(1),
      this.addJobButton,
      this.page.getByRole("button", { name: "Refresh" }),
      this.settingsButton,
    ];
  }
  /** The bar's date chip, whatever its label says. */
  get dateChipAny(): Locator {
    return this.filterGroup.locator("button.chip").first();
  }
  /** The bar's Refresh icon button (its tooltip hangs below the bar). */
  get refreshButton(): Locator {
    return this.page.getByRole("button", { name: "Refresh" });
  }
  /** A screenshot of the strip just below the bar under a button, where its tooltip would hang. */
  async belowBarShot(button: Locator): Promise<Buffer> {
    const b = await button.boundingBox();
    const bar = await this.page.locator("header.bar").boundingBox();
    if (!b || !bar) throw new Error("button or bar not shown");
    return this.page.screenshot({
      clip: {
        x: b.x + b.width / 2 - 60,
        y: bar.y + bar.height,
        width: 120,
        height: 30,
      },
    });
  }
  /** Computed transition duration of a button's tooltip. */
  async tooltipTransition(button: Locator): Promise<string> {
    return button.evaluate(
      (el) => getComputedStyle(el, "::after").transitionDuration,
    );
  }
  /** Emulates the reduced-motion preference. */
  async reduceMotion(): Promise<void> {
    await this.page.emulateMedia({ reducedMotion: "reduce" });
  }
  /** The bar's Add job button. */
  get addJobButton(): Locator {
    return this.page.getByRole("button", { name: "Add job" });
  }

  // The status field (any-status HLD §3.5) and naming a dropped card (§3.6)

  /** The card panel. */
  get panel(): Locator {
    return this.page.getByRole("dialog", { name: "Job details" });
  }
  get panelStatus(): StatusPicker {
    return new StatusPicker(this.panel);
  }
  /** The add dialog. */
  get addDialog(): Locator {
    return this.page.locator("dialog.add-dialog");
  }
  get addDialogStatus(): StatusPicker {
    return new StatusPicker(this.addDialog);
  }
  /** The fly-out of the card menu's "Other status…"; its box is open from the start. */
  get otherStatus(): StatusPicker {
    return new StatusPicker(
      this.page.getByRole("dialog", { name: "Other status" }),
    );
  }
  /** The text box on a dropped card. */
  nameBox(column: string): Locator {
    return this.page.getByRole("textbox", {
      name: `New status under ${column}`,
    });
  }
  /** The message of the last move. */
  message(text: string): Locator {
    return this.page.getByText(text, { exact: true });
  }
  get undoButton(): Locator {
    return this.page.getByRole("button", { name: "Undo" });
  }

  /** Where the panel's Notes box ends and its Status history starts. */
  async notesAndHistory(): Promise<{
    notesEnd: number;
    historyStart: number;
  }> {
    const notes = await this.panel.getByLabel("Notes").boundingBox();
    const history = await this.panel.getByText("Status history").boundingBox();
    if (!notes || !history) throw new Error("Notes or history not shown");
    return { notesEnd: notes.y + notes.height, historyStart: history.y };
  }

  // Columns

  /** Where a column's first card sits: the header's offset from the column top, and the card's from the header bottom. */
  async columnGaps(name: string): Promise<{
    headerOffset: number;
    cardOffset: number;
    listPadding: number;
  }> {
    return this.column(name).evaluate((col) => {
      const header = col.querySelector("header");
      const list = col.querySelector(".list");
      const card = list?.querySelector("article");
      if (!header || !list || !card) throw new Error("column parts missing");
      const h = header.getBoundingClientRect();
      return {
        headerOffset: h.top - col.getBoundingClientRect().top,
        cardOffset: card.getBoundingClientRect().top - h.bottom,
        listPadding: parseFloat(getComputedStyle(list).paddingTop),
      };
    });
  }
  /** Height of a column's header row. */
  async headerHeight(name: string): Promise<number> {
    return this.column(name)
      .locator("header")
      .evaluate((h) => h.getBoundingClientRect().height);
  }
  /** The collapse button of an expanded column. */
  collapseButton(name: string): Locator {
    return this.column(name).getByRole("button", { name: `Collapse ${name}` });
  }
  /**
   * How far a selected card's ring (outline or flash halo, whichever reaches further) sticks out
   * past its column's list on each side (negative: inside).
   */
  async ringOverhang(company: string): Promise<{
    top: number;
    right: number;
    bottom: number;
    left: number;
  }> {
    return this.card(company).evaluate((card) => {
      const list = card.closest(".list");
      if (!list) throw new Error("card is not in a list");
      const outline = getComputedStyle(card);
      const outlineReach =
        parseFloat(outline.outlineWidth) + parseFloat(outline.outlineOffset);
      // The halo is the flash state's box-shadow; apply it to read its spread.
      card.classList.add("flash");
      const shadow = getComputedStyle(card).boxShadow;
      card.classList.remove("flash");
      const spread = parseFloat(shadow.match(/-?[\d.]+px/g)?.[3] ?? "0");
      const reach = Math.max(outlineReach, spread);
      const c = card.getBoundingClientRect();
      const l = list.getBoundingClientRect();
      return {
        top: l.top - (c.top - reach),
        right: c.right + reach - l.right,
        bottom: c.bottom + reach - l.bottom,
        left: l.left - (c.left - reach),
      };
    });
  }

  // The card menu

  /** Left edges of the open card menu's items. */
  async menuItemLefts(): Promise<number[]> {
    return this.page
      .getByRole("menu", { name: "Card menu" })
      .getByRole("menuitem")
      .evaluateAll((items) =>
        items.map((i) => Math.round(i.getBoundingClientRect().left)),
      );
  }
  // The date filter

  /** The bar's date chip. */
  get dateChip(): Locator {
    return this.page.getByRole("button", { name: /^Any date/ });
  }
  /** The open date popover. */
  get datePopover(): Locator {
    return this.page.getByRole("dialog", { name: "Date filter" });
  }
  /** One of the popover's range options, by position. */
  dateOption(index: number): Locator {
    return this.datePopover
      .getByRole("group", { name: "Range" })
      .getByRole("button")
      .nth(index);
  }
  /** Left edges of the popover's range options. */
  async dateOptionLefts(): Promise<number[]> {
    return this.datePopover
      .getByRole("group", { name: "Range" })
      .getByRole("button")
      .evaluateAll((items) =>
        items.map((i) => Math.round(i.getBoundingClientRect().left)),
      );
  }
  /** Space between the Added on and Updated on halves (negative: they overlap by a border). */
  async dateToggleGap(): Promise<number> {
    return this.datePopover
      .getByRole("group", { name: "Which date" })
      .getByRole("button")
      .evaluateAll((halves) => {
        const [a, b] = halves.map((h) => h.getBoundingClientRect());
        if (!a || !b) throw new Error("toggle halves missing");
        return b.left - a.right;
      });
  }

  // Dragging

  /** Starts dragging a card and holds it over a column, so that column shows its drop zones. */
  async dragCardOver(company: string, column: string): Promise<void> {
    const from = await this.card(company).boundingBox();
    const to = await this.column(column).boundingBox();
    if (!from || !to) throw new Error("drag source or target not shown");
    await this.page.mouse.move(from.x + from.width / 2, from.y + 20);
    await this.page.mouse.down();
    await this.page.mouse.move(from.x + from.width / 2 + 10, from.y + 30, {
      steps: 4,
    });
    await this.page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
      steps: 8,
    });
  }
  /**
   * Runs `act` and follows a column for 30 frames: the widths it was laid out at, where it was painted,
   * the outlines that were not on their own column, and what the animation left behind.
   */
  async followColumn(
    name: string,
    act: () => Promise<void>,
  ): Promise<{
    widths: number[];
    rights: number[];
    strays: number;
    leftovers: number;
  }> {
    await this.page.evaluate((label) => {
      const w = window as unknown as {
        followed_: [number, number][];
        strays_: number;
      };
      w.followed_ = [];
      w.strays_ = 0;
      const tick = () => {
        const el = document.querySelector<HTMLElement>(
          `section[aria-label="${label}"]`,
        );
        if (el)
          w.followed_.push([el.offsetWidth, el.getBoundingClientRect().right]);
        for (const shell of document.querySelectorAll(".board .shell")) {
          const s = shell.getBoundingClientRect();
          const c = shell.parentElement?.getBoundingClientRect();
          if (s.top !== c?.top || s.bottom !== c.bottom || s.left !== c.left)
            w.strays_++;
        }
        if (w.followed_.length < 30) requestAnimationFrame(tick);
      };
      tick(); // the place before `act`
    }, name);
    await act();
    await this.page.waitForFunction(
      () =>
        (window as unknown as { followed_: unknown[] }).followed_.length >= 30,
    );
    return this.page.evaluate(() => {
      const f = (window as unknown as { followed_: [number, number][] })
        .followed_;
      return {
        widths: [...new Set(f.map((x) => x[0]))],
        rights: [...new Set(f.map((x) => Math.round(x[1])))],
        strays: (window as unknown as { strays_: number }).strays_,
        leftovers:
          document.querySelectorAll(".board .shell").length +
          document.querySelectorAll('.board[style*="overflow"]').length,
      };
    });
  }
  /** With a card held over a column of one status: crosses the zone, label included. Answers the frames without a highlight. */
  async crossZone(column: string): Promise<{ frames: number; off: number }> {
    const zone = await this.column(column)
      .locator(".labels .zone")
      .first()
      .boundingBox();
    if (!zone) throw new Error("the column shows no zone");
    const y = zone.y + zone.height / 2;
    await this.page.mouse.move(zone.x + 10, y, { steps: 3 });
    await this.page.waitForTimeout(100);
    await this.page.evaluate(() => {
      const w = window as unknown as { hot_: boolean[]; on_: boolean };
      w.hot_ = [];
      w.on_ = true;
      const tick = () => {
        w.hot_.push(document.querySelector(".zone.hot") !== null);
        if (w.on_) requestAnimationFrame(tick);
      };
      tick();
    });
    for (let x = 10; x < zone.width - 10; x += 6) {
      await this.page.mouse.move(zone.x + x, y);
      await this.page.waitForTimeout(8);
    }
    return this.page.evaluate(() => {
      const w = window as unknown as { hot_: boolean[]; on_: boolean };
      w.on_ = false;
      return { frames: w.hot_.length, off: w.hot_.filter((h) => !h).length };
    });
  }
  /** The folded last column: the strip, and its drop zones while a card is held over it. */
  get rail(): Locator {
    return this.page.locator(".rail");
  }
  /**
   * With a card held: onto the strip of the last column, on over what is right of it, and back, twice.
   * Answers how far the board could be scrolled and was, the heights it had, the places of its first
   * column, and the zones of the strip, each value seen in any frame.
   */
  async dragAcrossRail(): Promise<{
    overflow: number[];
    scrolled: number[];
    heights: number[];
    lefts: number[];
    zones: number[];
  }> {
    await this.page.evaluate(() => {
      const w = window as unknown as { across_: number[][]; on_: boolean };
      w.across_ = [];
      w.on_ = true;
      const tick = () => {
        const board = document.querySelector<HTMLElement>(".board");
        const first = board?.firstElementChild;
        if (board && first)
          w.across_.push([
            board.scrollWidth - board.clientWidth,
            board.scrollLeft,
            board.clientHeight,
            Math.round(first.getBoundingClientRect().left),
            document.querySelectorAll(".rail .zone").length,
          ]);
        if (w.on_) requestAnimationFrame(tick);
      };
      tick();
    });
    const strip = await this.rail.boundingBox();
    if (!strip) throw new Error("the last column is not folded");
    const y = strip.y + strip.height / 2;
    for (let i = 0; i < 2; i++) {
      await this.page.mouse.move(strip.x + 24, y, { steps: 6 });
      await this.page.waitForTimeout(250);
      await this.page.mouse.move(strip.x + 300, y, { steps: 6 });
      await this.page.waitForTimeout(150);
    }
    await this.page.mouse.move(strip.x + 24, y, { steps: 6 });
    await this.page.waitForTimeout(250);
    return this.page.evaluate(() => {
      const w = window as unknown as { across_: number[][]; on_: boolean };
      w.on_ = false;
      const seen = (i: number) => [...new Set(w.across_.map((f) => f[i] ?? 0))];
      return {
        overflow: seen(0),
        scrolled: seen(1),
        heights: seen(2),
        lefts: seen(3),
        zones: seen(4),
      };
    });
  }
  /** Drags a card onto a column's "+ New status" and lets go. */
  async dropOnNewStatus(company: string, column: string): Promise<void> {
    await this.dragCardOver(company, column);
    const zone = await this.column(column)
      .getByRole("button", { name: "+ New status" })
      .boundingBox();
    if (!zone) throw new Error("the column shows no zone for a new status");
    await this.page.mouse.move(
      zone.x + zone.width / 2,
      zone.y + zone.height / 2,
      { steps: 4 },
    );
    await this.page.mouse.up();
  }
  /** Holds the dragged card just above "+ New status", where the browser scrolls the zones of the statuses. */
  async holdOverLastZone(column: string): Promise<void> {
    const zone = await this.column(column)
      .getByRole("button", { name: "+ New status" })
      .boundingBox();
    if (!zone) throw new Error("the column shows no zone for a new status");
    const x = zone.x + zone.width / 2;
    // The browser scrolls while drag events arrive, so the hand trembles.
    for (let i = 0; i < 40; i++) {
      await this.page.mouse.move(x + (i % 2), zone.y - 16);
      await this.page.waitForTimeout(25);
    }
  }
  /** Ends a drag over nothing that takes a drop, so the card stays where it is. */
  async endDrag(): Promise<void> {
    await this.page.mouse.move(2, 2, { steps: 4 });
    await this.page.mouse.up();
    await this.page
      .locator("button.zone")
      .first()
      .waitFor({ state: "detached" });
  }
  /** Left edges and heights of a column's drop zones. */
  async dropZones(
    column: string,
  ): Promise<{ lefts: number[]; heights: number[] }> {
    const zones = this.column(column).locator("button.zone");
    await zones.first().waitFor();
    return zones.evaluateAll((all) => ({
      lefts: all.map((z) => Math.round(z.getBoundingClientRect().left)),
      heights: all.map((z) => Math.round(z.getBoundingClientRect().height)),
    }));
  }
}
