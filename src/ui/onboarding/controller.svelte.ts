/** HLD §9: the onboarding flow as a controller; every transition is an explicit assignment. */
import { PRODUCT_NAME } from "@/config";
import type { BackendType, TrackerPreview } from "@/backends/types";
import { describeError } from "@/ui/shared/error-text";
import { fileState } from "@/ui/shared/files/state";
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
import * as excel from "./excel/excel-steps";
import * as google from "./google/google-steps";
import { createSitesStep } from "./sites-step.svelte";

export type { Step, OnboardingOptions };

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

export function createOnboarding(
  services: Services,
  opts: OnboardingOptions = {},
) {
  const { rpc, sites, files } = services;
  const current = opts.current ?? null;
  /** The profile's Excel file this computer never opened (excel-storage PRD §7.3). */
  const unknown = fileState(current)?.kind === "unknown";

  // `checking` (the silent sign-in check) hides every step until it settles.
  const ui = $state(initialUi());
  const form = $state(initialForm());
  const siteStep = createSitesStep(sites);
  // Non-reactive: the action behind Try again, and the one behind "Discard and continue".
  let retryAction: (() => Promise<void>) | null = null;
  let discardAction: (() => Promise<void>) | null = null;
  let askAction: (() => Promise<void>) | null = null;
  let discardBack: Step = "newOrExisting";
  /** Google is signed in for the tracker in use, or was during this set-up. */
  let googleUsed = current?.backend === "google-sheets";

  const loadProblem = () => loadProblemOf(ui.result);

  const headingFor = (s: Step) =>
    headingOf(s, {
      confirmName: ui.confirm?.file.name ?? "",
      discardCount: ui.discard?.count ?? null,
      loadProblem: loadProblem() !== null,
      storage: ui.storage,
      refused: ui.fileProblem?.message != null,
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

  /** The storage card: Excel needs nothing first, Google a sign-in (skipped when there is one already). */
  async function chooseStorage(type: BackendType): Promise<void> {
    ui.storage = type;
    if (type === "excel-file") return go("newOrExisting");
    ui.checking = true;
    try {
      await google.checkSession(services);
      googleUsed = true;
      go("newOrExisting");
    } catch {
      go("signIn");
    } finally {
      ui.checking = false;
    }
  }

  /** The new tracker is connected: on to the job sites. */
  function connected(result: Result) {
    ui.result = result;
    // excel-storage PRD §6: with an Excel tracker nobody stays signed in to Google.
    if (ui.storage === "excel-file" && googleUsed)
      google.signOut(services).catch((e: unknown) => {
        console.warn("Could not sign out of Google", e);
      });
    go("sites");
    void siteStep.load();
  }

  async function create(discardPending = false): Promise<void> {
    if (ui.storage === "excel-file") return createFile();
    go("working");
    try {
      connected(
        await rpc("tracker.create", google.createRequest(form, discardPending)),
      );
    } catch (e) {
      await fail(e, create);
    }
  }

  /** The save dialog makes the file (and empties one that was there); the tracker is then written into it. */
  async function createFile(): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    let file;
    try {
      file = await files.save(form.name);
    } catch (e) {
      return await fail(e, createFile, "statusMode");
    } finally {
      ui.picking = false;
    }
    if (file === null) return go("statusMode");
    await createIn(file, false);
  }

  async function createIn(file: PickedFile, d: boolean): Promise<void> {
    go("working");
    try {
      const request = excel.createRequest(file, form.statusMode, d);
      connected(await rpc("tracker.create", request));
    } catch (e) {
      await fail(e, (again) => createIn(file, again), "statusMode");
    }
  }

  /** Asks Chrome for the file. Refused: a step that says why it is needed, with Try again. */
  async function allowed(
    file: PickedFile,
    again: () => Promise<void>,
  ): Promise<boolean> {
    if (await excel.allowed(services, file)) return true;
    ui.fileProblem = { file, message: null };
    askAction = again;
    go("fileProblem");
    return false;
  }

  async function connect(file: PickedFile, d: boolean): Promise<void> {
    const isFile = ui.storage === "excel-file";
    // Asked straight after the pick or the click, while Chrome still accepts the question.
    if (isFile && !(await allowed(file, () => connect(file, d)))) return;
    go("working");
    try {
      const { openRequest } = isFile ? excel : google;
      const snapshot = await rpc("tracker.open", openRequest(file, d));
      connected({ snapshot, folderMoveFailed: false });
    } catch (e) {
      await fail(e, (again) => connect(file, again));
    }
  }

  /** Previews the picked file; one that is not a tracker yet asks first, and a view-only spreadsheet asks (read-only confirm) or is refused. */
  async function inspectThenOpen(
    file: PickedFile,
    asked = false,
  ): Promise<void> {
    go("working");
    let preview: TrackerPreview;
    try {
      preview = await rpc("tracker.inspect", {
        type: ui.storage,
        fileId: file.fileId,
      });
    } catch (e) {
      // Chrome may withhold even reading: the same question, then the preview.
      if (!asked && excel.isWithheld(e)) {
        if (await allowed(file, () => inspectThenOpen(file)))
          await inspectThenOpen(file, true);
        return;
      }
      if (excel.isRefusal(e)) {
        ui.fileProblem = { file, message: e.message };
        return go("fileProblem");
      }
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
      await connect(file, false);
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
      file = await (ui.storage === "excel-file"
        ? files.open()
        : google.chooseSpreadsheet(services));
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

  // Also the title of the first step.
  go(unknown && files.supported() ? "newOrExisting" : "storage");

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
    chooseStorage,
    /** False: this browser does not let extensions open files. */
    get filesSupported() {
      return files.supported();
    },
    /** The line about the file to open on this computer; "" when there is none. */
    unknownFile: unknown ? (fileState(current)?.text ?? "") : "",
    /** A tracker is in use, so set-up switches to another one. */
    switching: current !== null && current.backend !== null && !unknown,
    get canCancel() {
      return opts.onCancel !== undefined;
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
      else if (ui.step === "statusMode" || ui.step === "fileProblem")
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
      if (c) await connect(c.file, false);
    },
    /** Asks Chrome once more for a file it was not allowed to change. */
    async askAgain() {
      await askAction?.();
    },
    async pickAnother() {
      ui.confirm = null;
      if (ui.step === "readOnlyRefused" || ui.step === "fileProblem") {
        // Keep the file name on screen while the Picker is open; inspectThenOpen resets it.
        await chooseExisting();
        return;
      }
      ui.readOnly = null;
      go("newOrExisting");
    },
    async useReadOnly() {
      const c = ui.readOnly;
      if (c) await connect(c.file, false);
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
