import { describe, expect, it } from "vitest";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import {
  storedRules,
  storedTables,
  trackerBytes,
} from "@@/test/fakes/excel/tracker";
import { formattingVersion } from "@/tracker/colors";
import { XlsxBackend } from "./backend";
import { FileSource } from "./file";

runBackendContract("excel", async (seed) => {
  const rules = [...(seed.ourRules ?? []), ...(seed.userRules ?? [])].map((f) =>
    f.replace(/^=/, ""),
  );
  const handle = new FakeFileHandle(
    "Job search.xlsx",
    await trackerBytes(seed.tables, {
      rules,
      ...(seed.formulas ? { formulas: seed.formulas } : {}),
    }),
  );
  const handles = new FakeHandles();
  await handles.put("id", handle.asHandle());
  return {
    backend: new XlsxBackend(new FileSource(handles, "id", handle.name), {
      today: () => seed.today,
      formatOnLoad: false,
    }),
    storageWord: "file",
    read: () => storedTables(handle.bytes),
    readRules: () => storedRules(handle.bytes),
    formattingVersion: (labels, column, categories, width) =>
      formattingVersion(labels, column, categories, width, "file1"),
  };
});

describe("XlsxBackend", () => {
  it("probes the file without reading it", async () => {
    const handle = new FakeFileHandle("a.xlsx", new Uint8Array([1, 2, 3]));
    const handles = new FakeHandles();
    await handles.put("id", handle.asHandle());
    const backend = new XlsxBackend(new FileSource(handles, "id", "a.xlsx"));
    expect(await backend.probe()).toBe("1000:3");
  });
});
