/** add-page HLD §5: the toolbar popup as a controller; the component only renders it. */
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { NewRow } from "@/tracker/rows";
import { canWrite } from "@/ui/shared/can-write";
import type { Tone } from "@/tracker/tone";
import { fileState, isExcel, problemText } from "@/ui/files/file-state";
import { watchTrackerFile } from "@/ui/files/file-watch";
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
  let unwatch: (() => void) | undefined;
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
  /**
   * Chrome asks for an Excel file only during a click, so every click that needs
   * the file asks; a no-op while it has access. Undefined for a Google Sheet.
   */
  function askFile(): Promise<void> | undefined {
    const source = snapshot?.source;
    if (!isExcel(snapshot) || !source) return undefined;
    return services.files.allow(source.id).then((allowed) => {
      if (!allowed)
        throw new TrackerError(
          "FileAccess",
          `${PRODUCT_NAME} has no access to “${source.name}”, so the job was not added.`,
        );
    });
  }

  const jobForm = createJobForm({
    before: askFile,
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
    !ready ? "loading" : written !== null ? "added" : trackerView(snapshot),
  );

  function trackerView(s: TrackerSnapshot | null): View {
    if (s === null || s.backend === null) return "setup";
    switch (fileState(s)) {
      case "notHere":
        return "setup";
      case "problem":
        return "problem";
      // The form shows from the last good copy; Add asks for access (Excel PRD §7.1).
      case "access":
        return "form";
      default:
        if (s.error?.code === "AuthExpired") return "signin";
        return canWrite(s) ? "form" : "readonly";
    }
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
    const stored = snapshot ?? snap;
    snapshot ??=
      snap ?? (await rpc("tracker.load", undefined).catch(() => null));
    if (isExcel(snapshot)) {
      // Opening the popup reads the file; the result arrives by push.
      if (stored) void rpc("tracker.load", undefined).catch(() => {});
      unwatch = watchTrackerFile(rpc);
    }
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
      unwatch?.();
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
    get excel() {
      return isExcel(snapshot);
    },
    /** A tracker this computer has never opened: its file name (Excel PRD §7.3). */
    get missingFile() {
      return fileState(snapshot) === "notHere"
        ? (snapshot?.source?.name ?? "")
        : "";
    },
    /** Why the Excel file can't be used; "" when it can. */
    get fileProblem() {
      return snapshot && fileState(snapshot) === "problem"
        ? problemText(snapshot)
        : "";
    },
    setUpAgain: () => open(services.openSetUpAgain()),
    /** Opens the Board view and closes the popup (board HLD §10). */
    openBoard: async () => {
      // A refusal still opens the board, which asks again.
      const asked = askFile();
      if (asked) await asked.catch(() => {});
      await open(services.openBoard());
    },
    openSheet: async () => {
      if (snapshot?.source) await open(services.openSheet(snapshot.source.id));
    },
  };
}
