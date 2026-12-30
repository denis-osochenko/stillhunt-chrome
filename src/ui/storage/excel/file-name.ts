/** Room for `.xlsx` and for what a system adds ("name (1).xlsx") below the 255 characters it allows. */
const MAX_BASE = 200;

/** What was typed as the name of a new file, made safe for every system; "" when nothing is left. */
export function fileBase(typed: string): string {
  return typed
    .trim()
    .replace(/\.xlsx$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "-")
    .slice(0, MAX_BASE)
    .replace(/[. ]+$/, "");
}

/** The name proposed in the save dialog. */
export const suggestedFileName = (typed: string): string =>
  `${fileBase(typed)}.xlsx`;
