// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { ACME, mountPanel, openAcme, tabSnap } from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";

beforeEach(() => {
  fakeBrowser.reset();
  location.hash = "";
  reduceMotion();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("card panel for an Excel file", () => {
  it("says the file for formula and typed cells, and has no link to the row", async () => {
    mountPanel(
      tabSnap(
        [
          {
            ...ACME(),
            extra: { Rating: "4.5" },
            formulas: ["Company"],
            typed: ["Rating"],
          },
        ],
        { backend: "excel", source: { name: "Jobs.xlsx", id: "h1" } },
      ),
    );
    await openAcme();
    expect(
      screen.getByText(
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Number or date in the file")).toBeTruthy();
    expect(screen.queryByText("Formula in the sheet")).toBeNull();
    expect(
      screen.queryByRole("link", { name: /Open row in sheet/ }),
    ).toBeNull();
  });
});
