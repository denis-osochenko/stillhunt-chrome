/** HLD §9: the onboarding flow as a controller; every transition is an explicit assignment. */
import { PRODUCT_NAME } from "@/config";
import type { TrackerPreview } from "@/backends/types";
import { describeError } from "@/ui/shared/error-text";
import { readonlyView } from "@/ui/shared/readonly-view";
import type { Services } from "@/ui/shared/services";
import type {
  Action,
  OnboardingOptions,
  PickedFile,
  Step,
  Storage,
} from "./types";
import type { PickedTrackerFile } from "@/ui/files/tracker-files";
import { fileState } from "@/ui/files/file-state";
import { headingOf, loadProblemOf } from "./headings";
import { initialForm, initialUi } from "./initial-state";
import * as google from "./google-steps";
import { createSitesStep } from "./sites-step.svelte";

export type { Step, OnboardingOptions };

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

export function createOnboarding(
  services: Services,
  opts: OnboardingOptions = {},
) {
  const { rpc, sites, files } = services;
  // What the profile used when set-up opened: a switch leaves it behind.
  const current = opts.current ?? null;
  /** The name of the profile's Excel file when this computer has none. */
  const missingFile =
    fileState(current) === "notHere" ? (current?.source?.name ?? "") : null;

  // `checking` hides every step while a silent sign-in check runs.
  const ui = $state(initialUi());
  const form = $state(initialForm());
  const siteStep = createSitesStep(sites);
  // Non-reactive: the action behind Try again, and the one behind "Discard and continue".
  let retryAction: (() => Promise<void>) | null = null;
  let discardAction: (() => Promise<void>) | null = null;
  let discardBack: Step = "newOrExisting";

  const loadProblem = () => loadProblemOf(ui.result);

  const headingFor = (s: Step) =>
    headingOf(s, {
      confirmName: ui.confirm?.file.name ?? "",
      discardCount: ui.discard?.count ?? null,
      loadProblem: loadProblem() !== null,
      excel: ui.storage === "excel",
    });

  function go(next: Step) {
    ui.step = next;
    opts.setTitle?.(`${PRODUCT_NAME} – ${headingFor(next)}`);
  }

  async function fail(
    e: unknown,
    again: Action,
    backTo: Step = "newOrExisting",
  ) {
    if (isCode(e, "PendingWrites")) {
      return askDiscard(again, backTo);
    }
    ui.error = { copy: describeError(e), backTo };
    retryAction = () => again(false);
    go("error");
  }

  /** D9: tracker.create/open refused because of queued writes; ask before dropping them. */
  async function askDiscard(again: Action, backTo: Step) {
    let count: number | null = null;
    try {
      count = (await rpc("tracker.load", undefined)).pendingWrites;
    } catch {
      /* the question is asked without a number */
    }
    // The queue emptied on its own (a retry succeeded): nothing to discard.
    if (count === 0) return again(false);
    ui.discard = { count };
    discardBack = backTo;
    discardAction = () => again(true);
    go("discard");
  }

  /** Google Sheets: signed in already skips the sign-in step. */
  async function chooseStorage(storage: Storage): Promise<void> {
    ui.storage = storage;
    if (storage === "excel") return go("newOrExisting");
    ui.checking = true;
    try {
      await google.checkSession(services);
      go("newOrExisting");
    } catch {
      go("signIn");
    } finally {
      ui.checking = false;
    }
  }

  /** A switch from Google Sheets to Excel also signs out of Google (PRD §6). */
  async function leaveGoogle(): Promise<void> {
    if (ui.storage !== "excel" || current?.backend !== "google-sheets") return;
    try {
      await google.signOut(services);
    } catch (e) {
      console.warn("Could not sign out of Google", e);
    }
  }

  function connected(result: NonNullable<typeof ui.result>) {
    ui.result = result;
    go("sites");
    void siteStep.load();
  }

  async function signIn(): Promise<void> {
    if (ui.signingIn) return;
    ui.signingIn = true;
    try {
      await google.signIn(services);
      await rpc("auth.changed", { signedIn: true });
      go("newOrExisting");
    } catch (e) {
      if (google.isSignInCancelled(e)) {
        go("signIn"); // the user backed out: stay put, no error
        return;
      }
      await fail(e, signIn, "signIn");
    } finally {
      ui.signingIn = false;
    }
  }

  /** Wrong account picked: sign out of Google and start again from the sign-in step. */
  async function switchAccount(): Promise<void> {
    if (ui.switchingAccount) return;
    const from = ui.step;
    ui.switchingAccount = true;
    try {
      await google.signOut(services);
    } catch (e) {
      await fail(e, switchAccount, from);
      return;
    } finally {
      ui.switchingAccount = false;
    }
    try {
      await rpc("auth.changed", { signedIn: false });
    } catch {
      /* best effort: the worker finds the token gone on its next call */
    }
    go("signIn");
  }

  async function changeFolder(): Promise<void> {
    if (ui.pickingFolder) return;
    ui.pickingFolder = true;
    let picked;
    try {
      picked = await google.chooseFolder(services);
    } catch (e) {
      await fail(e, changeFolder, "statusMode");
      return;
    } finally {
      ui.pickingFolder = false;
    }
    if (picked === google.SIGN_IN_NEEDED) return go("signIn");
    // Closed without a choice: keep the current location.
    if (picked !== null) form.folder = picked;
    go("statusMode"); // also leaves the error step after a retry
  }

  /** `fileId`: the Excel file picked to save into; absent for a Google Sheet. */
  async function create(
    discardPending = false,
    fileId?: string,
  ): Promise<void> {
    go("working");
    try {
      const r = await rpc(
        "tracker.create",
        fileId === undefined
          ? google.createRequest(form, discardPending)
          : google.createFileRequest(form, fileId, discardPending),
      );
      await leaveGoogle();
      connected({
        snapshot: r.snapshot,
        folderMoveFailed: r.folderMoveFailed,
      });
    } catch (e) {
      // A picked file's name and mode are on the form; a Sheet goes to the choice.
      const backTo = fileId === undefined ? "newOrExisting" : "statusMode";
      await fail(e, (again) => create(again, fileId), backTo);
    }
  }

  /** The save dialog is the click's first call; closing it changes nothing. */
  async function createFile(): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    try {
      const picked = await files.create(`${form.name.trim()}.xlsx`);
      if (!picked) return;
      // The save dialog has granted access; this covers a browser that did not.
      if (await picked.allow()) await create(false, picked.id);
      else refuse(picked);
    } catch (e) {
      await fail(e, createFile, "statusMode");
    } finally {
      ui.picking = false;
    }
  }

  async function openSheet(file: PickedFile, d: boolean): Promise<void> {
    go("working");
    try {
      // An accepted Excel file may take over the id the profile already has.
      const fileId =
        ui.storage === "excel" && ui.picked
          ? await ui.picked.adopt()
          : file.fileId;
      const snapshot = await rpc(
        "tracker.open",
        google.openRequest(
          { ...file, fileId },
          d,
          ui.storage ?? "google-sheets",
        ),
      );
      await leaveGoogle();
      connected({ snapshot, folderMoveFailed: false });
    } catch (e) {
      await fail(e, (again) => openSheet(file, again));
    }
  }

  /** Previews the picked file; a spreadsheet that is not a tracker yet asks first, and a view-only one asks (read-only confirm) or is refused. */
  async function inspectThenOpen(file: PickedFile): Promise<void> {
    go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", {
        type: ui.storage ?? "google-sheets",
        fileId: file.fileId,
      });
    } catch (e) {
      await fail(e, () => inspectThenOpen(file));
      return;
    }
    ui.confirm = null;
    ui.readOnly = null;
    // add-page HLD §8: a view-only file goes to the read-only steps
    if (!preview.canEdit) {
      ui.readOnly = { file, preview };
      go(preview.isTracker ? "readOnlyConfirm" : "readOnlyRefused");
      return;
    }
    if (preview.isTracker) {
      await openSheet(file, false);
      return;
    }
    ui.confirm = { file, preview };
    go("confirmOpen");
  }

  function refuse(picked: PickedTrackerFile) {
    ui.refused = picked;
    go("accessRefused");
  }

  /** Chrome asks to change the file; refused, the user may try again or pick another. */
  async function allowThenOpen(picked: PickedTrackerFile): Promise<void> {
    if (!(await picked.allow())) return refuse(picked);
    ui.refused = null;
    ui.picked = picked;
    await inspectThenOpen({ fileId: picked.id, name: picked.name });
  }

  async function chooseFile(): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    try {
      const source = current?.backend === "excel" ? current.source : null;
      const picked = await files.open(source ?? undefined);
      if (!picked) return go("newOrExisting");
      await allowThenOpen(picked);
    } catch (e) {
      await fail(e, chooseFile);
    } finally {
      ui.picking = false;
    }
  }

  async function chooseExisting(): Promise<void> {
    if (ui.storage === "excel") return chooseFile();
    if (ui.picking) return;
    ui.picking = true;
    let file;
    try {
      file = await google.chooseSpreadsheet(services);
    } catch (e) {
      await fail(e, chooseExisting);
      return;
    } finally {
      ui.picking = false;
    }
    if (file === google.SIGN_IN_NEEDED) return go("signIn");
    if (file === null) return go("newOrExisting");
    await inspectThenOpen(file);
  }

  // A computer without the profile's file starts at "open it" (PRD §7.3).
  if (missingFile === null) go("storage");
  else void chooseStorage("excel");

  const api = {
    form,
    get nameOk() {
      return form.name.trim() !== "";
    },
    sites: siteStep,
    continueFromSites() {
      go("done");
    },
    get heading() {
      return headingFor(ui.step);
    },
    get loadProblem() {
      return loadProblem();
    },
    get sheetUrl() {
      return google.sheetUrlOf(ui.result);
    },
    get canCancel() {
      return opts.onCancel !== undefined;
    },
    get excel() {
      return ui.storage === "excel";
    },
    missingFile,
    get filesSupported() {
      return files.supported();
    },
    /** Set-up was opened over a connected tracker. */
    switching: opts.onCancel !== undefined && current?.source != null,
    chooseStorage,
    createFile,
    async tryAccess() {
      if (ui.refused) await allowThenOpen(ui.refused);
    },
    get canFinish() {
      return opts.onFinished !== undefined;
    },
    signIn,
    switchAccount,
    chooseNew() {
      go("statusMode");
    },
    chooseExisting,
    changeFolder,
    // A button handler: ignores its arguments.
    create: () => create(false),
    async retry() {
      const again = retryAction;
      retryAction = null;
      if (again) await again();
    },
    back() {
      retryAction = null;
      if (ui.step === "error" && ui.error) go(ui.error.backTo);
      else if (ui.step === "statusMode" || ui.step === "accessRefused")
        go("newOrExisting");
      else if (ui.step === "newOrExisting" || ui.step === "signIn")
        go("storage");
      else if (ui.step === "readOnlyRefused") {
        ui.readOnly = null;
        go("newOrExisting");
      }
    },
    async confirmOpen() {
      const c = ui.confirm;
      if (c) await openSheet(c.file, false);
    },
    async pickAnother() {
      ui.confirm = null;
      ui.refused = null;
      if (ui.storage === "excel") return chooseFile();
      if (ui.step === "readOnlyRefused") {
        // Keep the file name on screen while the Picker is open; inspectThenOpen resets it.
        await chooseExisting();
        return;
      }
      ui.readOnly = null;
      go("newOrExisting");
    },
    async useReadOnly() {
      const c = ui.readOnly;
      if (c) await openSheet(c.file, false);
    },
    async discardAndContinue() {
      const go_ = discardAction;
      discardAction = null;
      ui.discard = null;
      if (go_) await go_();
    },
    keepPending() {
      discardAction = null;
      ui.discard = null;
      go(discardBack);
    },
    cancel() {
      opts.onCancel?.();
    },
    finish() {
      opts.onFinished?.();
    },
  };
  // The state is read through getters: components cannot assign it.
  return Object.defineProperties(
    api,
    Object.getOwnPropertyDescriptors(readonlyView(ui)),
  ) as typeof api & Readonly<typeof ui>;
}

export type Onboarding = ReturnType<typeof createOnboarding>;
