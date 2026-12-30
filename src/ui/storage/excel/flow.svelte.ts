/** The Excel side of set-up (excel LLD §11.6): dialogs, access, preview, create and open. The host owns the step machine. */
import { MAX_FILE_NAME_LENGTH, MAX_NAME_LENGTH } from "@/config";
import type { TrackerPreview } from "@/backends/types";
import type { TrackerErrorInfo } from "@/errors";
import { readonlyView } from "@/ui/shared/readonly-view";
import { createFileAccess } from "../access.svelte";
import type {
  Action,
  PickedFile,
  Result,
  SetupFlow,
  SetupHost,
  Step,
} from "../types";
import { fileBase, suggestedFileName } from "./file-name";
import { refusalText } from "./problem-text";

/** Refused before anything was written. After any other error the file may be a tracker already. */
const WROTE_NOTHING: ReadonlySet<unknown> = new Set([
  "PendingWrites",
  "FileAccess",
  "FileProblem",
]);
const codeOf = (e: unknown) => (e as Partial<TrackerErrorInfo> | null)?.code;

const withDiscard = (d: boolean) => (d ? { discardPending: true } : {});

export function createExcelFlow(host: SetupHost) {
  const { ui, form, go } = host;
  const { rpc, files } = host.services;
  const access = createFileAccess(files);
  const state = $state({
    /** The file that still needs access. */
    file: null as PickedFile | null,
    /** Why a file was refused. */
    refused: "",
  });
  // Non-reactive: what goes on once Chrome gives access.
  let afterAccess: (() => Promise<void>) | null = null;

  function needAccess(file: PickedFile, next: () => Promise<void>): void {
    state.file = file;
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
      state.refused = refusalText(file.name, info.file, info.message ?? "");
      return go("excelRefused");
    }
    if (info?.code === "FileAccess") {
      return needAccess(file, () => again(false));
    }
    await host.fail(e, again, "excelChoose");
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
  }

  const openCall = async (file: PickedFile, discard: boolean) => ({
    snapshot: await rpc("tracker.open", {
      type: "excel",
      fileId: file.fileId,
      name: file.name.slice(0, MAX_FILE_NAME_LENGTH),
      ...withDiscard(discard),
    }),
    folderMoveFailed: false,
  });
  const open = (file: PickedFile): Promise<void> =>
    connect(file, (discard) => openCall(file, discard));

  const preview = (file: PickedFile): Promise<TrackerPreview> =>
    rpc("tracker.inspect", { type: "excel", fileId: file.fileId });

  /** Whether the file is a tracker; one that holds no workbook is not. */
  const isMade = (file: PickedFile): Promise<boolean> =>
    preview(file).then(
      (p) => p.isTracker,
      (e: Partial<TrackerErrorInfo>) => {
        if (e.file?.reason === "unreadable") return false;
        throw e;
      },
    );

  /** Replaces what is in the file, but never a tracker that an earlier try may have made: jobs can be in it. */
  function make(file: PickedFile): Promise<void> {
    let inDoubt = false;
    return connect(file, async (discard) => {
      if (inDoubt && (await isMade(file))) return openCall(file, discard);
      try {
        return await rpc("tracker.create", {
          type: "excel",
          statusMode: form.statusMode,
          title: file.name.slice(0, MAX_NAME_LENGTH),
          fileId: file.fileId,
          ...withDiscard(discard),
        });
      } catch (e) {
        inDoubt ||= !WROTE_NOTHING.has(codeOf(e));
        throw e;
      }
    });
  }

  /** A tracker opens at once; any other file is previewed first, and nothing is written. */
  async function inspect(file: PickedFile): Promise<void> {
    go("working");
    let found: TrackerPreview;
    try {
      found = await preview(file);
    } catch (e) {
      return problem(e, file, () => inspect(file));
    }
    if (found.isTracker) return open(file);
    ui.confirm = { file, preview: found };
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

  const flow = {
    supported: files.supported(),
    async choose() {
      go("excelChoose");
    },
    useFile: (file: PickedFile) => open(file),
    async pickAnother() {
      go("excelChoose");
    },
    back() {
      go(ui.step === "excelChoose" ? "storage" : "excelChoose");
    },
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
      pick(() => files.pickNew(suggestedFileName(form.name)), "excelNew", make),
    pickExisting: () =>
      pick(files.pickExisting, "excelChoose", (file) =>
        allow(file, () => inspect(file)),
      ),
    async tryAccessAgain() {
      const file = state.file;
      const next = afterAccess;
      if (file && next) await allow(file, next);
    },
    open,
  } satisfies SetupFlow & Record<string, unknown>;
  // The state is read through getters: components cannot assign it.
  return Object.defineProperties(
    flow,
    Object.getOwnPropertyDescriptors(readonlyView(state)),
  ) as typeof flow & Readonly<typeof state>;
}

export type ExcelFlow = ReturnType<typeof createExcelFlow>;
