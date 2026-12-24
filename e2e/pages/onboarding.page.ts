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
  }

  /** The choose step's two cards. */
  get choiceCards(): Locator {
    return this.page.locator("button.choice");
  }

  /** The storage step's heading; set-up starts there (PRD §4.1). */
  get storageHeading(): Locator {
    return this.page.getByRole("heading", {
      name: "Where should your tracker live?",
    });
  }

  /** The Google Sheets card on the storage step. */
  get googleCard(): Locator {
    return this.page.getByRole("button", { name: "Google Sheets" });
  }

  /** The Excel file card on the storage step. */
  get excelCard(): Locator {
    return this.page.getByRole("button", { name: "Excel file" });
  }

  /** The Excel choice step's heading: create or open (PRD §4.4). */
  get excelChoiceHeading(): Locator {
    return this.page.getByRole("heading", {
      name: "Start a new tracker or use one you already have?",
    });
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
