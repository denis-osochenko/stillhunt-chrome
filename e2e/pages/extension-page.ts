import type { Locator, Page } from "@playwright/test";

/** Base for pages the extension serves itself (options, onboarding): opened by URL, never by a toolbar click. */
export class ExtensionPage {
  constructor(
    protected readonly page: Page,
    protected readonly extensionId: string,
  ) {}

  /** Opens an extension page by path, e.g. `options.html?onboarding=1`. */
  async open(path: string): Promise<void> {
    await this.page.goto(`chrome-extension://${this.extensionId}/${path}`);
  }

  /** The page's first h2; onboarding steps announce their heading. */
  get heading(): Locator {
    return this.page.locator("h2").first();
  }

  /** Computed outline style of the heading; a script-focused heading must not draw a ring. */
  async headingOutline(): Promise<string> {
    return this.heading.evaluate((h) => getComputedStyle(h).outlineStyle);
  }

  /**
   * Measures freshly created empty alert/status live regions: they stay in the page
   * while empty so their text is announced when it appears, but must take no space
   * and draw no border.
   */
  async measureLiveRegions(): Promise<
    { role: string; height: number; border: string }[]
  > {
    return this.page.evaluate(() =>
      ["alert", "status"].map((role) => {
        const p = document.createElement("p");
        p.setAttribute("role", role);
        document.querySelector("main")?.append(p);
        const s = getComputedStyle(p);
        return {
          role,
          height: p.getBoundingClientRect().height,
          border: s.borderLeftWidth,
        };
      }),
    );
  }
}
