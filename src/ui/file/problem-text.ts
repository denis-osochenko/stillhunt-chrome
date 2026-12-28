/** What the pages say when a tracker file cannot be used (excel PRD §4.4, §7). */
import { PRODUCT_NAME } from "@/config";
import type { FileProblemInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { clock } from "@/ui/shared/clock";

export interface FileNoticeText {
  kind: "fileAccess" | "fileProblem";
  text: string;
  action: "Allow" | "Set up again";
}

const EVERY_VISIT =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

/** The notice of the pages; null when the file is fine. `asking`: Chrome shows its own question. */
export function fileNotice(
  s: Pick<TrackerSnapshot, "error" | "loadedAt"> | null,
  asking = false,
): FileNoticeText | null {
  const error = s?.error;
  if (error?.code === "FileAccess")
    return {
      kind: "fileAccess",
      text: asking ? `${error.message} ${EVERY_VISIT}` : error.message,
      action: "Allow",
    };
  if (error?.code !== "FileProblem") return null;
  const at = clock(s?.loadedAt ?? null);
  return {
    kind: "fileProblem",
    text:
      at === ""
        ? error.message
        : `${error.message} Showing the copy from ${at}.`,
    action: "Set up again",
  };
}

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

/** The popup's status after Chrome's question was answered with no. */
export const accessNeededText = (name: string): string =>
  `${PRODUCT_NAME} needs access to “${name}” to add this job. Click Add to tracker again and allow it.`;
