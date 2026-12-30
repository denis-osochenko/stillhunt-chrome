import type { Locator, Page } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

/** The options page: sheet settings and tracker access. */
export class OptionsPage extends ExtensionPage {
  /** Opens the options page (`#settings` by default, the Settings view). */
  override async open(): Promise<void> {
    await super.open("options.html#settings");
  }

  /** The browser page itself. */
  get tab(): Page {
    return this.page;
  }

  /** Goes from the Settings view back to the board. */
  get backToBoard(): Locator {
    return this.page.getByRole("button", { name: "← Board" });
  }
  /** Opens Settings again from the board, in the same tab. */
  async reopenSettings(): Promise<void> {
    await this.page.getByRole("button", { name: "Settings" }).click();
  }
  /** A Settings section by its heading. */
  section(name: string): Locator {
    return this.page.getByRole("heading", { name });
  }
  /** The My details section: a Name and a Value field per detail. */
  get myDetails(): {
    heading: Locator;
    names: Locator;
    value: (name: string) => Locator;
    newValue: Locator;
    removeButton: (name: string) => Locator;
    undoButton: Locator;
    addButton: Locator;
    message: (text: string) => Locator;
  } {
    return {
      heading: this.section("My details"),
      names: this.page.getByRole("textbox", { name: "Name", exact: true }),
      value: (name) =>
        this.page.getByRole("textbox", { name: `${name} value` }),
      newValue: this.page.getByRole("textbox", { name: "Value", exact: true }),
      removeButton: (name) =>
        this.page.getByRole("button", { name: `Remove ${name}` }),
      undoButton: this.page.getByRole("button", { name: "Undo" }),
      addButton: this.page.getByRole("button", { name: "Add a detail" }),
      message: (text) => this.page.getByText(text, { exact: true }),
    };
  }
  /** Types into a field and leaves it with Tab, which saves it. */
  async fillAndLeave(field: Locator, text: string): Promise<void> {
    await field.fill(text);
    await field.press("Tab");
  }
  /** Pixels between the sticky header and the top of an element below it; negative when it is covered. */
  async belowHeader(target: Locator): Promise<number> {
    const header = await this.page.getByRole("banner").boundingBox();
    const box = await target.boundingBox();
    return (box?.y ?? NaN) - ((header?.y ?? NaN) + (header?.height ?? NaN));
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
