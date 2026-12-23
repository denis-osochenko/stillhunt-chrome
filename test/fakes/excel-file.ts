/**
 * Excel test doubles: an in-memory TrackerFile with injectable file problems,
 * and a codec that stores a TrackerDocument as JSON (a Set becomes a list), so
 * backend tests run without the OOXML engine.
 */
import type { TrackerErrorCode } from "@/errors";
import type { TrackerDocument } from "@/backends/ops/table-ops";
import type { ExcelCodec } from "@/backends/excel/codec";
import { fileProblem, type TrackerFile } from "@/backends/excel/file";

export interface MemoryFile extends TrackerFile {
  /** The file's bytes as they are now. */
  readonly bytes: Uint8Array;
  /** Completed writes so far. */
  readonly writes: number;
  /** Reads started so far. */
  readonly reads: number;
  /** Every read and write now fails with `code` (a file problem) until `clearProblem`. */
  problem(code: TrackerErrorCode, on?: "read" | "write" | "both"): void;
  clearProblem(): void;
  /** Another program saves the file. */
  replace(bytes: Uint8Array): void;
}

export function memoryFile(
  initial: Uint8Array,
  name = "Jobs.xlsx",
): MemoryFile {
  let bytes = initial;
  let writes = 0;
  let reads = 0;
  let current:
    { code: TrackerErrorCode; on: "read" | "write" | "both" } | undefined;
  const check = (op: "read" | "write"): void => {
    if (current === undefined) return;
    if (current.on === "both" || current.on === op)
      throw fileProblem(current.code);
  };
  return {
    name,
    get bytes() {
      return bytes;
    },
    get writes() {
      return writes;
    },
    get reads() {
      return reads;
    },
    async read() {
      reads++;
      check("read");
      return bytes.slice();
    },
    async write(next) {
      check("write");
      bytes = next.slice();
      writes++;
    },
    problem(code, on = "both") {
      current = { code, on };
    },
    clearProblem() {
      current = undefined;
    },
    replace(next) {
      bytes = next.slice();
    },
  };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The document as bytes: JSON, with the formula set as a sorted list. */
export function encodeDoc(doc: TrackerDocument): Uint8Array {
  return encoder.encode(
    JSON.stringify({
      ...doc,
      formulas:
        doc.formulas === undefined ? undefined : [...doc.formulas].sort(),
    }),
  );
}

export function decodeDoc(bytes: Uint8Array): TrackerDocument {
  const raw = JSON.parse(decoder.decode(bytes)) as Omit<
    TrackerDocument,
    "formulas"
  > & { formulas?: string[] };
  const { formulas, ...rest } = raw;
  return formulas === undefined
    ? rest
    : { ...rest, formulas: new Set(formulas) };
}

/** A codec that behaves like the engine: writeWorkbook returns null when the document is unchanged. */
export function fakeCodec(): ExcelCodec {
  return {
    readWorkbook(bytes) {
      return { doc: decodeDoc(bytes), mainTab: "Tracker" };
    },
    writeWorkbook(wb, doc) {
      const next = encodeDoc(doc);
      return decoder.decode(next) === decoder.decode(encodeDoc(wb.doc))
        ? null
        : next;
    },
    createWorkbook(doc) {
      return encodeDoc(doc);
    },
  };
}

/** A browser file handle with the state a test needs to change. */
export interface FakeFileHandle extends FileSystemFileHandle {
  readonly bytes: Uint8Array;
  permission: PermissionState;
  /** The mode the picker granted: a "read" handle answers `prompt` to a readwrite query. */
  granted: "read" | "readwrite";
  /** The DOM error name the named method throws until it is cleared; `{}` clears all. */
  fault: Partial<Record<"getFile" | "createWritable", string>>;
  /** Another program saves the file. */
  replace(bytes: Uint8Array): void;
}

/**
 * A browser file handle over `bytes`: a granted or refused permission, and a
 * file that can be read and replaced through the standard methods only.
 * `granted` is the mode the picker gave (readwrite by default): a read-only
 * handle answers `prompt` to a readwrite query, as Chrome does.
 */
export function fakeFileHandle(
  opts: {
    name?: string;
    bytes?: Uint8Array;
    permission?: PermissionState;
    request?: PermissionState;
    granted?: "read" | "readwrite";
  } = {},
): FakeFileHandle {
  let bytes = opts.bytes ?? new Uint8Array();
  const failIf = (op: "getFile" | "createWritable"): void => {
    const name = handle.fault[op];
    if (name !== undefined) throw Object.assign(new Error(name), { name });
  };
  const handle = {
    name: opts.name ?? "Jobs.xlsx",
    permission: opts.permission ?? "granted",
    granted: opts.granted ?? "readwrite",
    fault: {} as Partial<Record<"getFile" | "createWritable", string>>,
    get bytes() {
      return bytes;
    },
    replace(next: Uint8Array) {
      bytes = next.slice();
    },
    async queryPermission(desc?: { mode?: string }) {
      if (desc?.mode === "readwrite" && handle.granted === "read")
        return "prompt";
      return handle.permission;
    },
    async requestPermission() {
      handle.permission = opts.request ?? "granted";
      if (handle.permission === "granted") handle.granted = "readwrite";
      return handle.permission;
    },
    async getFile() {
      failIf("getFile");
      const copy = bytes.slice();
      return { arrayBuffer: async () => copy.buffer } as unknown as File;
    },
    async createWritable() {
      failIf("createWritable");
      let next: Uint8Array = new Uint8Array();
      return {
        async write(data: Uint8Array) {
          next = data.slice();
        },
        async close() {
          bytes = next;
        },
        async abort() {},
      } as unknown as FileSystemWritableFileStream;
    },
  };
  return handle as unknown as FakeFileHandle;
}
