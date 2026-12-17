import { ExtensionPage } from "./extension-page";

/** The options page: sheet settings and tracker access. */
export class OptionsPage extends ExtensionPage {
  /** Opens the options page. */
  override async open(): Promise<void> {
    await super.open("options.html");
  }
}
