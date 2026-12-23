import type { BrowserContext, Locator } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

export const ONBOARDING_PATH = "options.html?onboarding=1";

/** The onboarding view of the options page; the extension opens it by itself on install. */
export class OnboardingPage extends ExtensionPage {
  /** Opens the onboarding view. */
  override async open(): Promise<void> {
    await super.open(ONBOARDING_PATH);
  }

  /** A card of the storage choice, the first step. */
  storageCard(name: "Excel file" | "Google Sheets"): Locator {
    return this.page.getByRole("button", { name: new RegExp(`^${name}`) });
  }

  /**
   * The system file dialogs hand out files of the extension's own private file
   * system, under the proposed name: real handles, no dialog to click through.
   */
  async useBrowserFiles(): Promise<void> {
    await this.page.addInitScript(() => {
      Object.assign(window, {
        showSaveFilePicker: async (o: { suggestedName: string }) => {
          const root = await navigator.storage.getDirectory();
          return root.getFileHandle(o.suggestedName, { create: true });
        },
      });
    });
  }

  /** The tracker's file name on the done step. */
  fileName(name: string): Locator {
    return this.page.getByText(name, { exact: true });
  }

  /** Creates a new Excel tracker named `name`, through to the done step. */
  async createExcelTracker(name: string): Promise<void> {
    await this.storageCard("Excel file").click();
    await this.page
      .getByRole("button", { name: /Create a new tracker/ })
      .click();
    await this.page.getByLabel("File name").fill(name);
    await this.page
      .getByRole("button", { name: "Choose where to save" })
      .click();
    await this.page.getByRole("button", { name: "Continue" }).click();
  }

  /** The content of a file made through `useBrowserFiles`. */
  async readBrowserFile(name: string): Promise<Uint8Array> {
    const bytes = await this.page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const data = await (await root.getFileHandle(file)).getFile();
      return Array.from(new Uint8Array(await data.arrayBuffer()));
    }, name);
    return new Uint8Array(bytes);
  }

  /** Another program saves the file. */
  async writeBrowserFile(name: string, bytes: Uint8Array): Promise<void> {
    await this.page.evaluate(
      async ({ file, data }) => {
        const root = await navigator.storage.getDirectory();
        const handle = await root.getFileHandle(file, { create: true });
        const out = await handle.createWritable();
        await out.write(new Uint8Array(data));
        await out.close();
      },
      { file: name, data: Array.from(bytes) },
    );
  }

  async removeBrowserFile(name: string): Promise<void> {
    await this.page.evaluate(async (file) => {
      await (await navigator.storage.getDirectory()).removeEntry(file);
    }, name);
  }

  /** Opens the onboarding view with a stubbed silent sign-in; Google Sheets then lands on the choose step. */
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
    await this.storageCard("Google Sheets").click();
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
