import { describe, expect, it } from "vitest";
import * as workbook from "@/backends/xlsx/workbook";
import { xlsxCodec } from "./codec";

describe("xlsxCodec", () => {
  it("is the engine's three functions, unwrapped", () => {
    expect(xlsxCodec.readWorkbook).toBe(workbook.readWorkbook);
    expect(xlsxCodec.writeWorkbook).toBe(workbook.writeWorkbook);
    expect(xlsxCodec.createWorkbook).toBe(workbook.createWorkbook);
  });
});
