/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import { DUPLICATE_HINT, type DraftAdapter } from "@/ui/job-form/types";
import { createFileGrant } from "@/ui/shared/file-access";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import { fileNotice, POPUP_DUPLICATE_HINT } from "@/ui/shared/tracker-words";
import type { PopupServices } from "./services";

export { DUPLICATE_HINT } from "@/ui/job-form/types";
export type { Field, StatusKind } from "@/ui/job-form/types";

export type View =
  | "loading"
  | "setup"
  | "nothere"
  | "fileproblem"
  | "signin"
  | "readonly"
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
  const grant = createFileGrant(services.files);
  const isFile = () => snapshot?.backend === "excel";
  const withdrawn = () => snapshot?.error?.code === "FileAccess";

  function adopt(s: TrackerSnapshot | null) {
    snapshot = s;
    void grant.preload(s);
  }

  /** excel LLD §9: the click asks for the file before anything else. */
  function askForFile(): Promise<string | null> | null {
    if (!withdrawn()) return null;
    const name = snapshot?.source?.name ?? "";
    return grant
      .allow()
      .then((ok) =>
        ok
          ? null
          : `${PRODUCT_NAME} needs access to “${name}” to add this job.`,
      );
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
    beforeSubmit: askForFile,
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
          : snapshot.error?.code === "FileNotHere"
            ? "nothere"
            : snapshot.error?.code === "FileProblem"
              ? "fileproblem"
              : snapshot.error?.code === "AuthExpired"
                ? "signin"
                : snapshot.readOnly
                  ? "readonly"
                  : "form",
  );

  async function init(): Promise<void> {
    siteNudge.start();
    unsubscribe = services.snapshots.subscribe(adopt);
    const [snap, t] = await Promise.all([
      services.snapshots.read(),
      services.activeTab().catch(() => null),
    ]);
    // A push that arrived during the read is newer. No stored copy: ask the worker once.
    if (snapshot === null) {
      adopt(snap ?? (await load()));
      // excel PRD §5: the file is read on every open; the copy shows meanwhile.
      if (snap && isFile()) void reread();
    }
    tab = t;
    prefill.link = pageUrl(t?.url);
    await jobForm.init();
    // Ready for the click: the question must be the first thing it awaits.
    await grant.preload(snapshot);
    ready = true;
  }

  const load = () => rpc("tracker.load", undefined).catch(() => null);

  async function reread(): Promise<void> {
    const s = await load();
    if (s && (s.loadedAt ?? 0) >= (snapshot?.loadedAt ?? 0)) adopt(s);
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
      return snapshot?.source?.name ?? "";
    },
    get isFile() {
      return isFile();
    },
    get duplicateHint() {
      return isFile() ? POPUP_DUPLICATE_HINT : DUPLICATE_HINT;
    },
    /** What is shown when the file cannot be used or is not on this computer. */
    get problem() {
      if (view === "fileproblem") return fileNotice(snapshot)?.text ?? "";
      return view === "nothere" ? (snapshot?.error?.message ?? "") : "";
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
    openBoard: async () => {
      // Opens either way; asked first, while the click still counts.
      if (withdrawn()) await grant.allow().catch(() => false);
      await open(services.openBoard());
    },
    openSheet: async () => {
      if (snapshot?.source && !isFile())
        await open(services.openSheet(snapshot.source.id));
    },
  };
}
