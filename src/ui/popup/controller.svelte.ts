/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import type { NewRow } from "@/tracker/rows";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { createJobForm } from "@/ui/job-form/controller.svelte";
import type { DraftAdapter } from "@/ui/job-form/types";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import { createCopyOutcome } from "./copy.svelte";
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

/** my-details PRD §5.3: what the band shows; null when it is not shown. */
export type DetailsBand =
  { kind: "buttons"; buttons: Detail[]; edit: boolean } | { kind: "add" };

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
  const copies = createCopyOutcome();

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
      copies.stop();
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
    openBoard: () => open(services.openBoard()),
    /** my-details PRD §5.3: the band's state; the sign-in and read-only states show copies only. */
    get detailsBand(): DetailsBand | null {
      if (snapshot === null || snapshot.backend === null) return null;
      // Copies stored before the field existed carry no details.
      const buttons = (snapshot.details ?? []).filter((d) => d.value !== "");
      if (view === "form" || view === "added") {
        return buttons.length > 0
          ? { kind: "buttons", buttons, edit: true }
          : { kind: "add" };
      }
      if (view !== "signin" && view !== "readonly") return null;
      return buttons.length > 0
        ? { kind: "buttons", buttons, edit: false }
        : null;
    },
    get copyOutcome() {
      return copies.outcome;
    },
    /** Copies one detail's value; the job form is not touched. */
    copyDetail: (d: Detail) => copies.copy(d),
    /** Opens Settings at the My details section (my-details PRD §6). */
    openMyDetails: () => open(rpc("ui.openOptions", { section: "my-details" })),
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
