// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { fileProblem, noAccess } from "@/backends/excel/problem";
import { toErrorInfo, type TrackerError } from "@/errors";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import { createFileAccess } from "./access.svelte";
import FileNotice from "./FileNotice.svelte";

afterEach(cleanup);

function setup(e: TrackerError | null, ask = vi.fn(async () => true)) {
  const props = {
    snapshot: settingsSnap({
      backend: "excel",
      source: { id: "f1", name: "Jobs.xlsx" },
      ...(e ? { error: toErrorInfo(e) } : {}),
    }),
    access: createFileAccess({ ask }),
    onAllowed: vi.fn(),
    onSetUpAgain: vi.fn(),
  };
  render(FileNotice, { props });
  return { ask, ...props };
}
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

it("Allow asks Chrome for this file and goes on when it is given", async () => {
  const { ask, onAllowed, onSetUpAgain } = setup(noAccess("Jobs.xlsx"));
  expect(screen.getByRole("alert").textContent).toContain(
    "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
  );
  await click("Allow");
  await until(() => expect(onAllowed).toHaveBeenCalledTimes(1));
  expect(ask).toHaveBeenCalledWith("f1");
  expect(onSetUpAgain).not.toHaveBeenCalled();
});

it("a refusal leaves the notice as it is", async () => {
  const { ask, onAllowed } = setup(
    noAccess("Jobs.xlsx"),
    vi.fn(async () => false),
  );
  await click("Allow");
  await until(() => expect(ask).toHaveBeenCalled());
  expect(onAllowed).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy();
});

it("a problem gives the reason and Set up again", async () => {
  const { onSetUpAgain, ask } = setup(fileProblem("Jobs.xlsx", "missing"));
  expect(screen.getByRole("alert").textContent).toContain(
    "Can't use “Jobs.xlsx”: it was moved, renamed or deleted.",
  );
  await click("Set up again");
  expect(onSetUpAgain).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
});

it("shows nothing for a file that works", () => {
  setup(null);
  expect(screen.queryByRole("alert")).toBeNull();
});
