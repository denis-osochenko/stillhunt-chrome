import { expect, type BrowserContext, type Locator } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

export const ONBOARDING_PATH = "options.html?onboarding=1";

/** The onboarding view of the options page; the extension opens it by itself on install. */
export class OnboardingPage extends ExtensionPage {
  /** Opens the onboarding view. */
  override async open(): Promise<void> {
    await super.open(ONBOARDING_PATH);
  }

  /**
   * Opens the onboarding view with a stubbed silent sign-in, then picks Google Sheets on the storage step,
   * so it lands on the choose step.
   */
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
    await this.chooseGoogle();
    await expect(this.heading).toHaveText(
      "Start a new tracker or use one you already have?",
    );
  }

  /** Picks the Google Sheets card of the storage step, which leads to sign-in. */
  async chooseGoogle(): Promise<void> {
    await this.page
      .locator("button.choice", { hasText: "Google Sheets" })
      .click();
  }

  /** Picks the Excel file card of the storage step. */
  async chooseExcel(): Promise<void> {
    await this.page.locator("button.choice", { hasText: "Excel file" }).click();
  }

  /** Picks "Create a new tracker" on the Excel choice step. */
  async chooseCreate(): Promise<void> {
    await this.page
      .getByRole("button", { name: /^Create a new tracker/ })
      .click();
  }

  /** Picks "Open an existing tracker" on the Excel choice step. */
  async chooseOpen(): Promise<void> {
    await this.page
      .getByRole("button", { name: /^Open an existing tracker/ })
      .click();
  }

  /** Selects a status mode on the new Excel tracker form. */
  async statusMode(mode: "history" | "single"): Promise<void> {
    const name = mode === "history" ? /^Status history/ : /^One status per job/;
    await this.page.getByRole("radio", { name }).check();
  }

  /** The File name field of the new Excel tracker form. */
  get fileName(): Locator {
    return this.page.getByLabel("File name");
  }

  /** The new Excel tracker form's save button. */
  get chooseWhereToSave(): Locator {
    return this.page.getByRole("button", { name: "Choose where to save" });
  }

  /** The Use this file button of the preview step. */
  get useThisFile(): Locator {
    return this.page.getByRole("button", { name: "Use this file" });
  }

  /** The job sites step's Continue. */
  get continueButton(): Locator {
    return this.page.getByRole("button", { name: "Continue" });
  }

  /** The done step's Open board. */
  get openBoardButton(): Locator {
    return this.page.getByRole("button", { name: "Open board" });
  }

  /** The Back button of the current step. */
  get backButton(): Locator {
    return this.page.getByRole("button", { name: "Back", exact: true });
  }

  /** The choose step's two cards. */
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
