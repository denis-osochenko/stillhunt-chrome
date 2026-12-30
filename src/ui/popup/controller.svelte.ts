/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { createFileAccess } from "@/ui/file/access.svelte";
import {
  accessNeededText,
  fileNotice,
  notHereText,
} from "@/ui/file/problem-text";
import { wordsFor } from "@/ui/file/words";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import type { DraftAdapter } from "@/ui/job-form/types";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import { bandOf, createCopying } from "./details-band.svelte";
import type { PopupServices } from "./services";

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
  const siteNudge = createSiteNudge(services.sites, () => snapshot);

  const access = createFileAccess(services.files);
  const isFile = () => snapshot?.backend === "excel";
  /** Chrome's question for the tracker file; the first call of a click. */
  const askAccess = () => access.ask(snapshot?.source?.id ?? "");

  const fileReady = async (): Promise<string | null> =>
    (await askAccess()) ? null : accessNeededText(snapshot?.source?.name ?? "");
  const copying = createCopying(services.copy);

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
    // Asked even when nothing is known to be wrong: Chrome answers at once while it still allows.
    prepare: () => (isFile() ? fileReady() : null),
    // Chrome's question can close the popup.
    keepDraft: isFile,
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
    !ready ? "loading" : written !== null ? "added" : viewOf(snapshot),
  );

  function viewOf(s: TrackerSnapshot | null): View {
    if (s === null || s.backend === null) return "setup";
    switch (s.error?.code) {
      case "FileNotHere":
        return "setup";
      case "AuthExpired":
        return "signin";
      case "FileProblem":
        return "problem";
      case "FileAccess":
        return "form"; // the add asks for access
    }
    return canWrite(s) ? "form" : "readonly";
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
    tab = t;
    prefill.link = pageUrl(t?.url);
    await jobForm.init();
    ready = true;
    if (isFile()) await readFile();
  }

  /** The stored copy is on screen; an Excel file is read each time a page opens (excel HLD §6). */
  async function readFile(): Promise<void> {
    const fresh = await rpc("tracker.load", undefined).catch(() => null);
    if (fresh && (fresh.loadedAt ?? 0) >= (snapshot?.loadedAt ?? 0))
      snapshot = fresh;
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
    /** What is wrong with the tracker file; "" outside the problem view. */
    get problem() {
      return fileNotice(snapshot)?.text ?? "";
    },
    /** Why there is nothing to add to yet. */
    get setupText() {
      return snapshot?.error?.code === "FileNotHere"
        ? notHereText(snapshot.source?.name ?? "")
        : "No tracker is set up yet.";
    },
    get duplicateHint() {
      return wordsFor(snapshot?.backend).duplicateInPopup;
    },
    get backend() {
      return snapshot?.backend ?? null;
    },
    get isFile() {
      return isFile();
    },
    /** There is a sheet to open; an Excel file cannot be opened from here (excel PRD §8). */
    get hasSheet() {
      return snapshot?.backend === "google-sheets" && snapshot.source !== null;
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
      copying.destroy();
    },
    /** The My details band; it takes nothing from the job form and gives it nothing (my-details HLD §8). */
    get band() {
      return bandOf(view, snapshot);
    },
    copying,
    openDetails: () => open(services.openDetails()),
    /** The site to offer in the form view (PRD §9); null otherwise. */
    get nudge() {
      return view === "form" ? siteNudge.value : null;
    },
    allowSite: siteNudge.allow,
    siteNotHere: siteNudge.notHere,
    setUp: () => open(services.openOptions(true)),
    /** From a file problem: starts over, also when a set-up is open. */
    setUpAgain: () => open(services.openOptions(true, true)),
    signIn: () => open(services.openOptions(false)),
    openSettings: () => open(services.openOptions(false)),
    /** Opens the Board view and closes the popup (board HLD §10); asks for a file's access on the way. */
    async openBoard() {
      if (snapshot?.error?.code === "FileAccess") await askAccess();
      await open(services.openBoard());
    },
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
