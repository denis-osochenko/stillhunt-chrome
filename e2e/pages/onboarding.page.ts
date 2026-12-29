import type { BrowserContext, Locator } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

export const ONBOARDING_PATH = "options.html?onboarding=1";

/** The onboarding view of the options page; the extension opens it by itself on install. */
export class OnboardingPage extends ExtensionPage {
  /** Opens the onboarding view. */
  override async open(): Promise<void> {
    await super.open(ONBOARDING_PATH);
  }

  /** Opens the onboarding view with a stubbed silent sign-in, so it lands on the choose step. */
  async openSignedIn(): Promise<void> {
    await this.page.addInitScript(() => {
      (
        globalThis as unknown as {
          chrome: { identity: { getAuthToken: () => Promise<unknown> } };
        }
      ).chrome.identity.getAuthToken = () =>
        Promise.resolve({ token: "e2e-token" });
    });
    await this.open();
    await this.chooseGoogleSheets();
  }

  /** The first screen's card for a tracker in an Excel file. */
  get excelCard(): Locator {
    return this.page.getByRole("button", { name: /^Excel file/ });
  }

  /** The first screen's card for a tracker in Google Sheets. */
  get googleCard(): Locator {
    return this.page.getByRole("button", { name: /^Google Sheets/ });
  }

  async chooseGoogleSheets(): Promise<void> {
    await this.googleCard.click();
  }

  /** The two cards of the storage step and of the Create or open step. */
  get choiceCards(): Locator {
    return this.page.locator("button.choice");
  }

  /** The gap between the choose step's grid columns, and the cards' side margins and edges. */
  async choiceGeometry(): Promise<{
    gap: number;
    margins: number[];
    rects: { left: number; right: number }[];
  }> {
    return this.page.evaluate(() => {
      const cards = [...document.querySelectorAll("button.choice")];
      const grid = cards[0]?.parentElement;
      return {
        gap: parseFloat(grid ? getComputedStyle(grid).columnGap : "NaN"),
        margins: cards.flatMap((c) => {
          const s = getComputedStyle(c);
          return [parseFloat(s.marginLeft), parseFloat(s.marginRight)];
        }),
        rects: cards.map((c) => {
          const r = c.getBoundingClientRect();
          return { left: r.left, right: r.right };
        }),
      };
    });
  }

  /** Sets the window width. */
  async resize(width: number): Promise<void> {
    await this.page.setViewportSize({ width, height: 800 });
  }

  /** Left edge and width of the page's column (`main`). */
  async column(): Promise<{ left: number; width: number }> {
    return this.page.locator("main").evaluate((m) => {
      const r = m.getBoundingClientRect();
      return { left: r.left, width: r.width };
    });
  }

  /** A button of the current step, by its exact text. */
  button(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }
  /** A step's heading. */
  stepHeading(name: string): Locator {
    return this.page.getByRole("heading", { name });
  }
  /** "Create a new tracker" and "Open an existing tracker". */
  get createNewCard(): Locator {
    return this.page.getByRole("button", { name: "Create a new tracker" });
  }
  get openExistingCard(): Locator {
    return this.page.getByRole("button", { name: "Open an existing tracker" });
  }
  statusMode(name: RegExp): Locator {
    return this.page.getByRole("radio", { name });
  }
  get fileName(): Locator {
    return this.page.getByLabel("File name");
  }
  get alert(): Locator {
    return this.page.getByRole("alert");
  }
  /** Passes the job sites step and the Done step; the tab then shows the board. */
  async finish(): Promise<void> {
    await this.button("Continue").click();
    await this.button("Open board").click();
  }

  /** The sign-in button every step shows. */
  get signInButton(): Locator {
    return this.page.getByRole("button", { name: "Sign in with Google" });
  }

  /** The progress caption above every step, e.g. "Step 1 of 3: ...". */
  get progressCaption(): Locator {
    return this.page.getByText(/^Step \d of 3:/);
  }

  /** Pixels between the bottom of the progress strip and the top of its caption. */
  async captionGap(): Promise<number> {
    const strip = await this.page.locator(".progress .segments").boundingBox();
    const caption = await this.progressCaption.boundingBox();
    if (!strip || !caption)
      throw new Error("progress strip or caption not shown");
    return caption.y - (strip.y + strip.height);
  }

  /** The second sign-in promise. */
  get neverReadsPromise(): Locator {
    return this.page.getByText(
      "It never reads your email, contacts or other files.",
    );
  }

  /** The tab the extension opened on install, or undefined while it has not appeared yet. */
  static findInstalledTab(
    context: BrowserContext,
    extensionId: string,
  ): OnboardingPage | undefined {
    const url = `chrome-extension://${extensionId}/${ONBOARDING_PATH}`;
    const page = context.pages().find((p) => p.url() === url);
    return page ? new OnboardingPage(page, extensionId) : undefined;
  }
}
