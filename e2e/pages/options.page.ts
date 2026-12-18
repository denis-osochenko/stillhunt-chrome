import type { Locator } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

/** The options page: sheet settings and tracker access. */
export class OptionsPage extends ExtensionPage {
  /** Opens the options page (`#settings` by default, the Settings view). */
  override async open(): Promise<void> {
    await super.open("options.html#settings");
  }

  /** Goes from the Settings view back to the board. */
  get backToBoard(): Locator {
    return this.page.getByRole("button", { name: "← Board" });
  }
  /** A Settings section by its heading. */
  section(name: string): Locator {
    return this.page.getByRole("heading", { name });
  }
  /** One of the theme choices of the Appearance section. */
  themeChoice(name: "System" | "Light" | "Dark"): Locator {
    return this.page.getByRole("radio", { name });
  }
  /** Pixels around and between the theme choices: [left inset, gap, gap, right inset] inside their track. */
  async themeSpacing(): Promise<number[]> {
    return this.page
      .getByRole("radiogroup", { name: "Theme" })
      .evaluate((track) => {
        const t = track.getBoundingClientRect();
        const b = getComputedStyle(track).borderLeftWidth;
        const border = parseFloat(b);
        const r = [...track.querySelectorAll('[role="radio"]')].map((e) =>
          e.getBoundingClientRect(),
        );
        return [
          r[0]!.left - t.left - border,
          r[1]!.left - r[0]!.right,
          r[2]!.left - r[1]!.right,
          t.right - border - r[2]!.right,
        ].map((n) => Math.round(n));
      });
  }
  /** The theme the page paints with (`data-theme` on <html>). */
  async theme(): Promise<string | undefined> {
    return this.page.evaluate(() => document.documentElement.dataset["theme"]);
  }
}
