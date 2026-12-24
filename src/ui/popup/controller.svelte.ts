/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { PRODUCT_NAME } from "@/config";
import { elsewhereText, fileState, isFile } from "@/ui/file/text";
import { watchFile } from "@/ui/file/watch";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import type { DraftAdapter } from "@/ui/job-form/types";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import type { PopupServices } from "./services";

export { DUPLICATE_HINT } from "@/ui/job-form/types";
export type { Field, StatusKind } from "@/ui/job-form/types";

export type View =
  "loading" | "setup" | "signin" | "readonly" | "problem" | "form" | "added";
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
  let stopFile: (() => void) | undefined;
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
    allow: () =>
      isFile(snapshot)
        ? fileAccess().then((ok) =>
            ok
              ? null
              : `${PRODUCT_NAME} needs access to “${sheetName()}” to add this job. What you typed is kept.`,
          )
        : null,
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

  const sheetName = () => snapshot?.source?.name ?? "";

  /** Excel PRD §7.1: asks for the file as part of the click; must be its first call. True for Google Sheets. */
  async function fileAccess(): Promise<boolean> {
    const id = isFile(snapshot) ? snapshot?.source?.id : undefined;
    return id === undefined || services.files.requestAccess(id);
  }

  const file = $derived(fileState(snapshot));
  const view = $derived<View>(
    !ready
      ? "loading"
      : written !== null
        ? "added"
        : snapshot === null ||
            snapshot.backend === null ||
            elsewhereText(snapshot) !== null
          ? "setup"
          : snapshot.error?.code === "AuthExpired"
            ? "signin"
            : file !== null
              ? file.kind === "problem"
                ? "problem"
                : "form" // from the last good copy; the add asks for access
              : !canWrite(snapshot)
                ? "readonly"
                : "form",
  );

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
    prefill.link = pageUrl(t?.url);
    await jobForm.init();
    ready = true;
    stopFile = watchFile({ rpc, snapshot: () => snapshot });
    // Opening a page reads the tracker file (Excel PRD §5).
    if (isFile(snapshot)) rpc("tracker.refresh", undefined).catch(() => {});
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
    get sheetName() {
      return sheetName();
    },
    /** The tracker is an Excel file: nothing here can open it (Excel PRD §8). */
    get isFile() {
      return isFile(snapshot);
    },
    /** What stands in the way of the tracker file, or where it is. */
    get fileText() {
      return elsewhereText(snapshot) ?? file?.text ?? "";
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
      stopFile?.();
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
    openBoard: async () => {
      await fileAccess().catch(() => false); // refused: the board says so
      await open(services.openBoard());
    },
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
