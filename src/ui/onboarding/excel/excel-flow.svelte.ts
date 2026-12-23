/**
 * The Excel side of set-up (excel PRD §4.2–§4.5): create a tracker in a file the
 * user saves, or open a file the user picks. Nothing is written before the user
 * agrees (§4.4), and a closed dialog changes nothing (M3).
 */
import type { TrackerPreview } from "@/backends/types";
import type { Services } from "@/ui/shared/services";
import type { Action, PickedFile, Result, Step } from "../types";
import { fileProblem, type FileProblem } from "./excel-copy";
import { initialExcelForm, TYPED_NAME_MAX, XLSX_EXTENSION } from "./excel-form";

/** What the flow needs from the controller: the step to show, what a connected tracker does next, and the discard step. */
export interface ExcelHost {
  go(step: Step): void;
  connected(result: Result): void;
  /** Asks before queued changes are dropped; `again(true)` runs the action with them dropped (the Google path's step). */
  askDiscard(again: Action, backTo: Step): Promise<void>;
}

/** The worker refused because the current tracker has queued changes (tracker-rpc PendingWrites). */
const isPendingWrites = (e: unknown): boolean =>
  (e as { code?: unknown } | null)?.code === "PendingWrites";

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

  /**
   * Queued changes of the current tracker (0 when they cannot be counted). Checked
   * before a file is touched: the save dialog empties an existing file at once.
   */
  async function pendingWrites(): Promise<number> {
    try {
      return (await rpc("tracker.load", undefined)).pendingWrites;
    } catch {
      return 0;
    }
  }

  /** Create (excel PRD §4.3): the save dialog, then the file is stored and written. */
  async function save(discard: boolean): Promise<void> {
    // The name is cut so that the file name, with ".xlsx", is within the limit the worker checks (excel PRD §4.3).
    const name = safeName(form.name).slice(0, TYPED_NAME_MAX);
    if (ui.busy || name === "") return;
    ui.busy = true;
    if (!discard && (await pendingWrites()) > 0) {
      ui.busy = false;
      await host.askDiscard((d) => save(d), "excelNew");
      return;
    }
    // Back from the discard step: the form is the step again while the dialog is open.
    if (discard) host.go("excelNew");
    ui.formError = "";
    let handle: FileSystemFileHandle | null;
    try {
      handle = await files.pickNew(`${name}${XLSX_EXTENSION}`);
    } catch (e) {
      ui.formError = fileProblem(e, `${name}${XLSX_EXTENSION}`).message;
      return;
    } finally {
      ui.busy = false;
    }
    // Closed without a choice: the form stays as it was (M3).
    if (handle === null) {
      if (discard) host.go("excelNew");
      return;
    }
    await createIn(handle, crypto.randomUUID(), discard);
  }

  /** The new tracker's id is made here and written into the file by the worker, so the handle can be kept under it first (excel PRD §7.3). */
  async function createIn(
    handle: FileSystemFileHandle,
    fileId: string,
    discard = false,
  ): Promise<void> {
    ui.busy = true;
    try {
      await files.store(fileId, handle);
      await services.files.allowAccess(fileId);
      const snapshot = await rpc("tracker.createExcel", {
        fileId,
        name: handle.name,
        statusMode: form.statusMode,
        ...(discard ? { discardPending: true } : {}),
      });
      host.connected({ snapshot, folderMoveFailed: false });
    } catch (e) {
      if (isPendingWrites(e)) {
        ui.busy = false;
        return host.askDiscard((d) => createIn(handle, fileId, d), "excelNew");
      }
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

  /**
   * The picked file is kept under a temporary id until the file's tracker id is
   * read: the worker reads the file through the id, and the id is only known
   * from the file (excel PRD §7.3).
   */
  async function storeAndInspect(handle: FileSystemFileHandle): Promise<void> {
    const file: PickedFile = { fileId: crypto.randomUUID(), name: handle.name };
    try {
      await files.store(file.fileId, handle);
    } catch (e) {
      failWith(e, handle.name, () => storeAndInspect(handle));
      return;
    }
    await askAndInspect(file, handle);
  }

  /**
   * Asks Chrome for write access before the worker reads the file (excel PRD
   * §4.4): the worker's read needs it, so a refusal shows here, with Try again.
   */
  async function askAndInspect(
    file: PickedFile,
    handle: FileSystemFileHandle,
  ): Promise<void> {
    ui.busy = true;
    try {
      await services.files.allowAccess(file.fileId);
    } catch (e) {
      failWith(e, file.name, () => askAndInspect(file, handle));
      return;
    } finally {
      ui.busy = false;
    }
    await inspect(file, handle);
  }

  /**
   * Reads what the file holds (reads only). The handle is kept under the file's
   * tracker id, the same on every computer, and the temporary id is dropped. A
   * file without one keeps the temporary id: opening it writes that id into it.
   * A tracker opens at once; any other file is previewed first.
   */
  async function inspect(
    file: PickedFile,
    handle: FileSystemFileHandle,
  ): Promise<void> {
    ui.busy = true;
    let preview: TrackerPreview;
    let keyed = file;
    try {
      preview = await rpc("tracker.inspectExcel", { fileId: file.fileId });
      if (
        preview.trackerId !== undefined &&
        preview.trackerId !== file.fileId
      ) {
        await files.store(preview.trackerId, handle);
        await files.forget(file.fileId);
        keyed = { fileId: preview.trackerId, name: file.name };
      }
    } catch (e) {
      failWith(e, file.name, () => inspect(file, handle));
      return;
    } finally {
      ui.busy = false;
    }
    ui.file = keyed;
    ui.preview = preview;
    if (!preview.canEdit) {
      ui.problem = fileProblem({ code: "FileNotWritable" }, file.name);
      retryAction = null;
      host.go("excelProblem");
      return;
    }
    if (preview.isTracker) {
      await openFile(keyed, "excelChoice");
      return;
    }
    host.go("excelConfirm");
  }

  /** "Use this file" (§4.4): the access request runs inside the click, then the tracker is opened. */
  async function useFile(): Promise<void> {
    if (ui.file !== null) await openFile(ui.file, "excelConfirm");
  }

  /** Opens the tracker in the file. `backTo` is the step a Keep-my-changes answer returns to. */
  async function openFile(
    file: PickedFile,
    backTo: Step,
    discard = false,
  ): Promise<void> {
    if (ui.busy) return;
    ui.busy = true;
    if (discard) host.go("working");
    try {
      await services.files.allowAccess(file.fileId);
      const snapshot = await rpc("tracker.open", {
        type: "excel",
        fileId: file.fileId,
        name: file.name,
        ...(discard ? { discardPending: true } : {}),
      });
      host.connected({ snapshot, folderMoveFailed: false });
    } catch (e) {
      if (isPendingWrites(e)) {
        ui.busy = false;
        return host.askDiscard((d) => openFile(file, backTo, d), backTo);
      }
      failWith(e, file.name, () => openFile(file, backTo, discard));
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
    /** A button handler: ignores its arguments. */
    chooseSave: () => save(false),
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
