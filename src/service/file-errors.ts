import { isFileError, type TrackerErrorInfo } from "@/errors";
import { REASONS } from "@/backends/excel/file-store";
import type { BackendType } from "@/backends/types";

/** A failed load in the terms of its storage: with a file, anything but a file error means its content can't be used (excel-storage HLD §5). */
export function loadError(
  kind: BackendType | null,
  error: TrackerErrorInfo,
): TrackerErrorInfo {
  if (kind !== "excel-file" || isFileError(error)) return error;
  const reason =
    error.code === "SchemaInvalid" ? REASONS.noColumns : REASONS.unreadable;
  return { code: "FileProblem", message: reason };
}
