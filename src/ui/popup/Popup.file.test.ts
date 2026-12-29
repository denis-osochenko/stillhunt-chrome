// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFileServices, fakeSiteServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(cleanup);

const NAME = "Job tracker 2026-12.xlsx";
const POPUP_HINT =
  "Change the company or title to add a different role. To update this one, find it on the board.";
const inMain = () => within(document.querySelector("main") as HTMLElement);

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "excel",
    source: { name: NAME, id: "f1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [{ label: "Saved", category: "" }],
      categories: [],
    },
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: new Date(2026, 11, 29, 14, 2).getTime(),
    stale: false,
    pendingWrites: 0,
    fileStamp: "1:1",
    ...over,
  };
}
const failed = (error: TrackerSnapshot["error"]) =>
  snap({ readOnly: true, stale: true, ...(error ? { error } : {}) });
const noAccess = () => failed({ code: "FileAccess", message: "x" });
const moved = () =>
  failed({
    code: "FileProblem",
    message: "x",
    problem: { kind: "missing" },
  });

function mount(
  s: TrackerSnapshot | null,
  over: Partial<PopupServices> = {},
  load: TrackerSnapshot | null = s,
) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const unsubscribe = vi.fn();
  const rpc = vi.fn(async (method: string) =>
    method === "tracker.insertRow" ? { status: "done", result: null } : load,
  );
  const services: PopupServices = {
    rpc: rpc as never,
    snapshots: {
      read: vi.fn(async () => s),
      subscribe: (cb) => {
        push = cb;
        return unsubscribe;
      },
    },
    files: fakeFileServices(),
    sites: fakeSiteServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  const view = render(Popup, { props: { services } });
  return { services, rpc, view, push: (x: TrackerSnapshot) => push(x) };
}

const type = async (value: string) =>
  fireEvent.input(await screen.findByLabelText(/^Company/), {
    target: { value },
  });
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("popup with an Excel tracker", () => {
  it("asks the worker for a fresh copy on open", async () => {
    const t = mount(snap());
    await screen.findByLabelText(/^Company/);
    expect(t.rpc).toHaveBeenCalledWith("tracker.load", undefined);
    expect(t.rpc).toHaveBeenCalledTimes(1);
  });

  it("asks once without a stored copy", async () => {
    const t = mount(null, {}, snap());
    await screen.findByLabelText(/^Company/);
    expect(t.rpc).toHaveBeenCalledTimes(1);
  });

  it("watches the file until it closes", async () => {
    const probe = vi.fn(async () => "2:2");
    const t = mount(snap(), { files: fakeFileServices({ probe }) });
    await screen.findByLabelText(/^Company/);
    await until(() => expect(t.rpc).toHaveBeenCalledTimes(2), {
      timeout: 3000,
    });
    expect(probe).toHaveBeenCalledWith("f1");
    t.view.unmount();
    const n = probe.mock.calls.length;
    await new Promise((r) => setTimeout(r, 1100));
    expect(probe.mock.calls.length).toBe(n);
  });

  it("without access shows the form, and Add asks before anything else", async () => {
    const t = mount(noAccess());
    await type("Acme");
    await click("Add to tracker");
    expect(t.services.files.allow).toHaveBeenCalledWith("f1");
    await until(() =>
      expect(t.rpc).toHaveBeenCalledWith("tracker.insertRow", {
        company: "Acme",
        title: "",
        status: "Saved",
        link: "https://x.test/j",
      }),
    );
  });

  it("Open board asks for access and opens the board either way", async () => {
    for (const granted of [true, false]) {
      const order: string[] = [];
      const t = mount(noAccess(), {
        files: fakeFileServices({
          allow: vi.fn(async () => {
            order.push("allow");
            return granted;
          }),
        }),
        openBoard: vi.fn(async () => {
          order.push("open");
        }),
      });
      await screen.findByLabelText(/^Company/);
      await click("Open board");
      expect(order[0]).toBe("allow");
      await until(() => expect(t.services.close).toHaveBeenCalled());
      expect(order).toEqual(["allow", "open"]);
      expect(t.rpc.mock.calls.some(([m]) => m === "tracker.refresh")).toBe(
        granted,
      );
      cleanup();
    }
  });

  it("Open board does not ask when it has access", async () => {
    const t = mount(snap());
    await screen.findByLabelText(/^Company/);
    await click("Open board");
    await until(() => expect(t.services.close).toHaveBeenCalled());
    expect(t.services.files.allow).not.toHaveBeenCalled();
  });

  it("a file problem: the reason, Set up again, no form", async () => {
    const t = mount(moved());
    const notice = await inMain().findByRole("alert");
    expect(notice.textContent?.replace(/\s+/g, " ").trim()).toBe(
      `Can't use “${NAME}”: it was moved, renamed or deleted. Showing the copy from 14:02.`,
    );
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
    await click("Set up again");
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
  });

  it("the form comes back with what was typed once a read succeeds", async () => {
    const t = mount(snap());
    await type("Acme");
    t.push(moved());
    await until(() => expect(screen.queryByLabelText(/^Company/)).toBeNull());
    t.push(snap());
    const company = await screen.findByLabelText(/^Company/);
    expect((company as HTMLInputElement).value).toBe("Acme");
  });

  it("another computer: names the file and offers set-up", async () => {
    const t = mount(failed({ code: "FileElsewhere", message: "x" }));
    expect(
      await inMain().findByText(
        `Your tracker is the Excel file “${NAME}”. Open it on this computer.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await click("Set up tracker");
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
  });

  it("never shows the view-only screen", async () => {
    mount(snap({ readOnly: true }));
    expect(await screen.findByLabelText(/^Company/)).toBeTruthy();
    expect(screen.queryByText(/view-only/)).toBeNull();
  });

  it("after an add: Add another alone, no Open sheet", async () => {
    mount(snap());
    await type("Acme");
    await click("Add to tracker");
    const another = await screen.findByRole("button", { name: "Add another" });
    expect(another.classList.contains("primary")).toBe(true);
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("duplicate notice: the file hint and no Open sheet", async () => {
    mount(
      snap({
        rows: [
          {
            ref: { key: "k", rowNumber: 2 },
            company: "Acme",
            title: "",
            status: ["Saved"],
            extra: {},
          },
        ],
      }),
    );
    await type("Acme");
    expect(await inMain().findByText(POPUP_HINT)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(POPUP_HINT);
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("the header name carries itself as a tooltip", async () => {
    mount(snap());
    await screen.findByLabelText(/^Company/);
    expect(inMain().getByText(NAME).getAttribute("title")).toBe(NAME);
  });
});
