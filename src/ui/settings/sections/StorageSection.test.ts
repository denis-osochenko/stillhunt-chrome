// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import StorageSection from "./StorageSection.svelte";

function storage(over: Record<string, unknown> = {}) {
  const props = {
    snapshot: settingsSnap(),
    onDisconnected: vi.fn(),
    rpc: vi.fn(async () => settingsSnap()),
    signOut: vi.fn(async () => undefined),
    getToken: vi.fn(async () => "tok"),
    onSwitch: vi.fn(),
    ...over,
  };
  renderSection(StorageSection, props);
  return props;
}

describe("StorageSection", () => {
  it("shows the source name as the sheet link, and Switch tracker calls onSwitch", async () => {
    const p = storage();
    expect(screen.getByRole("link", { name: "My tracker" })).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: /reconnect|choose file|allow editing/i,
      }),
    ).toBeNull();
    await clickButton(/Switch tracker/);
    expect(p.onSwitch).toHaveBeenCalledTimes(1);
  });

  it("shows no source name without a connected tracker", () => {
    storage({ snapshot: settingsSnap({ backend: null, source: null }) });
    expect(screen.queryByText("My tracker")).toBeNull();
  });

  it("shows how many jobs and companies the tracker holds", () => {
    const r = (company: string, n: number) =>
      ({
        ref: { key: `k${n}` },
        company,
        title: `t${n}`,
        status: [],
        extra: {},
      }) as never;
    storage({
      snapshot: settingsSnap({
        rows: [r("Acme", 1), r("Acme", 2), r("Globex", 3)],
      }),
    });
    expect(screen.getByText("Tracking 3 jobs at 2 companies.")).toBeTruthy();
  });

  it("the old Sign out and Disconnect tracker buttons are gone", () => {
    storage();
    expect(screen.queryByRole("button", { name: /^Sign out$/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Disconnect tracker$/ }),
    ).toBeNull();
  });

  const expiredSnap = () =>
    settingsSnap({
      error: { code: "AuthExpired", message: "Sign in again." },
      stale: true,
    });

  it("AuthExpired on Sheets shows Sign in: getToken(true) first, then auth.changed", async () => {
    const order: string[] = [];
    const rpc = vi.fn(async (m: string) => {
      order.push(m);
      return undefined;
    });
    const getToken = vi.fn(async () => {
      order.push("getToken");
      return "tok";
    });
    storage({ snapshot: expiredSnap(), rpc, getToken });
    await clickButton(/^Sign in$/);
    await until(() =>
      expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: true }),
    );
    expect(getToken).toHaveBeenCalledWith(true);
    expect(order).toEqual(["getToken", "auth.changed"]);
  });

  it("Sign in ignores SignInCancelled quietly and shows other errors", async () => {
    const rpc = vi.fn();
    const getToken = vi
      .fn()
      .mockRejectedValueOnce(new TrackerError("SignInCancelled", "closed"))
      .mockRejectedValueOnce(new Error("Network down"));
    storage({ snapshot: expiredSnap(), rpc, getToken });
    await clickButton(/^Sign in$/);
    await until(() => expect(getToken).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 5));
    expect(screen.queryByText(/closed/)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    await clickButton(/^Sign in$/);
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Network down");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("has no Sign in button without AuthExpired", () => {
    storage();
    expect(screen.queryByRole("button", { name: /^Sign in$/ })).toBeNull();
  });

  it("the status and alert regions exist before any message", () => {
    renderSection(StorageSection, {
      snapshot: settingsSnap(),
      onSwitch: vi.fn(),
    });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("");
  });

  it("reports writes dropped at the retry cap", () => {
    renderSection(StorageSection, {
      snapshot: settingsSnap({ droppedWrites: 2 }),
      rpc: vi.fn(async () => undefined),
      onSwitch: vi.fn(),
    });
    expect(
      screen.getByText(/2 changes could not be saved after repeated tries/),
    ).toBeTruthy();
  });

  it("shows no dropped-writes line when none were dropped", () => {
    renderSection(StorageSection, {
      snapshot: settingsSnap({ droppedWrites: 0 }),
      rpc: vi.fn(async () => undefined),
      onSwitch: vi.fn(),
    });
    expect(screen.queryByText(/could not be saved after/)).toBeNull();
  });

  it("Discard asks first, then calls tracker.discardPending", async () => {
    const rpc = vi.fn(async () => undefined);
    renderSection(StorageSection, {
      snapshot: settingsSnap({ pendingWrites: 3, waitingWrites: 3 }),
      rpc,
      onSwitch: vi.fn(),
    });
    expect(screen.getByText(/3 changes waiting to be saved/)).toBeTruthy();
    await clickButton(/^Discard$/);
    expect(rpc).not.toHaveBeenCalled();
    await clickButton(/^Discard changes$/);
    expect(rpc).toHaveBeenCalledWith("tracker.discardPending", undefined);
  });

  it("a write in its first try shows no waiting line and no Discard", () => {
    renderSection(StorageSection, {
      snapshot: settingsSnap({ pendingWrites: 1, waitingWrites: 0 }),
      rpc: vi.fn(),
      onSwitch: vi.fn(),
    });
    expect(screen.queryByText(/waiting to be saved/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Discard$/ })).toBeNull();
  });

  it("a waiting change shows the line and Discard", () => {
    renderSection(StorageSection, {
      snapshot: settingsSnap({ pendingWrites: 1, waitingWrites: 1 }),
      rpc: vi.fn(),
      onSwitch: vi.fn(),
    });
    expect(screen.getByText(/1 change waiting to be saved/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Discard$/ })).toBeTruthy();
  });

  it("cancelling the discard sends nothing", async () => {
    const rpc = vi.fn();
    renderSection(StorageSection, {
      snapshot: settingsSnap({ pendingWrites: 1, waitingWrites: 1 }),
      rpc,
      onSwitch: vi.fn(),
    });
    await clickButton(/^Discard$/);
    await clickButton(/^Cancel$/);
    expect(rpc).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: /^Discard changes$/ }),
    ).toBeNull();
  });
});

