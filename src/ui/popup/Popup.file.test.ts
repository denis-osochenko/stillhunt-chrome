// @vitest-environment happy-dom
// excel PRD §7 and §8 in the popup.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFileServices } from "@@/test/fakes/excel/files";
import { columnRows, fileSnap } from "@@/test/helpers/board";
import { fakeSiteServices } from "@@/test/helpers/services";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => cleanup());

function mount(s: TrackerSnapshot, over: Partial<PopupServices> = {}) {
  const log: string[] = [];
  const rpc = vi.fn(async (method: string) => {
    log.push(method);
    return method === "tracker.load" ? s : { status: "done", result: {} };
  });
  const files = fakeFileServices({
    request: vi.fn(async () => {
      log.push("request");
      return true;
    }),
  });
  const services: PopupServices = {
    rpc: rpc as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
    sites: fakeSiteServices(),
    files,
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {
        log.push("draft");
      }),
      drop: vi.fn(async () => {
        log.push("drop");
      }),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {
      log.push("board");
    }),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return { services, rpc, log };
}

const type = async (label: string, value: string) =>
  fireEvent.input(await screen.findByLabelText(label), { target: { value } });
const add = async () => {
  await type("Company", "Umbrella");
  await type("Title", "Dev");
  await fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
};

describe("the popup of a file", () => {
  it("shows the form from the copy and reads the file", async () => {
    const t = mount(fileSnap(columnRows()));
    await screen.findByLabelText("Company");
    expect(screen.getByTitle("Job tracker.xlsx").textContent).toContain(
      "Adding to Job tracker.xlsx",
    );
    expect(t.services.files.preload).toHaveBeenCalledWith("f1");
    await waitFor(() => expect(t.log).toContain("tracker.load"));
  });

  it("asks for access in the click, keeps the draft until saved", async () => {
    const t = mount(fileSnap(columnRows(), "FileAccess"));
    await type("Company", "Umbrella");
    t.log.length = 0;
    await add();
    await waitFor(() => expect(t.log).toContain("drop"));
    expect(t.log.filter((l) => l !== "tracker.load")).toEqual([
      "request",
      "draft",
      "tracker.insertRow",
      "drop",
    ]);
  });

  it("keeps what was typed when access is refused", async () => {
    const t = mount(fileSnap(columnRows(), "FileAccess"), {
      files: fakeFileServices({ request: async () => false }),
    });
    await add();
    await waitFor(() =>
      expect(document.body.textContent).toContain(
        `${PRODUCT_NAME} needs access to “Job tracker.xlsx” to add this job. Try again and allow it.`,
      ),
    );
    expect(t.log).not.toContain("tracker.insertRow");
    expect(t.log).not.toContain("drop");
    expect(t.log).toContain("draft");
    expect((screen.getByLabelText("Company") as HTMLInputElement).value).toBe(
      "Umbrella",
    );
  });

  it("offers Add another alone, filled, after an add", async () => {
    mount(fileSnap(columnRows()));
    await add();
    const another = await screen.findByRole("button", { name: "Add another" });
    expect(another.className).toContain("primary");
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("points to the board for a job that is there already", async () => {
    mount(fileSnap(columnRows()));
    await type("Company", "Acme");
    await waitFor(() =>
      expect(document.body.textContent).toContain(
        "To update this one, find it on the board.",
      ),
    );
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("asks for access on Open board and opens it whatever the answer", async () => {
    const t = mount(fileSnap(columnRows(), "FileAccess"), {
      files: fakeFileServices({
        request: () => Promise.reject(new Error("no")),
      }),
    });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Open board" }),
    );
    await waitFor(() => expect(t.log).toContain("board"));
  });

  it("says why the file can't be used instead of the form", async () => {
    const t = mount(fileSnap(columnRows(), "FileProblem"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Can't use “Job tracker.xlsx”: it can't be changed.",
    );
    expect(screen.queryByLabelText("Company")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
  });

  it("asks for the file on another computer", async () => {
    const t = mount(
      fileSnap([], undefined, {
        error: { code: "FileNotHere", message: "not here" },
      }),
    );
    expect(
      await screen.findByText(
        "Your tracker is the Excel file “Job tracker.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Set up tracker" }),
    );
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
  });
});
