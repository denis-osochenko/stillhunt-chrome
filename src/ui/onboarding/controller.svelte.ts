/** HLD §9: the onboarding flow as a controller; every transition is an explicit assignment. */
import { PRODUCT_NAME } from "@/config";
import type { BackendType, TrackerPreview } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { describeError } from "@/ui/shared/error-text";
import { readonlyView } from "@/ui/shared/readonly-view";
import type { Services } from "@/ui/shared/services";
import type { Action, OnboardingOptions, PickedFile, Step } from "./types";
import { headingOf, loadProblemOf } from "./headings";
import { initialForm, initialUi } from "./initial-state";
import * as excel from "./excel/flow";
import * as google from "./google/google-steps";
import { createSitesStep } from "./sites-step.svelte";

export type { Step, OnboardingOptions };

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

export function createOnboarding(
  services: Services,
  opts: OnboardingOptions = {},
) {
  const { rpc, sites } = services;

  // `checking` hides every step while the silent sign-in check runs.
  const ui = $state(initialUi());
  const form = $state(initialForm());
  const siteStep = createSitesStep(sites);
  // Non-reactive: the action behind Try again, and the one behind "Discard and continue".
  let retryAction: (() => Promise<void>) | null = null;
  let discardAction: (() => Promise<void>) | null = null;
  let discardBack: Step = "newOrExisting";
  // The picked Excel file, for asking for access again.
  let held: FileSystemFileHandle | null = null;

  const loadProblem = () => loadProblemOf(ui.result);

  const headingFor = (s: Step) =>
    headingOf(s, {
      confirmName: ui.confirm?.file.name ?? "",
      accessName: held?.name ?? "",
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
    // Opening a file: a withdrawn permission is asked again, a refused file is replaced.
    const opening = ui.kind === "excel" && backTo === "newOrExisting";
    if (opening && held && isCode(e, "FileAccess")) return go("fileAccess");
    const pickAnother = opening && isCode(e, "FileProblem");
    ui.error = { copy: describeError(e), backTo, pickAnother };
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

  function connected(snapshot: TrackerSnapshot, folderMoveFailed = false) {
    ui.result = { snapshot, folderMoveFailed };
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
      connected(r.snapshot, r.folderMoveFailed);
    } catch (e) {
      await fail(e, create);
    }
  }

  async function createFile(file: PickedFile, d: boolean): Promise<void> {
    go("working");
    try {
      const request = excel.createRequest(form.statusMode, file.fileId, d);
      connected((await rpc("tracker.create", request)).snapshot);
    } catch (e) {
      await fail(e, (again) => createFile(file, again), "newFile");
    }
  }

  /** The save dialog first: it needs the click. */
  async function chooseWhere(): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    let file;
    try {
      file = await excel.pickNew(services.files, excel.saveName(form.name));
    } catch (e) {
      await fail(e, chooseWhere, "newFile");
      return;
    } finally {
      ui.picking = false;
    }
    if (file === null) return go("newFile");
    await createFile(file, false);
  }

  async function openSheet(file: PickedFile, d: boolean): Promise<void> {
    go("working");
    try {
      const request =
        ui.kind === "excel"
          ? excel.openRequest(file, d)
          : google.openRequest(file, d);
      connected(await rpc("tracker.open", request));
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
        type: ui.kind,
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

  async function afterPick(picked: excel.Picked): Promise<void> {
    // A closed dialog leaves the step it was opened from.
    if (picked.kind === "closed") return;
    held = picked.handle;
    if (picked.kind === "refused") return go("fileAccess");
    await inspectThenOpen(picked.file);
  }

  async function chooseFile(): Promise<void> {
    if (ui.picking) return;
    ui.picking = true;
    let picked;
    try {
      picked = await excel.pickExisting(services.files);
    } catch (e) {
      await fail(e, chooseFile);
      return;
    } finally {
      ui.picking = false;
    }
    await afterPick(picked);
  }

  /** The permission question first: it needs the click. */
  async function allowAccess(): Promise<void> {
    if (!held) return;
    try {
      await afterPick(await excel.allowAndKeep(services.files, held));
    } catch (e) {
      await fail(e, allowAccess);
    }
  }

  const chooseExisting = () =>
    ui.kind === "excel" ? chooseFile() : chooseSheet();

  /** Google asks who is there; only this path calls `auth`. */
  async function chooseStorage(kind: BackendType): Promise<void> {
    ui.kind = kind;
    if (kind === "excel") return go("newOrExisting");
    ui.checking = true;
    let signedIn = true;
    try {
      await google.checkSession(services);
    } catch {
      signedIn = false;
    }
    ui.checking = false;
    // Already signed in (e.g. opened to switch trackers): skip the sign-in step.
    go(signedIn ? "newOrExisting" : "signIn");
  }

  // excel LLD §9: the storage choice, unless the tracker is a file this computer never opened.
  const now = opts.current;
  ui.connected = !!now?.backend && now.error?.code !== "NotConfigured";
  if (now?.error?.code === "FileNotHere") {
    ui.kind = "excel";
    ui.notHere = now.source?.name ?? "";
    go("newOrExisting");
  } else go("storage");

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
    get filesAvailable() {
      return services.files.available();
    },
    chooseStorage,
    signIn,
    switchAccount,
    chooseNew() {
      go(ui.kind === "excel" ? "newFile" : "statusMode");
    },
    chooseExisting,
    chooseWhere,
    allowAccess,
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
      else if (ui.step === "newOrExisting" || ui.step === "signIn")
        go("storage");
      else if (["statusMode", "newFile", "fileAccess"].includes(ui.step))
        go("newOrExisting");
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
      // Keeps the step while the dialog is open, so closing it changes nothing.
      if (ui.step === "fileAccess" || ui.step === "error") {
        await chooseExisting();
        return;
      }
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
  // The state is read through getters: components cannot assign it.
  return Object.defineProperties(
    api,
    Object.getOwnPropertyDescriptors(readonlyView(ui)),
  ) as typeof api & Readonly<typeof ui>;
}

export type Onboarding = ReturnType<typeof createOnboarding>;
