import { DAY_LABEL, WINDOWS } from "./strings";
import { DATE_RADIO, DROPDOWN } from "./selectors";
import { searchWithin } from "./url";

/** The open date filter and the choices the extension adds to it. */
export interface DateMenu {
  /** Every row in the dropdown, top to bottom. */
  options: { label: string; row: Element }[];
  /** The added choices, in display order; `url` is the search each one opens. */
  choices: { label: string; url: string }[];
  /** The row the added choices go before; null = at the end. */
  before: Element | null;
}

const labelOf = (radio: Element): string =>
  radio.getAttribute("aria-label") ?? "";

/** LinkedIn's open "Date posted" dropdown on the results page, or null. */
export function findDateMenu(doc: Document, href: string): DateMenu | null {
  const day = [...doc.querySelectorAll(DATE_RADIO)].find(
    (r) => labelOf(r) === DAY_LABEL,
  );
  const dropdown = day?.closest(DROPDOWN);
  if (!day || !dropdown) return null;
  const radios = [...dropdown.querySelectorAll(DATE_RADIO)];
  // A row is the largest box that holds one radio; its parent holds them all.
  let dayRow = day;
  while (
    dayRow.parentElement &&
    dayRow !== dropdown &&
    dayRow.parentElement.querySelectorAll(DATE_RADIO).length === 1
  )
    dayRow = dayRow.parentElement;
  const list = dayRow.parentElement;
  if (!list || !dropdown.contains(list)) return null;

  const options: DateMenu["options"] = [];
  for (const row of list.children) {
    const radio = radios.find((r) => row.contains(r));
    if (radio) options.push({ label: labelOf(radio), row });
  }
  const choices: DateMenu["choices"] = [];
  for (const { label, days } of WINDOWS) {
    const url = searchWithin(href, days);
    if (url) choices.push({ label, url });
  }
  if (options.length < 2 || choices.length === 0) return null;
  // LinkedIn moves the ticked choice to the top; the new ones stay with the unticked rest.
  return {
    options,
    choices,
    before: options[0]?.row === dayRow ? null : dayRow,
  };
}
