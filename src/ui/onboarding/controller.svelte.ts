/** HLD §9: the onboarding flow as a controller; every transition is an explicit assignment. */
import {
  PICKER_API_KEY,
  PICKER_APP_ID,
  PICKER_URL,
  PRODUCT_NAME,
} from "@/config";
import { MAX_NAME_LENGTH } from "@/config";
import type { TrackerPreview } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";
import { describeError, type ErrorCopy } from "@/ui/shared/error-text";
import { sheetUrlOf } from "@/ui/shared/sheet-url";
import type { Services } from "@/ui/shared/services";

export type Step =
  | "signIn"
  | "newOrExisting"
  | "statusMode"
  | "working"
  | "confirmOpen"
  | "readOnlyConfirm"
  | "readOnlyRefused"
  | "discard"
  | "done"
  | "error";

export interface OnboardingOptions {
  onFinished?: () => void;
  onCancel?: () => void;
  setTitle?: (title: string) => void;
}

type Folder = { folderId: string; name: string };
type PickedFile = { fileId: string; name: string };
type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
type Action = (discard: boolean) => Promise<void>;

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

export function createOnboarding(
  services: Services,
  opts: OnboardingOptions = {},
) {
  const { rpc, auth, pick } = services;

  // Starts on a silent sign-in check; `checking` hides every step until it settles.
  let checking = $state(true);
  let step = $state<Step>("signIn");
  let picking = $state(false);
  let pickingFolder = $state(false);
  let signingIn = $state(false);
  let switchingAccount = $state(false);
  const form = $state<{
    statusMode: StatusMode;
    name: string;
    folder: Folder | null;
  }>({
    statusMode: "history",
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a one-off timestamp
    name: trackerTitle(new Date()),
    folder: null,
  });
  let error = $state<{ copy: ErrorCopy; backTo: Step } | null>(null);
  let discard = $state<{ count: number | null } | null>(null);
  let confirm = $state<{ file: PickedFile; preview: TrackerPreview } | null>(
    null,
  );
  let readOnly = $state<{ file: PickedFile; preview: TrackerPreview } | null>(
    null,
  );
  let result = $state<Result | null>(null);
  // Non-reactive: the action behind Try again, and the one behind "Discard and continue".
  let retryAction: (() => Promise<void>) | null = null;
  let discardAction: (() => Promise<void>) | null = null;
  let discardBack: Step = "newOrExisting";

  const loadProblem = () =>
    result?.snapshot.error?.message ??
    (result?.snapshot.stale ? "The tracker could not be loaded." : null);

  function headingFor(s: Step): string {
    switch (s) {
      case "signIn":
        return "Connect your Google account";
      case "newOrExisting":
        return "Start a new tracker or use one you already have?";
      case "statusMode":
        return "How should statuses work?";
      case "working":
        return "Setting up your tracker";
      case "confirmOpen":
        return `Use “${confirm?.file.name ?? ""}” as your tracker?`;
      case "readOnlyConfirm":
      case "readOnlyRefused":
        return "View-only spreadsheet";
      case "discard":
        return discard?.count == null
          ? "Discard pending writes?"
          : `Discard ${discard.count} pending writes?`;
      case "done":
        return loadProblem() ? "Connected, but not loaded" : "All set";
      case "error":
        return "Something went wrong";
    }
  }

  function go(next: Step) {
    step = next;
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
    error = { copy: describeError(e), backTo };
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
    discard = { count };
    discardBack = backTo;
    discardAction = () => again(true);
    go("discard");
  }

  /** A token that is valid now; null means the user has to sign in again (already routed). */
  async function freshToken(
    backTo: Step,
    again: Action,
  ): Promise<string | null> {
    try {
      return await auth.getToken(false);
    } catch (e) {
      if (isCode(e, "AuthExpired")) go("signIn");
      else await fail(e, again, backTo);
      return null;
    }
  }

  const pickerArgs = (token: string) => ({
    pickerUrl: PICKER_URL,
    token,
    developerKey: PICKER_API_KEY,
    appId: PICKER_APP_ID,
  });

  async function signIn(): Promise<void> {
    if (signingIn) return;
    signingIn = true;
    try {
      await auth.getToken(true);
      await rpc("auth.changed", { signedIn: true });
      go("newOrExisting");
    } catch (e) {
      if (isCode(e, "SignInCancelled")) {
        go("signIn"); // the user backed out: stay put, no error
        return;
      }
      await fail(e, signIn, "signIn");
    } finally {
      signingIn = false;
    }
  }

  /** Wrong account picked: sign out of Google and start again from the sign-in step. */
  async function switchAccount(): Promise<void> {
    if (switchingAccount) return;
    const from = step;
    switchingAccount = true;
    try {
      await auth.signOut();
    } catch (e) {
      await fail(e, switchAccount, from);
      return;
    } finally {
      switchingAccount = false;
    }
    try {
      await rpc("auth.changed", { signedIn: false });
    } catch {
      /* best effort: the worker finds the token gone on its next call */
    }
    go("signIn");
  }

  async function changeFolder(): Promise<void> {
    if (pickingFolder) return;
    pickingFolder = true;
    let picked;
    try {
      const token = await freshToken("statusMode", changeFolder);
      if (token === null) return;
      picked = await pick.folder(pickerArgs(token));
    } catch (e) {
      await fail(e, changeFolder, "statusMode");
      return;
    } finally {
      pickingFolder = false;
    }
    // Closed without a choice: keep the current location.
    if (picked !== null) form.folder = picked;
    go("statusMode"); // also leaves the error step after a retry
  }

  const withDiscard = <T extends object>(p: T, d: boolean) =>
    d ? { ...p, discardPending: true } : p;

  async function create(discardPending = false): Promise<void> {
    go("working");
    try {
      const r = await rpc(
        "tracker.create",
        withDiscard(
          {
            type: "google-sheets" as const,
            statusMode: form.statusMode,
            title: form.name.trim(),
            ...(form.folder ? { folderId: form.folder.folderId } : {}),
          },
          discardPending,
        ),
      );
      result = { snapshot: r.snapshot, folderMoveFailed: r.folderMoveFailed };
      go("done");
    } catch (e) {
      await fail(e, create);
    }
  }

  async function openSheet(file: PickedFile, d: boolean): Promise<void> {
    go("working");
    try {
      const snapshot = await rpc(
        "tracker.open",
        withDiscard(
          {
            type: "google-sheets" as const,
            fileId: file.fileId,
            name: file.name.slice(0, MAX_NAME_LENGTH),
          },
          d,
        ),
      );
      result = { snapshot, folderMoveFailed: false };
      go("done");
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
    confirm = null;
    readOnly = null;
    // add-page HLD §8: a view-only file goes to the read-only steps
    if (!preview.canEdit) {
      readOnly = { file, preview };
      go(preview.isTracker ? "readOnlyConfirm" : "readOnlyRefused");
      return;
    }
    if (preview.isTracker) {
      await openSheet(file, false);
      return;
    }
    confirm = { file, preview };
    go("confirmOpen");
  }

  async function chooseExisting(): Promise<void> {
    if (picking) return;
    picking = true;
    let file;
    try {
      const token = await freshToken("newOrExisting", chooseExisting);
      if (token === null) return;
      file = await pick.spreadsheet(pickerArgs(token));
    } catch (e) {
      await fail(e, chooseExisting);
      return;
    } finally {
      picking = false;
    }
    if (file === null) {
      go("newOrExisting");
      return;
    }
    await inspectThenOpen(file);
  }

  // The create form's Create action ignores arguments (it is a button handler).
  const createFromForm = () => create(false);

  // Already signed in (e.g. opened to switch trackers): skip the sign-in step.
  auth.getToken(false).then(
    () => {
      checking = false;
      go("newOrExisting");
    },
    () => {
      checking = false;
      go("signIn"); // title for the first step a new user sees
    },
  );

  return {
    get step() {
      return step;
    },
    get checking() {
      return checking;
    },
    get picking() {
      return picking;
    },
    get pickingFolder() {
      return pickingFolder;
    },
    get signingIn() {
      return signingIn;
    },
    get switchingAccount() {
      return switchingAccount;
    },
    form,
    get nameOk() {
      return form.name.trim() !== "";
    },
    get error() {
      return error;
    },
    get discard() {
      return discard;
    },
    get confirm() {
      return confirm;
    },
    get readOnly() {
      return readOnly;
    },
    get result() {
      return result;
    },
    get heading() {
      return headingFor(step);
    },
    get loadProblem() {
      return loadProblem();
    },
    get sheetUrl() {
      const s = result?.snapshot;
      return s?.backend === "google-sheets" && s.source
        ? sheetUrlOf(s.source.id)
        : null;
    },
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
    create: createFromForm,
    async retry() {
      const again = retryAction;
      retryAction = null;
      if (again) await again();
    },
    back() {
      retryAction = null;
      if (step === "error" && error) go(error.backTo);
      else if (step === "statusMode") go("newOrExisting");
      else if (step === "readOnlyRefused") {
        readOnly = null;
        go("newOrExisting");
      }
    },
    async confirmOpen() {
      const c = confirm;
      if (c) await openSheet(c.file, false);
    },
    async pickAnother() {
      confirm = null;
      if (step === "readOnlyRefused") {
        // Keep the file name on screen while the Picker is open; inspectThenOpen resets it.
        await chooseExisting();
        return;
      }
      readOnly = null;
      go("newOrExisting");
    },
    async useReadOnly() {
      const c = readOnly;
      if (c) await openSheet(c.file, false);
    },
    async discardAndContinue() {
      const go_ = discardAction;
      discardAction = null;
      discard = null;
      if (go_) await go_();
    },
    keepPending() {
      discardAction = null;
      discard = null;
      go(discardBack);
    },
    cancel() {
      opts.onCancel?.();
    },
    finish() {
      opts.onFinished?.();
    },
  };
}

export type Onboarding = ReturnType<typeof createOnboarding>;
