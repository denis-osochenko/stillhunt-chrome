import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { installFakeIndexedDb } from "@@/test/fakes/fake-indexeddb";
import { fakeFileHandle } from "@@/test/fakes/excel-file";
import { xlsxBytes } from "@@/test/helpers/xlsx";
import { excelProvider } from "@/backends/excel/provider";
import { SheetsClient } from "@/backends/google-sheets/client";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import { saveHandle, deleteHandle, loadHandle } from "@/platform/file-handles";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { readBackendConfig } from "./backend-config";
import { createBackendFactory } from "./backend-factory";
import { TrackerService } from "./tracker-service";

/**
 * A file the codec cannot keep (excel PRD §4.4): the tracker's rows are out of
 * order (the newer "Updated on" comes second), so the tidy moves them, and the
 * user's own colour rule on the tracker tab refers to row 3, another row than
 * the one it sits on. The refusal comes
 * from the real codec, not the JSON fake.
 */
const rowOf = (values: Record<string, string>): string[] =>
  STANDARD_COLUMNS.map((c) => values[c] ?? "");

const REFUSED = xlsxBytes([
  {
    name: "Tracker",
    rows: [
      [...STANDARD_COLUMNS],
      rowOf({
        Company: "Acme",
        Title: "Eng",
        Status: "Applied",
        "Updated on": "2026-03-01",
      }),
      rowOf({
        Company: "Zeta",
        Title: "Eng",
        Status: "Offer",
        "Updated on": "2026-03-05",
      }),
    ],
    after:
      '<conditionalFormatting sqref="A2:Z3"><cfRule type="expression" dxfId="0" priority="1"><formula>$F3="urgent"</formula></cfRule></conditionalFormatting>',
  },
]);

function makeService() {
  const google = new SheetsClient({
    token: vi.fn(async () => "token"),
    dropToken: async () => {},
    fetch: vi.fn(async () => {
      throw new Error("Google was called");
    }) as unknown as typeof globalThis.fetch,
  });
  const backends = createBackendFactory({
    providers: [
      googleSheetsProvider(google),
      excelProvider({ handles: { load: loadHandle, delete: deleteHandle } }),
    ],
  });
  return new TrackerService({ backends, now: () => 1000 });
}

describe("a file the codec cannot keep, in the service", () => {
  let restore: () => void;

  beforeEach(() => {
    fakeBrowser.reset();
    restore = installFakeIndexedDb().restore;
  });
  afterEach(() => {
    restore();
    vi.restoreAllMocks();
  });

  /** A saved copy of the refused file under `t1`, with its writes counted. */
  async function savedRefused() {
    const handle = fakeFileHandle({ name: "Jobs.xlsx", bytes: REFUSED });
    const writes = vi.spyOn(handle, "createWritable");
    await saveHandle("t1", handle);
    return { writes };
  }

  it("open refuses it with FileUnsupported and writes nothing, and stores no tracker", async () => {
    const service = makeService();
    const { writes } = await savedRefused();
    await expect(
      service.open({ type: "excel", fileId: "t1", name: "Jobs.xlsx" }),
    ).rejects.toMatchObject({
      code: "FileUnsupported",
      message: expect.stringContaining("rule"),
    });
    expect(writes).not.toHaveBeenCalled();
    expect(await readBackendConfig()).toBeNull();
  });

  it("inspect refuses it with FileUnsupported and writes nothing", async () => {
    const service = makeService();
    const { writes } = await savedRefused();
    await expect(service.inspectExcel({ fileId: "t1" })).rejects.toMatchObject({
      code: "FileUnsupported",
    });
    expect(writes).not.toHaveBeenCalled();
  });
});
