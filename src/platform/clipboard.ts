/**
 * Writing to the clipboard from a click (my-details HLD §5). Nothing here
 * reads the clipboard, and no permission is asked for: a page may write on a
 * user gesture. The method is looked up at each call, never kept.
 */

/** Puts `text` on the clipboard. Resolves false when the browser refuses or has no way to write. */
export async function copyText(text: string): Promise<boolean> {
  try {
    const clipboard = (globalThis.navigator as Navigator | undefined)
      ?.clipboard as Partial<Clipboard> | undefined;
    if (typeof clipboard?.writeText === "function") {
      await clipboard.writeText(text);
      return true;
    }
    return copyBySelection(text);
  } catch {
    // A refusal is the answer: no second attempt by another method.
    return false;
  }
}

/** The older way, for a page without the async clipboard: select the text in an off-screen field and ask the document to copy it. Focus goes back to where it was. */
function copyBySelection(text: string): boolean {
  const active = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.setAttribute("aria-hidden", "true");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  try {
    field.select();
    return document.execCommand("copy");
  } finally {
    field.remove();
    if (active instanceof HTMLElement) active.focus();
  }
}
