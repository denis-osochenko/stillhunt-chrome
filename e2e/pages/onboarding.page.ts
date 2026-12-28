import type { BrowserContext, Locator, Page } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

export const ONBOARDING_PATH = "options.html?onboarding=1";

/** The onboarding view of the options page; the extension opens it by itself on install. */
export class OnboardingPage extends ExtensionPage {
  /** Opens the onboarding view. */
  override async open(): Promise<void> {
    await super.open(ONBOARDING_PATH);
  }

  /** Opens the onboarding view with a stubbed silent sign-in and takes Google Sheets, so it lands on the choose step. */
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
    await this.storage("Google Sheets").click();
    await this.page.getByText("Wrong Google account?").waitFor();
  }

  /** The browser page itself, for its file dialogs. */
  get tab(): Page {
    return this.page;
  }

  /** One of the two storage cards. */
  storage(name: "Excel file" | "Google Sheets"): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  /** A button of the step on screen. */
  button(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  get fileName(): Locator {
    return this.page.getByLabel("File name");
  }

  /** The error or notice of the step. */
  get alert(): Locator {
    return this.page.getByRole("alert");
  }

  /** From the choice of a job site to the board. */
  async finish(): Promise<void> {
    await this.button("Continue").click();
    await this.button("Open board").click();
    await this.page.getByRole("main", { name: "Board" }).waitFor();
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

  /** The sign-in step's button. */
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
