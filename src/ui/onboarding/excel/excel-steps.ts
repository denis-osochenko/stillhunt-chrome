/** The Excel side of onboarding (Excel HLD §10): the file dialogs, the access question and the worker's calls for a file. */
import { MAX_NAME_LENGTH } from "@/config";
import type { TrackerPreview } from "@/backends/types";
import { isFileState, type TrackerErrorCode } from "@/errors";
import type { PickedLocalFile } from "@/platform/local-file";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import type { initialForm, initialUi } from "../initial-state";
import type { Action, PickedFile, Result, Step } from "../types";

/** The typed file name without `.xlsx`, so that it is never added twice. */
export const fileBase = (typed: string): string =>
  typed
    .trim()
    .replace(/\.xlsx$/i, "")
    .trim();

/** The file to find again on a computer that never opened it (Excel HLD §4): it keeps its id. */
export const knownFile = (
  current: TrackerSnapshot | null,
): PickedLocalFile | undefined =>
  current?.error?.code === "FileNotHere" && current.source
    ? { id: current.source.id, name: current.source.name }
    : undefined;

type Deps = {
  services: Pick<Services, "rpc" | "files">;
  ui: ReturnType<typeof initialUi>;
  form: ReturnType<typeof initialForm>;
  known: () => PickedLocalFile | undefined;
  go: (next: Step) => void;
  fail: (e: unknown, again: Action, backTo: Step) => Promise<void>;
  connected: (result: Result) => void;
};

const toFile = (f: PickedLocalFile): PickedFile => ({
  fileId: f.id,
  name: f.name,
});

const withDiscard = <T extends object>(p: T, d: boolean) =>
  d ? { ...p, discardPending: true } : p;

export function createExcelSteps(d: Deps) {
  const { ui, form, go } = d;
  const { rpc, files } = d.services;

  async function createIn(file: PickedFile, discard: boolean): Promise<void> {
    go("working");
    try {
      const r = await rpc(
        "tracker.create",
        withDiscard(
          {
            type: "excel" as const,
            statusMode: form.statusMode,
            title: file.name.slice(0, MAX_NAME_LENGTH),
            fileId: file.fileId,
          },
          discard,
        ),
      );
      d.connected({ snapshot: r.snapshot, folderMoveFailed: false });
    } catch (e) {
      await d.fail(e, (again) => createIn(file, again), "excelNew");
    }
  }

  /** The save dialog, then the new tracker in the chosen file. */
  async function create(): Promise<void> {
    const base = fileBase(form.fileName);
    if (base === "" || ui.picking) return;
    ui.picking = true;
    let picked;
    try {
      // First: the dialog needs the click.
      picked = await files.pickNew(`${base}.xlsx`);
    } catch (e) {
      await d.fail(e, create, "excelNew");
      return;
    } finally {
      ui.picking = false;
    }
    if (picked === null) return go("excelNew");
    await createIn(toFile(picked), false);
  }

  /** Asks for access, then connects. */
  async function open(file: PickedFile, discard: boolean): Promise<void> {
    // First: Chrome's question may need the click.
    const asked = files.requestAccess(file.fileId);
    ui.picked = file;
    ui.picking = true;
    const allowed = await asked;
    ui.picking = false;
    if (!allowed) return go("excelAccess");
    go("working");
    try {
      const known = d.known();
      // Only now: a file that was refused or left must not stand for the tracker.
      if (known?.name === file.name && known.id !== file.fileId) {
        await files.adopt(file.fileId, known.id);
        file = { ...file, fileId: known.id };
      }
      const snapshot = await rpc(
        "tracker.open",
        withDiscard(
          {
            type: "excel" as const,
            fileId: file.fileId,
            name: file.name.slice(0, MAX_NAME_LENGTH),
          },
          discard,
        ),
      );
      d.connected({ snapshot, folderMoveFailed: false });
    } catch (e) {
      await d.fail(e, (again) => open(file, again), "newOrExisting");
    }
  }

  /** Reads the picked file: a tracker opens, any other is previewed first. */
  async function inspect(file: PickedFile): Promise<void> {
    go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", {
        type: "excel",
        fileId: file.fileId,
      });
    } catch (e) {
      if (isFileState(e as { code: TrackerErrorCode })) {
        ui.fileProblem = describeError(e).message;
        go("excelRefused");
      } else await d.fail(e, () => inspect(file), "newOrExisting");
      return;
    }
    if (preview.isTracker) return open(file, false);
    ui.confirm = { file, preview };
    go("confirmOpen");
  }

  /** The open dialog, then whatever the file turns out to be. */
  async function choose(): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    let picked;
    try {
      // First: the dialog needs the click.
      picked = await files.pickExisting();
    } catch (e) {
      await d.fail(e, choose, "newOrExisting");
      return;
    } finally {
      ui.picking = false;
    }
    ui.confirm = null;
    if (picked === null) return go("newOrExisting");
    await inspect(toFile(picked));
  }

  return {
    create,
    choose,
    open,
    /** Try again after a refused access question. */
    async allow(): Promise<void> {
      if (ui.picked && !ui.picking) await open(ui.picked, false);
    },
  };
}
