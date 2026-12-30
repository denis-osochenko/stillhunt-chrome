/** What the pages say when a tracker file cannot be used (excel PRD §4.4, §7). */
import { PRODUCT_NAME } from "@/config";
import type { FileProblemInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { withCopyTime } from "../copy-note";

const EVERY_VISIT =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

type Shown = Pick<TrackerSnapshot, "error" | "loadedAt" | "source">;

/** The file is closed to the extension; `asking`: Chrome shows its own question. */
export function allowText(s: Shown, asking = false): string {
  const text =
    s.error?.message ??
    `Allow access to “${s.source?.name ?? ""}” to see the latest copy and make changes.`;
  return asking ? `${text} ${EVERY_VISIT}` : text;
}

/** The file cannot be used; the message carries the reason. */
export const problemText = (s: Shown): string =>
  withCopyTime(
    s.error?.message ?? `Can't use “${s.source?.name ?? ""}”.`,
    s.loadedAt,
  );

/** Why set-up refuses a file; `message` is the notice sentence, for the reasons without a text of their own. */
export function refusalText(
  name: string,
  file: FileProblemInfo | undefined,
  message: string,
): string {
  switch (file?.reason) {
    case "password":
      return `“${name}” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`;
    case "unreadable":
      return `“${name}” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`;
    case "unsupported":
      return `“${name}” contains ${file.what ?? "something"}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`;
    default:
      return message;
  }
}

export const notHereText = (name: string): string =>
  `Your tracker is the Excel file “${name}”. Open it on this computer.`;
