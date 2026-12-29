/** The Excel side of set-up: the file dialogs, access, create and open (Excel storage PRD §4). Never calls Google, except to sign out after a switch. */
import { MAX_NAME_LENGTH } from "@/config";
import type { TrackerPreview } from "@/backends/types";
import type { PickedFile } from "@/platform/file-access";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { refusalOf, type FileProblem } from "@/tracker/file-problem";
import type { Services } from "@/ui/shared/services";
import * as google from "./google-steps";
import type { initialForm, initialUi } from "./initial-state";
import type { Action, Elsewhere, Step } from "./types";

export interface ExcelContext {
  services: Services;
  ui: ReturnType<typeof initialUi>;
  form: ReturnType<typeof initialForm>;
  go: (step: Step) => void;
  fail: (e: unknown, again: Action, backTo?: Step) => Promise<void>;
  connected: (snapshot: TrackerSnapshot) => void;
  /** The tracker before this set-up was a Google Sheet. */
  leavesGoogle: boolean;
  /** The tracker of another computer, when this one never opened it. */
  elsewhere: () => Elsewhere | undefined;
}

/** Problems that another try cannot solve: the file itself is refused. */
const REFUSED: ReadonlySet<FileProblem["kind"]> = new Set([
  "password",
  "unreadable",
  "unkept",
]);

const fileName = (name: string) =>
  `${name.trim().replace(/[\\/:*?"<>|]/g, "-")}.xlsx`;

const capped = (name: string) => name.slice(0, MAX_NAME_LENGTH);

const discarding = (discard: boolean) =>
  discard ? { discardPending: true } : {};

export function createExcelSteps(c: ExcelContext) {
  const { services, ui, form, go, fail } = c;
  const { rpc, files } = services;

  /** Chrome's answer; false also when it could not ask (no click to ask on). */
  const allow = (file: PickedFile) =>
    files.allow(file.fileId).catch(() => false);

  /** Best effort: the switch is done whatever Google answers. */
  async function signOutOfGoogle(): Promise<void> {
    try {
      await google.signOut(services);
    } catch {
      /* the token stays until it expires */
    }
    try {
      await rpc("auth.changed", { signedIn: false });
    } catch {
      /* the worker builds no Google client for an Excel tracker */
    }
  }

  function connected(snapshot: TrackerSnapshot): void {
    if (c.leavesGoogle) void signOutOfGoogle();
    c.connected(snapshot);
  }

  function refused(file: PickedFile, e: unknown): boolean {
    const problem = (e as { problem?: FileProblem } | null)?.problem;
    if (!problem || !REFUSED.has(problem.kind)) return false;
    ui.refusal = refusalOf(file.name, problem);
    go("fileRefused");
    return true;
  }

  /**
   * The id to connect `file` under. A file with the name of the tracker of another computer is that
   * tracker: it keeps the connection's id, because a new one would disconnect the other computer.
   */
  async function idOf(file: PickedFile): Promise<string> {
    const theirs = c.elsewhere();
    if (theirs === undefined || theirs.name !== capped(file.name))
      return file.fileId;
    await files.keepAs(file.fileId, theirs.id);
    return theirs.id;
  }

  /** Opens `ui.picked`. Asks for access before anything else, so that it runs inside the click. */
  async function open(discard = false): Promise<void> {
    const file = ui.picked;
    if (!file) return;
    const asked = allow(file);
    go("working");
    if (!(await asked)) return go("filePermission");
    try {
      connected(
        await rpc("tracker.open", {
          type: "excel",
          fileId: await idOf(file),
          name: capped(file.name),
          ...discarding(discard),
        }),
      );
    } catch (e) {
      if ((e as { code?: string } | null)?.code === "FileAccess")
        return go("filePermission");
      if (!refused(file, e)) await fail(e, open);
    }
  }

  async function inspect(file: PickedFile): Promise<void> {
    go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", {
        type: "excel",
        fileId: file.fileId,
      });
    } catch (e) {
      // Any problem found here is shown as a refusal: nothing has been written.
      const problem = (e as { problem?: FileProblem } | null)?.problem;
      if (!problem) return fail(e, () => inspect(file));
      ui.refusal = refusalOf(file.name, problem);
      return go("fileRefused");
    }
    if (preview.isTracker) return open();
    ui.confirm = { file, preview };
    go("confirmOpen");
  }

  /** One dialog at a time; null when it was closed or failed. Call `pick` inside the click. */
  async function dialog(
    pick: () => Promise<PickedFile | null>,
    again: Action,
    backTo: Step,
  ): Promise<PickedFile | null> {
    if (ui.picking) return null;
    ui.picking = true;
    try {
      const file = await pick();
      if (file) ui.picked = file;
      return file;
    } catch (e) {
      await fail(e, again, backTo);
      return null;
    } finally {
      ui.picking = false;
    }
  }

  async function chooseExisting(): Promise<void> {
    const file = await dialog(
      () => files.pickExisting(),
      chooseExisting,
      "newOrExisting",
    );
    if (file) await inspect(file);
  }

  /** Writes the new tracker into `ui.picked`; a retry keeps the file. */
  async function create(discard = false): Promise<void> {
    const file = ui.picked;
    if (!file) return;
    // The save dialog granted access; on a retry this click can restore it.
    const asked = allow(file);
    go("working");
    await asked;
    try {
      const r = await rpc("tracker.create", {
        type: "excel",
        fileId: file.fileId,
        title: capped(file.name),
        statusMode: form.statusMode,
        ...discarding(discard),
      });
      connected(r.snapshot);
    } catch (e) {
      await fail(e, create, "newFile");
    }
  }

  async function chooseWhereToSave(): Promise<void> {
    if (form.name.trim() === "") return;
    const file = await dialog(
      () => files.pickNew(fileName(form.name)),
      chooseWhereToSave,
      "newFile",
    );
    if (file) await create();
  }

  return {
    open: () => open(),
    allowAgain: () => open(),
    chooseExisting,
    chooseWhereToSave,
  };
}
