/** The texts of the My details section (my-details PRD §6). */
import type { TrackerErrorInfo } from "@/errors";
import { describeError } from "@/ui/shared/error-text";

export const DESCRIPTION: readonly string[] = [
  "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
  "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
];
export const NOT_SET = "Not set";

export const savedText = (name: string): string => `${name} saved.`;
export const removedText = (name: string): string => `${name} removed.`;
export const putBackText = (name: string): string => `${name} put back.`;
/** A change that waited in the queue and was refused later. */
export const failedLaterText = (
  name: string,
  error: TrackerErrorInfo,
): string =>
  `A change to ${name} couldn't be saved: ${describeError(error).message}`;
