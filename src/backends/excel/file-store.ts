/** Reads and replaces one file through the handle the browser gave for it, and names what went wrong in plain words. */
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { WorkbookError } from "./ooxml/errors";
import { crc32 } from "./ooxml/zip";

/** The part of FileSystemFileHandle used here; the DOM library has no permission calls. */
export interface FileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Uint8Array<ArrayBuffer>): Promise<void>;
    close(): Promise<void>;
    abort(reason?: unknown): Promise<void>;
  }>;
  queryPermission?(d: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(d: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState>;
}

export const REASONS = {
  gone: "it was moved, renamed or deleted",
  busy: "another program is using it",
  fixed: "it can't be changed",
  unreadable: "it isn't a readable Excel file",
  contains: (what: string): string =>
    `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`,
  noColumns: "it has no Company and Title columns",
} as const;

export const fileProblem = (reason: string): TrackerError =>
  new TrackerError("FileProblem", reason);

/** Tries of a read that another program disturbs, and the wait between them. */
const READ_TRIES = 3;
const RETRY_MS = 120;

/** Programs save by swapping in a new file: for a moment the old one is unreadable, or there is none. */
const mayPass = (e: unknown): boolean =>
  e instanceof DOMException &&
  (e.name === "NotReadableError" || e.name === "NotFoundError");

export interface FileContent {
  bytes: Uint8Array<ArrayBuffer>;
  version: string;
}

const stampOf = (f: File): string => `${f.lastModified}:${f.size}`;
export const versionOf = (bytes: Uint8Array): string =>
  `${bytes.length}-${crc32(bytes).toString(16)}`;

const foundAt = new WeakMap<object, string>();

/** Notes which content of the file an error is about. */
export function at<E>(version: string, e: E): E {
  if (typeof e === "object" && e !== null) foundAt.set(e, version);
  return e;
}

/** The content an error is about; undefined when the file could not be read at all. */
export const versionOfError = (e: unknown): string | undefined =>
  typeof e === "object" && e !== null ? foundAt.get(e) : undefined;

/** The version last worked out for a file and the date and size it had then. */
export interface KnownVersion {
  stamp?: string;
  version?: string;
}

export class FileStore {
  constructor(
    private readonly handle: FileHandle,
    private readonly known: KnownVersion = {},
    private readonly pause: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  get name(): string {
    return this.handle.name;
  }

  private async allowed(mode: "read" | "readwrite"): Promise<boolean> {
    const state = await this.handle.queryPermission?.({ mode });
    return state === undefined || state === "granted";
  }

  /** Fails with FileAccess when Chrome has withdrawn access. */
  async checkAccess(mode: "read" | "readwrite" = "readwrite"): Promise<void> {
    if (!(await this.allowed(mode)))
      throw new TrackerError("FileAccess", "Chrome has withdrawn file access.");
  }

  /** A TrackerError for a failed file call. */
  private async explain(e: unknown, writing: boolean): Promise<TrackerError> {
    if (e instanceof TrackerError) return e;
    const name = e instanceof Error || e instanceof DOMException ? e.name : "";
    if (name === "NotFoundError") return fileProblem(REASONS.gone);
    if (name === "NotReadableError" || name === "NoModificationAllowedError")
      return fileProblem(REASONS.busy);
    if (!(await this.allowed("readwrite").catch(() => true)))
      return new TrackerError(
        "FileAccess",
        "Chrome has withdrawn file access.",
      );
    return fileProblem(writing ? REASONS.fixed : REASONS.busy);
  }

  /** What tells one content of the file from another. The file is read only when its date or size changed. */
  async version(): Promise<string> {
    await this.checkAccess();
    try {
      const stamp = stampOf(await this.handle.getFile());
      if (this.known.version !== undefined && this.known.stamp === stamp)
        return this.known.version;
    } catch (e) {
      if (!mayPass(e)) throw await this.explain(e, false);
    }
    return (await this.read()).version;
  }

  async read(mode: "read" | "readwrite" = "readwrite"): Promise<FileContent> {
    await this.checkAccess(mode);
    for (let n = 1; ; n++) {
      try {
        const file = await this.handle.getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        const version = versionOf(bytes);
        this.known.stamp = stampOf(file);
        this.known.version = version;
        return { bytes, version };
      } catch (e) {
        if (!mayPass(e) || n === READ_TRIES) throw await this.explain(e, false);
        await this.pause(RETRY_MS);
      }
    }
  }

  /**
   * Replaces the whole file. False, with nothing written, when it is no longer
   * the one that was read. The browser writes a new file and swaps it in when
   * it is complete, so a failure leaves the old one.
   */
  async replace(
    before: FileContent,
    bytes: Uint8Array<ArrayBuffer>,
  ): Promise<boolean> {
    if ((await this.version()) !== before.version) return false;
    await this.write(bytes);
    return true;
  }

  async write(bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.checkAccess();
    try {
      const out = await this.handle.createWritable();
      try {
        await out.write(bytes);
      } catch (e) {
        await out.abort().catch(() => {});
        throw e;
      }
      await out.close();
    } catch (e) {
      throw await this.explain(e, true);
    }
  }
}

/** The state of a connected file whose content can't be used. */
export function asFileProblem(e: unknown): unknown {
  if (e instanceof WorkbookError)
    return fileProblem(
      e.problem === "content" ? REASONS.contains(e.what) : REASONS.unreadable,
    );
  if (e instanceof TrackerError && e.code === "SchemaInvalid")
    return fileProblem(REASONS.noColumns);
  return e;
}

/** The refusal of a file the user picked (PRD §4.4). */
export function refusal(name: string, e: unknown): unknown {
  if (!(e instanceof WorkbookError)) return e;
  const file = `“${name}”`;
  const text = {
    password: `${file} has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    unreadable: `${file} isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    content: `${file} contains ${e.what}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
  };
  return new TrackerError("FileRefused", text[e.problem]);
}
