// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { PRODUCT_NAME } from "@/config";
import {
  click,
  defaultTitle,
  goGoogle,
  PICKER_COPY,
  setup,
  signedOut,
  snap,
  TRACKER_PREVIEW,
  skipSites,
} from "@@/test/helpers/onboarding";

afterEach(() => {
  document.title = "";
});

describe("Onboarding", () => {
  describe("when already signed in", () => {
    const signedIn = () => vi.fn(async () => "cached");

    it("shows a status while the silent check is pending", async () => {
      setup({ getToken: vi.fn(() => new Promise<string>(() => {})) });
      await click(/Google Sheets/);
      expect(screen.getByRole("status").textContent).toBe("Checking sign-in…");
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("skips the sign-in step without a rpc auth.changed", async () => {
      const getToken = signedIn();
      const { rpc } = setup({ getToken });
      await click(/Google Sheets/);
      expect(
        await screen.findByText(
          "Start a new tracker or use one you already have?",
        ),
      ).toBeTruthy();
      expect(getToken).toHaveBeenCalledWith(false);
      expect(getToken).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
      expect(rpc).not.toHaveBeenCalledWith("auth.changed", expect.anything());
    });

    it("shows the sign-in step when the silent check fails", async () => {
      setup({
        getToken: vi.fn(async () => {
          throw new Error("boom");
        }),
      });
      await click(/Google Sheets/);
      expect(
        await screen.findByRole("button", { name: /Sign in with Google/ }),
      ).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByText(/Where should your tracker live/)).toBeNull();
    });

    it("offers Cancel on the storage step", async () => {
      const onCancel = vi.fn();
      setup({ getToken: signedIn(), extra: { onCancel } });
      await click(/Cancel/);
      expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it("passes the cached token to the picker", async () => {
      const { spreadsheet } = setup({
        getToken: signedIn(),
        spreadsheet: vi.fn(() => new Promise(() => {})),
      });
      await goGoogle(true);
      await click(/Open an existing tracker/);
      expect(spreadsheet).toHaveBeenCalledWith(
        expect.objectContaining({ token: "cached" }),
      );
    });
  });

  it("step 1: the storage choice; then sign-in; then the two Google cards", async () => {
    setup();
    await screen.findByRole("heading", {
      name: "Where should your tracker live?",
    });
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    const primary = () =>
      screen
        .getAllByRole("button")
        .filter((b) => b.classList.contains("primary"));
    // The storage cards are choices, not one filled action.
    expect(primary()).toEqual([]);
    expect(
      screen.getByText("Step 1 of 3: connect, pick a tracker, done"),
    ).toBeTruthy();
    const segs = () => document.querySelectorAll(".segment.reached").length;
    expect(
      document.querySelector(".segments")?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(segs()).toBe(1);
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/User Agreement|LinkedIn/);
    await click(/Google Sheets/);
    // The silent check fails (signed out): the sign-in step, still segment 1.
    await screen.findByRole("button", { name: /Sign in with Google/ });
    expect(primary().map((b) => b.textContent?.trim())).toEqual([
      "Sign in with Google",
    ]);
    expect(
      screen.getByText(
        `${PRODUCT_NAME} opens only the spreadsheets it creates or you pick.`,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("It never reads your email, contacts or other files."),
    ).toBeTruthy();
    await click(/Sign in/);
    // Step 2: two equal choice cards, neither filled as primary.
    await screen.findByText("Start a new tracker or use one you already have?");
    expect(primary()).toEqual([]);
    expect(document.querySelectorAll("button.choice").length).toBe(2);
    expect(
      screen.getByText("Step 2 of 3: connect, pick a tracker, done"),
    ).toBeTruthy();
    expect(segs()).toBe(2);
  });

  it("signs in, creates with the chosen mode and shows the link", async () => {
    const { rpc, getToken } = setup();
    await goGoogle();
    expect(getToken).toHaveBeenCalledWith(true);
    expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: true });
    await click(/Create a new tracker/);
    await fireEvent.click(await screen.findByLabelText(/Status history/));
    expect(rpc).not.toHaveBeenCalledWith("tracker.create", expect.anything());
    await click(/Create tracker/);
    expect(rpc).toHaveBeenCalledWith("tracker.create", {
      type: "google-sheets",
      statusMode: "history",
      title: defaultTitle,
    });
    await click("Continue");
    const link = (await screen.findByRole("link", {
      name: "Open sheet",
    })) as HTMLAnchorElement;
    expect(link.href).toBe(
      "https://docs.google.com/spreadsheets/d/sheet123/edit",
    );
    expect(screen.getByText("Job tracker")).toBeTruthy();
  });

  it("shows a Conflict error that carries no `current`", async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === "auth.changed") return undefined;
      throw new TrackerError("Conflict", "Someone changed the file");
    });
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await goGoogle();
    await click(/Open an existing tracker/);
    expect(await screen.findByText("Someone changed the file")).toBeTruthy();
  });

  it("confirm step names the tab, the columns, the tabs and the row count", async () => {
    const rpc = vi.fn(async (method: string) =>
      method === "tracker.inspect"
        ? {
            tab: "Budget",
            isTracker: false,
            missingColumns: ["Company", "Status"],
            missingTabs: ["Statuses", "Settings"],
            dataRows: 3,
            canEdit: true,
          }
        : snap(),
    );
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await goGoogle();
    await click(/Open an existing tracker/);
    expect(
      await screen.findByRole("heading", {
        name: "Use “Mine” as your tracker?",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        `It doesn't look like a tracker yet. ${PRODUCT_NAME} will add to the tab “Budget”: the columns Company, Status; and the tabs Statuses, Settings. It has 3 rows; nothing is removed, and rows are then kept sorted by status and date.`,
      ),
    ).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
    await click("Use this spreadsheet");
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "google-sheets",
      fileId: "f1",
      name: "Mine",
    });
  });

  it("confirm step says 1 row for a single row", async () => {
    const rpc = vi.fn(async (method: string) =>
      method === "tracker.inspect"
        ? {
            tab: "Budget",
            isTracker: false,
            missingColumns: ["Company"],
            missingTabs: ["Statuses"],
            dataRows: 1,
            canEdit: true,
          }
        : snap(),
    );
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await goGoogle();
    await click(/Open an existing tracker/);
    const copy = await screen.findByText(
      `It doesn't look like a tracker yet. ${PRODUCT_NAME} will add to the tab “Budget”: the columns Company; and the tabs Statuses. It has 1 row; nothing is removed, and rows are then kept sorted by status and date.`,
    );
    expect(copy.textContent).toContain("1 row");
    expect(copy.textContent).not.toContain("1 rows");
  });

  it("confirm step leaves out an empty columns list", async () => {
    const rpc = vi.fn(async (method: string) =>
      method === "tracker.inspect"
        ? {
            tab: "Budget",
            isTracker: false,
            missingColumns: [],
            missingTabs: ["Statuses"],
            dataRows: 3,
            canEdit: true,
          }
        : snap(),
    );
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await goGoogle();
    await click(/Open an existing tracker/);
    const copy = await screen.findByText(
      `It doesn't look like a tracker yet. ${PRODUCT_NAME} will add to the tab “Budget”: the tabs Statuses. It has 3 rows; nothing is removed, and rows are then kept sorted by status and date.`,
    );
    expect(copy.textContent).not.toContain("the columns ;");
  });

  it("Open an existing tracker: disables the button while the pick is in flight, then opens", async () => {
    let finish!: (v: { fileId: string; name: string }) => void;
    const spreadsheet = vi.fn(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    const { rpc } = setup({ spreadsheet });
    await goGoogle();
    await click(/Open an existing tracker/);
    const button = screen.getByRole("button", {
      name: /Open an existing tracker/,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(spreadsheet).toHaveBeenCalledWith(
      expect.objectContaining({ token: "tok" }),
    );
    finish({ fileId: "f1", name: "Mine" });
    await skipSites();
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "google-sheets",
      fileId: "f1",
      name: "Mine",
    });
  });

  it("a picker load failure shows the message with retry", async () => {
    const spreadsheet = vi
      .fn()
      .mockRejectedValueOnce(new TrackerError("PickerUnavailable", "x"))
      .mockResolvedValue({ fileId: "f", name: "n" });
    setup({ spreadsheet });
    await goGoogle();
    await click(/Open an existing tracker/);
    expect(await screen.findByText(PICKER_COPY)).toBeTruthy();
    await click(/Try again/);
    await skipSites();
    expect(spreadsheet).toHaveBeenCalledTimes(2);
  });

  it("disables sign-in while it is pending", async () => {
    let finish!: (t: string) => void;
    const interactive = vi.fn(
      () =>
        new Promise<string>((r) => {
          finish = r;
        }),
    );
    setup({
      rpc: vi.fn(async () => undefined),
      getToken: signedOut(interactive),
    });
    await click(/Google Sheets/);
    await click(/Sign in/);
    const b = screen.getByRole("button", {
      name: /Sign in/,
    }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    await fireEvent.click(b);
    expect(interactive).toHaveBeenCalledTimes(1);
    finish("tok");
    expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
  });

  it("disables Create a new tracker while a Sheets pick is in flight", async () => {
    setup({
      rpc: vi.fn(async () => undefined),
      spreadsheet: vi.fn(() => new Promise(() => {})),
    });
    await goGoogle();
    await click(/Open an existing tracker/);
    const b = screen.getByRole("button", {
      name: /Create a new tracker/,
    }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
  });

  it("the error step has a Back button that returns to the choice step", async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === "auth.changed") return undefined;
      throw new TrackerError("SchemaInvalid", "The Status column is missing");
    });
    setup({ rpc });
    await goGoogle();
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    await screen.findByText("The Status column is missing");
    await click(/Back/);
    expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the done step does not say All set when the load failed", async () => {
    const rpc = vi.fn(async (method: string) => {
      const s = snap({
        error: { code: "Offline", message: "No connection to Google" },
        stale: true,
      });
      return method === "tracker.create"
        ? { snapshot: s, folderMoveFailed: false }
        : s;
    });
    setup({ rpc });
    await goGoogle();
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    await click("Continue");
    expect(await screen.findByText(/No connection to Google/)).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("All set")).toBeNull();
  });

  it("calls onCancel from Cancel on the first step and onFinished from Open board", async () => {
    const onFinished = vi.fn();
    const onCancel = vi.fn();
    setup({ extra: { onFinished, onCancel } });
    await click(/Cancel/);
    expect(onCancel).toHaveBeenCalledTimes(1);
    await goGoogle();
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    await skipSites();
    await click(/Open board/);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("open with pending writes offers the discard and retries with the same file", async () => {
    const rpc = vi.fn(async (method: string, params?: unknown) => {
      if (method === "auth.changed") return undefined;
      if (method === "tracker.load") return snap({ pendingWrites: 3 });
      if (method === "tracker.inspect") return { ...TRACKER_PREVIEW };
      if (!(params as { discardPending?: boolean }).discardPending)
        throw new TrackerError("PendingWrites", "Some changes are pending");
      return snap();
    });
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await goGoogle();
    await click(/Open an existing tracker/);
    expect(await screen.findByText("Discard 3 pending writes?")).toBeTruthy();
    await click(/Discard and continue/);
    await skipSites();
    expect(rpc).toHaveBeenLastCalledWith("tracker.open", {
      type: "google-sheets",
      fileId: "f1",
      name: "Mine",
      discardPending: true,
    });
  });

  it("keeping the pending writes goes back without discarding", async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === "auth.changed") return undefined;
      if (method === "tracker.load") return snap({ pendingWrites: 2 });
      throw new TrackerError("PendingWrites", "Some changes are pending");
    });
    setup({ rpc });
    await goGoogle();
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    await screen.findByText("Discard 2 pending writes?");
    await click(/Keep/);
    expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
    expect(
      rpc.mock.calls.some(
        (c) =>
          (c as unknown[])[1] !== undefined &&
          ((c as unknown[])[1] as { discardPending?: boolean }).discardPending,
      ),
    ).toBe(false);
  });
  describe("steps", () => {
    it("focus moves to the step heading and the title follows", async () => {
      setup();
      await goGoogle();
      const choose = await screen.findByRole("heading", { level: 2 });
      expect(choose.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement).toBe(choose);
      expect(document.title).toBe(`${PRODUCT_NAME} – ${choose.textContent}`);
      await click(/Create a new tracker/);
      const mode = await screen.findByRole("heading", { level: 2 });
      expect(mode.textContent).toBe("How should statuses work?");
      expect(document.activeElement).toBe(mode);
      expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
    });

    it("the page title is restored when onboarding goes away", async () => {
      document.title = "Settings";
      const { unmount } = setup();
      await screen.findByRole("heading", {
        name: "Where should your tracker live?",
      });
      expect(document.title).toBe(
        `${PRODUCT_NAME} – Where should your tracker live?`,
      );
      unmount();
      expect(document.title).toBe("Settings");
    });

    it("Enter in the name field creates the tracker", async () => {
      const { rpc } = setup();
      await goGoogle();
      await click(/Create a new tracker/);
      const name = (await screen.findByLabelText("Name")) as HTMLInputElement;
      const form = name.closest("form") as HTMLFormElement;
      expect(form).not.toBeNull();
      await fireEvent.input(name, { target: { value: "Search" } });
      await fireEvent.submit(form);
      await skipSites();
      expect(rpc).toHaveBeenCalledWith(
        "tracker.create",
        expect.objectContaining({ title: "Search" }),
      );
    });

    it("Enter does not create with a blank name", async () => {
      const { rpc } = setup();
      await goGoogle();
      await click(/Create a new tracker/);
      const name = (await screen.findByLabelText("Name")) as HTMLInputElement;
      await fireEvent.input(name, { target: { value: " " } });
      await fireEvent.submit(name.closest("form") as HTMLFormElement);
      expect(rpc).not.toHaveBeenCalledWith("tracker.create", expect.anything());
    });

    it("the error step shows friendly copy and hides the raw detail", async () => {
      const rpc = vi.fn(async (m: string) => {
        if (m === "tracker.create") throw new Error("HTTP 500 {internal}");
        return undefined;
      });
      setup({ rpc });
      await goGoogle();
      await click(/Create a new tracker/);
      await click(/Create tracker/);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe("Something went wrong. Try again.");
      const details = document.querySelector("details") as HTMLDetailsElement;
      expect(details.open).toBe(false);
      expect(details.textContent).toContain("HTTP 500 {internal}");
      expect(alert.textContent).not.toContain("500");
      const h2 = screen.getByRole("heading", { level: 2 });
      expect(document.activeElement).toBe(h2);
    });
  });

  describe("using another Google account", () => {
    const signedIn = () => vi.fn(async () => "cached");

    it("is offered on the new-or-existing choice and goes back to sign-in", async () => {
      const { signOut, rpc } = setup({ getToken: signedIn() });
      await click(/Google Sheets/);
      await click("Use another account");
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: false });
      expect(
        await screen.findByRole("button", { name: /Sign in with Google/ }),
      ).toBeTruthy();
      expect(screen.getByText(/Step 1 of 3/)).toBeTruthy();
    });

    it("is offered on the new tracker form", async () => {
      const { signOut } = setup({ getToken: signedIn() });
      await click(/Google Sheets/);
      await click(/Create a new tracker/);
      await screen.findByText("How should statuses work?");
      await click("Use another account");
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByRole("button", { name: /Sign in with Google/ }),
      ).toBeTruthy();
    });

    it("step 2: choice cards with descriptions; account link placement", async () => {
      setup({ getToken: signedIn() });
      await click(/Google Sheets/);
      for (const [name, desc] of [
        ["Create a new tracker", /new Google Sheet, set up and ready/],
        ["Open an existing tracker", /sheet you already use/],
      ] as const) {
        const card = await screen.findByRole("button", { name });
        expect(card.classList.contains("primary")).toBe(false);
        expect(card).toHaveProperty("type", "button");
        const id = card.getAttribute("aria-describedby") ?? "";
        expect(document.getElementById(id)?.textContent).toMatch(desc);
      }
      const link = () =>
        screen.getByRole("button", { name: "Use another account" });
      expect(link().classList.contains("link")).toBe(true);
      expect(link().classList.contains("danger")).toBe(false);
      expect(link().closest(".footer")).not.toBeNull();
      await click(/Create a new tracker/);
      const own = await screen.findByRole("button", { name: /Create tracker/ });
      expect(link().parentElement).toBe(own.parentElement);
      expect(link().parentElement?.classList.contains("actions")).toBe(true);
      expect(screen.queryByText(/Signed in with Google/)).toBeNull();
    });

    it("is not offered before sign-in", async () => {
      setup();
      await click(/Google Sheets/);
      await screen.findByRole("button", { name: /Sign in with Google/ });
      expect(
        screen.queryByRole("button", { name: "Use another account" }),
      ).toBeNull();
    });
  });
});
