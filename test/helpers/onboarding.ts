import { fireEvent, render, screen } from "@testing-library/svelte";
import { vi } from "vitest";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { trackerTitle } from "@/tracker/title";
import type { SiteServices } from "@/ui/shared/site-access";
import { fakeFiles, fakeSiteServices } from "@@/test/helpers/services";
import { SERVICES_KEY, type Services } from "@/ui/shared/services";
import Onboarding from "@/ui/onboarding/Onboarding.svelte";

export const PICKER_COPY =
  "The file picker didn't load. Check your connection and try again.";
export const defaultTitle = trackerTitle(new Date());

export function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "Job tracker", id: "sheet123" },
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
    ...over,
  };
}

/** Signed out until the interactive call succeeds; then the silent call returns its token. */
export function signedOut(interactive: () => unknown) {
  let token: unknown = null;
  return vi.fn(async (i: boolean) => {
    if (i) return (token = await interactive());
    if (token === null) throw new TrackerError("AuthExpired", "Signed out");
    return token;
  });
}

export type Setup = {
  rpc?: ReturnType<typeof vi.fn>;
  getToken?: ReturnType<typeof vi.fn>;
  spreadsheet?: ReturnType<typeof vi.fn>;
  folder?: ReturnType<typeof vi.fn>;
  signOut?: ReturnType<typeof vi.fn>;
  sites?: SiteServices;
  files?: Partial<Services["files"]>;
  /** Renders without the File System Access API (PRD §4.1's disabled variant). */
  noFilePickers?: boolean;
  extra?: Record<string, unknown>;
};

export const TRACKER_PREVIEW = {
  tab: "Tracker",
  isTracker: true,
  missingColumns: [],
  missingTabs: [],
  dataRows: 0,
  canEdit: true,
};

export const created = () => ({ snapshot: snap(), folderMoveFailed: false });

/**
 * Installs the File System Access API the storage card checks for; happy-dom
 * lacks it, so without this the Excel card would read as unavailable.
 */
export function installFilePickers() {
  const w = window as unknown as Record<string, unknown>;
  w.showOpenFilePicker = vi.fn();
  w.showSaveFilePicker = vi.fn();
}

/** Removes the stubs again, for the "browser without file pickers" variant. */
export function removeFilePickers() {
  const w = window as unknown as Record<string, unknown>;
  delete w.showOpenFilePicker;
  delete w.showSaveFilePicker;
}

export function setup(over: Setup = {}) {
  if (over.noFilePickers) removeFilePickers();
  else installFilePickers();
  const rpc =
    over.rpc ??
    vi.fn(async (method: string) =>
      method === "tracker.create"
        ? created()
        : method === "tracker.inspect"
          ? { ...TRACKER_PREVIEW }
          : method === "tracker.storage"
            ? null
            : snap(),
    );
  // Signed out by default: the silent check rejects, the interactive call succeeds.
  const getToken = over.getToken ?? signedOut(() => "tok");
  const spreadsheet = over.spreadsheet ?? vi.fn();
  const folder = over.folder ?? vi.fn();
  const signOut = over.signOut ?? vi.fn(async () => {});
  const sites = over.sites ?? fakeSiteServices();
  const files = fakeFiles(over.files);
  const services = {
    sites,
    rpc,
    auth: { getToken, signOut },
    pick: { spreadsheet, folder },
    files,
    snapshots: { read: vi.fn(), subscribe: vi.fn() },
  };
  const { unmount } = render(Onboarding, {
    props: { ...over.extra },
    context: new Map([[SERVICES_KEY, services]]),
  } as never);
  return { rpc, getToken, spreadsheet, folder, signOut, sites, files, unmount };
}

export const click = async (name: RegExp | string) =>
  fireEvent.click(await screen.findByRole("button", { name }));

/** The Google choice step's heading; both choice steps share it. */
export const CHOICE_HEADING =
  "Start a new tracker or use one you already have?";

/**
 * From the storage step, picks the Google Sheets card. With `signedIn`, the
 * silent check succeeds and the choice step comes up; otherwise the sign-in
 * step is shown and this signs in through it.
 */
export async function goGoogle(signedIn = false) {
  await click(/Google Sheets/);
  if (!signedIn) await click(/Sign in with Google/);
  await screen.findByText(CHOICE_HEADING);
}

/** Passes the job sites step (shown after create/open) and waits for the done step. */
export const skipSites = async () => {
  await click("Continue");
  await screen.findByText(/All set|Connected, but not loaded/);
};
