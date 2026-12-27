import type { BrowserContext, Page } from "@playwright/test";
import { BoardPage } from "./board.page";
import type { OptionsPage } from "./options.page";
import { PopupPage } from "./popup.page";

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

  /** Waits for the onboarding tab the install opens (up to 10 s), then closes every app tab, so a later "open" cannot race it. */
  async closeAll(): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (this.open().length === 0 && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 100));
    for (const p of this.open()) await p.close();
  }

  /** Closes every app tab but this page's. */
  async closeAllBut(kept: OptionsPage): Promise<void> {
    for (const p of this.open()) if (!kept.shownIn(p)) await p.close();
  }

  /** One more popup on a page of its own: a popup closes its page when it leads elsewhere. */
  async newPopup(): Promise<PopupPage> {
    const popup = new PopupPage(await this.context.newPage(), this.extensionId);
    await popup.open();
    return popup;
  }

  /** Waits for a new app tab and returns it as a board page. */
  async nextBoard(): Promise<BoardPage> {
    const page = await this.context.waitForEvent("page", {
      predicate: (p) => p.url().includes("options.html"),
    });
    return new BoardPage(page, this.extensionId);
  }
}
