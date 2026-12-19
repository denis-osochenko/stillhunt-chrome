import fs from "node:fs";
import path from "node:path";
import { Window } from "happy-dom";

export const FIXTURE = path.resolve(
  __dirname,
  "../fixtures/linkedin/default.html",
);

/** Parse HTML into a fresh happy-dom Document. */
export function parseHTML(html: string): Document {
  const window = new Window();
  window.document.write(html);
  return window.document as unknown as Document;
}

const htmlCache = new Map<string, string>();

/** Fresh Document parsed from an HTML file (default: the saved LinkedIn results fixture); the file is read once. */
export function loadFixture(file: string = FIXTURE): Document {
  let html = htmlCache.get(file);
  if (html === undefined) {
    html = fs.readFileSync(file, "utf8");
    htmlCache.set(file, html);
  }
  return parseHTML(html);
}
