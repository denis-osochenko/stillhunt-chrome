/** The Google Sheets side of set-up: sign-in, Picker, preview, create and open. The host owns the step machine. */
import type { TrackerPreview } from "@/backends/types";
import { readonlyView } from "@/ui/shared/readonly-view";
import type { PickedFile, Preview, SetupFlow, SetupHost } from "../types";
import * as google from "./google-steps";

export function createGoogleFlow(host: SetupHost) {
  const { services, ui, form, go, fail, connected } = host;
  const { rpc } = services;
  const state = $state({
    signingIn: false,
    pickingFolder: false,
    switchingAccount: false,
    /** The picked spreadsheet the user may not edit. */
    readOnly: null as Preview | null,
  });

  /** The first moment Google is asked: a silent check; `checking` hides the steps until it settles. */
  async function choose(): Promise<void> {
    ui.checking = true;
    let next: "signIn" | "newOrExisting" = "newOrExisting"; // already signed in
    try {
      await google.checkSession(services);
    } catch {
      next = "signIn";
    }
    ui.checking = false;
    go(next);
  }

  async function signIn(): Promise<void> {
    if (state.signingIn) return;
    state.signingIn = true;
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
      state.signingIn = false;
    }
  }

  /** Wrong account picked: sign out of Google and start again from the sign-in step. */
  async function switchAccount(): Promise<void> {
    if (state.switchingAccount) return;
    const from = ui.step;
    state.switchingAccount = true;
    try {
      await google.signOut(services);
    } catch (e) {
      await fail(e, switchAccount, from);
      return;
    } finally {
      state.switchingAccount = false;
    }
    try {
      await rpc("auth.changed", { signedIn: false });
    } catch {
      /* best effort: the worker finds the token gone on its next call */
    }
    go("signIn");
  }

  async function changeFolder(): Promise<void> {
    if (state.pickingFolder) return;
    state.pickingFolder = true;
    let picked;
    try {
      picked = await google.chooseFolder(services);
    } catch (e) {
      await fail(e, changeFolder, "statusMode");
      return;
    } finally {
      state.pickingFolder = false;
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
      connected({
        snapshot: r.snapshot,
        folderMoveFailed: r.folderMoveFailed,
      });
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
      preview = await rpc("tracker.inspect", {
        type: "google-sheets",
        fileId: file.fileId,
      });
    } catch (e) {
      await fail(e, () => inspectThenOpen(file));
      return;
    }
    ui.confirm = null;
    state.readOnly = null;
    // add-page HLD §8: a view-only file goes to the read-only steps
    if (!preview.canEdit) {
      state.readOnly = { file, preview };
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

  const flow = {
    supported: true,
    choose,
    signIn,
    switchAccount,
    chooseNew() {
      go("statusMode");
    },
    chooseExisting,
    changeFolder,
    // A button handler: ignores its arguments.
    create: () => create(false),
    useFile: (file: PickedFile) => openSheet(file, false),
    async useReadOnly() {
      const c = state.readOnly;
      if (c) await openSheet(c.file, false);
    },
    async pickAnother() {
      if (ui.step === "readOnlyRefused") {
        // Keep the file name on screen while the Picker is open; inspectThenOpen resets it.
        await chooseExisting();
        return;
      }
      state.readOnly = null;
      go("newOrExisting");
    },
    back() {
      if (ui.step === "statusMode") go("newOrExisting");
      else if (ui.step === "readOnlyRefused") {
        state.readOnly = null;
        go("newOrExisting");
      } else go("storage");
    },
    /** Another storage's tracker takes over: the sign-in ends; a failure there does not undo the switch. */
    leave() {
      services.auth
        .signOut()
        .catch((e: unknown) => console.warn("Could not sign out of Google", e));
    },
  } satisfies SetupFlow & Record<string, unknown>;
  // The state is read through getters: components cannot assign it.
  return Object.defineProperties(
    flow,
    Object.getOwnPropertyDescriptors(readonlyView(state)),
  ) as typeof flow & Readonly<typeof state>;
}

export type GoogleFlow = ReturnType<typeof createGoogleFlow>;
