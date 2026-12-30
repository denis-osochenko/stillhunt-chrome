/** The texts of the My details section (my-details PRD §6). */
import type { TrackerErrorInfo } from "@/errors";
import { missingDetail } from "@/tracker/details";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { describeError } from "@/ui/shared/error-text";
import { wordsFor } from "@/ui/storage/words";

export const DESCRIPTION =
  "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.";
export const NOT_SET = "Not set";

export const savedText = (name: string): string => `${name} saved.`;
export const removedText = (name: string): string => `${name} removed.`;
export const putBackText = (name: string): string => `${name} put back.`;
/** The detail went from the tracker while something was typed in its row. */
export const goneText = (
  name: string,
  { backend }: Pick<TrackerSnapshot, "backend">,
): string => missingDetail(name, wordsFor(backend).place);
/** A change that waited in the queue and was refused later. */
export const failedLaterText = (
  name: string,
  error: TrackerErrorInfo,
): string =>
  `A change to ${name} couldn't be saved: ${describeError(error).message}`;
