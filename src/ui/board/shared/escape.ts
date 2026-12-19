/** board HLD §7, §8.3: the Esc claim between layers. */

/** A layer that closes on Esc claims the key; the panel yields to a claimed one (board HLD §7). */
export function claimEscape(e: KeyboardEvent): void {
  e.preventDefault();
}

export function escapeClaimed(e: KeyboardEvent): boolean {
  return e.defaultPrevented;
}
