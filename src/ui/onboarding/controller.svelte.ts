/** HLD §9: the onboarding flow as a controller; every transition is an explicit assignment. */
import { PRODUCT_NAME } from "@/config";
import { canPickFiles } from "@/platform/file-picker";
import type { TrackerPreview } from "@/backends/types";
import { describeError } from "@/ui/shared/error-text";
import { readonlyView } from "@/ui/shared/readonly-view";
import type { Services } from "@/ui/shared/services";
import type { Action, OnboardingOptions, PickedFile, Step } from "./types";
import { headingOf, loadProblemOf } from "./headings";
import { initialForm, initialUi } from "./initial-state";
import { createExcelFlow } from "./excel/flow";
import * as excel from "./excel/steps";
import * as google from "./google-steps";
import { createSitesStep } from "./sites-step.svelte";

export type { Step, OnboardingOptions };

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

const isExcel = (file: PickedFile) => file.type === "excel-file";

export function createOnboarding(
  services: Services,
  opts: OnboardingOptions = {},
) {
  const { rpc, sites } = services;

  // The Google sign-in moves behind the Google Sheets card (PRD §4.1): set-up
  // starts on the storage choice, and `checking` hides every step while the
  // silent check runs after that card is picked.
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

  /** The Google Sheets card: a silent check decides between the choice and the sign-in step. */
  async function pickGoogle(): Promise<void> {
    if (ui.checking) return;
    ui.checking = true;
    try {
      await google.checkSession(services);
      go("newOrExisting");
    } catch {
      go("signIn"); // no valid token: the sign-in step comes first (PRD §4.1)
    } finally {
      ui.checking = false;
    }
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

  async function create(discardPending = false): Promise<void> {
    go("working");
    try {
      const r = await rpc(
        "tracker.create",
        google.createRequest(form, discardPending),
      );
      ui.result = {
        snapshot: r.snapshot,
        folderMoveFailed: r.folderMoveFailed,
      };
      go("sites");
      void siteStep.load();
    } catch (e) {
      await fail(e, create);
    }
  }

  async function openSheet(file: PickedFile, d: boolean): Promise<void> {
    go("working");
    try {
      const request = isExcel(file)
        ? excel.openRequest(file, d)
        : google.openRequest(file, d);
      const snapshot = await rpc("tracker.open", request);
      ui.result = { snapshot, folderMoveFailed: false };
      go("sites");
      void siteStep.load();
    } catch (e) {
      await fail(e, (again) => openSheet(file, again));
    }
  }

  /**
   * Previews the picked file; a spreadsheet that is not a tracker yet asks
   * first, and a view-only one asks (read-only confirm) or is refused.
   */
  async function inspectThenOpen(file: PickedFile): Promise<void> {
    go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc(
        "tracker.inspect",
        isExcel(file) ? excel.inspectParams(file) : { fileId: file.fileId },
      );
    } catch (e) {
      await fail(
        e,
        () => inspectThenOpen(file),
        isExcel(file) ? "excelChoice" : "newOrExisting",
      );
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

  async function chooseExisting(): Promise<void> {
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

  // The Excel-file branch (PRD §4.3, §4.4) lives in its own module; it drives
  // this controller's state and transitions through these deps.
  const excelFlow = createExcelFlow({
    rpc,
    files: services.files,
    ui,
    form,
    go,
    fail,
    inspectThenOpen,
    created: () => {
      go("sites");
      void siteStep.load();
    },
  });

  // Set-up starts on the storage choice; a profile whose Excel file this
  // computer never opened starts at Create or open with the §7.3 line.
  void (async () => {
    try {
      const info = await rpc("tracker.storage", undefined);
      if (info?.type === "excel-file" && !info.hasFile) {
        ui.excelNote = info.name;
        go("excelChoice");
        return;
      }
    } catch {
      /* the storage choice is shown either way */
    }
    go("storage");
  })();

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
    get canFinish() {
      return opts.onFinished !== undefined;
    },
    /** Opened from Settings' Switch (PRD §6): the storage step explains what switching does. */
    get switching() {
      return opts.switching === true;
    },
    /** Whether this browser lets extensions open files (PRD §4.1). */
    get canPickFiles() {
      return canPickFiles();
    },
    pickGoogle,
    signIn,
    switchAccount,
    chooseNew() {
      go("statusMode");
    },
    chooseExisting,
    changeFolder,
    // A button handler: ignores its arguments.
    create: () => create(false),
    chooseExcel() {
      go("excelChoice");
    },
    chooseExcelNew() {
      go("excelForm");
    },
    chooseExcelExisting: excelFlow.chooseExisting,
    createExcel: excelFlow.create,
    tryAgainAccess: excelFlow.tryAgainAccess,
    async retry() {
      const again = retryAction;
      retryAction = null;
      if (again) await again();
    },
    back() {
      retryAction = null;
      if (ui.step === "error" && ui.error) go(ui.error.backTo);
      else if (ui.step === "statusMode") go("newOrExisting");
      else if (ui.step === "excelForm") go("excelChoice");
      else if (ui.step === "excelChoice") go("storage");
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
      if (ui.step === "permissionRefused") {
        // The dialog reopens; the refusal message stays until the next pick settles.
        await excelFlow.chooseExisting();
        return;
      }
      const wasExcel = ui.confirm?.file.type === "excel-file";
      ui.confirm = null;
      if (ui.step === "readOnlyRefused") {
        // Keep the file name on screen while the Picker is open; inspectThenOpen resets it.
        if (ui.readOnly?.file.type === "excel-file") {
          ui.readOnly = null;
          await excelFlow.chooseExisting();
          return;
        }
        await chooseExisting();
        return;
      }
      ui.readOnly = null;
      go(wasExcel ? "excelChoice" : "newOrExisting");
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
