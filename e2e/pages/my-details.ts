import type { Locator, Page } from "@playwright/test";

/** A detail as a page shows it. */
export interface ShownDetail {
  name: string;
  value: string;
}

/** The My details band at the foot of the popup, with a stand-in for the clipboard. */
export class DetailsBand {
  constructor(private readonly page: Page) {}

  /** Records what is written to the clipboard; call before the popup opens. */
  async stubClipboard(): Promise<void> {
    await this.page.addInitScript(() => {
      const scope = globalThis as unknown as {
        copied: string[];
        copyFails: boolean;
      };
      scope.copied = [];
      scope.copyFails = false;
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            if (scope.copyFails) throw new Error("refused");
            scope.copied.push(text);
          },
        },
      });
    });
  }
  /** Everything copied so far. */
  async copied(): Promise<string[]> {
    return this.page.evaluate(
      () => (globalThis as unknown as { copied: string[] }).copied,
    );
  }
  async failCopies(on: boolean): Promise<void> {
    await this.page.evaluate((fails) => {
      (globalThis as unknown as { copyFails: boolean }).copyFails = fails;
    }, on);
  }

  get heading(): Locator {
    return this.page.getByRole("heading", { name: "My details" });
  }
  /** The copy buttons, in order. */
  get buttons(): Locator {
    return this.page.getByRole("button", { name: /^Copy / });
  }
  button(name: string): Locator {
    return this.page.getByRole("button", { name: `Copy ${name}`, exact: true });
  }
  get edit(): Locator {
    return this.page.getByRole("button", { name: "Edit", exact: true });
  }
  get add(): Locator {
    return this.page.getByRole("button", { name: "Add", exact: true });
  }
  /** What the popup announces. */
  get status(): Locator {
    return this.page.getByRole("status").first();
  }

  /** Bottom edges of the form's footer and of the band, and the height of the popup's content. */
  async layout(): Promise<{ footer: number; band: number; popup: number }> {
    const bottom = async (l: Locator) => {
      const box = await l.boundingBox();
      return (box?.y ?? NaN) + (box?.height ?? NaN);
    };
    return {
      footer: await bottom(
        this.page.getByRole("button", { name: "Add to tracker" }),
      ),
      band: await bottom(this.page.getByRole("region", { name: "My details" })),
      popup: await this.page.evaluate(
        () => document.documentElement.scrollHeight,
      ),
    };
  }
}

/** The My details section of Settings. */
export class DetailsSection {
  constructor(private readonly page: Page) {}

  get heading(): Locator {
    return this.page.getByRole("heading", { name: "My details" });
  }
  private get section(): Locator {
    return this.page.getByRole("region", { name: "My details" });
  }
  get names(): Locator {
    return this.section.getByLabel("Name", { exact: true });
  }
  /** The Name field of the nth detail, from 0. */
  name(index: number): Locator {
    return this.names.nth(index);
  }
  /** The value field of a saved detail; without a name, that of a new row. */
  value(name?: string): Locator {
    return this.section.getByLabel(name ? `${name} value` : "Value", {
      exact: true,
    });
  }
  removeButton(name: string): Locator {
    return this.section.getByRole("button", {
      name: `Remove ${name}`,
      exact: true,
    });
  }
  get addButton(): Locator {
    return this.section.getByRole("button", { name: "Add a detail" });
  }
  get undoButton(): Locator {
    return this.section.getByRole("button", { name: "Undo" });
  }
  get buttons(): Locator {
    return this.section.getByRole("button");
  }
  get fields(): Locator {
    return this.section.getByRole("textbox");
  }
  /** Opens the context menu on a field. As on Linux, the menu takes the end of the press: the page hears only its start. */
  async openMenuOn(field: Locator): Promise<void> {
    await field.dispatchEvent("pointerdown", { button: 2, bubbles: true });
    await field.dispatchEvent("contextmenu", { button: 2, bubbles: true });
  }
  /** A message of the section, wherever it stands. */
  message(text: string | RegExp): Locator {
    return this.section
      .getByRole("alert")
      .or(this.section.getByRole("status"))
      .filter({ hasText: text });
  }
  /** The rows of the read-only list. */
  get rows(): Locator {
    return this.section.getByRole("listitem");
  }

  /** The list as its fields show it. */
  async shown(): Promise<ShownDetail[]> {
    return this.section.getByRole("listitem").evaluateAll((items) =>
      items.map((li) => {
        const [name, value] = li.querySelectorAll("input");
        return { name: name?.value ?? "", value: value?.value ?? "" };
      }),
    );
  }
  /** Distance from the top of the window to the section's heading, and to the bottom of the fixed header. */
  async headingPlace(): Promise<{ heading: number; header: number }> {
    const heading = await this.heading.boundingBox();
    const bar = await this.page.getByRole("banner").boundingBox();
    return {
      heading: heading?.y ?? NaN,
      header: (bar?.y ?? NaN) + (bar?.height ?? NaN),
    };
  }
}
