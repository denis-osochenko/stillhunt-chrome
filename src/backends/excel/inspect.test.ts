import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { TrackerError } from "@/errors";
import { backendFor, trackerBytes } from "@@/test/helpers/excel-tracker";
import { rawBook } from "@@/test/helpers/workbook";
import { newTracker } from "./create";
import { inspectFile } from "./inspect";

const refusal = async (bytes: Uint8Array) => {
  const { file, handle } = backendFor(bytes);
  const e = await inspectFile(file).then(
    () => null,
    (error: unknown) => error as TrackerError,
  );
  expect(handle.writes).toBe(0);
  expect(handle.bytes).toEqual(bytes);
  return e?.message.replace(/[A-Z]\w+(?= can)/, "<product>");
};

describe("inspect", () => {
  it("knows a tracker", async () => {
    const { file, handle } = backendFor(await newTracker("single"));
    handle.permission = "prompt"; // the open dialog gives reading only
    expect(await inspectFile(file)).toEqual({
      tab: "Tracker",
      isTracker: true,
      missingColumns: [],
      missingTabs: [],
      dataRows: 0,
      canEdit: true,
    });
  });

  it("says what another file lacks", async () => {
    const { file } = backendFor(
      new Uint8Array(
        readFileSync("test/fixtures/excel/applications-1904.xlsx"),
      ),
    );
    expect(await inspectFile(file)).toMatchObject({
      tab: "Applications",
      isTracker: false,
      missingTabs: ["Statuses", "Categories", "Settings"],
      dataRows: 1,
    });
  });

  it("refuses a file with a password, one that is no Excel file, and one it cannot keep", async () => {
    const ole = (name: string) =>
      new Uint8Array([
        ...[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0],
        ...[...name].flatMap((c) => [c.charCodeAt(0), 0]),
        0,
        0,
      ]);
    expect(await refusal(ole("EncryptedPackage"))).toBe(
      "“Jobs.xlsx” has a password, so <product> can't read it. Remove the password in Excel, or pick another file.",
    );
    const other =
      "“Jobs.xlsx” isn't an Excel file <product> can read. In Excel, save it as .xlsx and try again.";
    expect(await refusal(ole("Workbook"))).toBe(other);
    expect(await refusal(new Uint8Array())).toBe(other);
    expect(
      await refusal(
        trackerBytes({
          tables: {
            main: [
              ["Company", "Title"],
              ["a", "b"],
              ["c", "d"],
            ],
          },

          main: {
            after: '<mergeCells><mergeCell ref="A2:A3"/></mergeCells>',
          },
        }),
      ),
    ).toBe(
      "“Jobs.xlsx” contains cells merged across jobs, which <product> can't keep safely. Pick another file, or create a new tracker.",
    );
  });

  it("refuses a file whose tab is damaged or far too long", async () => {
    const sheet = (data: string) => rawBook({ sheets: [{ name: "A", data }] });
    expect(await refusal(sheet("<row><c></row>"))).toBe(
      "“Jobs.xlsx” isn't an Excel file <product> can read. In Excel, save it as .xlsx and try again.",
    );
    expect(await refusal(sheet("<row/>".repeat(1_000_000)))).toBe(
      "“Jobs.xlsx” contains too many cells, which <product> can't keep safely. Pick another file, or create a new tracker.",
    );
  }, 20_000);

  it("reads the first tab that is not one of ours", async () => {
    const { file } = backendFor(
      rawBook({
        sheets: [
          { name: "Settings", rows: [["Key", "Value"]] },
          {
            name: "My jobs",
            rows: [
              ["company", "TITLE"],
              ["a", "b"],
            ],
          },
        ],
      }),
    );
    expect(await inspectFile(file)).toMatchObject({
      tab: "My jobs",
      isTracker: true,
      missingTabs: ["Statuses", "Categories"],
    });
  });
});
