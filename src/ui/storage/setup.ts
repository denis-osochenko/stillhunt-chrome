/** Each storage's part of set-up (extension points LLD §3). Kept apart from `StorageUi`; the popup and the board may not import this. */
import type { BackendType } from "@/backends/types";
import { PRODUCT_NAME } from "@/config";
import ExcelChooseStep from "./excel/ExcelChooseStep.svelte";
import FileNotes from "./excel/FileNotes.svelte";
import FileRefusedStep from "./excel/FileRefusedStep.svelte";
import { createExcelFlow } from "./excel/flow.svelte";
import NewFileStep from "./excel/NewFileStep.svelte";
import ChooseStep from "./google-sheets/ChooseStep.svelte";
import { createGoogleFlow } from "./google-sheets/flow.svelte";
import NewTrackerStep from "./google-sheets/NewTrackerStep.svelte";
import ReadOnlyConfirmStep from "./google-sheets/ReadOnlyConfirmStep.svelte";
import ReadOnlyRefusedStep from "./google-sheets/ReadOnlyRefusedStep.svelte";
import SignInStep from "./google-sheets/SignInStep.svelte";
import type { SetupFlow, StorageSetupUi, Step } from "./types";

/** A step only ever gets the flow of its own entry, so the entries can be read as one type. */
const entry = <F extends SetupFlow>(parts: StorageSetupUi<F>) =>
  parts as unknown as StorageSetupUi;

export const SETUP_PARTS: Record<BackendType, StorageSetupUi> = {
  "google-sheets": entry({
    card: {
      id: "storage-google",
      title: "Google Sheets",
      order: 2,
      lines: [
        "A sheet in your Google Drive. Nothing to install, and it opens on any device. Changes take a moment, and Google limits how many you can make per minute.",
        "Needs a Google sign-in.",
      ],
      unsupported: "",
      move: null,
    },
    flow: createGoogleFlow,
    steps: {
      signIn: SignInStep,
      newOrExisting: ChooseStep,
      statusMode: NewTrackerStep,
      readOnlyConfirm: ReadOnlyConfirmStep,
      readOnlyRefused: ReadOnlyRefusedStep,
    },
    openHere: "storage",
    checking: "Checking sign-in…",
    notMoved: (folder) => `Couldn't move it to ${folder}; it's in My Drive.`,
    doneNotes: null,
  }),
  excel: entry({
    card: {
      id: "storage-excel",
      title: "Excel file",
      order: 1,
      lines: [
        "A file on your computer. Changes save almost instantly, with no limits and no Google sign-in.",
        "Backup and sync are up to you: keep it in a folder your cloud storage syncs, such as Google Drive, OneDrive or Dropbox.",
      ],
      unsupported: `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
      move: {
        summary: "How to move a Google Sheet to Excel",
        text: "In Google Sheets choose File > Download > Microsoft Excel (.xlsx), save it where you want to keep it, then open it here.",
      },
    },
    flow: createExcelFlow,
    steps: {
      excelChoose: ExcelChooseStep,
      excelNew: NewFileStep,
      excelAccess: FileRefusedStep,
      excelRefused: FileRefusedStep,
    },
    openHere: "excelChoose",
    checking: "",
    notMoved: () => "",
    doneNotes: FileNotes,
  }),
};

export const setupPartsOf = (
  type: BackendType | null | undefined,
): StorageSetupUi => SETUP_PARTS[type ?? "google-sheets"];

/** The storage a step belongs to; null for a shared step. */
export const storageWithStep = (step: Step): BackendType | null =>
  (Object.keys(SETUP_PARTS) as BackendType[]).find(
    (type) => step in SETUP_PARTS[type].steps,
  ) ?? null;