describe("StorageSection refresh, link and signed-out state", () => {
  const section = () =>
    screen
      .getByRole("heading", { name: "Tracker" })
      .closest("section") as HTMLElement;
  const refreshBtn = () =>
    within(section()).getByRole("button", {
      name: /Refresh/,
    }) as HTMLButtonElement;

  it("links the sheet name to the spreadsheet", () => {
    storage();
    const a = screen.getByRole("link", { name: "My tracker" });
    expect(a.getAttribute("href")).toBe(
      "https://docs.google.com/spreadsheets/d/sheet1/edit",
    );
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noreferrer");
  });

  it("does not link when the backend is not google-sheets", () => {
    storage({ snapshot: settingsSnap({ backend: null }) });
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("Refresh is in the Storage section, calls tracker.refresh and is disabled while it runs", async () => {
    let finish!: () => void;
    const rpc = vi.fn(
      () =>
        new Promise((r) => {
          finish = () => r(settingsSnap());
        }),
    );
    storage({ rpc });
    await fireEvent.click(refreshBtn());
    expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
    expect(refreshBtn().disabled).toBe(true);
    finish();
    await until(() => expect(refreshBtn().disabled).toBe(false));
  });

  it("shows the error when the refresh throws", async () => {
    storage({
      rpc: vi.fn(async () => {
        throw new Error("Worker unavailable");
      }),
    });
    await fireEvent.click(refreshBtn());
    expect(await screen.findByText(/Something went wrong/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Worker unavailable");
  });

  it("AuthExpired: calm status, no alert; Sign in, no Refresh/Switch/Sign out, no sheet link", () => {
    storage({
      snapshot: settingsSnap({
        error: { code: "AuthExpired", message: "Sign in again." },
        stale: true,
        pendingWrites: 2,
        waitingWrites: 2,
      }),
    });
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(screen.queryByText(/Sign in again\./)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(
      "Signed out of Google. Sign in to sync with your tracker.",
    );
    expect(
      screen.queryByRole("button", { name: /^Sign out and disconnect$/ }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /^Sign in$/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Switch/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Refresh/ })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("My tracker")).toBeTruthy();
    expect(screen.getByText(/2 changes waiting to be saved/)).toBeTruthy();
  });
});

describe("raw error text never reaches the page", () => {
  const RAW = "fetch failed: https://sheets.example/v4/x";

  it("Storage: a snapshot error shows the describeError copy", () => {
    renderSection(StorageSection, {
      snapshot: settingsSnap({ error: { code: "Offline", message: RAW } }),
      onSwitch: vi.fn(),
    });
    expect(document.body.textContent).not.toContain(RAW);
    expect(screen.getByRole("alert").textContent).toBe(
      "Can't reach Google right now. Check your connection and try again.",
    );
  });
});

describe("Storage discard confirm", () => {
  it("goes away when the pending changes drop to zero", async () => {
    const { rerender } = renderSection(StorageSection, {
      snapshot: settingsSnap({ pendingWrites: 2, waitingWrites: 2 }),
      onSwitch: vi.fn(),
    });
    await clickButton(/^Discard$/);
    expect(
      screen.getByRole("button", { name: /^Discard changes$/ }),
    ).toBeTruthy();
    await rerender({ snapshot: settingsSnap({ pendingWrites: 0 }) } as never);
    await rerender({
      snapshot: settingsSnap({ pendingWrites: 1, waitingWrites: 1 }),
    } as never);
    expect(
      screen.queryByRole("button", { name: /^Discard changes$/ }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /^Discard$/ })).toBeTruthy();
  });
});

describe("Storage discard confirm with nothing waiting", () => {
  it("closes when the waiting count drops to zero while a write is pending", async () => {
    const rpc = vi.fn(async () => undefined);
    const { rerender } = renderSection(StorageSection, {
      snapshot: settingsSnap({ pendingWrites: 1, waitingWrites: 1 }),
      rpc,
      onSwitch: vi.fn(),
    });
    await clickButton(/^Discard$/);
    expect(
      screen.getByRole("button", { name: /^Discard changes$/ }),
    ).toBeTruthy();
    await rerender({
      snapshot: settingsSnap({ pendingWrites: 1, waitingWrites: 0 }),
    } as never);
    expect(screen.queryByText(/Discard them\?/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Discard changes$/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /^Discard$/ })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("read-only tracker (add-page HLD §8)", () => {
  const ro = () => settingsSnap({ readOnly: true });
  const ALERT = `“My tracker” is view-only. ${PRODUCT_NAME} can't add jobs, change settings, colour or sort it. Ask the owner for edit access, then Reconnect, or Switch to another tracker.`;

  it("storage shows the alert with Reconnect and Switch, and no old note", () => {
    renderSection(StorageSection, { snapshot: ro(), onSwitch: () => {} });
    const alerts = screen
      .getAllByRole("alert")
      .map((a) => a.textContent?.replace(/\s+/g, " ").trim());
    expect(alerts.some((a) => a?.includes(ALERT))).toBe(true);
    expect(screen.getByRole("button", { name: "Reconnect" })).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Switch tracker" }),
    ).not.toBeNull();
    expect(screen.queryByText(/can't colour or sort it\.$/)).toBeNull();
  });

  it("the alert is the first thing in the Tracker section's controls", () => {
    renderSection(StorageSection, { snapshot: ro(), onSwitch: () => {} });
    const body = screen
      .getByRole("heading", { name: "Tracker" })
      .closest("section")
      ?.querySelector(".body");
    const first = body?.firstElementChild?.firstElementChild;
    expect(first?.textContent).toContain("is view-only");
    expect(first?.getAttribute("role")).toBe("alert");
  });

  it("Switch is disabled while Reconnect runs", async () => {
    const rpc = vi.fn(() => new Promise<TrackerSnapshot>(() => {}));
    renderSection(StorageSection, { snapshot: ro(), onSwitch: () => {}, rpc });
    clickButton("Reconnect");
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Switch tracker",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true),
    );
  });

  it("an editable sheet shows no alert and no Reconnect", () => {
    renderSection(StorageSection, {
      snapshot: settingsSnap(),
      onSwitch: () => {},
    });
    expect(screen.queryByText(/is view-only/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  });

  it("a snapshot stored before the flag existed shows no alert", () => {
    const old = settingsSnap() as Partial<TrackerSnapshot>;
    delete old.readOnly;
    renderSection(StorageSection, { snapshot: old, onSwitch: () => {} });
    expect(screen.queryByText(/is view-only/)).toBeNull();
  });

  it("Reconnect calls the worker, disables while running, and reports still view-only", async () => {
    let finish: (s: TrackerSnapshot) => void = () => {};
    const rpc = vi.fn(() => new Promise<TrackerSnapshot>((r) => (finish = r)));
    renderSection(StorageSection, {
      snapshot: ro(),
      onSwitch: () => {},
      rpc,
    });
    clickButton("Reconnect");
    expect(rpc).toHaveBeenCalledWith("tracker.reconnect", undefined);
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Reconnect" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    );
    finish(ro());
    await screen.findByText(/Still view-only\./);
    expect(
      (screen.getByRole("button", { name: "Reconnect" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("Reconnect that regains edit access shows no 'Still view-only.'", async () => {
    const rpc = vi.fn(async () => settingsSnap());
    renderSection(StorageSection, {
      snapshot: ro(),
      onSwitch: () => {},
      rpc,
    });
    clickButton("Reconnect");
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText(/Still view-only\./)).toBeNull();
  });

  it("Switch in the alert calls onSwitch", () => {
    const onSwitch = vi.fn();
    renderSection(StorageSection, { snapshot: ro(), onSwitch });
    clickButton("Switch tracker");
    expect(onSwitch).toHaveBeenCalled();
  });
});

const FILE_NAME = "Job tracker 2026-12.xlsx";
const NOTES = [
  'Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.',
  `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
  "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
];

/** A loaded Excel file, as the worker reports it. */
function fileSnap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return settingsSnap({
    backend: "excel-file",
    source: { name: FILE_NAME, id: "file1" },
    loadedAt: null,
    ...over,
  });
}

/** Read-only as the worker sets it after a failed read or write (excel HLD §6). */
const accessSnap = (over: Partial<TrackerSnapshot> = {}) =>
  fileSnap({
    readOnly: true,
    stale: true,
    error: { code: "FileAccess", message: "Chrome needs a click." },
    ...over,
  });

const problemSnap = (over: Partial<TrackerSnapshot> = {}) =>
  fileSnap({
    readOnly: true,
    stale: true,
    error: { code: "FileMissing", message: "it was moved, renamed or deleted" },
    ...over,
  });

/** The file notice: the alert box that holds the state's text, apart from the status line. */
const noticeText = () =>
  document.querySelector('.sh-notice[role="alert"]')?.textContent ?? "";

const buttonLabels = () =>
  screen.getAllByRole("button").map((b) => b.textContent?.trim());

/** Renders with a files service whose request is `request`; the rest as `storage`. */
function withFiles(
  snapshot: TrackerSnapshot,
  request: () => Promise<boolean>,
  rpc: (m: string, p?: unknown) => Promise<unknown> = async () => undefined,
) {
  const onSwitch = vi.fn();
  const requestFn = vi.fn(request);
  renderSection(
    StorageSection,
    { snapshot, rpc, onSwitch, onDisconnected: vi.fn() },
    {
      files: {
        available: () => true,
        pickSave: vi.fn(async () => null),
        pickOpen: vi.fn(async () => null),
        request: requestFn,
        adopt: vi.fn(async () => {}),
      },
    },
  );
  return { onSwitch, rpc, requestFn };
}

describe("StorageSection for an Excel file", () => {
  it("shows the file name as plain text with its kind and the folder hint", () => {
    storage({ snapshot: fileSnap() });
    expect(
      screen.getByText("The Excel file your jobs are kept in."),
    ).toBeTruthy();
    expect(screen.getByText(FILE_NAME).tagName).toBe("STRONG");
    expect(screen.getByText("· Excel file")).toBeTruthy();
    expect(
      screen.getByText("On your computer, in the folder where you saved it."),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/Google Sheets/)).toBeNull();
  });

  it("the name and its kind share one row, the hint is below it", () => {
    storage({ snapshot: fileSnap() });
    const row = screen.getByText("· Excel file").closest(".name-row");
    expect(row?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      `${FILE_NAME} · Excel file`,
    );
    expect(
      screen
        .getByText("On your computer, in the folder where you saved it.")
        .closest(".name-row"),
    ).toBeNull();
    storage({ snapshot: settingsSnap() });
    const sheetRow = screen.getByText("· Google Sheets").closest(".name-row");
    expect(sheetRow?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "My tracker · Google Sheets",
    );
  });

  it("the file name carries the full name as its tooltip", () => {
    storage({ snapshot: fileSnap() });
    expect(screen.getByText(FILE_NAME).getAttribute("title")).toBe(FILE_NAME);
  });

  it("shows the backup line and the three notes under Good to know", () => {
    storage({ snapshot: fileSnap() });
    expect(
      screen.getByText(
        "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Good to know")).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      NOTES,
    );
  });

  it("a Google Sheet shows · Google Sheets after its name and no file notes", () => {
    storage();
    expect(screen.getByText("· Google Sheets")).toBeTruthy();
    expect(screen.queryByText("Good to know")).toBeNull();
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.queryByText(/Excel file/)).toBeNull();
  });

  it("access: shows the Chrome notice with Allow and no view-only or sign-in text", () => {
    storage({ snapshot: accessSnap() });
    expect(noticeText()).toContain(
      `Allow access to “${FILE_NAME}” to see the latest copy and make changes.`,
    );
    expect(buttonLabels()).toEqual(["Allow", "Refresh", "Switch tracker"]);
    expect(screen.queryByText(/view-only/)).toBeNull();
    expect(screen.queryByText(/Signed out of Google/)).toBeNull();
  });

  it("access: Allow asks for access first, then refreshes", async () => {
    const order: string[] = [];
    const rpc = vi.fn(async (m: string) => {
      order.push(m);
      return undefined;
    });
    const { onSwitch, requestFn } = withFiles(
      accessSnap(),
      async () => {
        order.push("request");
        return true;
      },
      rpc,
    );
    await clickButton(/^Allow$/);
    await until(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
    expect(requestFn).toHaveBeenCalledWith("file1", expect.any(Function));
    expect(order).toEqual(["request", "tracker.refresh"]);
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("access: a refused Allow keeps the notice and does not refresh", async () => {
    const rpc = vi.fn(async () => undefined);
    withFiles(accessSnap(), async () => false, rpc);
    await clickButton(/^Allow$/);
    await new Promise((r) => setTimeout(r, 5));
    expect(rpc).not.toHaveBeenCalled();
    expect(noticeText()).toContain(`Allow access to “${FILE_NAME}”`);
  });

  it("problem: shows the file notice with Set up again, which calls onSwitch", async () => {
    const { onSwitch } = withFiles(problemSnap(), async () => true);
    expect(noticeText()).toContain(
      `Can't use “${FILE_NAME}”: it was moved, renamed or deleted.`,
    );
    expect(buttonLabels()).toEqual([
      "Set up again",
      "Refresh",
      "Switch tracker",
    ]);
    await clickButton(/^Set up again$/);
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it("problem with waiting changes: no Reconnect and no view-only notice", () => {
    storage({
      snapshot: problemSnap({ pendingWrites: 2, waitingWrites: 2 }),
    });
    expect(screen.queryByRole("button", { name: /Reconnect/ })).toBeNull();
    expect(screen.queryByText(/view-only/)).toBeNull();
  });
});
