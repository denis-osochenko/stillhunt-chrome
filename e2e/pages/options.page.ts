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
  /** The theme the page paints with (`data-theme` on <html>). */
  async theme(): Promise<string | undefined> {
    return this.page.evaluate(() => document.documentElement.dataset["theme"]);
  }
}
