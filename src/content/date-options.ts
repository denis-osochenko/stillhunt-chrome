import type { DateMenu } from "@/sites/types";

const OWN_CLASS = "sh-date-option";

/** A copy of the site's own row, so it looks native whatever the site's styles are today. */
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

/** Add the choices the site's date dropdown lacks. Safe to call again on the same dropdown. */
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

export function removeDateOptions(doc: Document): void {
  for (const row of doc.querySelectorAll(`.${OWN_CLASS}`)) row.remove();
}
