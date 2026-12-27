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
  /** The My details section. */
  get details(): {
    heading: Locator;
    names: Locator;
    name: (n: number) => Locator;
    value: (name: string) => Locator;
    newValue: Locator;
    remove: (name: string) => Locator;
    add: Locator;
    undo: Locator;
    said: Locator;
    errors: Locator;
  } {
    const region = this.page.getByRole("region", { name: "My details" });
    const names = region.getByLabel("Name", { exact: true });
    return {
      heading: region.getByRole("heading", { name: "My details" }),
      names,
      name: (n) => names.nth(n),
      value: (name) => region.getByLabel(`${name} value`, { exact: true }),
      newValue: region.getByLabel("Value", { exact: true }),
      remove: (name) => region.getByRole("button", { name: `Remove ${name}` }),
      add: region.getByRole("button", { name: "Add a detail" }),
      undo: region.getByRole("button", { name: "Undo" }),
      said: region.getByRole("status"),
      errors: region.getByRole("alert").filter({ hasText: /./ }),
    };
  }
  /** Pixels between the fixed header's lower edge and the top of the My details heading. */
  async detailsBelowHeader(): Promise<number> {
    return this.page.evaluate(() => {
      const top = (selector: string) =>
        document.querySelector(selector)?.getBoundingClientRect();
      return (
        (top("#section-my-details")?.top ?? NaN) -
        (top("header.bar")?.bottom ?? NaN)
      );
    });
  }
  /** Leaves the field in focus, like a click on empty space. */
  async leaveField(): Promise<void> {
    await this.page.keyboard.press("Tab");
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
