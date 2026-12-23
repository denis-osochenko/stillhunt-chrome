import { PRODUCT_NAME } from "@/config";
import { TrackerError, type TrackerErrorCode } from "@/errors";

/**
 * One file the tracker lives in. Each call reads or replaces the whole file
 * (excel PRD §3): nothing is kept between calls.
 */
export interface TrackerFile {
  readonly name: string;
  /** FileMissing, FileInUse, FileAccess. */
  read(): Promise<Uint8Array>;
  /** FileNotWritable, FileInUse, FileAccess. Replaces the whole file or nothing. */
  write(bytes: Uint8Array): Promise<void>;
}

/** The browser's file handle, as far as this adapter uses it. */
export type FileHandle = Pick<
  FileSystemFileHandle,
  | "name"
  | "getFile"
  | "createWritable"
  | "queryPermission"
  | "requestPermission"
>;

const READ_WRITE: FileSystemHandlePermissionDescriptor = { mode: "readwrite" };

/** The reason shown after "Can't use “<name>”: " (excel PRD §7.2). */
const REASONS: Partial<Record<TrackerErrorCode, string>> = {
  FileMissing: "it was moved, renamed or deleted",
  FileInUse: "another program is using it",
  FileNotWritable: "it can't be changed",
  FileAccess: "Chrome needs your permission to use it again",
};

/** Shown when a click's permission request is refused (excel PRD §4.4). */
export const REFUSED_MESSAGE = `${PRODUCT_NAME} needs to change this file to keep your tracker.`;

/** A file problem with its reason text. */
export function fileProblem(code: TrackerErrorCode): TrackerError {
  const message = code === "FileAccess" ? REFUSED_MESSAGE : REASONS[code];
  return new TrackerError(code, message);
}

function errorName(e: unknown): string {
  const name = (e as { name?: unknown } | null)?.name;
  return typeof name === "string" ? name : "";
}

/**
 * Maps a browser error to a tracker error. Locks read as FileInUse; a write
 * the browser refuses for another reason is FileNotWritable (excel PRD §7.2).
 */
export function fileError(e: unknown, op: "read" | "write"): TrackerError {
  if (e instanceof TrackerError) return e;
  switch (errorName(e)) {
    case "NotFoundError":
      return fileProblem("FileMissing");
    case "NotAllowedError":
      return fileProblem("FileAccess");
    case "NoModificationAllowedError":
    case "InvalidStateError":
    case "NotReadableError":
      return fileProblem("FileInUse");
  }
  if (op === "write") return fileProblem("FileNotWritable");
  return new TrackerError("Unknown", "The file could not be read.");
}

/** Whether Chrome currently grants read and write access to the handle. Never prompts. */
export async function hasAccess(handle: FileHandle): Promise<boolean> {
  try {
    return (await handle.queryPermission(READ_WRITE)) === "granted";
  } catch (e) {
    throw fileError(e, "read");
  }
}

async function requireAccess(
  handle: FileHandle,
  op: "read" | "write",
): Promise<void> {
  let granted: boolean;
  try {
    granted = await hasAccess(handle);
  } catch (e) {
    throw fileError(e, op);
  }
  if (!granted) throw fileProblem("FileAccess");
}

/**
 * The adapter over a file handle. Reads and writes need a granted permission;
 * a save writes a new file and swaps it in at close, so a failed save leaves
 * the old file (excel PRD §3, §7.2).
 */
export function handleFile(handle: FileHandle): TrackerFile {
  return {
    name: handle.name,
    async read() {
      await requireAccess(handle, "read");
      try {
        const file = await handle.getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch (e) {
        throw fileError(e, "read");
      }
    },
    async write(bytes) {
      await requireAccess(handle, "write");
      let stream: FileSystemWritableFileStream;
      try {
        stream = await handle.createWritable();
      } catch (e) {
        throw fileError(e, "write");
      }
      try {
        await stream.write(bytes.slice());
        await stream.close();
      } catch (e) {
        await stream.abort().catch(() => undefined);
        throw fileError(e, "write");
      }
    },
  };
}

/**
 * Asks Chrome for read and write access to the file. Pages call it inside a
 * click (Chrome needs the user's gesture); the worker never does. Throws
 * FileAccess when the user refuses.
 */
export async function ensureAccess(handle: FileHandle): Promise<void> {
  let state: PermissionState;
  try {
    state = await handle.requestPermission(READ_WRITE);
  } catch (e) {
    throw fileError(e, "read");
  }
  if (state !== "granted") throw fileProblem("FileAccess");
}
