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
  /** The fixed outcome line (role=status), empty while idle. */
  get statusLine(): Locator {
    return this.page.getByRole("status");
  }
  get settingsButton(): Locator {
    return this.page.getByRole("button", { name: "Settings" });
  }
  /** The notice shown when Company and Title match a tracker row. */
  get duplicateNotice(): Locator {
    return this.page.locator(".sh-notice", {
      hasText: "Already in your tracker",
    });
  }
  get openSheetButton(): Locator {
    return this.page.getByRole("button", { name: "Open sheet" });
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
   * The rendered height of each field and button of the add form, by name. The Link input sits in a
   * bordered box, so the box is what the user sees and what is measured.
   */
  async formControlHeights(): Promise<Record<string, number>> {
    const boxes: Record<string, Locator> = {
      Company: this.company,
      Title: this.title,
      Link: this.link.locator(".."),
      Status: this.status,
      Salary: this.salary,
      "Add a note": this.page.getByRole("button", { name: "Add a note" }),
      Clear: this.page.getByRole("button", { name: "Clear" }),
      "Add to tracker": this.addButton,
    };
    const heights: Record<string, number> = {};
    for (const [name, box] of Object.entries(boxes)) {
      heights[name] = (await box.boundingBox())?.height ?? 0;
    }
    return heights;
  }
}
