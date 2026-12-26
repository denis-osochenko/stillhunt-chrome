/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import type { NewRow } from "@/tracker/rows";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import type { DraftAdapter } from "@/ui/job-form/types";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import { createDetailCopy } from "./copy-detail.svelte";
import type { PopupServices } from "./services";

export { DUPLICATE_HINT } from "@/ui/job-form/types";
export type { Field, StatusKind } from "@/ui/job-form/types";

export type View =
  "loading" | "setup" | "signin" | "readonly" | "form" | "added";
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
  /** The load for `details` runs; a failure of it is not shown. */
  let asking = false;
  let unsubscribe: (() => void) | undefined;
  const siteNudge = createSiteNudge(services.sites, () => snapshot);
  const detailCopy = createDetailCopy(services.copy);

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
            : !canWrite(snapshot)
              ? "readonly"
              : "form",
  );

  // my-details HLD §6. What a copy without `details` would show is not known yet.
  const band = $derived.by<{ details: Detail[]; editable: boolean } | null>(
    () => {
      if (view === "loading" || view === "setup") return null;
      if (snapshot?.details === undefined) return null;
      const details = snapshot.details.filter((d) => d.value.trim() !== "");
      const editable =
        (view === "form" || view === "added") && canWrite(snapshot);
      return editable || details.length > 0 ? { details, editable } : null;
    },
  );

  async function init(): Promise<void> {
    siteNudge.start();
    unsubscribe = services.snapshots.subscribe((s) => {
      if (!(asking && s.error)) snapshot = s;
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
    void askDetails();
  }

  /**
   * A copy stored without `details` gets them with one load. When that fails, the popup stays as it
   * is: the form works without them (my-details HLD §6).
   */
  async function askDetails(): Promise<void> {
    if (!snapshot || view === "setup" || snapshot.error) return;
    if (snapshot.details !== undefined) return;
    asking = true;
    const loaded = await rpc("tracker.refresh", undefined).catch(() => null);
    if (loaded?.details && !loaded.error) snapshot = loaded;
    asking = false;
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
      detailCopy.destroy();
    },
    /** The band under the popup; null when it is not shown. */
    get band() {
      return band;
    },
    copyDetail: detailCopy.run,
    /** The outcome of the last copy, while it shows. */
    get copied() {
      return detailCopy.outcome;
    },
    /** Opens Settings at My details and closes the popup. */
    editDetails: () => open(services.openDetails()),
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
    openBoard: () => open(services.openBoard()),
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
