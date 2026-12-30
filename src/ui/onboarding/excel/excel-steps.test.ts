import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { fakeFiles } from "@@/test/helpers/services";
import {
  allowed,
  createRequest,
  isRefusal,
  isWithheld,
  openRequest,
} from "./excel-steps";

const file = { fileId: "id-1", name: "Jobs.xlsx" };

describe("excel set-up", () => {
  afterEach(() => vi.restoreAllMocks());

  it("builds the two requests; the choice to discard is sent only when made", () => {
    expect(createRequest(file, "single", false)).toEqual({
      type: "excel-file",
      fileId: "id-1",
      statusMode: "single",
    });
    expect(openRequest(file, true)).toEqual({
      type: "excel-file",
      fileId: "id-1",
      name: "Jobs.xlsx",
      discardPending: true,
    });
  });

  it("a question that fails counts as refused", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ask = vi.fn(async () => true);
    expect(await allowed({ files: fakeFiles({ ask }) }, file)).toBe(true);
    expect(ask).toHaveBeenCalledWith("id-1");
    ask.mockRejectedValueOnce(new Error("x"));
    expect(await allowed({ files: fakeFiles({ ask }) }, file)).toBe(false);
  });

  it("tells a refused file from other errors", () => {
    expect(isRefusal(new TrackerError("FileRefused", "x"))).toBe(true);
    expect(isRefusal(new TrackerError("FileProblem", "x"))).toBe(false);
    expect(isRefusal(null)).toBe(false);
    expect(isWithheld(new TrackerError("FileAccess", "x"))).toBe(true);
    expect(isWithheld(undefined)).toBe(false);
  });
});
