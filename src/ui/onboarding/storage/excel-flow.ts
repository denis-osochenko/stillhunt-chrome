/** The Excel side of onboarding (Excel PRD §4.2–§4.4): choose a file, look at it, get access, connect it. */
import { MAX_NAME_LENGTH } from "@/config";
import type { TrackerPreview } from "@/backends/types";
import { refusalText } from "@/ui/file/text";
import type { Services } from "@/ui/shared/services";
import type { initialForm, initialUi } from "../initial-state";
import type { Action, PickedFile, Result, Step } from "../types";

/** What the flow needs from the controller. */
export interface FlowContext {
  services: Services;
  ui: ReturnType<typeof initialUi>;
  form: ReturnType<typeof initialForm>;
  go(next: Step): void;
  /** Shows the error step (or the discard question); `again` is behind Try again. */
  fail(e: unknown, again: Action, backTo?: Step): Promise<void>;
  /** The tracker is connected. */
  connected(r: Result): Promise<void>;
}

/** The typed name as a file name: no path characters, no ending typed twice. */
export const fileNameOf = (name: string): string =>
  name
    .trim()
    .replace(/\.xlsx$/i, "")
    .replace(/[\\/:*?"<>|]/g, "-");

export function createExcelFlow({
  services: { rpc, files },
  ui,
  form,
  go,
  fail,
  connected,
}: FlowContext) {
  /** Runs one file dialog; `undefined` when it failed or one is open. */
  async function dialog(
    show: () => Promise<PickedFile | null>,
    again: () => Promise<void>,
    backTo: Step,
  ): Promise<PickedFile | null | undefined> {
    if (ui.picking) return undefined;
    ui.picking = true;
    ui.refused = null;
    try {
      return await show();
    } catch (e) {
      await fail(e, again, backTo);
      return undefined;
    } finally {
      ui.picking = false;
    }
  }

  async function create(file: PickedFile, discard: boolean): Promise<void> {
    go("working");
    try {
      const r = await rpc("tracker.create", {
        type: "excel",
        statusMode: form.statusMode,
        fileId: file.fileId,
        ...(discard ? { discardPending: true } : {}),
      });
      await connected(r);
    } catch (e) {
      await fail(e, (d) => create(file, d), "newFile");
    }
  }

  /** The save dialog, then the new tracker in the file chosen there. */
  async function saveNew(): Promise<void> {
    const file = await dialog(
      () => files.chooseNew(fileNameOf(form.name)),
      saveNew,
      "newFile",
    );
    if (file === undefined) return;
    if (file === null) return go("newFile");
    await use(file, create);
  }

  /** Back to the choice with the reason when the file is why; false when it is not. */
  function refuse(e: unknown, file: PickedFile): boolean {
    ui.refused = refusalText(e, file.name);
    if (ui.refused !== null) go("newOrExisting");
    return ui.refused !== null;
  }

  async function open(file: PickedFile, discard: boolean): Promise<void> {
    go("working");
    try {
      const snapshot = await rpc("tracker.open", {
        type: "excel",
        fileId: file.fileId,
        name: file.name.slice(0, MAX_NAME_LENGTH),
        ...(discard ? { discardPending: true } : {}),
      });
      await connected({ snapshot, folderMoveFailed: false });
    } catch (e) {
      if (!refuse(e, file)) await fail(e, (d) => open(file, d));
    }
  }

  let waiting: (() => Promise<void>) | null = null; // behind the access step's Try again

  /** Chrome asks once more before a file may be changed; needs the user's click. */
  async function use(
    file: PickedFile,
    then: (file: PickedFile, discard: boolean) => Promise<void> = open,
  ): Promise<void> {
    waiting = null;
    if (await files.requestAccess(file.fileId)) return then(file, false);
    waiting = () => use(file, then);
    ui.file = file;
    go("fileAccess");
  }

  /** A tracker opens at once; any other file is previewed first. */
  async function inspect(file: PickedFile): Promise<void> {
    go("working");
    ui.confirm = null;
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", {
        type: "excel",
        fileId: file.fileId,
      });
    } catch (e) {
      if (!refuse(e, file)) await fail(e, () => inspect(file));
      return;
    }
    if (preview.isTracker) return use(file);
    ui.confirm = { file, preview };
    go("confirmOpen");
  }

  async function chooseExisting(): Promise<void> {
    const file = await dialog(
      files.chooseExisting,
      chooseExisting,
      "newOrExisting",
    );
    if (file === undefined) return;
    if (file === null) return go("newOrExisting");
    await inspect(file);
  }

  return {
    saveNew,
    chooseExisting,
    use: (file: PickedFile) => use(file),
    /** Try again on the access step. */
    allow: async () => {
      await waiting?.();
    },
  };
}
