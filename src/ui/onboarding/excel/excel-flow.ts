/** The Excel side of set-up (Excel storage PRD §4): every `services.files` call and the file requests. */
import { MAX_NAME_LENGTH } from "@/config";
import type { TrackerPreview } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { ErrorCopy } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import type { initialForm, initialUi } from "../initial-state";
import type { Action, CurrentTracker, PickedFile, Step } from "../types";
import { fileCopy } from "./excel-copy";

export interface ExcelFlowDeps {
  services: Pick<Services, "rpc" | "files">;
  /** The controller's reactive state. */
  ui: ReturnType<typeof initialUi>;
  form: ReturnType<typeof initialForm>;
  current: () => CurrentTracker | null;
  go: (next: Step) => void;
  fail: (
    e: unknown,
    again: Action,
    backTo: Step,
    copy?: ErrorCopy,
  ) => Promise<void>;
  connected: (snapshot: TrackerSnapshot) => void;
}

const withDiscard = <T extends object>(p: T, d: boolean) =>
  d ? { ...p, discardPending: true } : p;

export function createExcelFlow(d: ExcelFlowDeps) {
  const { ui, form, go, fail } = d;
  const { rpc, files } = d.services;

  const isPendingWrites = (e: unknown) =>
    (e as { code?: string } | null)?.code === "PendingWrites";

  const failFile = (e: unknown, file: PickedFile, again: Action, back: Step) =>
    fail(
      e,
      again,
      back,
      isPendingWrites(e) ? undefined : fileCopy(e, file.name),
    );

  /** A dialog closed after Try again returns to the step before the error. */
  function closed(): void {
    if (ui.step === "error" && ui.error) go(ui.error.backTo);
  }

  /** Runs a system dialog; must be called straight from the click. Null when nothing was picked. */
  async function pick(
    dialog: () => Promise<PickedFile | null>,
    again: () => Promise<void>,
    back: Step,
  ): Promise<PickedFile | null> {
    if (ui.picking) return null;
    ui.picking = true;
    let file: PickedFile | null;
    try {
      file = await dialog();
    } catch (e) {
      ui.picking = false;
      await fail(e, again, back);
      return null;
    }
    ui.picking = false;
    if (file === null) closed();
    return file;
  }

  async function create(file: PickedFile, discard: boolean): Promise<void> {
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
      d.connected(r.snapshot);
    } catch (e) {
      // The retry asks for access again, inside its click.
      const again = async (drop: boolean) => {
        await files.request(file.fileId).catch(() => false);
        await create(file, drop);
      };
      await failFile(e, file, again, "excelNew");
    }
  }

  async function createNew(): Promise<void> {
    const name = form.fileName.trim().replace(/\.xlsx$/i, "");
    if (name === "") return;
    const file = await pick(
      () => files.pickNew(`${name}.xlsx`),
      createNew,
      "excelNew",
    );
    if (file) await create(file, false);
  }

  /** Asks for write access (first, so it is still inside the click), then connects the file. */
  async function open(file: PickedFile, discard = false): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    let snapshot: TrackerSnapshot;
    try {
      if (!(await files.request(file.fileId))) {
        ui.picking = false;
        ui.refused = file;
        go("accessRefused");
        return;
      }
      go("working");
      snapshot = await rpc(
        "tracker.open",
        withDiscard(
          {
            type: "excel" as const,
            fileId: file.fileId,
            name: file.name.slice(0, MAX_NAME_LENGTH),
            ...(file.keepId ? { keepId: file.keepId } : {}),
          },
          discard,
        ),
      );
    } catch (e) {
      ui.picking = false;
      await failFile(e, file, (drop) => open(file, drop), "excelChoice");
      return;
    }
    ui.picking = false;
    d.connected(snapshot);
  }

  /** Reads the picked file only; one that is not a tracker yet is previewed first. */
  async function inspectThenOpen(file: PickedFile): Promise<void> {
    go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", {
        type: "excel",
        fileId: file.fileId,
      });
    } catch (e) {
      await failFile(e, file, () => inspectThenOpen(file), "excelChoice");
      return;
    }
    if (preview.isTracker) {
      await open(file);
      return;
    }
    ui.confirm = { file, preview };
    go("confirmOpen");
  }

  async function openExisting(): Promise<void> {
    const current = d.current();
    const own =
      current?.type === "excel"
        ? { id: current.id, name: current.name }
        : undefined;
    const file = await pick(
      () => files.pickExisting(own),
      openExisting,
      "excelChoice",
    );
    if (file) await inspectThenOpen(file);
  }

  return {
    get supported(): boolean {
      return files.supported();
    },
    choose(): void {
      if (!files.supported()) return;
      ui.storage = "excel";
      go("excelChoice");
    },
    createForm(): void {
      go("excelNew");
    },
    createNew,
    openExisting,
    open: (file: PickedFile) => open(file),
    /** Try again on the refused step. */
    async allow(): Promise<void> {
      if (ui.refused) await open(ui.refused);
    },
  };
}
