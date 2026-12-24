// @vitest-environment happy-dom
/** The popup over an Excel tracker (Excel PRD §7, §8.1). */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { excelSnapshot } from "@@/test/helpers/excel-snapshot";
import { fakeFiles, fakeSiteServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(cleanup);

const schema = {
  columns: {},
  extraHeaders: [],
  statusMode: "single" as const,
  labels: [{ label: "Saved", category: "" }],
  categories: [],
};
const file = (
  problem?: Parameters<typeof excelSnapshot>[0],
  over: Partial<TrackerSnapshot> = {},
) => excelSnapshot(problem, { schema, ...over });

function mount(s: TrackerSnapshot, over: Partial<PopupServices> = {}) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const rpc = vi.fn(async () => ({ status: "done", result: null }));
  const services: PopupServices = {
    rpc: rpc as never,
    snapshots: {
      read: async () => s,
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
    sites: fakeSiteServices(),
    files: fakeFiles(),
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
  render(Popup, { props: { services } });
  return { services, rpc, push: (x: TrackerSnapshot) => push(x) };
}
const button = (name: string) => screen.findByRole("button", { name });
const main = () => document.querySelector("main") as HTMLElement;
const type = async (company: string) =>
  fireEvent.input(await screen.findByLabelText(/^Company/), {
    target: { value: company },
  });

describe("the popup of an Excel tracker", () => {
  it("names the file and reads it again on opening", async () => {
    const { rpc } = mount(file());
    const name = await screen.findByText("Jobs.xlsx");
    expect(name.closest("[title]")?.getAttribute("title")).toBe("Jobs.xlsx");
    await until(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
  });

  it("after an add, Add another is the only and main button", async () => {
    const { services } = mount(file());
    await type("Acme");
    await fireEvent.click(await button("Add to tracker"));
    const again = await button("Add another");
    expect(services.files.requestAccess).toHaveBeenCalledWith("f1");
    expect(again.classList).toContain("primary");
    expect(within(main()).getAllByRole("button")).toHaveLength(2); // and Open board
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("a job that is there already is found on the board", async () => {
    mount(
      file(undefined, {
        rows: [
          {
            ref: { key: "acme\0", rowNumber: 2 },
            company: "Acme",
            title: "",
            status: ["Saved"],
            extra: {},
          },
        ],
      }),
    );
    await type("Acme");
    await until(() =>
      expect(main().textContent).toContain(
        "To update this one, find it on the board.",
      ),
    );
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("without access the form shows, and the add asks; a refusal keeps what was typed", async () => {
    const requestAccess = vi.fn(async () => false);
    const { rpc } = mount(file(["FileAccess"]), {
      files: fakeFiles({ requestAccess }),
    });
    await type("Acme");
    await fireEvent.click(await button("Add to tracker"));
    await until(() =>
      expect(main().textContent).toContain(
        `${PRODUCT_NAME} needs access to “Jobs.xlsx” to add this job. What you typed is kept.`,
      ),
    );
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.insertRow",
      expect.anything(),
    );
    expect((screen.getByLabelText(/^Company/) as HTMLInputElement).value).toBe(
      "Acme",
    );
    requestAccess.mockResolvedValue(true);
    await fireEvent.click(await button("Add to tracker"));
    await button("Add another");
  });

  it("Open board asks too, and opens the board whatever the answer", async () => {
    const order: string[] = [];
    const { services } = mount(file(["FileAccess"]), {
      files: fakeFiles({
        requestAccess: async () => {
          order.push("ask");
          throw new Error("x");
        },
      }),
      openBoard: async () => void order.push("board"),
    });
    await fireEvent.click(await button("Open board"));
    await until(() => expect(services.close).toHaveBeenCalled());
    expect(order).toEqual(["ask", "board"]);
  });

  it("any other problem shows the reason and Set up again, no form; a good read brings the form back", async () => {
    const t = mount(file(["FileProblem", "another program is using it"]));
    const again = await button("Set up again");
    expect(screen.getByRole("alert").textContent).toBe(
      "Can't use “Jobs.xlsx”: another program is using it. Showing the copy from 14:05.",
    );
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(again);
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
    t.push(file());
    await screen.findByLabelText(/^Company/);
  });

  it("on another computer it says which file to open", async () => {
    const t = mount(file(["FileNotHere"]));
    await fireEvent.click(await button("Set up tracker"));
    expect(main().textContent).toContain(
      "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    );
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
  });
});
