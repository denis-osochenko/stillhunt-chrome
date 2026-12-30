import type { BackendType } from "@/backends/types";
import { storageOf } from "./index";
import type { Words } from "./types";

export type { Words };

/** The texts for a tracker; without one, those of Google Sheets. */
export const wordsFor = (backend: BackendType | null | undefined): Words =>
  storageOf(backend).words;
