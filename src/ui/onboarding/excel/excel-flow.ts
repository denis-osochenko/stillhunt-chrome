/** The Excel branch of set-up: the file dialogs, Chrome's permission question and the refusals (excel HLD §7, PRD §4.3, §4.4). */
import type { TrackerPreview } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { StatusMode } from "@/tracker/types";
import type { Services } from "@/ui/shared/services";
import type { Action, FileRefusal, PickedFile, Step } from "../types";
import * as excel from "./file-steps";

/** The controller state this branch reads and writes. */
export interface ExcelUi {
  picking: boolean;
  confirm: { file: PickedFile; preview: TrackerPreview } | null;
  refused: FileRefusal | null;
}

export interface ExcelDeps {
  services: Services;
  ui: ExcelUi;
  form: { name: string; statusMode: StatusMode };
  go(step: Step): void;
  fail(e: unknown, again: Action, backTo?: Step): Promise<void>;
  /** A tracker was created or opened: show the job sites step next. */
  opened(snapshot: TrackerSnapshot): void;
}

export function createExcelFlow(d: ExcelDeps) {
  const { files, snapshots, rpc, auth } = d.services;

  /** Save dialog for the create form. Called in the click, so it is the first call. A null pick stays on the form. */
  function createFile(): Promise<void> {
    const name = d.form.name.trim();
    const mode = d.form.statusMode;
    return savePicked(files.pickSave(name), mode);
  }

  async function savePicked(
    dialog: Promise<PickedFile | null>,
    mode: StatusMode,
  ): Promise<void> {
    let file: PickedFile | null;
    try {
      file = await dialog;
    } catch (e) {
      await d.fail(e, () => createFile());
      return;
    }
    if (file !== null) await createExcel(file, mode, false);
  }

  async function createExcel(
    file: PickedFile,
    mode: StatusMode,
    discard: boolean,
  ): Promise<void> {
    d.go("working");
    try {
      const before = await snapshots.read();
      const r = await rpc(
        "tracker.create",
        excel.createFileRequest(file.fileId, mode, discard),
      );
      await leaveGoogle(before);
      d.opened(r.snapshot);
    } catch (e) {
      await fileFailure(e, file, (again) => createExcel(file, mode, again));
    }
  }

  /** Open dialog for an existing Excel file; closing it returns to the choice. */
  function chooseFile(): Promise<void> {
    if (d.ui.picking) return Promise.resolve();
    d.ui.picking = true;
    return openPicked(files.pickOpen());
  }

  async function openPicked(dialog: Promise<PickedFile | null>) {
    let file: PickedFile | null;
    try {
      file = await dialog;
    } catch (e) {
      await d.fail(e, chooseFile);
      return;
    } finally {
      d.ui.picking = false;
    }
    if (file === null) return d.go("newOrExisting");
    await requestThenInspect(file);
  }

  /** Chrome asks for write access straight after the dialog (excel HLD §7). */
  async function requestThenInspect(file: PickedFile): Promise<void> {
    let granted: boolean;
    try {
      granted = await files.request(file.fileId);
    } catch (e) {
      await d.fail(e, () => requestThenInspect(file));
      return;
    }
    if (!granted) {
      d.ui.refused = { file, message: excel.ACCESS_REFUSED, access: true };
      return d.go("fileRefused");
    }
    await inspectFile(file);
  }

  async function inspectFile(file: PickedFile): Promise<void> {
    d.go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", excel.inspectRequest(file));
    } catch (e) {
      await fileFailure(e, file, () => inspectFile(file));
      return;
    }
    if (preview.isTracker) return openFile(file, false);
    d.ui.confirm = { file, preview };
    d.go("confirmOpen");
  }

  async function openFile(file: PickedFile, discard: boolean): Promise<void> {
    d.go("working");
    try {
      const before = await snapshots.read();
      const kept = await keepSyncedId(before, file);
      const snapshot = await rpc(
        "tracker.open",
        excel.openFileRequest(kept, discard),
      );
      await leaveGoogle(before);
      d.opened(snapshot);
    } catch (e) {
      await fileFailure(e, file, (again) => openFile(file, again));
    }
  }

  /**
   * excel HLD §4: a file this computer has not opened yet, picked under the name
   * the synced tracker has, is the same file. It keeps the synced id, so the
   * other computers keep finding it. Any other pick is a new id: a switch.
   */
  async function keepSyncedId(
    before: TrackerSnapshot | null,
    file: PickedFile,
  ): Promise<PickedFile> {
    if (
      before?.backend !== "excel-file" ||
      before.error?.code !== "FileNotHere"
    )
      return file;
    const source = before.source;
    if (!source || source.id === file.fileId || source.name !== file.name)
      return file;
    await files.adopt(file.fileId, source.id);
    return { fileId: source.id, name: file.name };
  }

  /** A file the tracker cannot use goes to the refused step; anything else is a normal failure. */
  async function fileFailure(e: unknown, file: PickedFile, again: Action) {
    const message = excel.refusalText(e, file);
    if (message === null) return d.fail(e, again);
    d.ui.refused = { file, message, access: false };
    d.go("fileRefused");
  }

  /** An Excel tracker that replaces a Google Sheet also signs out of Google, best effort (PRD §6). */
  async function leaveGoogle(before: TrackerSnapshot | null) {
    if (before?.backend !== "google-sheets") return;
    try {
      await auth.signOut();
    } catch {
      /* best effort: the Google account stays signed in */
    }
  }

  return {
    createFile,
    chooseFile,
    /** Chrome's question again for the same picked file (PRD §4.4). */
    tryAgain(): Promise<void> | undefined {
      const r = d.ui.refused;
      return r ? requestThenInspect(r.file) : undefined;
    },
    /** The confirm step's "Use this file". */
    openConfirmed(): Promise<void> | undefined {
      const c = d.ui.confirm;
      return c ? openFile(c.file, false) : undefined;
    },
  };
}
