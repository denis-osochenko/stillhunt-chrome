import type { Locator, Page } from "@playwright/test";
import { ExtensionPage } from "./extension-page";
import { OptionsPage } from "./options.page";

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

  // A tracker file (Excel PRD §7, §8)

  /** The notice line under the header that says `text`. */
  notice(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
  get allowButton(): Locator {
    return this.page.getByRole("button", { name: "Allow", exact: true });
  }
  get setUpAgainButton(): Locator {
    return this.page.getByRole("button", { name: "Set up again" });
  }
  /** The tracker's name under the product name. */
  trackerName(name: string): Locator {
    return this.page.getByRole("banner").getByText(name);
  }
  /** The names of the open card menu's items. */
  get menuItems(): Locator {
    return this.page
      .getByRole("menu", { name: "Card menu" })
      .getByRole("menuitem");
  }
  async openMenu(company: string): Promise<void> {
    await this.card(company).hover();
    await this.menuButton(company).click();
  }
  /** Moves a card with its menu, through All statuses. */
  async moveViaMenu(company: string, label: string): Promise<void> {
    await this.openMenu(company);
    await this.menuItem("All statuses").click();
    await this.page
      .getByRole("menu", { name: "All statuses" })
      .getByRole("menuitem", { name: label, exact: true })
      .click();
  }
  /** The Add job dialog. */
  get addDialog(): Locator {
    return this.page.getByRole("dialog", { name: /^Add a job/ });
  }
  async addJob(company: string, title: string): Promise<void> {
    await this.addJobButton.click();
    await this.addDialog.getByLabel("Company").fill(company);
    await this.addDialog.getByLabel("Title").fill(title);
    await this.addDialog
      .getByRole("button", { name: "Add to tracker" })
      .click();
  }
  /** The card panel. */
  get panel(): Locator {
    return this.page.getByRole("dialog", { name: "Job details" });
  }
  async openPanel(company: string): Promise<void> {
    await this.cardBody(company).click();
    await this.panel.waitFor();
  }
  async closePanel(): Promise<void> {
    await this.panel.getByRole("button", { name: "Close" }).click();
  }
  /** Sets the window's size. */
  async resize(width: number, height = 800): Promise<void> {
    await this.page.setViewportSize({ width, height });
  }

  /** Set-up's first step, shown in place in this tab. */
  get storageChoice(): Locator {
    return this.page.getByRole("heading", {
      name: "Where should your tracker live?",
    });
  }
  /** Leaves set-up again without changing the tracker. */
  get cancelButton(): Locator {
    return this.page.getByRole("button", { name: "Cancel" });
  }
}
