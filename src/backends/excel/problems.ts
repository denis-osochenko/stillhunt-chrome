// Everything that can be wrong with a tracker file, in the user's words (Excel PRD §4.4, §7).
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";

const errorName = (e: unknown): string =>
  String((e as { name?: unknown } | null)?.name ?? "");

export const REASONS = {
  gone: "it was moved, renamed or deleted",
  busy: "another program is using it",
  fixed: "it can't be changed",
  unreadable: "it isn't a readable Excel file",
} as const;

export const fileProblem = (name: string, reason: string): TrackerError =>
  new TrackerError("FileProblem", `Can't use “${name}”: ${reason}.`);

/** An error of the browser's file functions as a FileProblem. */
export function accessFailure(
  name: string,
  e: unknown,
  saving: boolean,
): TrackerError {
  if (e instanceof TrackerError) return e;
  const kind = errorName(e);
  if (kind === "NotAllowedError") return accessNeeded(name);
  if (kind === "NotFoundError") return fileProblem(name, REASONS.gone);
  if (
    [
      "NotReadableError",
      "NoModificationAllowedError",
      "InvalidStateError",
    ].includes(kind)
  )
    return fileProblem(name, REASONS.busy);
  console.warn("Could not use the tracker file", e);
  return fileProblem(name, saving ? REASONS.fixed : REASONS.busy);
}

export const accessNeeded = (name: string): TrackerError =>
  new TrackerError(
    "AccessNeeded",
    `Allow access to “${name}” to see the latest copy and make changes.`,
  );

export const notHere = (name: string): TrackerError =>
  new TrackerError(
    "FileNotHere",
    `Your tracker is the Excel file “${name}”. Open it on this computer.`,
  );

/** Why the content of a file cannot be a tracker. */
export class Unusable extends Error {
  constructor(
    readonly kind: "password" | "unreadable" | "contains",
    /** For "contains": what the file holds. */
    readonly what = "",
  ) {
    super(kind);
    this.name = "Unusable";
  }

  /** For the tracker that is in use. */
  problem(name: string): TrackerError {
    return fileProblem(
      name,
      this.kind === "contains"
        ? `it contains ${this.what}, which ${PRODUCT_NAME} can't keep safely`
        : REASONS.unreadable,
    );
  }

  /** For a file that was just picked. */
  refusal(name: string): TrackerError {
    const text = {
      password: `“${name}” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
      unreadable: `“${name}” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
      contains: `“${name}” contains ${this.what}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    }[this.kind];
    return new TrackerError("FileProblem", text);
  }
}
