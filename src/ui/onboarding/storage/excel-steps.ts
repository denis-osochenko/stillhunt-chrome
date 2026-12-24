/** The Excel side of the set-up flow: the file dialogs, the requests and the refusals. */
import { PRODUCT_NAME } from "@/config";
import type { BackendType, TrackerPreview } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { FileReason } from "@/errors";
import type { PickedFile as Picked } from "@/platform/file-pickers";
import type { StatusMode } from "@/tracker/types";
import type { Services } from "@/ui/shared/services";
import type { Action, PickedFile, Result, Step } from "../types";

/** The name the save dialog proposes; "" when nothing usable was typed (excel LLD §3.4). */
export function suggestedName(text: string): string {
  const name = text
    .trim()
    .replace(/\.xlsx$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "-")
    .replace(/[. ]+$/, "");
  return name === "" ? "" : `${name}.xlsx`;
}

/** Why a picked file is refused (excel PRD §4.4). */
export function refusalText(
  error: { message?: string; file?: { reason: FileReason; what?: string } },
  name: string,
): string {
  const { reason, what } = error.file ?? {};
  if (reason === "password")
    return `“${name}” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`;
  if (reason === "not-readable")
    return `“${name}” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`;
  if (reason === "unsupported")
    return `“${name}” contains ${what ?? "content"}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`;
  return `${error.message ?? `“${name}” can't be used`}.`;
}

export interface ExcelState {
  confirm: { file: PickedFile; preview: TrackerPreview } | null;
  result: Result | null;
  /** The file of the access or refusal step, with the words of the refusal. */
  file: { name: string; fileId: string; refusal?: string } | null;
  picking: boolean;
}

export interface ExcelContext {
  services: Services;
  ui: ExcelState;
  form: { statusMode: StatusMode; fileName: string };
  /** The tracker connected when set-up began, if any. */
  before: () => TrackerSnapshot | null | undefined;
  go: (step: Step) => void;
  fail: (e: unknown, again: Action, backTo: Step) => Promise<void>;
  connected: () => void;
}

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

const picked = (p: Picked): PickedFile => ({ fileId: p.id, name: p.name });

export function createExcelSteps(c: ExcelContext) {
  const { services, ui } = c;
  const { rpc, files } = services;

  /** A switch from Google Sheets signs out of Google (excel HLD §9). */
  async function leaveGoogle(previous: BackendType | null | undefined) {
    try {
      if (previous === "google-sheets" || (await services.auth.hasAccount()))
        await services.auth.signOut();
    } catch {
      /* the new tracker does not depend on it */
    }
  }

  async function finish(snapshot: TrackerSnapshot): Promise<void> {
    await leaveGoogle(c.before()?.backend);
    ui.result = { snapshot, folderMoveFailed: false };
    c.connected();
  }

  /**
   * Runs `pick` as the click's first call. Null when the dialog was closed;
   * undefined when there is nothing left to do, a failure being on screen.
   */
  async function choose(
    pick: () => Promise<Picked | null>,
    again: Action,
    backTo: Step,
  ): Promise<PickedFile | null | undefined> {
    if (ui.picking) return undefined;
    ui.picking = true;
    try {
      const found = await pick();
      return found && picked(found);
    } catch (e) {
      await c.fail(e, again, backTo);
      return undefined;
    } finally {
      ui.picking = false;
    }
  }

  async function create(file: PickedFile, discard: boolean): Promise<void> {
    c.go("working");
    try {
      const out = await rpc("tracker.create", {
        type: "excel-file",
        statusMode: c.form.statusMode,
        fileId: file.fileId,
        ...(discard ? { discardPending: true } : {}),
      });
      await finish(out.snapshot);
    } catch (e) {
      // Queued changes: the same file after the question. Otherwise back to the form.
      const again: Action = isCode(e, "PendingWrites")
        ? (d) => create(file, d)
        : async () => c.go("newFile");
      await c.fail(e, again, "newFile");
    }
  }

  async function chooseNewFile(): Promise<void> {
    const name = suggestedName(c.form.fileName);
    if (name === "") return;
    const file = await choose(
      () => files.pickNew(name),
      async () => c.go("newFile"),
      "newFile",
    );
    if (file) await create(file, false);
    else if (file === null) c.go("newFile"); // closed: also leaves the error step
  }

  async function open(file: PickedFile, discard: boolean): Promise<void> {
    c.go("working");
    try {
      await finish(
        await rpc("tracker.open", {
          type: "excel-file",
          fileId: file.fileId,
          name: file.name,
          ...(discard ? { discardPending: true } : {}),
        }),
      );
    } catch (e) {
      await c.fail(e, (d) => open(file, d), "chooseFile");
    }
  }

  /** Asks for change access, as the first call of a click where there is one. */
  async function access(file: PickedFile): Promise<void> {
    if (await files.request(file.fileId)) return open(file, false);
    ui.file = file;
    c.go("accessRefused");
  }

  async function inspect(file: PickedFile): Promise<void> {
    c.go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", {
        type: "excel-file",
        fileId: file.fileId,
      });
    } catch (e) {
      if (!isCode(e, "FileProblem"))
        return c.fail(e, () => inspect(file), "chooseFile");
      ui.file = {
        ...file,
        refusal: refusalText(e as Parameters<typeof refusalText>[0], file.name),
      };
      c.go("fileRefused");
      return;
    }
    if (preview.isTracker) return access(file);
    ui.confirm = { file, preview };
    c.go("confirmOpen");
  }

  /** "Open an existing tracker" and "Pick another": the dialog opens in the click. */
  async function chooseExisting(): Promise<void> {
    const file = await choose(
      () => files.pickExisting(),
      async () => c.go("chooseFile"),
      "chooseFile",
    );
    if (file === undefined) return;
    ui.confirm = null;
    if (file) await inspect(file);
    else c.go("chooseFile");
  }

  return {
    chooseNewFile,
    chooseExisting,
    /** "Use this file" and "Try again" of the refused access. */
    async useFile(): Promise<void> {
      const file = ui.confirm?.file ?? ui.file;
      if (file) await access(file);
    },
  };
}
