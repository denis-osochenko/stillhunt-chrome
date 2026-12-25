/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import { DUPLICATE_HINT, type DraftAdapter } from "@/ui/job-form/types";
import { createFileAccess } from "@/ui/shared/file-access.svelte";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import { fileNotice, isFile } from "@/ui/shared/tracker-words";
import type { PopupServices } from "./services";

export { DUPLICATE_HINT } from "@/ui/job-form/types";
export type { Field, StatusKind } from "@/ui/job-form/types";

export type View =
  | "loading"
  | "setup"
  | "signin"
  | "readonly"
  /** Excel PRD §7.2: the file cannot be read or written. */
  | "problem"
  /** Excel PRD §7.3: this computer never opened the profile's file. */
  | "nothere"
  | "form"
  | "added";
/** Excel PRD §8.1 row 6: the duplicate notice has no sheet to point at. */
export const FILE_DUPLICATE_HINT =
  "Change the company or title to add a different role. To update this one, find it on the board.";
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
  const fileAccess = createFileAccess({
    files: services.files,
    snapshot: () => snapshot,
    refresh: () => rpc("tracker.refresh", undefined),
  });
  const file = $derived(isFile(snapshot));
  // Excel PRD §7.2: after the popup's own failed add the form and the typed text stay.
  let addFailed = $state(false);
  let destroyed = false;

  /** Excel PRD §7.1: asks for the file in the click of Add to tracker. */
  function allowFile(): Promise<void> | undefined {
    if (!isFile(snapshot)) return undefined;
    const name = snapshot?.source?.name ?? "";
    return fileAccess.ensure().then((ok) => {
      if (!ok)
        throw new TrackerError(
          "AccessNeeded",
          `Allow access to “${name}” to see the latest copy and make changes.`,
        );
    });
  }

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
  const jobForm = createJobForm({
    rpc,
    snapshot: () => snapshot,
    draft,
    prefill,
    beforeSubmit: allowFile,
    onFailed: () => {
      addFailed = true;
    },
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

  /** The view of an Excel tracker: the form needs no access, and no view-only screen. */
  function fileView(s: TrackerSnapshot): View {
    if (s.error?.code === "FileNotHere") return "nothere";
    if (s.error?.code !== "FileProblem") return "form";
    return addFailed || jobForm.status.kind === "adding" ? "form" : "problem";
  }

  const view = $derived.by<View>(() => {
    if (!ready) return "loading";
    if (written !== null) return "added";
    if (snapshot === null || snapshot.backend === null) return "setup";
    if (file) return fileView(snapshot);
    if (snapshot.error?.code === "AuthExpired") return "signin";
    return canWrite(snapshot) ? "form" : "readonly";
  });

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
    tab = t;
    if (!destroyed) fileAccess.start();
    // Excel PRD §5: the file is read when a page opens.
    if (isFile(snapshot))
      void rpc("tracker.refresh", undefined).catch(() => {});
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
    get isFile() {
      return file;
    },
    get duplicateHint() {
      return file ? FILE_DUPLICATE_HINT : DUPLICATE_HINT;
    },
    /** What the problem view says; "" otherwise. */
    get fileProblem() {
      return view === "problem" ? (fileNotice(snapshot)?.text ?? "") : "";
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
      destroyed = true;
      unsubscribe?.();
      siteNudge.stop();
      fileAccess.stop();
    },
    /** The site to offer in the form view (PRD §9); null otherwise. */
    get nudge() {
      return view === "form" ? siteNudge.value : null;
    },
    allowSite: siteNudge.allow,
    siteNotHere: siteNudge.notHere,
    setUp: () => open(services.openOptions(true)),
    /** Set-up at the storage choice, also in a page that is open (Excel PRD §7.2). */
    setUpAgain: () => open(services.openOptions(true, true)),
    signIn: () => open(services.openOptions(false)),
    openSettings: () => open(services.openOptions(false)),
    /** Opens the Board view and closes the popup (board HLD §10). */
    openBoard: () => {
      if (!file) return open(services.openBoard());
      // Excel PRD §7.1: ask in the click; the board opens either way.
      return open(fileAccess.ensure().then(() => services.openBoard()));
    },
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
