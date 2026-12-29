import type { Locator } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

/** The My details section of Settings (my-details PRD §6), found by its names on screen (§13.2). */
export class DetailsPage extends ExtensionPage {
  /** Opens Settings at the top, as the board's Settings button does. */
  override async open(): Promise<void> {
    await super.open("options.html#settings");
  }

  async reload(): Promise<void> {
    await this.page.reload();
  }

  get sectionHeading(): Locator {
    return this.page.getByRole("heading", { name: "My details", exact: true });
  }
  private get section(): Locator {
    return this.page.locator("section").filter({ has: this.sectionHeading });
  }
  /** Every row's name field, in order. */
  get names(): Locator {
    return this.section.getByLabel("Name", { exact: true });
  }
  value(name: string): Locator {
    return this.section.getByLabel(`${name} value`, { exact: true });
  }
  removeButton(name: string): Locator {
    return this.section.getByRole("button", {
      name: `Remove ${name}`,
      exact: true,
    });
  }
  get addDetailButton(): Locator {
    return this.section.getByRole("button", {
      name: "Add a detail",
      exact: true,
    });
  }
  /** The value field of a new row, which has no saved name yet. */
  get newValue(): Locator {
    return this.section.getByLabel("Value", { exact: true });
  }
  get undoButton(): Locator {
    return this.section.getByRole("button", { name: "Undo", exact: true });
  }
  /** A message of Settings: in an element with the role `status` or `alert`. */
  message(text: string): Locator {
    return this.page
      .getByRole("status")
      .or(this.page.getByRole("alert"))
      .filter({ hasText: text })
      .first();
  }

  /** Presses a key wherever the focus is. */
  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
  }
  /** Types wherever the focus is. */
  async type(text: string): Promise<void> {
    await this.page.keyboard.type(text);
  }

  /** Types a value and saves it with Enter. */
  async saveValue(name: string, value: string): Promise<void> {
    await this.value(name).fill(value);
    await this.value(name).press("Enter");
  }
}
