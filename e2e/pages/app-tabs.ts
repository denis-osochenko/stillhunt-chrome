import type { BrowserContext, Page } from "@playwright/test";
import { BoardPage } from "./board.page";
import { OptionsPage } from "./options.page";

/** The extension's app tabs (`options.html`): counted, closed and awaited, so specs never wire pages themselves. */
export class AppTabs {
  constructor(
    private readonly context: BrowserContext,
    private readonly extensionId: string,
  ) {}

  private open(): Page[] {
    return this.context.pages().filter((p) => p.url().includes("options.html"));
  }

  /** How many app tabs are open. */
  count(): number {
    return this.open().length;
  }

  /** The one open app tab, seen as the Settings page. */
  only(): OptionsPage {
    const [page, ...more] = this.open();
    if (page === undefined || more.length > 0)
      throw new Error(`${this.open().length} app tabs are open, not one`);
    return new OptionsPage(page, this.extensionId);
  }

  /** Waits for the onboarding tab the install opens (up to 10 s), then closes every app tab, so a later "open" cannot race it. */
  async closeAll(): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (this.open().length === 0 && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 100));
    for (const p of this.open()) await p.close();
  }

  /** Waits for a new app tab and returns it as a board page. */
  async nextBoard(): Promise<BoardPage> {
    const page = await this.context.waitForEvent("page", {
      predicate: (p) => p.url().includes("options.html"),
    });
    return new BoardPage(page, this.extensionId);
  }
}
