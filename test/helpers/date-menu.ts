import path from "node:path";
import { loadFixture } from "./dom";
import { must } from "./must";

const FILE = path.resolve(__dirname, "../fixtures/linkedin/date-menu.html");

export const RESULTS_URL =
  "https://www.linkedin.com/jobs/search-results/?keywords=Head%20of%20Engineering&geoId=102560051";

const radio = (doc: Document, label: string): HTMLInputElement =>
  must(doc.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`));

export const dateRow = (doc: Document, label: string): Element =>
  must(radio(doc, label).parentElement?.parentElement?.parentElement);

/** The open Date posted dropdown; LinkedIn shows the `ticked` choice first, adding a row for a custom one. */
export function dateMenuPage(ticked?: string): Document {
  const doc = loadFixture(FILE);
  if (ticked === undefined) return doc;
  let row = doc.querySelector(`input[aria-label="${ticked}"]`)
    ? dateRow(doc, ticked)
    : null;
  if (!row) {
    row = dateRow(doc, "Past week").cloneNode(true) as Element;
    must(row.querySelector("input")).setAttribute("aria-label", ticked);
    must(row.querySelector("span")).textContent = ticked;
  }
  must(dateRow(doc, "Past month").parentElement).prepend(row);
  radio(doc, ticked).checked = true;
  return doc;
}

/** The choices in the dropdown, top to bottom, as the user reads them. */
export const dateLabels = (doc: Document): string[] =>
  [...doc.querySelectorAll("[popover] p span")].map((s) => s.textContent ?? "");
