import type { CDPSession, Locator, Page } from "@playwright/test";

/** The search results URL; the fixture's network rule serves a local copy and aborts everything else. */
export const SEARCH_URL = "https://www.linkedin.com/jobs/search/";

/** The LinkedIn results page with the content script's decorations. */
export class LinkedInJobsPage {
  /** The isolated-world session, found on first use and reused. */
  private isolatedWorld?: Promise<{ cdp: CDPSession; contextId: number }>;

  constructor(
    private readonly page: Page,
    private readonly pageErrors: string[],
  ) {}

  /** Navigates to the search results URL. */
  async goto(): Promise<void> {
    await this.page.goto(SEARCH_URL);
  }

  /** Console and page errors collected since the page opened. */
  get errors(): string[] {
    return this.pageErrors;
  }

  /** The refresh button the content script injects. */
  get refreshButton(): Locator {
    return this.page.locator(".sh-refresh");
  }

  /** One host per status reason pill. */
  get reasons(): Locator {
    return this.page.locator(".sh-reason");
  }

  /** Cards LinkedIn renders dim (Viewed/Saved marks) that carry no tracker at all. */
  get strongDimmed(): Locator {
    return this.page.locator(".sh-dim-strong");
  }

  /** The tracker's own results container. */
  get container(): Locator {
    return this.page.locator(".sh-container");
  }

  /** The CSS `order` of every card in the container, in DOM order. */
  async listOrders(): Promise<string[]> {
    return this.container.evaluate((list) =>
      [...list.children].map((c) => getComputedStyle(c).order),
    );
  }

  /** The page's visible text; pill text lives in closed shadow roots and never appears here. */
  async bodyText(): Promise<string> {
    return this.page.evaluate(() => document.body.innerText);
  }

  /** Reads a storage area from the isolated content-script world; the tracker storage must not answer there. */
  async isolatedStorageKeys(
    area: "local" | "sync",
  ): Promise<{ keys?: string[]; error?: string }> {
    const value = (await this.isolatedWorldEval(
      `chrome.storage.${area}.get(null).then(
        (v) => ({ keys: Object.keys(v) }),
        (e) => ({ error: String(e) }),
      )`,
    )) as { keys?: string[]; error?: string };
    return value;
  }

  /** Reads storage.session from the isolated world; the content script's page copy stays readable. */
  async isolatedSessionReadable(): Promise<string> {
    return (await this.isolatedWorldEval(
      `chrome.storage.session.get(null).then(() => "ok", (e) => String(e))`,
    )) as string;
  }

  private async isolatedWorldEval(expression: string): Promise<unknown> {
    this.isolatedWorld ??= this.findIsolatedWorld();
    const { cdp, contextId } = await this.isolatedWorld;
    const { result } = await cdp.send("Runtime.evaluate", {
      contextId,
      awaitPromise: true,
      returnByValue: true,
      expression,
    });
    return result.value;
  }

  private async findIsolatedWorld(): Promise<{
    cdp: CDPSession;
    contextId: number;
  }> {
    const cdp = await this.page.context().newCDPSession(this.page);
    const found = new Promise<number>((resolve) => {
      cdp.on("Runtime.executionContextCreated", ({ context: c }) => {
        if (
          c.auxData?.type === "isolated" &&
          c.origin.startsWith("chrome-extension://")
        )
          resolve(c.id);
      });
    });
    await cdp.send("Runtime.enable");
    return { cdp, contextId: await found };
  }
}
