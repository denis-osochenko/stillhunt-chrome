/**
 * The Excel side of set-up (excel LLD §9): the file dialogs, the permission
 * question and the requests. A dialog or the question is always the first
 * thing the calling click does, or Chrome refuses.
 */
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";
import type { FileServices } from "@/ui/shared/file-access";
import type { PickedFile } from "../types";

export type Picked =
  | { kind: "closed" }
  | { kind: "refused"; handle: FileSystemFileHandle }
  | { kind: "file"; handle: FileSystemFileHandle; file: PickedFile };

/** Keeps the handle under a new id: what inspect, open and create refer to. */
async function keep(
  files: FileServices,
  handle: FileSystemFileHandle,
): Promise<PickedFile> {
  const fileId = crypto.randomUUID();
  await files.handles.put(fileId, handle);
  return { fileId, name: handle.name };
}

export async function allowAndKeep(
  files: FileServices,
  handle: FileSystemFileHandle,
): Promise<Picked> {
  if (!(await files.ask(handle))) return { kind: "refused", handle };
  return { kind: "file", handle, file: await keep(files, handle) };
}

export async function pickExisting(files: FileServices): Promise<Picked> {
  const handle = await files.pickExisting();
  return handle ? allowAndKeep(files, handle) : { kind: "closed" };
}

/** Null when the save dialog was closed. Saving there grants the permission. */
export async function pickNew(
  files: FileServices,
  suggestedName: string,
): Promise<PickedFile | null> {
  const handle = await files.pickNew(suggestedName);
  return handle ? keep(files, handle) : null;
}

/** The name the save dialog is filled with: what no system takes becomes a space. */
export function fileNameFor(typed: string, fallback: string): string {
  const cleaned = typed
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, " ")
    .trim()
    .replace(/\.xlsx$/i, "")
    .trim();
  return `${cleaned || fallback}.xlsx`;
}

/** As `fileNameFor`, with today's tracker name for an empty one. */
export const saveName = (typed: string): string =>
  fileNameFor(typed, trackerTitle(new Date()));

const withDiscard = <T extends object>(p: T, d: boolean) =>
  d ? { ...p, discardPending: true } : p;

export const createRequest = (
  statusMode: StatusMode,
  fileId: string,
  discard: boolean,
) => withDiscard({ type: "excel" as const, statusMode, fileId }, discard);

export const openRequest = (file: PickedFile, discard: boolean) =>
  withDiscard({ type: "excel" as const, ...file }, discard);
