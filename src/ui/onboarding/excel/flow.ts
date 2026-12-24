/**
 * The Excel-file branch of the onboarding controller (PRD §4.3, §4.4): the
 * save and open dialogs, the registry, Chrome's change-access question, and
 * the create/open requests that follow. It drives the controller's state and
 * transitions through the deps it is given; a closed dialog is not an error.
 */
import type { Services } from "@/ui/shared/services";
import type { initialForm, initialUi } from "../initial-state";
import type { Action, PickedFile, Step } from "../types";
import * as excel from "./steps";

type Ui = ReturnType<typeof initialUi>;
type Form = ReturnType<typeof initialForm>;

export interface ExcelFlowDeps {
  rpc: Services["rpc"];
  files: Services["files"];
  ui: Ui;
  form: Form;
  go: (step: Step) => void;
  fail: (e: unknown, again: Action, backTo?: Step) => Promise<void>;
  inspectThenOpen: (file: PickedFile) => Promise<void>;
  /** After a successful create: the job sites step and its load. */
  created: () => void;
}

export function createExcelFlow(deps: ExcelFlowDeps) {
  const { rpc, files, ui, form, go, fail, inspectThenOpen, created } = deps;
  // The file the save dialog produced; a failed create leaves nothing behind,
  // so a retry asks for the save location again.
  let excelFileId: string | null = null;

  /** PRD §4.3: the save dialog proposes the name; saving there creates the tracker. */
  async function create(discardPending = false): Promise<void> {
    if (ui.saving) return;
    let fileId = excelFileId;
    if (fileId === null) {
      ui.saving = true;
      let handle;
      try {
        handle = await excel.chooseSaveLocation({ files }, form.name);
      } catch (e) {
        ui.saving = false;
        await fail(e, () => create(false), "excelForm");
        return;
      }
      // The dialog was closed: back to the form, nothing created (PRD §4.3).
      if (handle === null) {
        ui.saving = false;
        return;
      }
      try {
        fileId = await files.register(handle);
        excelFileId = fileId;
      } catch (e) {
        ui.saving = false;
        await fail(e, () => create(false), "excelForm");
        return;
      }
      ui.saving = false;
    }
    go("working");
    try {
      const r = await rpc(
        "tracker.create",
        excel.createRequest(form, fileId, discardPending),
      );
      ui.result = { snapshot: r.snapshot, folderMoveFailed: false };
      created();
    } catch (e) {
      excelFileId = null;
      await fail(e, (again) => create(again), "excelForm");
    }
  }

  /**
   * PRD §4.4: the `.xlsx` dialog, the registry, then Chrome's change-access
   * question — all in this click. A closed dialog changes nothing.
   */
  async function chooseExisting(): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    let handle;
    try {
      handle = await excel.chooseWorkbook({ files });
    } catch (e) {
      ui.picking = false;
      await fail(e, chooseExisting, "excelChoice");
      return;
    }
    ui.picking = false;
    if (handle === null) return go("excelChoice");
    let fileId: string;
    try {
      fileId = await files.register(handle);
    } catch (e) {
      await fail(e, chooseExisting, "excelChoice");
      return;
    }
    const file: PickedFile = { fileId, name: handle.name, type: "excel-file" };
    const allowed = await files.requestAccess(fileId);
    if (!allowed) {
      ui.permission = { file };
      go("permissionRefused");
      return;
    }
    ui.permission = null;
    await inspectThenOpen(file);
  }

  /** PRD §4.4: Try again asks Chrome for change access once more; nothing is written while it is refused. */
  async function tryAgainAccess(): Promise<void> {
    const p = ui.permission;
    if (p === null) return;
    const allowed = await files.requestAccess(p.file.fileId);
    if (!allowed) return; // stay put
    ui.permission = null;
    await inspectThenOpen(p.file);
  }

  return {
    // A button handler: ignores its arguments.
    create: () => create(false),
    chooseExisting,
    tryAgainAccess,
  };
}
