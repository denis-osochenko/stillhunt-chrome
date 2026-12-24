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
import * as google from "./google-steps";
import { createSitesStep } from "./sites-step.svelte";
import { createExcelFlow } from "./storage/excel-flow";
import { elsewhereText } from "@/ui/file/text";

export type { Step, OnboardingOptions };

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

export function createOnboarding(
  services: Services,
  opts: OnboardingOptions = {},
) {
  const { rpc, sites } = services;

  const current = opts.current ?? null;
  /** The tracker is an Excel file this computer has not opened (Excel PRD §7.3). */
  const elsewhere = elsewhereText(current);
  // Finishing with an Excel file signs out of Google (Excel PRD §6).
  let googleUsed = current?.backend === "google-sheets";

  // `checking` (the silent sign-in check) hides every step until it settles.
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
      fileName: ui.file?.name ?? "",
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

  async function signIn(): Promise<void> {
    if (ui.signingIn) return;
    ui.signingIn = true;
    try {
      await google.signIn(services);
      googleUsed = true;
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

  async function connected(r: Result): Promise<void> {
    ui.result = r;
    if (r.snapshot.backend === "excel" && googleUsed) {
      googleUsed = false;
      await google
        .signOut(services)
        .catch((e: unknown) => console.warn("Could not sign out", e));
    }
    go("sites");
    void siteStep.load();
  }

  async function create(discardPending = false): Promise<void> {
    go("working");
    try {
      const r = await rpc(
        "tracker.create",
        google.createRequest(form, discardPending),
      );
      await connected(r);
    } catch (e) {
      await fail(e, create);
    }
  }

  async function openSheet(file: PickedFile, d: boolean): Promise<void> {
    go("working");
    try {
      const snapshot = await rpc("tracker.open", google.openRequest(file, d));
      await connected({ snapshot, folderMoveFailed: false });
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
        type: "google-sheets",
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

  async function chooseSheet(): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    let file;
    try {
      file = await google.chooseSpreadsheet(services);
    } catch (e) {
      await fail(e, chooseSheet);
      return;
    } finally {
      ui.picking = false;
    }
    if (file === google.SIGN_IN_NEEDED) return go("signIn");
    if (file === null) return go("newOrExisting");
    await inspectThenOpen(file);
  }

  const excel = createExcelFlow({ services, ui, form, go, fail, connected });

  /** Google is asked for nothing before its card is chosen (Excel PRD §1). */
  async function chooseStorage(type: BackendType): Promise<void> {
    if (ui.checking) return;
    ui.storage = type;
    ui.refused = null;
    if (type === "excel") return go("newOrExisting");
    // Already signed in (e.g. opened to switch trackers): skip the sign-in step.
    ui.checking = true;
    let next: Step = "newOrExisting";
    try {
      await google.checkSession(services);
      googleUsed = true;
    } catch {
      next = "signIn";
    }
    ui.checking = false;
    go(next);
  }

  const chooseExisting = () =>
    ui.storage === "excel" ? excel.chooseExisting() : chooseSheet();

  // Another computer's Excel tracker: straight to opening the file here.
  go(elsewhere === null ? "storage" : "newOrExisting");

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
    /** Whether this browser lets extensions open files. */
    canUseFiles: services.files.supported(),
    elsewhere,
    /** Set-up replaces a tracker that this computer uses. */
    switching: elsewhere === null && (current?.backend ?? null) !== null,
    chooseStorage,
    saveNewFile: excel.saveNew,
    allowFile: excel.allow,
    signIn,
    switchAccount,
    chooseNew() {
      ui.refused = null;
      go(ui.storage === "excel" ? "newFile" : "statusMode");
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
      else if (ui.step === "signIn" || ui.step === "newOrExisting")
        go("storage");
      else if (ui.step === "statusMode" || ui.step === "newFile")
        go("newOrExisting");
      else if (ui.step === "readOnlyRefused") {
        ui.readOnly = null;
        go("newOrExisting");
      }
    },
    async confirmOpen() {
      const c = ui.confirm;
      if (!c) return;
      if (ui.storage === "excel") await excel.use(c.file);
      else await openSheet(c.file, false);
    },
    async pickAnother() {
      ui.confirm = null;
      if (ui.step === "readOnlyRefused" || ui.step === "fileAccess") {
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
