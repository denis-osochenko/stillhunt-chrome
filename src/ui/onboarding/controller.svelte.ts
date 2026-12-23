/** HLD §9: the onboarding flow as a controller; every transition is an explicit assignment. */
import { PRODUCT_NAME } from "@/config";
import type { BackendType, TrackerPreview } from "@/backends/types";
import { describeError } from "@/ui/shared/error-text";
import { readonlyView } from "@/ui/shared/readonly-view";
import type { Services } from "@/ui/shared/services";
import type {
  Action,
  OnboardingOptions,
  PickedFile,
  Result,
  Step,
} from "./types";
import { headingOf, loadProblemOf } from "./headings";
import { initialForm, initialUi } from "./initial-state";
import * as google from "./google/google-steps";
import { createExcelFlow } from "./excel/excel-flow.svelte";
import { createSitesStep } from "./steps/sites-step.svelte";

export type { Step, OnboardingOptions };

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

export function createOnboarding(
  services: Services,
  opts: OnboardingOptions = {},
) {
  const { rpc, sites } = services;

  const ui = $state(initialUi());
  const form = $state(initialForm());
  const siteStep = createSitesStep(sites);
  // Non-reactive: the action behind Try again, and the one behind "Discard and continue".
  let retryAction: (() => Promise<void>) | null = null;
  let discardAction: (() => Promise<void>) | null = null;
  let discardBack: Step = "newOrExisting";

  const loadProblem = () => loadProblemOf(ui.result);
  // The backend connected when set-up started. A value, not a read of the options: a pushed snapshot can change the
  // page's backend before the switch is decided (excel PRD §6).
  const startedOn: BackendType | null = opts.currentBackend ?? null;

  const headingFor = (s: Step) =>
    headingOf(s, {
      confirmName: ui.confirm?.file.name ?? excel.file?.name ?? "",
      discardCount: ui.discard?.count ?? null,
      loadProblem: loadProblem() !== null,
    });

  function go(next: Step) {
    ui.step = next;
    opts.setTitle?.(`${PRODUCT_NAME} – ${headingFor(next)}`);
  }

  /** A tracker is connected (Google or Excel): the job sites step follows. */
  function connected(result: Result) {
    ui.result = result;
    // excel PRD §6: switching from Google Sheets to Excel signs out of Google.
    if (startedOn === "google-sheets" && result.snapshot.backend === "excel")
      void leaveGoogle();
    go("sites");
    void siteStep.load();
  }

  const excel = createExcelFlow(services, { go, connected, askDiscard });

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

  /** The first step's Google card: the silent sign-in check decides between the sign-in step and the choice. */
  async function chooseGoogle(): Promise<void> {
    if (ui.checking) return;
    ui.checking = true;
    try {
      await google.checkSession(services);
      go("newOrExisting");
    } catch {
      go("signIn"); // the user has no valid sign-in yet
    } finally {
      ui.checking = false;
    }
  }

  /** The first step's Excel card; disabled (and ignored) where the browser has no file pickers (excel PRD §4.1). */
  function chooseExcel(): void {
    if (services.files.supported()) go("excelChoice");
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

  /** Signs out of Google after a switch to Excel; best effort, the next Google step asks for the sign-in again. */
  async function leaveGoogle(): Promise<void> {
    try {
      await google.signOut(services);
    } catch {
      /* the stored sign-in stays until the next Google call finds it */
    }
    try {
      await rpc("auth.changed", { signedIn: false });
    } catch {
      /* best effort */
    }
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
      connected({ snapshot: r.snapshot, folderMoveFailed: r.folderMoveFailed });
    } catch (e) {
      await fail(e, create);
    }
  }

  async function openSheet(file: PickedFile, d: boolean): Promise<void> {
    go("working");
    try {
      const snapshot = await rpc("tracker.open", google.openRequest(file, d));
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
      preview = await rpc("tracker.inspect", { fileId: file.fileId });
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

  const api = {
    form,
    get nameOk() {
      return form.name.trim() !== "";
    },
    sites: siteStep,
    /** The Excel side of set-up (excel PRD §4.2–§4.4). */
    excel,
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
    /** Whether the browser lets the extension open files (excel PRD §4.1). */
    get excelSupported() {
      return services.files.supported();
    },
    /** A tracker is connected, so set-up is a switch (excel PRD §6). */
    get switching() {
      return startedOn !== null;
    },
    /** A stored Excel tracker this computer has no file for (excel PRD §7.3). */
    get storedFile() {
      return opts.storedFile ?? null;
    },
    chooseGoogle,
    chooseExcel,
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
      else if (ui.step === "statusMode") go("newOrExisting");
      else if (ui.step === "readOnlyRefused") {
        ui.readOnly = null;
        go("newOrExisting");
      } else if (
        ui.step === "signIn" ||
        ui.step === "newOrExisting" ||
        ui.step === "excelChoice"
      )
        go("storage");
      else if (
        ui.step === "excelNew" ||
        ui.step === "excelConfirm" ||
        ui.step === "excelProblem"
      )
        excel.back();
    },
    async confirmOpen() {
      const c = ui.confirm;
      if (c) await openSheet(c.file, false);
    },
    async pickAnother() {
      ui.confirm = null;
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
  // Set-up starts at the storage choice; a stored Excel tracker this computer has no file for starts at Create or open.
  go(opts.storedFile ? "excelChoice" : "storage");
  // The state is read through getters: components cannot assign it.
  return Object.defineProperties(
    api,
    Object.getOwnPropertyDescriptors(readonlyView(ui)),
  ) as typeof api & Readonly<typeof ui>;
}

export type Onboarding = ReturnType<typeof createOnboarding>;
