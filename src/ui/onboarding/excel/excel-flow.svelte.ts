/**
 * The Excel side of set-up (excel PRD §4.2–§4.5): create a tracker in a file the
 * user saves, or open a file the user picks. Nothing is written before the user
 * agrees (§4.4), and a closed dialog changes nothing (M3).
 */
import type { TrackerPreview } from "@/backends/types";
import type { Services } from "@/ui/shared/services";
import type { PickedFile, Result, Step } from "../types";
import { fileProblem, type FileProblem } from "./excel-copy";
import { initialExcelForm } from "./excel-form";

/** What the flow needs from the controller: the step to show, and what a connected tracker does next. */
export interface ExcelHost {
  go(step: Step): void;
  connected(result: Result): void;
}

/** A file name with the characters Windows and macOS refuse removed. */
const safeName = (name: string) => name.trim().replace(/[\\/:*?"<>|]/g, "");

export function createExcelFlow(services: Services, host: ExcelHost) {
  const { rpc, files } = services;

  const form = $state(initialExcelForm());
  const ui = $state({
    busy: false,
    /** The alert under the create form. */
    formError: "",
    file: null as PickedFile | null,
    preview: null as TrackerPreview | null,
    problem: null as FileProblem | null,
  });
  // Non-reactive: what "Try again" re-runs after a failed step.
  let retryAction: (() => Promise<void>) | null = null;

  /** A problem on the problem step; `again` re-runs the step that failed. */
  function failWith(e: unknown, name: string, again: () => Promise<void>) {
    ui.problem = fileProblem(e, name);
    retryAction = again;
    host.go("excelProblem");
  }

  /** Create (excel PRD §4.3): the save dialog, then the file is stored and written. */
  async function chooseSave(): Promise<void> {
    const name = safeName(form.name);
    if (ui.busy || name === "") return;
    ui.busy = true;
    ui.formError = "";
    let handle: FileSystemFileHandle | null;
    try {
      handle = await files.pickNew(`${name}.xlsx`);
    } catch (e) {
      ui.formError = fileProblem(e, `${name}.xlsx`).message;
      return;
    } finally {
      ui.busy = false;
    }
    // Closed without a choice: the form stays as it was (M3).
    if (handle === null) return;
    await createIn(handle);
  }

  async function createIn(handle: FileSystemFileHandle): Promise<void> {
    ui.busy = true;
    try {
      const fileId = await files.store(handle);
      const snapshot = await rpc("tracker.createExcel", {
        fileId,
        name: handle.name,
        statusMode: form.statusMode,
      });
      host.connected({ snapshot, folderMoveFailed: false });
    } catch (e) {
      ui.formError = fileProblem(e, handle.name).message;
    } finally {
      ui.busy = false;
    }
  }

  /** Open (excel PRD §4.4): the open dialog; closing it changes nothing. */
  async function chooseExisting(): Promise<void> {
    if (ui.busy) return;
    ui.busy = true;
    let handle: FileSystemFileHandle | null;
    try {
      handle = await files.pickExisting();
    } catch (e) {
      ui.busy = false;
      ui.problem = fileProblem(e, "");
      host.go("excelProblem");
      return;
    }
    ui.busy = false;
    if (handle === null) return;
    await storeAndInspect(handle);
  }

  async function storeAndInspect(handle: FileSystemFileHandle): Promise<void> {
    let file: PickedFile;
    try {
      file = { fileId: await files.store(handle), name: handle.name };
    } catch (e) {
      failWith(e, handle.name, () => storeAndInspect(handle));
      return;
    }
    await inspect(file);
  }

  /** Reads what the file holds (reads only). A tracker opens at once; any other file is previewed first. */
  async function inspect(file: PickedFile): Promise<void> {
    ui.busy = true;
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspectExcel", { fileId: file.fileId });
    } catch (e) {
      failWith(e, file.name, () => inspect(file));
      return;
    } finally {
      ui.busy = false;
    }
    ui.file = file;
    ui.preview = preview;
    if (!preview.canEdit) {
      ui.problem = fileProblem({ code: "FileNotWritable" }, file.name);
      retryAction = null;
      host.go("excelProblem");
      return;
    }
    if (preview.isTracker) {
      await openFile(file);
      return;
    }
    host.go("excelConfirm");
  }

  /** "Use this file" (§4.4): the access request runs inside the click, then the tracker is opened. */
  async function useFile(): Promise<void> {
    if (ui.file !== null) await openFile(ui.file);
  }

  async function openFile(file: PickedFile): Promise<void> {
    if (ui.busy) return;
    ui.busy = true;
    try {
      await services.files.allowAccess(file.fileId);
      const snapshot = await rpc("tracker.open", {
        type: "excel",
        fileId: file.fileId,
        name: file.name,
      });
      host.connected({ snapshot, folderMoveFailed: false });
    } catch (e) {
      failWith(e, file.name, () => openFile(file));
    } finally {
      ui.busy = false;
    }
  }

  return {
    form,
    get busy() {
      return ui.busy;
    },
    get formError() {
      return ui.formError;
    },
    get file() {
      return ui.file;
    },
    get preview() {
      return ui.preview;
    },
    get problem() {
      return ui.problem;
    },
    get nameOk() {
      return safeName(form.name) !== "";
    },
    chooseNew() {
      ui.formError = "";
      host.go("excelNew");
    },
    chooseExisting,
    chooseSave,
    useFile,
    /** Try again on the problem step: re-runs the step that failed. */
    async retry() {
      const again = retryAction;
      retryAction = null;
      if (again) await again();
    },
    /** Pick another, from the problem step or the preview: the same dialog as Open. */
    pickAnother: chooseExisting,
    /** Back to the create-or-open choice; the stored file and preview are dropped (nothing was written). */
    back() {
      ui.formError = "";
      ui.problem = null;
      ui.file = null;
      ui.preview = null;
      retryAction = null;
      host.go("excelChoice");
    },
  };
}

export type ExcelFlow = ReturnType<typeof createExcelFlow>;
