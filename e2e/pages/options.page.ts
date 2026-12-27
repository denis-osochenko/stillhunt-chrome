import type { Locator } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

/** The options page: sheet settings and tracker access. */
export class OptionsPage extends ExtensionPage {
  /** Opens the options page (`#settings` by default, the Settings view). */
  override async open(): Promise<void> {
    await super.open("options.html#settings");
  }

  /** The My details section: its fields by the detail's saved name, its messages. */
  readonly details = {
    heading: this.page.getByRole("heading", { name: "My details" }),
    names: this.page.getByLabel("Name", { exact: true }),
    value: (name: string): Locator =>
      this.page.getByLabel(`${name} value`, { exact: true }),
    /** The value field of a new row. */
    newValue: this.page.getByLabel("Value", { exact: true }),
    remove: (name: string): Locator =>
      this.page.getByRole("button", { name: `Remove ${name}`, exact: true }),
    add: this.page.getByRole("button", { name: "Add a detail" }),
    undo: this.page.getByRole("button", { name: "Undo" }),
    message: (text: string): Locator =>
      this.page.getByRole("alert").or(this.page.getByRole("status")).filter({
        hasText: text,
      }),
  };
  /** The name field of the row that holds `name`. */
  async nameField(name: string): Promise<Locator> {
    // Before the list has loaded no row has the name, and `nth(-1)` is the last one.
    await this.details.value(name).waitFor();
    const at = (await this.detailNames()).indexOf(name);
    return this.details.names.nth(at);
  }
  /** The names in the list, in order. */
  async detailNames(): Promise<string[]> {
    return this.details.names.evaluateAll((all) =>
      all.map((e) => (e as HTMLInputElement).value),
    );
  }
  /** Distance of the My details heading from the bottom of the fixed header, in pixels. */
  async detailsBelowHeader(): Promise<number> {
    const heading = await this.details.heading.boundingBox();
    const header = await this.page.getByRole("banner").boundingBox();
    return (heading?.y ?? -1) - ((header?.y ?? 0) + (header?.height ?? 0));
  }
  /** The part of the address after `options.html`. */
  address(): string {
    return this.page.url().split("options.html")[1] ?? "";
  }
  async disconnect(): Promise<void> {
    await this.page
      .getByRole("button", { name: "Sign out and disconnect" })
      .click();
  }
  /** Goes to the My details section in the page that is open, as the popup's Edit does. */
  async goToMyDetails(): Promise<void> {
    await this.askForFreshCopy();
    await this.page.evaluate(() => {
      location.hash = "#settings/my-details";
    });
  }
  async reload(): Promise<void> {
    await this.page.reload();
  }
  async goBack(): Promise<void> {
    await this.page.goBack();
  }
  async close(): Promise<void> {
    await this.page.close({ runBeforeUnload: false });
  }
  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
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
          (r[0]?.left ?? 0) - t.left - border,
          (r[1]?.left ?? 0) - (r[0]?.right ?? 0),
          (r[2]?.left ?? 0) - (r[1]?.right ?? 0),
          t.right - border - (r[2]?.right ?? 0),
        ].map((n) => Math.round(n));
      });
  }
  /** The theme the page paints with (`data-theme` on <html>). */
  async theme(): Promise<string | undefined> {
    return this.page.evaluate(() => document.documentElement.dataset["theme"]);
  }
  /** Width and height of a Settings select, by its id. */
  async selectBox(id: string): Promise<{ width: number; height: number }> {
    return this.page.locator(`select#${id}`).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { width: Math.round(r.width), height: Math.round(r.height) };
    });
  }
  /** Width and height of the Theme track. */
  async themeTrackBox(): Promise<{ width: number; height: number }> {
    return this.page
      .getByRole("radiogroup", { name: "Theme" })
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { width: Math.round(r.width), height: Math.round(r.height) };
      });
  }
  /** Width of the Column order list. */
  async columnOrderWidth(): Promise<number> {
    return this.page
      .getByRole("list", { name: "Column order" })
      .evaluate((el) => Math.round(el.getBoundingClientRect().width));
  }

  /** The Job sites section: one switch per site, the safety note and the two GitHub links. */
  get jobSites(): {
    heading: Locator;
    linkedinSwitch: Locator;
    safetyNote: Locator;
    requestLink: Locator;
    addLink: Locator;
  } {
    return {
      heading: this.section("Job sites"),
      linkedinSwitch: this.page.getByRole("switch", { name: "LinkedIn" }),
      safetyNote: this.page.getByText("Is it safe?"),
      requestLink: this.page.locator(
        'a[href*="issues/new?template=job_site_request.yml"]',
      ),
      addLink: this.page.locator(
        'a[href*="CONTRIBUTING.md#adding-a-job-site"]',
      ),
    };
  }
}
