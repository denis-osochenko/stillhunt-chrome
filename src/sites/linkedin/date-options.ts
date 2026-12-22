import { findDateMenu, type DateMenu } from "./date-menu";
import { isEnglish } from "./selectors";

const OWN_CLASS = "sh-date-option";

/** A copy of LinkedIn's own row, so it looks native whatever its class names are today. */
function buildRow(
  template: { label: string; row: Element },
  choice: { label: string; url: string },
  navigate: (url: string) => void,
): Element | null {
  const row = template.row.cloneNode(true) as Element;
  const radio = row.querySelector<HTMLInputElement>('input[type="radio"]');
  const text = [...row.querySelectorAll("*")].find(
    (el) =>
      el.childElementCount === 0 && el.textContent?.trim() === template.label,
  );
  if (!radio || !text) return null;
  row.classList.add(OWN_CLASS);
  for (const el of [row, ...row.querySelectorAll("*")])
    for (const name of ["id", "componentkey", "aria-hidden"])
      el.removeAttribute(name);
  radio.id = `${OWN_CLASS}-${choice.label.toLowerCase().replace(/\W+/g, "-")}`;
  radio.removeAttribute("checked");
  radio.checked = false;
  radio.setAttribute("aria-label", choice.label);
  row.querySelector("label")?.setAttribute("for", radio.id);
  text.textContent = choice.label;
  row.addEventListener("click", (e) => {
    e.stopPropagation(); // the page's handlers know nothing about this row
    if (e.target === radio) navigate(choice.url);
    // The browser passes a click on the label to the radio; the rest of the row does it here.
    else if (!(e.target as Element).closest("label")) radio.click();
  });
  return row;
}

/** Add the choices the dropdown lacks. Safe to call again on the same dropdown. */
export function addDateOptions(
  menu: DateMenu,
  navigate: (url: string) => void,
): void {
  const shown = new Set(menu.options.map((o) => o.label));
  const native = menu.options.filter(
    (o) => !o.row.classList.contains(OWN_CLASS),
  );
  const template =
    native.find(
      (o) =>
        o.row.querySelector<HTMLInputElement>('input[type="radio"]')
          ?.checked === false,
    ) ?? native[0];
  const list = template?.row.parentElement;
  if (!template || !list) return;
  for (const choice of menu.choices) {
    if (shown.has(choice.label)) continue;
    const row = buildRow(template, choice, navigate);
    if (row) list.insertBefore(row, menu.before);
  }
}

function removeDateOptions(doc: Document): void {
  for (const row of doc.querySelectorAll(`.${OWN_CLASS}`)) row.remove();
}

/**
 * Fill the date filter each time it opens, until the returned function is called. LinkedIn mounts
 * the dropdown only while it is open, so it is found by watching the page; the observer callback
 * runs before the next paint, so the choices are there from the start.
 */
export function extendDateFilter(
  doc: Document,
  nav: { href(): string; go(url: string): void } = {
    href: () => location.href,
    go: (url) => location.assign(url),
  },
): () => void {
  const fill = (): void => {
    if (!isEnglish(doc)) return;
    const menu = findDateMenu(doc, nav.href());
    if (menu) addDateOptions(menu, nav.go);
  };
  const Observer = doc.defaultView?.MutationObserver;
  if (!Observer) return () => {};
  const observer = new Observer(fill);
  observer.observe(doc.body, { childList: true, subtree: true });
  fill();
  return () => {
    observer.disconnect();
    removeDateOptions(doc);
  };
}
