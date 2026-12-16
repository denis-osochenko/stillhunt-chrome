import fs from "node:fs";
import path from "node:path";
import { Window } from "happy-dom";

export const FIXTURE = path.resolve(__dirname, "../fixtures/linkedin.html");

/** Parse HTML into a fresh happy-dom Document. */
export function parseHTML(html: string): Document {
  const window = new Window();
  window.document.write(html);
  return window.document as unknown as Document;
}

/** Fresh Document parsed from an HTML file (default: the saved LinkedIn results fixture). */
export function loadFixture(file: string = FIXTURE): Document {
  return parseHTML(fs.readFileSync(file, "utf8"));
}
