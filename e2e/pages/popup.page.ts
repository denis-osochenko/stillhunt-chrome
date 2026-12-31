import type { Locator, Page } from "@playwright/test";
import { ExtensionPage } from "./extension-page";
import { StatusPicker } from "./status-picker";

/** The toolbar popup: add the current job to the tracker. Opened as a tab, not by a toolbar click. */
export class PopupPage extends ExtensionPage {
  /** Opens the popup. */
  override async open(): Promise<void> {
    await super.open("popup.html");
  }

  /** The browser page itself. */
  get tab(): Page {
    return this.page;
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
    return this.page.locator("#pf-status");
  }
  get statusPicker(): StatusPicker {
    return new StatusPicker(this.page.locator("main"));
  }
  /** The line under the field about a status that is not in the list yet. */
  get newStatusNote(): Locator {
    return this.page.locator("#pf-new-status");
  }
  get clearFormButton(): Locator {
    return this.page.getByRole("button", { name: "Clear", exact: true });
  }
  /** One press and release in the middle of a control, as a user's click: nothing is waited for or retried. */
  async clickOnce(control: Locator): Promise<void> {
    const box = await control.boundingBox();
    if (!box) throw new Error("the control is not shown");
    await this.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  /** The height of the popup's content. */
  async height(): Promise<number> {
    return this.page
      .locator("main")
      .evaluate((m) => m.getBoundingClientRect().height);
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
      name: /^Saved here\..* will be added when/,
    });
  }
  get addAnotherButton(): Locator {
    return this.page.getByRole("button", { name: "Add another" });
  }
  /** The setup view's message, shown when no tracker is connected. */
  get setupMessage(): Locator {
    return this.page.getByText("No tracker is set up yet.");
  }
  get addNoteButton(): Locator {
    return this.page.getByRole("button", { name: "Add a note" });
  }

  /** The My details band at the foot of the popup. */
  get detailsBand(): Locator {
    return this.page.getByRole("region", { name: "My details" });
  }
  /** Every copy button of the band, in order. */
  get copyButtons(): Locator {
    return this.detailsBand.getByRole("button", { name: /^Copy / });
  }
  copyButton(name: string): Locator {
    return this.detailsBand.getByRole("button", { name: `Copy ${name}` });
  }
  get editDetailsButton(): Locator {
    return this.detailsBand.getByRole("button", { name: "Edit" });
  }
  /** The outcome of a copy, in the place of Edit. */
  copyOutcome(text: string): Locator {
    return this.detailsBand.getByText(text, { exact: true });
  }
  /** What screen readers hear. */
  get announcement(): Locator {
    return this.page.getByRole("status");
  }

  /** The text on the clipboard, read by pasting it into a throw-away field. */
  async pastedText(): Promise<string> {
    const probe = this.page.locator("#e2e-paste");
    await this.page.evaluate(() => {
      const field = document.createElement("textarea");
      field.id = "e2e-paste";
      document.body.append(field);
      field.focus();
    });
    await this.page.keyboard.press("ControlOrMeta+V");
    const text = await probe.inputValue();
    await probe.evaluate((el) => el.remove());
    return text;
  }
  /** From now on the browser refuses to write to the clipboard. */
  async breakClipboard(): Promise<void> {
    await this.page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("denied"));
    });
  }

  /** Vertical extent of the popup's parts, and what each scrolling part shows of its content. */
  async layout(): Promise<{
    popup: number;
    footer: { top: number; bottom: number };
    band: { top: number; bottom: number };
    buttonRows: { shown: number; all: number };
    scrolls: { page: boolean; form: boolean; band: boolean };
  }> {
    return this.page.evaluate(() => {
      const at = (selector: string): Element => {
        const el = document.querySelector(selector);
        if (el === null) throw new Error(`${selector} is not on the page`);
        return el;
      };
      const extent = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      };
      const list = at("section ul");
      const box = extent(list);
      const tops = [...list.querySelectorAll("button")].map(extent);
      const rows = (of: typeof tops) => new Set(of.map((b) => b.top)).size;
      const overflows = (el: Element) => el.scrollHeight > el.clientHeight;
      return {
        popup: at("main").getBoundingClientRect().height,
        footer: extent(at("form footer")),
        band: extent(at("section")),
        buttonRows: {
          shown: rows(
            tops.filter((b) => b.top >= box.top && b.bottom <= box.bottom),
          ),
          all: rows(tops),
        },
        scrolls: {
          page: overflows(document.documentElement),
          form: overflows(at("form > .body")),
          band: overflows(list),
        },
      };
    });
  }
  /** Sizes the tab to the largest popup Chrome shows. */
  async fitToChrome(): Promise<void> {
    await this.page.setViewportSize({ width: 360, height: 600 });
  }
  /** Runs `act` and waits for the popup to close itself. */
  async closedBy(act: () => Promise<void>): Promise<void> {
    await Promise.all([this.page.waitForEvent("close"), act()]);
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
   * Whether any part of the open status list lies over the status field: the topmost element at
   * points across the field must be the field itself.
   */
  async statusListCoversField(): Promise<boolean> {
    await this.statusPicker.list.waitFor();
    return this.status.evaluate((field) => {
      const r = field.getBoundingClientRect();
      for (const fx of [0.1, 0.5, 0.9])
        for (const fy of [0.1, 0.5, 0.9]) {
          const top = document.elementFromPoint(
            r.left + r.width * fx,
            r.top + r.height * fy,
          );
          if (top !== field) return true;
        }
      return false;
    });
  }
}
