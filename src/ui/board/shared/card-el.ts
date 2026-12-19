/** board HLD §7, §8.3: finding a card in the DOM. */

/** The board's card element of a row key. */
export const cardEl = (k: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("[data-key]")].find(
    (e) => e.dataset.key === k,
  );
