// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerErrorCode } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { FILE_DUPLICATE_HINTS } from "@/ui/job-form/types";
import { fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(cleanup);

const file = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel-file",
    source: { name: "Jobs.xlsx", id: "f1" },
    loadedAt: new Date(2026, 11, 22, 14, 2).getTime(),
    ...over,
  });
const broken = (code: TrackerErrorCode, message = "x") =>
  file({ readOnly: true, stale: true, error: { code, message } });

function mount(s: TrackerSnapshot, ask = vi.fn(async () => true)) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const rpc = vi.fn(async (method: string): Promise<unknown> =>
    method === "tracker.insertRow"
      ? { status: "done", result: { key: "k", rowNumber: 2 } }
      : s,
  );
  const services = {
    rpc,
    snapshots: {
      read: async () => s,
      subscribe: (cb: typeof push) => {
        push = cb;
        return () => {};
      },
    },
    sites: fakeSiteServices(),
    files: { ask },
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
  };
  render(Popup, {
    props: { services: services as unknown as PopupServices },
  });
  return { ...services, rpc, ask, push: (n: TrackerSnapshot) => push(n) };
}
const add = async (company = "Initech") => {
  await fireEvent.input(await screen.findByLabelText(/^Company/), {
    target: { value: company },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
};
const inserts = (rpc: ReturnType<typeof vi.fn>) =>
  rpc.mock.calls.filter((c) => c[0] === "tracker.insertRow");

describe("the popup with an Excel tracker", () => {
  it("reads the file on opening; after an add only Add another is left, filled", async () => {
    const m = mount(file());
    await screen.findByLabelText(/^Company/);
    expect(m.rpc).toHaveBeenCalledWith("tracker.load", undefined);
    await add();
    const another = await screen.findByRole("button", { name: "Add another" });
    expect(another.classList.contains("primary")).toBe(true);
    expect(document.querySelectorAll("footer button")).toHaveLength(1);
    expect(screen.queryByText(/sheet/i)).toBeNull();
  });

  it("without access the form shows as usual and Add asks as part of the click", async () => {
    const m = mount(broken("FileAccess"));
    await add();
    expect(m.ask).toHaveBeenCalledWith("f1");
    expect(await screen.findByText("Initech")).toBeTruthy();
    expect(inserts(m.rpc)).toHaveLength(1);
  });

  it("keeps what was typed when Chrome's question closes the popup", async () => {
    const m = mount(
      broken("FileAccess"),
      vi.fn(() => new Promise<boolean>(() => {})),
    );
    await add();
    expect(m.ask).toHaveBeenCalledTimes(1);
    expect(m.drafts.write).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ company: "Initech" }),
    );
    expect(m.drafts.drop).not.toHaveBeenCalled();
  });

  it("a refusal fails the add and keeps what was typed", async () => {
    const m = mount(
      broken("FileAccess"),
      vi.fn(async () => false),
    );
    await add();
    await until(() =>
      document.querySelector("main")?.textContent?.includes("given access"),
    );
    expect(inserts(m.rpc)).toHaveLength(0);
    expect((screen.getByLabelText(/^Company/) as HTMLInputElement).value).toBe(
      "Initech",
    );
    expect(m.drafts.drop).not.toHaveBeenCalled();
    m.ask.mockResolvedValueOnce(true);
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await until(() => inserts(m.rpc).length === 1);
  });

  it("Open board asks too, and opens it either way", async () => {
    const m = mount(
      broken("FileAccess"),
      vi.fn(async () => false),
    );
    await screen.findByLabelText(/^Company/);
    await fireEvent.click(screen.getByRole("button", { name: "Open board" }));
    await until(() => m.close.mock.calls.length === 1);
    expect(m.ask).toHaveBeenCalledWith("f1");
    expect(m.openBoard).toHaveBeenCalledTimes(1);
  });

  it("another problem: the message and Set up again, no form; what was typed is back once it is over", async () => {
    const m = mount(file());
    await fireEvent.input(await screen.findByLabelText(/^Company/), {
      target: { value: "Initech" },
    });
    m.push(broken("FileProblem", "another program is using it"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Can't use “Jobs.xlsx”: another program is using it. Showing the copy from 14:02.",
    );
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(m.rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
    m.push(file());
    expect(
      ((await screen.findByLabelText(/^Company/)) as HTMLInputElement).value,
    ).toBe("Initech");
    m.push(broken("FileProblem", "it can't be changed"));
    await fireEvent.click(
      await screen.findByRole("button", { name: "Set up again" }),
    );
    expect(m.openOptions).toHaveBeenCalledWith(true);
  });

  it("a file this computer never opened: its name and Set up tracker", async () => {
    const m = mount(broken("FileUnknown"));
    expect(
      await screen.findByText(
        "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Set up tracker" }),
    );
    expect(m.openOptions).toHaveBeenCalledWith(true);
  });

  it("a job that is there already points to the board, not to a sheet", async () => {
    mount(
      file({
        rows: [
          {
            ref: { key: "k", rowNumber: 2 },
            company: "Acme",
            title: "",
            status: ["Applied"],
            extra: {},
          },
        ],
      }),
    );
    await fireEvent.input(await screen.findByLabelText(/^Company/), {
      target: { value: "Acme" },
    });
    expect(await screen.findByText(FILE_DUPLICATE_HINTS.popup)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });
});
