/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { accessGate, askAccess } from "@/ui/job-form/file-access";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import type { DraftAdapter } from "@/ui/job-form/types";
import { fileProblem, isFileTracker } from "@/ui/shared/file-problem";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import type { PopupServices } from "./services";

export { DUPLICATE_HINT } from "@/ui/job-form/types";
export type { Field, StatusKind } from "@/ui/job-form/types";

export type View =
  | "loading"
  | "setup"
  | "signin"
  | "readonly"
  | "problem"
  | "elsewhere"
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
  /** The file could not be used when the popup opened: a problem met later, on the form, keeps the form. */
  let brokenAtOpen = $state(false);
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
  const jobForm = createJobForm({
    rpc,
    snapshot: () => snapshot,
    draft,
    prefill,
    access: accessGate(
      services.files,
      () => snapshot,
      async () => {
        snapshot = await rpc("tracker.refresh", undefined).catch(
          () => snapshot,
        );
      },
    ),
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
        : snapshot === null || snapshot.backend === null
          ? "setup"
          : snapshot.error?.code === "AuthExpired"
            ? "signin"
            : isFileTracker(snapshot)
              ? fileView(snapshot)
              : !canWrite(snapshot)
                ? "readonly"
                : "form",
  );

  /** Without access the form stays usable; a file is never "view-only" (Excel storage PRD §7, §8.1). */
  function fileView(s: TrackerSnapshot): View {
    if (s.error?.code === "FileElsewhere") return "elsewhere";
    return brokenAtOpen && fileProblem(s)?.kind === "problem"
      ? "problem"
      : "form";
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
    const copy = snapshot ?? snap;
    // A file is read on every open (Excel storage PRD §5).
    snapshot =
      copy === null || copy.backend === "excel"
        ? ((await rpc("tracker.load", undefined).catch(() => null)) ??
          snapshot ??
          snap)
        : copy;
    brokenAtOpen = fileProblem(snapshot)?.kind === "problem";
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
    addAnother,
    /** The tracker is an Excel file: its name is plain text, and nothing opens it. */
    get file() {
      return isFileTracker(snapshot);
    },
    /** The message of the problem view. */
    get problemText() {
      return fileProblem(snapshot)?.text ?? "";
    },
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
    openBoard: () => {
      const asked = askAccess(services.files, snapshot);
      // Refused or not, the board opens: it offers Allow itself.
      return open(
        asked === null
          ? services.openBoard()
          : asked.then(() => services.openBoard()),
      );
    },
    setUpAgain: () => open(services.setUpAgain()),
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
