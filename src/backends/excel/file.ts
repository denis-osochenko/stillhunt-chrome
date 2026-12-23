/**
 * The one file behind an Excel tracker, through the handle the browser's file
 * picker gave (only getFile, createWritable, queryPermission and
 * requestPermission are used), and the reasons it cannot be used (PRD §7.2).
 */
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";

export type FileProblemKind =
  "missing" | "busy" | "unwritable" | "unreadable" | "password" | "unsupported";

/** `what` completes "it contains …" for unsupported content. */
export function reasonOf(kind: FileProblemKind, what = ""): string {
  switch (kind) {
    case "missing":
      return "it was moved, renamed or deleted";
    case "busy":
      return "another program is using it";
    case "unwritable":
      return "it can't be changed";
    case "unreadable":
      return "it isn't a readable Excel file";
    case "password":
      return "it has a password";
    case "unsupported":
      return `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`;
  }
}

/** A problem found in or with the file, before the file's name is put to it. */
export class FileError extends Error {
  constructor(
    readonly kind: FileProblemKind,
    readonly what = "",
  ) {
    super(reasonOf(kind, what));
    this.name = "FileError";
  }
}

export const unsupported = (what: string): FileError =>
  new FileError("unsupported", what);

export const problemError = (name: string, e: FileError): TrackerError =>
  new TrackerError(
    "FileProblem",
    `Can't use “${name}”: ${reasonOf(e.kind, e.what)}.`,
  );

export const accessError = (name: string): TrackerError =>
  new TrackerError(
    "FileAccess",
    `Allow access to “${name}” to see the latest copy and make changes.`,
  );

export const noFileError = (name: string): TrackerError =>
  new TrackerError(
    "NoFile",
    `Your tracker is the Excel file “${name}”. Open it on this computer.`,
  );

export interface WritableLike {
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}
export interface FileHandleLike {
  readonly name: string;
  getFile(): Promise<{
    lastModified: number;
    size: number;
    arrayBuffer(): Promise<ArrayBuffer>;
  }>;
  createWritable(): Promise<WritableLike>;
  queryPermission?(descriptor: { mode: "readwrite" }): Promise<string>;
}

export interface FileContent {
  bytes: Uint8Array;
  /** Changes when the file does. */
  stamp: string;
}

/** The file changed under a save; the save is done again on the new content. */
export class StaleFile extends Error {}

const BUSY = new Set([
  "NoModificationAllowedError",
  "InvalidStateError",
  "NotReadableError",
  "AbortError",
]);

async function granted(handle: FileHandleLike): Promise<boolean> {
  return (
    handle.queryPermission === undefined ||
    (await handle.queryPermission({ mode: "readwrite" })) === "granted"
  );
}

/** A browser error as the reason the user is told. */
async function fail(handle: FileHandleLike, e: unknown): Promise<never> {
  if (e instanceof StaleFile || e instanceof FileError) throw e;
  const name = (e as { name?: string } | null)?.name ?? "";
  if (name === "NotFoundError") throw new FileError("missing");
  if (BUSY.has(name)) throw new FileError("busy");
  if (
    (name === "NotAllowedError" || name === "SecurityError") &&
    !(await granted(handle).catch(() => true))
  )
    throw accessError(handle.name);
  console.warn("Could not use the Excel file", e);
  throw new FileError("unwritable");
}

const stampOf = (f: { lastModified: number; size: number }): string =>
  `${f.lastModified}:${f.size}`;

export async function fileStamp(handle: FileHandleLike): Promise<string> {
  try {
    if (!(await granted(handle))) throw accessError(handle.name);
    return stampOf(await handle.getFile());
  } catch (e) {
    if ((e as { code?: string }).code === "FileAccess") throw e;
    return fail(handle, e);
  }
}

export async function readContent(
  handle: FileHandleLike,
): Promise<FileContent> {
  if (!(await granted(handle))) throw accessError(handle.name);
  // A file rewritten between the two calls cannot be read: try once more.
  for (let attempt = 0; ; attempt++) {
    try {
      const file = await handle.getFile();
      return {
        bytes: new Uint8Array(await file.arrayBuffer()),
        stamp: stampOf(file),
      };
    } catch (e) {
      const name = (e as { name?: string } | null)?.name;
      if (attempt > 0 || name !== "NotReadableError") return fail(handle, e);
    }
  }
}

/**
 * Replaces the file whole or not at all. With `expected`, throws StaleFile when
 * the file is no longer the one that was read. Returns the new stamp.
 */
export async function writeContent(
  handle: FileHandleLike,
  bytes: Uint8Array,
  expected?: string,
): Promise<string> {
  let writable: WritableLike | undefined;
  try {
    writable = await handle.createWritable();
    await writable.write(bytes as Uint8Array<ArrayBuffer>);
    if (expected !== undefined && stampOf(await handle.getFile()) !== expected)
      throw new StaleFile("The file changed while it was being saved.");
    await writable.close();
  } catch (e) {
    await writable?.abort?.().catch(() => {});
    return fail(handle, e);
  }
  try {
    const file = await handle.getFile();
    // Another program may have written already: then the next check sees it.
    return file.size === bytes.length ? stampOf(file) : "";
  } catch {
    return "";
  }
}
