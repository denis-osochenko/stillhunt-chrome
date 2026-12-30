/** One entry per storage (extension points LLD §3); a missing one is a type error. */
import type { BackendType } from "@/backends/types";
import { excel } from "./excel/entry";
import { googleSheets } from "./google-sheets/entry";
import type { StorageUi } from "./types";

export const STORAGES: Record<BackendType, StorageUi> = {
  "google-sheets": googleSheets,
  excel,
};

/** Without a tracker, the pages speak of Google Sheets. */
export const storageOf = (type: BackendType | null | undefined): StorageUi =>
  STORAGES[type ?? "google-sheets"];
