import type { Locator } from "@playwright/test";

/**
 * The status field (any-status HLD §3.5): closed, a button; open, a combobox with a list of options.
 * `scope` is what holds one field: the page, the card panel, the add dialog or the card menu's fly-out.
 */
export class StatusPicker {
  constructor(private readonly scope: Locator) {}

  /** The closed field. */
  get button(): Locator {
    return this.scope.locator('button[aria-haspopup="listbox"]');
  }
  /** The text box of the open field. */
  get box(): Locator {
    return this.scope.getByRole("combobox");
  }
  get list(): Locator {
    return this.scope.getByRole("listbox", { name: "Statuses" });
  }
  get options(): Locator {
    return this.list.getByRole("option");
  }
  /** A status that exists. */
  option(label: string): Locator {
    return this.list.getByRole("option", { name: label, exact: true });
  }
  /** The row that adds `name` under a category. */
  addRow(name: string, category: string): Locator {
    return this.option(`Add ${name} under ${category}`);
  }

  async open(): Promise<void> {
    await this.button.click();
    await this.list.waitFor();
  }

  /** The width the box's placeholder needs, and the width it has. */
  async placeholderWidth(): Promise<{ needs: number; has: number }> {
    return this.box.evaluate((el) => {
      const box = el as HTMLInputElement;
      const font = getComputedStyle(box, "::placeholder");
      const pen = document.createElement("canvas").getContext("2d");
      if (pen === null) throw new Error("no canvas");
      pen.font = `${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
      const { paddingLeft, paddingRight } = getComputedStyle(box);
      return {
        needs: pen.measureText(box.placeholder).width,
        has:
          box.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight),
      };
    });
  }

  /** Where the list is drawn, its border and scroll bar included, and whether it has to scroll. */
  async listExtent(): Promise<{
    left: number;
    top: number;
    right: number;
    bottom: number;
    scrolls: boolean;
  }> {
    return this.list.evaluate((listbox) => {
      const frame = listbox.parentElement as HTMLElement;
      const r = frame.getBoundingClientRect();
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        scrolls: frame.scrollHeight > frame.clientHeight,
      };
    });
  }
}
