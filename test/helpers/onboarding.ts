import { fireEvent, render, screen } from "@testing-library/svelte";
import { flushSync } from "svelte";
import { vi } from "vitest";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { trackerTitle } from "@/tracker/title";
import type { SiteServices } from "@/ui/shared/site-access";
import { fakeFileServices } from "@@/test/helpers/file-services";
import { fakeSiteServices } from "@@/test/helpers/services";
import type { FileServices } from "@/ui/shared/file-access";
import { SERVICES_KEY } from "@/ui/shared/services";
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
  files?: FileServices;
  /** The storage card clicked right after mounting; null stays on the choice. */
  storage?: "Google Sheets" | "Excel file" | null;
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

export function setup(over: Setup = {}) {
  const rpc =
    over.rpc ??
    vi.fn(async (method: string) =>
      method === "tracker.create"
        ? created()
        : method === "tracker.inspect"
          ? { ...TRACKER_PREVIEW }
          : snap(),
    );
  // Signed out by default: the silent check rejects, the interactive call succeeds.
  const getToken = over.getToken ?? signedOut(() => "tok");
  const spreadsheet = over.spreadsheet ?? vi.fn();
  const folder = over.folder ?? vi.fn();
  const signOut = over.signOut ?? vi.fn(async () => {});
  const sites = over.sites ?? fakeSiteServices();
  const files = over.files ?? fakeFileServices();
  const services = {
    sites,
    files,
    rpc,
    auth: { getToken, signOut },
    pick: { spreadsheet, folder },
    snapshots: { read: vi.fn(), subscribe: vi.fn() },
  };
  const { unmount } = render(Onboarding, {
    props: { ...over.extra },
    context: new Map([[SERVICES_KEY, services]]),
  } as never);
  const storage = over.storage === undefined ? "Google Sheets" : over.storage;
  if (storage !== null) {
    fireEvent.click(screen.getByRole("button", { name: storage }));
    flushSync();
  }
  return { rpc, getToken, spreadsheet, folder, signOut, sites, files, unmount };
}

export const click = async (name: RegExp | string) =>
  fireEvent.click(await screen.findByRole("button", { name }));

/** Passes the job sites step (shown after create/open) and waits for the done step. */
export const skipSites = async () => {
  await click("Continue");
  await screen.findByText(/All set|Connected, but not loaded/);
};
