/** The Excel side of set-up (excel LLD §11.6): dialogs, access, preview, create and open. The controller owns the steps. */
import { MAX_FILE_NAME_LENGTH, MAX_NAME_LENGTH } from "@/config";
import type { TrackerPreview } from "@/backends/types";
import type { TrackerErrorInfo } from "@/errors";
import { createFileAccess } from "@/ui/storage/access.svelte";
import { refusalText } from "@/ui/storage/excel/problem-text";
import type { Services } from "@/ui/shared/services";
import type {
  Action,
  Current,
  OnboardingForm,
  OnboardingUi,
  PickedFile,
  Result,
  Step,
} from "../types";
import { fileBase, suggestedFileName } from "./file-name";

/** What the controller lends to the flow. */
export interface FlowHost {
  services: Services;
  ui: OnboardingUi;
  form: OnboardingForm;
  /** A function: a tracker can arrive by sync while set-up is open. */
  current(): Current | null;
  go(step: Step): void;
  /** The shared error and "Discard pending writes?" steps. */
  fail(e: unknown, again: Action, backTo: Step): Promise<void>;
  /** The tracker is connected: job sites come next. */
  connected(result: Result): void;
}

const withDiscard = (d: boolean) => (d ? { discardPending: true } : {});

export function createExcelFlow(host: FlowHost) {
  const { ui, form, go } = host;
  const { rpc, files, auth } = host.services;
  const access = createFileAccess(files);
  // Non-reactive: what goes on once Chrome gives access.
  let afterAccess: (() => Promise<void>) | null = null;

  function needAccess(file: PickedFile, next: () => Promise<void>): void {
    ui.file = file;
    afterAccess = next;
    go("excelAccess");
  }

  async function problem(
    e: unknown,
    file: PickedFile,
    again: Action,
  ): Promise<void> {
    const info = e as Partial<TrackerErrorInfo> | null;
    if (info?.code === "FileProblem") {
      ui.refused = refusalText(file.name, info.file, info.message ?? "");
      return go("excelRefused");
    }
    if (info?.code === "FileAccess") {
      return needAccess(file, () => again(false));
    }
    await host.fail(e, again, "excelChoose");
  }

  /** Leaving a Google Sheets tracker ends its sign-in; a failure there does not undo the switch. */
  function leaveGoogle(): void {
    if (host.current()?.backend !== "google-sheets") return;
    auth
      .signOut()
      .catch((e: unknown) => console.warn("Could not sign out of Google", e));
  }

  async function connect(
    file: PickedFile,
    call: (discard: boolean) => Promise<Result>,
    discard = false,
  ): Promise<void> {
    go("working");
    let result: Result;
    try {
      result = await call(discard);
    } catch (e) {
      return problem(e, file, (d) => connect(file, call, d));
    }
    host.connected(result);
    leaveGoogle();
  }

  const open = (file: PickedFile): Promise<void> =>
    connect(file, async (discard) => ({
      snapshot: await rpc("tracker.open", {
        type: "excel",
        fileId: file.fileId,
        name: file.name.slice(0, MAX_FILE_NAME_LENGTH),
        ...withDiscard(discard),
      }),
      folderMoveFailed: false,
    }));

  /** A tracker opens at once; any other file is previewed first, and nothing is written. */
  async function inspect(file: PickedFile): Promise<void> {
    go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", {
        type: "excel",
        fileId: file.fileId,
      });
    } catch (e) {
      return problem(e, file, () => inspect(file));
    }
    if (preview.isTracker) return open(file);
    ui.confirm = { file, preview };
    go("confirmOpen");
  }

  async function allow(file: PickedFile, next: () => Promise<void>) {
    if (await access.ask(file.fileId)) return next();
    needAccess(file, next);
  }

  /** Runs one dialog at a time; `then` gets the file, and never runs for a closed dialog. */
  async function pick(
    dialog: () => Promise<PickedFile | null>,
    from: Step,
    then: (file: PickedFile) => Promise<void>,
  ): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    try {
      let file: PickedFile | null;
      try {
        file = await dialog();
      } catch (e) {
        return await host.fail(e, () => pick(dialog, from, then), from);
      }
      if (file === null) {
        // The step stays as it was; the error step has nothing left to show.
        if (ui.step === "error") go(from);
        return;
      }
      ui.confirm = null;
      await then(file);
    } finally {
      ui.picking = false;
    }
  }

  return {
    supported: files.supported(),
    /** The name of a tracker file this computer has never opened; null otherwise. */
    get notHere() {
      const current = host.current();
      return current?.notHere ? current.name : null;
    },
    get nameOk() {
      return fileBase(form.name) !== "";
    },
    chooseNew() {
      go("excelNew");
    },
    create: () =>
      pick(
        () => files.pickNew(suggestedFileName(form.name)),
        "excelNew",
        (file) =>
          connect(file, (discard) =>
            rpc("tracker.create", {
              type: "excel",
              statusMode: form.statusMode,
              title: file.name.slice(0, MAX_NAME_LENGTH),
              fileId: file.fileId,
              ...withDiscard(discard),
            }),
          ),
      ),
    pickExisting: () =>
      pick(files.pickExisting, "excelChoose", (file) =>
        allow(file, () => inspect(file)),
      ),
    async tryAccessAgain() {
      const file = ui.file;
      const next = afterAccess;
      if (file && next) await allow(file, next);
    },
    open,
  };
}
