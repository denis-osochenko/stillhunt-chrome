// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerErrorCode } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { FILE_DUPLICATE_HINTS } from "@/ui/job-form/types";
import { ACCESS_ADVICE } from "@/ui/shared/files/state";
import {
  ACME,
  boardRows,
  card,
  mountPanel,
  NOW,
  openAcme,
  panelField,
  row,
  snap,
  stubWidth,
} from "@@/test/helpers/board";
import { fakeFiles, renderSection } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import Board from "./Board.svelte";

const NAME = "Job tracker 2026-12.xlsx";
const file = (over: Partial<TrackerSnapshot> = {}, rows = boardRows()) =>
  snap(rows, {
    backend: "excel-file",
    source: { name: NAME, id: "f1" },
    ...over,
  });
const broken = (code: TrackerErrorCode, message = "x") =>
  file({ readOnly: true, stale: true, error: { code, message } });

function mount(
  s: TrackerSnapshot,
  over: { ask?: () => Promise<boolean>; onsetup?: () => void } = {},
) {
  const rpc = vi.fn(async () => s);
  const files = fakeFiles(over.ask ? { ask: vi.fn(over.ask) } : {});
  renderSection(
    Board as never,
    { onsetup: over.onsetup },
    {
      rpc: rpc as never,
      files,
      snapshots: { read: async () => s, subscribe: () => () => {} },
    },
  );
  return { rpc, files };
}

beforeEach(() => void stubWidth(1280));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the board of an Excel tracker", () => {
  it("shows the file name as plain text and no link to a sheet", async () => {
    mount(file());
    const name = await screen.findByText(NAME);
    expect(name.closest("a")).toBeNull();
    expect(name.title).toBe(NAME);
    await fireEvent.click(
      within(card("Globex")).getByRole("button", { name: "Card menu" }),
    );
    expect(screen.queryByText(/in sheet/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/\bsheet\b/i);
    expect(
      screen.getByRole("button", { name: "Refresh" }).closest("span")
        ?.outerHTML ?? "",
    ).toContain("Reload from file");
  });

  it("names the file in the duplicate tooltip", async () => {
    mount(file({}, [row("Acme", ["Saved"], 2), row("Acme", ["Saved"], 3)]));
    const [mark] = await screen.findAllByText("Duplicate row");
    expect(mark?.title).toBe(
      "Two rows share this company and title. Edit one of them here or in the file.",
    );
  });

  it("the panel speaks of the file in its notes and offers no row link", async () => {
    mountPanel(
      file({}, [
        {
          ...ACME(),
          extra: { Source: "Referral", Rating: "4.5" },
          formulas: ["Source"],
          typed: ["Rating"],
        },
      ]),
      {
        "tracker.updateCells": () => ({
          status: "failed",
          error: {
            code: "Conflict",
            message: "x",
            current: { Salary: "90k" },
          },
        }),
      },
    );
    await openAcme();
    expect(
      screen.getByText(
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Number or date in the file")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open row/ })).toBeNull();
    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(panelField("Salary"));
    expect(await screen.findByText("Changed in the file.")).toBeTruthy();
  });

  it("the Add job dialog says where to find a job that is already there", async () => {
    mount(file());
    await fireEvent.click(
      await screen.findByRole("button", { name: "Add job" }),
    );
    const dialog = await screen.findByRole("dialog");
    await fireEvent.input(await within(dialog).findByLabelText("Company"), {
      target: { value: "Globex" },
    });
    await fireEvent.input(within(dialog).getByLabelText("Title"), {
      target: { value: boardRows().find((r) => r.company === "Globex")?.title },
    });
    expect(
      await within(dialog).findByText(FILE_DUPLICATE_HINTS.board),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: "Open sheet" }),
    ).toBeNull();
  });

  it("without access: read-only with Allow, which asks for this file and reads it again", async () => {
    const { rpc, files } = mount(broken("FileAccess"));
    expect(
      await screen.findByText(
        `Allow access to “${NAME}” to see the latest copy and make changes.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
    const before = rpc.mock.calls.length;
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(files.ask).toHaveBeenCalledWith("f1");
    await until(() => rpc.mock.calls.length === before + 1);
  });

  it("adds the advice while Chrome asks", async () => {
    mount(broken("FileAccess"), { ask: () => new Promise(() => {}) });
    const allow = await screen.findByRole("button", { name: "Allow" });
    expect(document.body.textContent).not.toContain(ACCESS_ADVICE);
    await fireEvent.click(allow);
    await until(() => document.body.textContent?.includes(ACCESS_ADVICE));
  });

  it("any other problem: the reason, the time of the copy and Set up again", async () => {
    const onsetup = vi.fn();
    mount(broken("FileProblem", "another program is using it"), { onsetup });
    const at = new Date(NOW);
    const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
    expect(
      await screen.findByText(
        `Can't use “${NAME}”: another program is using it. Showing the copy from ${time}.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
    expect(screen.getByText("Globex")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(onsetup).toHaveBeenCalledTimes(1);
  });
});
