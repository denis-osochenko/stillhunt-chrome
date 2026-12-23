/**
 * The .xlsx codec's public surface (the engine API of the Excel storage
 * contract). Reads never write; a write replaces the whole file's bytes, which
 * the caller stores.
 */
import type { TrackerDocument } from "@/backends/ops/table-ops";
import { createFile } from "./create";
import { openFile, type OpenedFile } from "./read";
import { writeFile } from "./write";

/** Opaque: everything read from the file that is not part of the document (other tabs, styles, parts). */
export interface Workbook {
  readonly doc: TrackerDocument;
  /** The name of the tab the tracker is read from (the one with Company and Title, or the first tab). */
  readonly mainTab: string;
}

const opened = new WeakMap<Workbook, OpenedFile>();

/** Reads the bytes of an .xlsx. Throws TrackerError FileEncrypted, FileNotExcel or FileUnsupported. Reads never write. */
export function readWorkbook(bytes: Uint8Array): Workbook {
  const file = openFile(bytes);
  const wb: Workbook = {
    doc: structuredClone(file.doc),
    mainTab: file.mainName,
  };
  opened.set(wb, file);
  return wb;
}

/**
 * Writes `doc` (the document after a change; its tables may have rows reordered or added) into the workbook read by
 * readWorkbook, keeping every part that is not the tracker's. Returns null when nothing would change.
 * Throws TrackerError FileUnsupported when the change cannot be written safely.
 */
export function writeWorkbook(
  wb: Workbook,
  doc: TrackerDocument,
): Uint8Array | null {
  const file = opened.get(wb);
  if (file === undefined)
    throw new TypeError("writeWorkbook needs a workbook from readWorkbook");
  return writeFile(file, structuredClone(file.doc), doc, false);
}

/** A new .xlsx from a document: the four tabs, the seed, header style, filter, dropdowns, colour rules. */
export function createWorkbook(doc: TrackerDocument): Uint8Array {
  return createFile(doc);
}
