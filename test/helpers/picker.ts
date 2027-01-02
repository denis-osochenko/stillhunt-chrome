import { fireEvent } from "@testing-library/svelte";
import { must } from "./must";

/** The closed status field, or the open box: both carry the field's id. */
export const statusField = (id = "pf-status"): HTMLElement =>
  must(document.getElementById(id) ?? undefined);

/** What the closed field reads. */
export const statusShown = (id?: string): string =>
  statusField(id).textContent?.trim() ?? "";

export const openStatus = async (id?: string): Promise<HTMLInputElement> => {
  await fireEvent.click(statusField(id));
  return statusField(id) as HTMLInputElement;
};

const options = () => [
  ...document.querySelectorAll<HTMLElement>('[role="option"]'),
];

/** The row of the open list with this name: a status, or `Add X under Y`. */
export const statusOption = (name: string): HTMLElement =>
  must(
    options().find(
      (o) =>
        (o.getAttribute("aria-label") ??
          o.querySelector(".txt")?.textContent) === name,
    ),
  );

/** Picks a status that is in the list. */
export async function pickStatus(name: string, id?: string): Promise<void> {
  await openStatus(id);
  await fireEvent.click(statusOption(name));
}

/** Types a new status and takes its "add" row; `row` is that row's name. */
export async function addStatus(
  text: string,
  row: string,
  id?: string,
): Promise<void> {
  const box = await openStatus(id);
  await fireEvent.input(box, { target: { value: text } });
  await fireEvent.click(statusOption(row));
}
