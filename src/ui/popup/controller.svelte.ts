/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import { wayOut, type WayOut } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { createFileAccess } from "@/ui/storage/access.svelte";
import { storageOf } from "@/ui/storage";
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
  const storage = () => storageOf(snapshot?.backend);
  /** The storage's text and button, while the tracker is shut in that way. */
  const shut = (way: WayOut) =>
    snapshot && wayOut(snapshot.error) === way
      ? storage().out[way](snapshot)
      : null;
  /** The browser's question for access to the tracker; the first call of a click. */
  const askAccess = () => access.ask(snapshot?.source?.id ?? "");

  const accessReady = async (): Promise<string | null> =>
    (await askAccess())
      ? null
      : storage().words.accessNeeded(snapshot?.source?.name ?? "");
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
    prepare: () => (storage().asksAccess ? accessReady() : null),
    // Chrome's question can close the popup.
    keepDraft: () => storage().asksAccess,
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

  /** Offered also after an add that left the sign-in lapsed. */
  const trackerPage = (): string | null =>
    snapshot?.backend ? storage().link.tracker(snapshot) : null;

  function viewOf(s: TrackerSnapshot | null): View {
    if (s === null || s.backend === null) return "setup";
    switch (wayOut(s.error)) {
      case "openHere":
        return "setup";
      case "signIn":
        return "signin";
      case "setUpAgain":
        return "problem";
      case "allow":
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
    if (storage().watched) await readAgain();
  }

  /** The stored copy is on screen; a watched storage is read each time a page opens (excel HLD §6). */
  async function readAgain(): Promise<void> {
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
    /** What is wrong with the tracker; "" outside the problem view. */
    get problem() {
      return shut("setUpAgain")?.text ?? "";
    },
    get problemButton() {
      return shut("setUpAgain")?.button;
    },
    /** Why there is nothing to add to yet. */
    get setupText() {
      return shut("openHere")?.text ?? "No tracker is set up yet.";
    },
    get setupButton() {
      return shut("openHere")?.button ?? "Set up tracker";
    },
    get signInButton() {
      return shut("signIn")?.button;
    },
    get duplicateHint() {
      return storage().words.duplicateInPopup;
    },
    /** The texts for this tracker's storage. */
    get words() {
      return storage().words;
    },
    get backend() {
      return snapshot?.backend ?? null;
    },
    /** The tracker has a page to open; an Excel file has none (excel PRD §8). */
    get hasSheet() {
      return trackerPage() !== null;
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
      if (wayOut(snapshot?.error) === "allow") await askAccess();
      await open(services.openBoard());
    },
    openSheet: async () => {
      const url = trackerPage();
      if (url !== null) await open(services.openSheet(url));
    },
  };
}
