// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerErrorInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { fakeFileServices } from "@@/test/helpers/file-services";
import { fakeSiteServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

const NAME = "Jobs.xlsx";

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "excel",
    source: { name: NAME, id: "f1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [],
      categories: [],
    },
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: new Date(2026, 0, 1, 14, 2).getTime(),
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

const failing = (error: TrackerErrorInfo) => snap({ error, stale: true });
const noAccess = () =>
  failing({ code: "FileAccess", message: "Allow access." });

async function mount(
  s: TrackerSnapshot,
  over: { allowed?: boolean; outcome?: object } = {},
) {
  const order: string[] = [];
  const files = fakeFileServices({
    ask: vi.fn(async () => {
      order.push("ask");
      return over.allowed ?? true;
    }),
  });
  await files.handles.put("f1", new FakeFileHandle(NAME).asHandle());
  const rpc = vi.fn(async (method: string) => {
    order.push(method);
    return method === "tracker.load"
      ? s
      : (over.outcome ?? { status: "done", result: null });
  });
  const services: PopupServices = {
    rpc: rpc as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
    sites: fakeSiteServices(),
    files,
    activeTab: async () => ({ id: 7, url: "https://x.test/job" }),
    drafts: {
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {
      order.push("open board");
    }),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
  };
  render(Popup, { services });
  await until(() => expect(document.body.textContent).not.toBe(""));
  return { services, rpc, files, order };
}

const company = () => screen.findByPlaceholderText<HTMLInputElement>("Company");
const type = async (value: string) =>
  fireEvent.input(await company(), { target: { value } });
const click = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));

describe("the popup of an Excel tracker", () => {
  it("reads the file on every open", async () => {
    const { rpc } = await mount(snap());
    await company();
    expect(rpc).toHaveBeenCalledWith("tracker.load", undefined);
  });

  it("asks nothing while it has access", async () => {
    const { files, rpc } = await mount(snap());
    await type("Acme");
    await click("Add to tracker");
    await until(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.insertRow", expect.anything()),
    );
    expect(files.ask).not.toHaveBeenCalled();
  });

  it.each(["click", "Enter"])(
    "asks for access before adding, on %s",
    async (how) => {
      const { order } = await mount(noAccess());
      await type("Acme");
      order.length = 0;
      if (how === "click") await click("Add to tracker");
      else await fireEvent.keyDown(await company(), { key: "Enter" });
      await until(() => expect(order).toContain("tracker.insertRow"));
      expect(order.slice(0, 2)).toEqual(["ask", "tracker.insertRow"]);
    },
  );

  it("keeps what was typed when access is refused", async () => {
    const { rpc } = await mount(noAccess(), { allowed: false });
    await type("Acme");
    await click("Add to tracker");
    const text = `${PRODUCT_NAME} needs access to “${NAME}” to add this job.`;
    await until(() => expect(document.body.textContent).toContain(text));
    expect((await company()).value).toBe("Acme");
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.insertRow",
      expect.anything(),
    );
  });

  it.each([true, false])(
    "Open board asks first and opens either way (allowed %s)",
    async (allowed) => {
      const { order, services } = await mount(noAccess(), { allowed });
      await company();
      order.length = 0;
      await click("Open board");
      await until(() => expect(services.close).toHaveBeenCalled());
      expect(order).toEqual(["ask", "open board"]);
    },
  );

  it("shows only Add another after an add", async () => {
    await mount(snap());
    await type("Acme");
    await click("Add to tracker");
    const again = await screen.findByRole("button", { name: "Add another" });
    expect(again.classList.contains("primary")).toBe(true);
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
    expect(document.body.textContent).toContain(`Added to ${NAME}.`);
  });

  it("points a duplicate at the board, with no sheet to open", async () => {
    const rows = [
      {
        ref: { key: "acme\u0000", rowNumber: 2 },
        company: "Acme",
        title: "",
        status: [],
        addedOn: "",
        extra: {},
      },
    ];
    await mount(snap({ rows }));
    await type("Acme");
    const hint =
      "Change the company or title to add a different role. To update this one, find it on the board.";
    await until(() => expect(screen.getAllByText(hint)).toBeTruthy());
    expect(screen.getByRole("status").textContent).toContain(hint);
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("shows a file problem with Set up again and no form", async () => {
    const message = `Can't use “${NAME}”: it was moved, renamed or deleted.`;
    const { services } = await mount(failing({ code: "FileProblem", message }));
    expect(
      await screen.findByText(`${message} Showing the copy from 14:02.`),
    ).toBeTruthy();
    expect(screen.queryByPlaceholderText("Company")).toBeNull();
    await click("Set up again");
    expect(services.openOptions).toHaveBeenCalledWith(true);
  });

  it("offers set-up for a file this computer never opened", async () => {
    const message = `Your tracker is the Excel file “${NAME}”. Open it on this computer.`;
    const { services } = await mount(failing({ code: "FileNotHere", message }));
    expect(await screen.findByText(message)).toBeTruthy();
    await click("Set up tracker");
    expect(services.openOptions).toHaveBeenCalledWith(true);
  });
});
