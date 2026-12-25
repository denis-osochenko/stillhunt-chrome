/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import type { DraftAdapter } from "@/ui/job-form/types";
import { fileState, isFileTracker, problemText } from "@/ui/shared/file-state";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import type { PopupServices } from "./services";

export type { Field, StatusKind } from "@/ui/job-form/types";

export type View =
  | "loading"
  | "setup"
  | "signin"
  | "readonly"
  | "fileProblem"
  | "form"
  | "added";
/** The row just written, for the confirmation view. */
export interface AddedRow {
  company: string;
  title: string;
  status: string;
  tone: Tone | null;
  /** Host of the link, "" without one. */
  host: string;
}

/** Host of a link typed with or without a scheme ("localhost:3000/x" has none); "" when it is no address. */
export const hostOf = (link: string): string => {
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

const pageUrl = (url: string | undefined): string =>
  url !== undefined && /^https?:\/\//i.test(url) ? url : "";

export function createPopup(services: PopupServices) {
  const { rpc, drafts } = services;

  let ready = $state(false);
  let snapshot = $state<TrackerSnapshot | null>(null);
  let tab: { id: number; url: string } | null = null;
  let written = $state<AddedRow | null>(null);
  let unsubscribe: (() => void) | undefined;
  const siteNudge = createSiteNudge(services.sites, () => snapshot);

  // The popup's draft is per tab; without a tab there is nothing to keep.
  const draft: DraftAdapter = {
    read: async () => (tab === null ? null : drafts.read(tab.id)),
    write: async (d) => {
      if (tab !== null) await drafts.write(tab.id, d);
    },
    drop: async () => {
      if (tab !== null) await drafts.drop(tab.id);
    },
  };
  const prefill = { link: "", status: "" };
  /** PRD §7.1: an Excel file's add asks for access in the click; a refusal ends it as a failure. */
  async function askAccess(): Promise<string | null> {
    const s = snapshot;
    if (!isFileTracker(s) || s?.source === null || s?.source === undefined)
      return null;
    const granted = await services.files.request(s.source.id);
    return granted
      ? null
      : `Allow access to “${s.source.name}” to add jobs. What you typed is kept.`;
  }
  const jobForm = createJobForm({
    rpc,
    snapshot: () => snapshot,
    draft,
    prefill,
    beforeSubmit: askAccess,
    onSubmitted: (row: NewRow) => {
      written = {
        company: row.company,
        title: row.title,
        status: row.status ?? "",
        tone: jobForm.statusTone(row.status ?? ""),
        host: hostOf(row.link ?? ""),
      };
    },
  });

  const view = $derived<View>(
    !ready
      ? "loading"
      : written !== null
        ? "added"
        : snapshot === null ||
            snapshot.backend === null ||
            fileState(snapshot) === "notHere"
          ? "setup"
          : snapshot.error?.code === "AuthExpired"
            ? "signin"
            : fileNeedsProblem(snapshot)
              ? "fileProblem"
              : !canWrite(snapshot) && fileState(snapshot) !== "access"
                ? "readonly"
                : "form",
  );

  /**
   * PRD §7.2 and §8.1 row 8: a file problem, or a file that can't be changed, has no form.
   * Withdrawn access is not one of them: the add asks for it.
   */
  function fileNeedsProblem(s: TrackerSnapshot | null): boolean {
    if (!isFileTracker(s)) return false;
    const state = fileState(s);
    return state === "problem" || (state !== "access" && !canWrite(s));
  }

  async function init(): Promise<void> {
    siteNudge.start();
    unsubscribe = services.snapshots.subscribe((s) => {
      snapshot = s;
    });
    const [snap, t] = await Promise.all([
      services.snapshots.read(),
      services.activeTab().catch(() => null),
    ]);
    // A push that arrived during the read is newer. No stored copy: ask the worker once.
    snapshot ??=
      snap ?? (await rpc("tracker.load", undefined).catch(() => null));
    // A stored file copy shows at once; the file is read again in the background (PRD §7.1).
    if (snap !== null && isFileTracker(snap))
      void rpc("tracker.load", undefined)
        .then((s) => {
          snapshot = s;
        })
        .catch(() => {});
    tab = t;
    prefill.link = pageUrl(t?.url);
    await jobForm.init();
    ready = true;
  }

  /** Back to an empty form, Link from the current tab. */
  function addAnother() {
    written = null;
    jobForm.addAnother();
  }

  async function open(p: Promise<void>) {
    await p;
    services.close();
  }

  /**
   * Open board: for an Excel file the click asks for access first and opens the board
   * whatever the answer; a grant starts a reload without waiting for it.
   */
  async function openBoard(): Promise<void> {
    if (!isFileTracker(snapshot)) return open(services.openBoard());
    const granted = await askAccess().then(
      (refusal) => refusal === null,
      () => false,
    );
    if (granted) void rpc("tracker.refresh", undefined).catch(() => {});
    return open(services.openBoard());
  }

  return {
    get view() {
      return view;
    },
    /** The shared add form; the popup renders it in the form view. */
    jobForm,
    form: jobForm.form,
    get labels() {
      return jobForm.labels;
    },
    get status() {
      return jobForm.status;
    },
    get canSubmit() {
      return view === "form" && jobForm.canSubmit;
    },
    /** The file's text of PRD §7.2 when the view is fileProblem; "" otherwise. */
    get problemNotice() {
      return view === "fileProblem" && snapshot !== null
        ? problemText(snapshot)
        : "";
    },
    /** The Excel file's name for the set-up line when this computer never opened it; null otherwise. */
    get notHereName() {
      return fileState(snapshot) === "notHere"
        ? (snapshot?.source?.name ?? "")
        : null;
    },
    /** An Excel tracker: no button opens its file (PRD §8). */
    get fileTracker() {
      return isFileTracker(snapshot);
    },
    /** The row just written; the confirmation view shows while it is set. */
    get added() {
      return written;
    },
    get notesOpen() {
      return jobForm.notesOpen;
    },
    openNotes: jobForm.openNotes,
    statusTone: jobForm.statusTone,
    statusGroup: jobForm.statusGroup,
    get duplicateRow() {
      return jobForm.duplicateRow;
    },
    addAnother,
    get sheetName() {
      return snapshot?.source?.name ?? "";
    },
    init,
    setField: jobForm.setField,
    submit: async (): Promise<void> => {
      if (view === "form") await jobForm.submit();
    },
    clear: jobForm.clear,
    /** Writes the draft now (the popup is closing). */
    flush: jobForm.flush,
    destroy: () => {
      unsubscribe?.();
      siteNudge.stop();
    },
    /** The site to offer in the form view (PRD §9); null otherwise. */
    get nudge() {
      return view === "form" ? siteNudge.value : null;
    },
    allowSite: siteNudge.allow,
    siteNotHere: siteNudge.notHere,
    setUp: () => open(services.openOptions(true)),
    signIn: () => open(services.openOptions(false)),
    openSettings: () => open(services.openOptions(false)),
    /** Opens the Board view and closes the popup (board HLD §10). */
    openBoard,
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
