// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { EXCEL, fakeFiles, fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(cleanup);

const excel = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({ ...EXCEL, ...over });
const broken = (code: string, message = "another program is using it") =>
  excel({ readOnly: true, error: { code: code as never, message } });
const row = {
  ref: { key: "acme\u0000", rowNumber: 2 },
  company: "Acme",
  title: "",
  status: ["Applied"],
  extra: {},
};

function mount(
  s: TrackerSnapshot,
  o: {
    granted?: boolean;
    insert?: unknown;
    stored?: TrackerSnapshot;
  } = {},
) {
  let current = s;
  const log: string[] = [];
  let push: (next: TrackerSnapshot) => void = () => {};
  const rpc = vi.fn(async (method: string) => {
    log.push(method);
    if (method === "tracker.insertRow")
      return o.insert ?? { status: "done", result: null };
    return current;
  });
  const services: PopupServices = {
    rpc: rpc as never,
    snapshots: {
      read: async () => o.stored ?? current,
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
    files: fakeFiles({
      request: vi.fn(async () => {
        log.push("request");
        return o.granted ?? true;
      }),
    }),
    sites: fakeSiteServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    setUpAgain: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
  };
  render(Popup, { props: { services } });
  return {
    services,
    log,
    push: (next: TrackerSnapshot) => push(next),
    set: (next: TrackerSnapshot) => (current = next),
  };
}

const text = () =>
  document.querySelector("main")?.textContent?.replace(/\s+/g, " ") ?? "";
const company = () =>
  screen.findByLabelText(/^Company/) as Promise<HTMLInputElement>;
const type = async (value: string) =>
  fireEvent.input(await company(), { target: { value } });
const add = () =>
  fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
const openBoard = () =>
  fireEvent.click(screen.getByRole("button", { name: "Open board" }));

describe("Popup with an Excel tracker", () => {
  it("reads through the worker on open, even with a stored copy", async () => {
    const t = mount(excel(), { stored: broken("FileBusy") });
    await company();
    expect(t.log).toEqual(["tracker.load"]);
  });

  it("without access: the form, then access asked before the add", async () => {
    const t = mount(broken("FileAccess"));
    await type("Globex");
    t.set(excel());
    await add();
    await until(() => expect(text()).toContain("Added to Jobs 2026.xlsx."));
    expect(t.log).toEqual([
      "tracker.load",
      "request",
      "tracker.refresh",
      "tracker.insertRow",
    ]);
  });

  it("refused: an alert, everything typed kept, nothing sent", async () => {
    const t = mount(broken("FileAccess"), { granted: false });
    await type("Globex");
    await add();
    await until(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Chrome has no access to the file.",
      ),
    );
    expect((await company()).value).toBe("Globex");
    expect(t.log).toEqual(["tracker.load", "request"]);
    expect(t.services.drafts.write).toHaveBeenCalled();
    expect(t.services.drafts.drop).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "Open board asks first and opens it (granted: %s)",
    async (granted) => {
      const t = mount(broken("FileAccess"), { granted });
      await company();
      await openBoard();
      await until(() => expect(t.services.openBoard).toHaveBeenCalled());
      expect(t.log).toContain("request");
    },
  );

  it("another problem: the message and Set up again, no form", async () => {
    const t = mount(broken("FileBusy"));
    await until(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Can't use “Jobs 2026.xlsx”: another program is using it.",
      ),
    );
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(t.services.setUpAgain).toHaveBeenCalled();
  });

  it("a failed save keeps the form, the text and the reason", async () => {
    const t = mount(excel(), {
      insert: {
        status: "failed",
        error: { code: "FileBusy", message: "another program is using it" },
      },
    });
    await type("Globex");
    await add();
    t.push(broken("FileBusy"));
    await until(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Can't use the file: another program is using it.",
      ),
    );
    expect((await company()).value).toBe("Globex");
  });

  it("opened on another computer: says so, with Set up tracker", async () => {
    const t = mount(broken("FileElsewhere"));
    await until(() =>
      expect(text()).toContain(
        "Your tracker is the Excel file “Jobs 2026.xlsx”. Open it on this computer.",
      ),
    );
    await fireEvent.click(
      screen.getByRole("button", { name: "Set up tracker" }),
    );
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
  });

  it("after an add, Add another is alone and filled", async () => {
    mount(excel());
    await type("Globex");
    await add();
    const another = await screen.findByRole("button", { name: "Add another" });
    expect(another.classList.contains("primary")).toBe(true);
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("an already tracked job: the file's hint and no Open sheet", async () => {
    mount(excel({ rows: [row] }));
    await type("Acme");
    const hint = "To update this one, find it on the board.";
    await until(() => expect(text()).toContain(hint));
    expect(screen.getByRole("status").textContent).toContain(hint);
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("the header names the file in plain text, full name as tooltip", async () => {
    mount(excel());
    await company();
    expect(screen.getByTitle("Jobs 2026.xlsx").tagName).toBe("STRONG");
  });
});

describe("Popup with a Google tracker", () => {
  it("asks for no file access", async () => {
    const t = mount(settingsSnap());
    await type("Globex");
    await add();
    await until(() => expect(t.log).toContain("tracker.insertRow"));
    await openBoard().catch(() => {});
    expect(t.log).not.toContain("request");
    expect(t.log).not.toContain("tracker.load");
  });
});
