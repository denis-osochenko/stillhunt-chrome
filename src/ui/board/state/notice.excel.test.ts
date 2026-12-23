import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { noticeOf } from "./notice";

const excel = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  backend: "excel",
  source: { name: "Job tracker 2026-12.xlsx", id: "h1" },
  schema: null,
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: null,
  stale: false,
  pendingWrites: 0,
  ...over,
});

describe("noticeOf for an Excel file", () => {
  it("offers Allow when Chrome withdrew access", () => {
    expect(
      noticeOf(
        excel({
          readOnly: true,
          stale: true,
          error: { code: "FileAccess", message: "x" },
        }),
      ),
    ).toMatchObject({
      kind: "fileAccess",
      action: "Allow",
      text: expect.stringContaining(
        "Allow access to “Job tracker 2026-12.xlsx” to see the latest copy",
      ),
    });
  });

  it("says the reason and offers Set up again for any other file problem", () => {
    const n = noticeOf(
      excel({
        readOnly: true,
        loadedAt: new Date(2026, 11, 18, 14, 2).getTime(),
        error: {
          code: "FileMissing",
          message: "it was moved, renamed or deleted",
        },
      }),
    );
    expect(n).toEqual({
      kind: "fileProblem",
      text: "Can't use “Job tracker 2026-12.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
      action: "Set up again",
    });
  });

  it("never shows the Google texts for a file", () => {
    const n = noticeOf(
      excel({ error: { code: "Unknown", message: "boom" }, loadedAt: null }),
    );
    expect(n?.text).not.toMatch(/sheet|Google|Try again/);
    expect(n?.kind).toBe("fileProblem");
    expect(PRODUCT_NAME).toBeTruthy();
  });

  it("keeps the view-only notice for a Google Sheet", () => {
    expect(
      noticeOf({ ...excel(), backend: "google-sheets", readOnly: true })?.kind,
    ).toBe("readOnly");
  });
});
