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
  /** The board's column headings, in order (the collapsed strip is not a heading). */
  get columnHeadings(): Locator {
    return this.page
      .getByRole("main", { name: "Board" })
      .getByRole("heading", { level: 2 });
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
}
