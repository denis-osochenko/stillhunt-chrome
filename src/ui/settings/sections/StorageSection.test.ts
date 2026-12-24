// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFiles, renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import { EXCEL_NOTES } from "@/ui/shared/excel-notes";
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

describe("StorageSection on the Excel file (PRD §6, §7.1, §7.2)", () => {
  /** 14:02 UTC; the snapshot clock reads local time (TZ=UTC). */
  const AT_1402 = Date.UTC(2026, 11, 22, 14, 2);
  const NAME = "Job tracker 2026-12.xlsx";

  const excelSnap = (over: Partial<TrackerSnapshot> = {}) =>
    settingsSnap({
      backend: "excel-file",
      source: { name: NAME, id: "file-1" },
      ...over,
    });

  function excelSection(
    over: Record<string, unknown> = {},
    services: Parameters<typeof renderSection>[2] = {},
  ) {
    const props = {
      snapshot: excelSnap(),
      onDisconnected: vi.fn(),
      onSetUpAgain: vi.fn(),
      onSwitch: vi.fn(),
      rpc: vi.fn(async () => undefined),
      signOut: vi.fn(async () => undefined),
      getToken: vi.fn(async () => "tok"),
      ...over,
    };
    return renderSection(StorageSection, props, services);
  }

  const sectionText = () =>
    (
      screen
        .getByRole("heading", { name: "Tracker" })
        .closest("section") as HTMLElement
    ).textContent?.replace(/\s+/g, " ");

  it("the description, the name with its type and the hint follow §6 and §8.1", () => {
    excelSection();
    expect(
      screen.getByText("The Excel file your jobs are kept in."),
    ).toBeTruthy();
    expect(sectionText()).toContain(`${NAME} · Excel file`);
    expect(
      screen.getByText("On your computer, in the folder where you saved it."),
    ).toBeTruthy();
    // The file has no URL to open (PRD §8.1 row 2).
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows the backup line and the three §4.5 notes", () => {
    excelSection();
    expect(
      screen.getByText(
        "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.",
      ),
    ).toBeTruthy();
    const notes = screen.getAllByRole("listitem");
    expect(notes.map((li) => li.textContent)).toEqual([...EXCEL_NOTES]);
  });

  it("the notes stay out for a Google Sheet", () => {
    storage();
    expect(screen.queryByText(/Backup and sync are up to you/)).toBeNull();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("§7.1: NoFileAccess shows the access notice and Allow asks for access, then refreshes", async () => {
    const order: string[] = [];
    const rpc = vi.fn(async (m: string) => {
      order.push(m);
      return undefined;
    });
    const files = fakeFiles({
      requestAccess: vi.fn(async (id: string) => {
        order.push(`requestAccess:${id}`);
        return true;
      }),
    });
    excelSection(
      {
        snapshot: excelSnap({ error: { code: "NoFileAccess", message: "x" } }),
        rpc,
      },
      { files },
    );
    expect(screen.getByText("Access needed")).toBeTruthy();
    const notice = screen
      .getAllByRole("alert")
      .map((a) => a.textContent)
      .find((t) => t?.includes("Allow access"));
    expect(notice).toContain(
      `Allow access to “${NAME}” to see the latest copy and make changes.`,
    );
    expect(notice).toContain(
      "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.",
    );
    await clickButton(/^Allow$/);
    await until(() =>
      expect(order).toEqual(["requestAccess:file-1", "tracker.refresh"]),
    );
  });

  it("§7.1: a refused Allow keeps the notice and never refreshes", async () => {
    const rpc = vi.fn();
    const files = fakeFiles({ requestAccess: vi.fn(async () => false) });
    excelSection(
      {
        snapshot: excelSnap({ error: { code: "NoFileAccess", message: "x" } }),
        rpc,
      },
      { files },
    );
    await clickButton(/^Allow$/);
    await new Promise((r) => setTimeout(r, 5));
    expect(files.requestAccess).toHaveBeenCalledWith("file-1");
    expect(rpc).not.toHaveBeenCalled();
    expect(screen.getByText("Access needed")).toBeTruthy();
  });

  it("§7.2: the notice carries the reason and the copy time; Set up again re-enters set-up", async () => {
    const onSetUpAgain = vi.fn();
    excelSection({
      snapshot: excelSnap({
        error: {
          code: "NotFound",
          message: "no such file",
          reason: "it was moved, renamed or deleted",
        },
        loadedAt: AT_1402,
      }),
      onSetUpAgain,
    });
    expect(screen.getByText("File problem")).toBeTruthy();
    const notice = screen
      .getAllByRole("alert")
      .map((a) => a.textContent)
      .find((t) => t?.includes("Can't use"));
    expect(notice).toContain(
      `Can't use “${NAME}”: it was moved, renamed or deleted. Showing the copy from 14:02.`,
    );
    await clickButton(/^Set up again$/);
    expect(onSetUpAgain).toHaveBeenCalledTimes(1);
  });

  it("§7.2: an error without a reason falls back to its code's wording, and no copy time without a load", () => {
    excelSection({
      snapshot: excelSnap({
        error: { code: "ReadOnly", message: "locked" },
        loadedAt: null,
      }),
    });
    const notice = screen
      .getAllByRole("alert")
      .map((a) => a.textContent)
      .find((t) => t?.includes("Can't use"));
    expect(notice).toContain(`Can't use “${NAME}”: it can't be changed.`);
  });

  it("the file-state notice replaces the snapshot error's alert line", () => {
    excelSection({
      snapshot: excelSnap({
        error: {
          code: "Offline",
          message: "raw fetch failed",
          reason: "it can't be changed",
        },
      }),
    });
    expect(document.body.textContent).not.toContain("raw fetch failed");
    expect(
      screen.getAllByRole("alert").some((a) => a.textContent?.trim() === ""),
    ).toBe(true);
  });

  it("a later good read clears the notice and restores the plain state", async () => {
    const { rerender } = excelSection({
      snapshot: excelSnap({
        error: { code: "NotFound", message: "moved" },
        loadedAt: AT_1402,
      }),
    });
    expect(screen.getByText("File problem")).toBeTruthy();
    await rerender({ snapshot: excelSnap() } as never);
    expect(screen.queryByText(/Can't use/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Set up again/ })).toBeNull();
  });

  it("an Excel file never shows the view-only notice, Reconnect or the Google alert", () => {
    excelSection({ snapshot: excelSnap({ readOnly: true }) });
    expect(screen.queryByText(/is view-only/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Reconnect/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: /^Switch tracker$/ }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Refresh$/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Sign in$/ })).toBeNull();
  });
});
