import type { Locator, Page } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

/** The options page: sheet settings and tracker access. */
export class OptionsPage extends ExtensionPage {
  /** Opens the options page (`#settings` by default, the Settings view). */
  override async open(): Promise<void> {
    await super.open("options.html#settings");
  }

  /** The page itself, for a check across pages. */
  get tab(): Page {
    return this.page;
  }
  /** Goes from the Settings view back to the board. */
  get backToBoard(): Locator {
    return this.page.getByRole("button", { name: "← Board" });
  }
  /** A Settings section by its heading. */
  section(name: string): Locator {
    return this.page.getByRole("heading", { name });
  }
  /** Every Name field of the My details section, in order. */
  get detailNames(): Locator {
    return this.page.getByLabel("Name", { exact: true });
  }
  /** The text of every Name field, in order. */
  async detailNameValues(): Promise<string[]> {
    return this.detailNames.evaluateAll((fields) =>
      fields.map((f) => (f as HTMLInputElement).value),
    );
  }
  /** The Value field of one detail. */
  detailValue(name: string): Locator {
    return this.page.getByLabel(`${name} value`, { exact: true });
  }
  /** The line under the My details list while it says `text`. */
  detailsMessage(text: string | RegExp): Locator {
    return this.page.getByRole("status").filter({ hasText: text });
  }
  /** An error under a row of the My details list. */
  alert(text: string): Locator {
    return this.page.getByRole("alert").filter({ hasText: text });
  }
  /** The Remove button of one detail. */
  removeDetail(name: string): Locator {
    return this.page.getByRole("button", {
      name: `Remove ${name}`,
      exact: true,
    });
  }
  get addDetail(): Locator {
    return this.page.getByRole("button", { name: "Add a detail" });
  }
  get undoDetail(): Locator {
    return this.page.getByRole("button", { name: "Undo", exact: true });
  }
  /** The Value field of a new row that has no saved name yet. */
  get newDetailValue(): Locator {
    return this.page.getByLabel("Value", { exact: true });
  }
  /** The Tracker section's Refresh: a fresh read of the sheet. */
  get refresh(): Locator {
    return this.page.getByRole("button", { name: "Refresh" });
  }
  /** Whether keyboard focus is on the control. */
  async hasFocus(control: Locator): Promise<boolean> {
    return control.evaluate((el) => el === document.activeElement);
  }
  /** How far below the bottom of the sticky bar the top of a section's heading is, in pixels. */
  async gapBelowBar(name: string): Promise<number> {
    const bar = await this.page.getByRole("banner").boundingBox();
    const heading = await this.section(name).boundingBox();
    return (heading?.y ?? -1) - ((bar?.y ?? 0) + (bar?.height ?? 0));
  }
  /** The page's address after the extension's origin. */
  path(): string {
    const url = new URL(this.page.url());
    return url.pathname.slice(1) + url.search + url.hash;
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
