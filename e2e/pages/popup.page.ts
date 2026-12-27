import type { Locator } from "@playwright/test";
import { ExtensionPage } from "./extension-page";

/** The toolbar popup: add the current job to the tracker. Opened as a tab, not by a toolbar click. */
export class PopupPage extends ExtensionPage {
  /** Opens the popup. */
  override async open(): Promise<void> {
    await super.open("popup.html");
  }

  get company(): Locator {
    return this.page.getByLabel("Company");
  }
  get title(): Locator {
    return this.page.getByLabel("Title");
  }
  get link(): Locator {
    return this.page.getByLabel("Link");
  }
  get status(): Locator {
    return this.page.getByLabel("Status");
  }
  get salary(): Locator {
    return this.page.getByLabel("Salary");
  }
  get notes(): Locator {
    return this.page.getByLabel("Notes");
  }
  /** The submit button; it reads "Adding…" only while a write is in flight. */
  get addButton(): Locator {
    return this.page.getByRole("button", { name: "Add to tracker" });
  }
  /** The header icon that opens the board. */
  get openBoardButton(): Locator {
    return this.page.getByRole("button", { name: "Open board" });
  }
  /** The confirmation view's heading after a queued add. */
  get queuedConfirmation(): Locator {
    return this.page.getByRole("heading", {
      name: "Saved here. It will be added when the tracker is reachable.",
    });
  }
  get addAnotherButton(): Locator {
    return this.page.getByRole("button", { name: "Add another" });
  }
  /** The setup view's message, shown when no tracker is connected. */
  get setupMessage(): Locator {
    return this.page.getByText("No tracker is set up yet.");
  }
  /**
   * The rendered height of each boxed control of the add form, by name. The band's Company, Title and
   * Link are lines without a box: see `bandEdges`.
   */
  async formControlHeights(): Promise<Record<string, number>> {
    const boxes: Record<string, Locator> = {
      Status: this.status,
      Salary: this.salary,
      Clear: this.page.getByRole("button", { name: "Clear" }),
      "Add to tracker": this.addButton,
    };
    const heights: Record<string, number> = {};
    for (const [name, box] of Object.entries(boxes)) {
      heights[name] = (await box.boundingBox())?.height ?? 0;
    }
    return heights;
  }

  /** The left and right x edge of each band line (the line's own box, not its text). */
  async bandEdges(): Promise<Record<string, { left: number; right: number }>> {
    const lines: Record<string, Locator> = {
      Company: this.company,
      Title: this.title,
      Link: this.link,
    };
    const edges: Record<string, { left: number; right: number }> = {};
    for (const [name, input] of Object.entries(lines)) {
      const line = input.locator(
        "xpath=ancestor::div[contains(@class,'line')]",
      );
      const box = await line.boundingBox();
      edges[name] = {
        left: box?.x ?? -1,
        right: (box?.x ?? 0) + (box?.width ?? 0),
      };
    }
    return edges;
  }

  /** The My details band at the bottom. */
  get details(): Locator {
    return this.page.getByRole("region", { name: "My details" });
  }
  get copyButtons(): Locator {
    return this.details.getByRole("button", { name: /^Copy / });
  }
  copyButton(name: string): Locator {
    return this.details.getByRole("button", { name: `Copy ${name}` });
  }
  /** Edit, or Add while nothing is filled in. */
  detailsLink(name: "Edit" | "Add"): Locator {
    return this.details.getByRole("button", { name, exact: true });
  }
  /** The popup's live region. */
  get announced(): Locator {
    return this.page.getByRole("status").first();
  }
  get addNote(): Locator {
    return this.page.getByRole("button", { name: "Add a note" });
  }

  /** Puts a stand-in clipboard in the popup before it opens; it refuses the texts in `refuse`. */
  async watchClipboard(refuse: string[] = []): Promise<void> {
    await this.page.addInitScript((no) => {
      const copied: string[] = [];
      Object.assign(window, { copied });
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            if (no.includes(text)) throw new Error("refused");
            copied.push(text);
          },
        },
      });
    }, refuse);
  }
  /** What the popup copied, in order. */
  async copied(): Promise<string[]> {
    return this.page.evaluate(
      () => (window as unknown as { copied: string[] }).copied,
    );
  }

  /** Bottom edges of the parts in view, the popup's height, and whether the fields and the details scroll. */
  async detailsLayout(): Promise<{
    popup: number;
    footerBottom: number;
    bandTop: number;
    bandBottom: number;
    fieldsScroll: boolean;
    detailsScroll: boolean;
    /** Distinct tops of the buttons: one per row. */
    rows: number;
  }> {
    await this.page.setViewportSize({ width: 360, height: 600 });
    return this.page.evaluate(() => {
      const box = (selector: string) => {
        const el = document.querySelector(selector);
        if (el === null) throw new Error(`no ${selector}`);
        return { el, rect: el.getBoundingClientRect() };
      };
      const scrolls = ({ el }: { el: Element }) =>
        el.scrollHeight > el.clientHeight;
      const buttons = [...document.querySelectorAll("section.details li")];
      return {
        popup: box("main").rect.height,
        footerBottom: box(".pp-footer").rect.bottom,
        bandTop: box("section.details").rect.top,
        bandBottom: box("section.details").rect.bottom,
        fieldsScroll: scrolls(box("form .body")),
        detailsScroll: scrolls(box("section.details ul")),
        rows: new Set(buttons.map((b) => b.getBoundingClientRect().top)).size,
      };
    });
  }

  /** Sizes the tab like Chrome sizes the popup: 360px wide and as tall as its content. */
  async fitToContent(): Promise<void> {
    await this.page.setViewportSize({ width: 360, height: 600 });
    const height = await this.page.evaluate(() =>
      Math.ceil(
        document.querySelector("main")?.getBoundingClientRect().height ?? 600,
      ),
    );
    await this.page.setViewportSize({ width: 360, height });
  }
  /**
   * Opens the status list and reports whether any part of it lies over the status field:
   * the topmost element at points across the field must belong to the field, not the list.
   */
  async statusListCoversField(): Promise<boolean> {
    await this.status.click();
    await this.page.locator("option:checked").waitFor();
    return this.status.evaluate((select) => {
      const r = select.getBoundingClientRect();
      for (const fx of [0.1, 0.5, 0.9])
        for (const fy of [0.1, 0.5, 0.9]) {
          const top = document.elementFromPoint(
            r.left + r.width * fx,
            r.top + r.height * fy,
          );
          if (top?.closest("option, optgroup, legend")) return true;
        }
      return false;
    });
  }
}
