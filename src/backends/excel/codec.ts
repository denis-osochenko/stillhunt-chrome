import {
  createWorkbook,
  readWorkbook,
  writeWorkbook,
} from "@/backends/xlsx/workbook";

/**
 * The OOXML codec the Excel backend uses (excel PRD §3). A seam: tests put a
 * fake here, the product uses `xlsxCodec`.
 */
export interface ExcelCodec {
  readWorkbook: typeof readWorkbook;
  writeWorkbook: typeof writeWorkbook;
  createWorkbook: typeof createWorkbook;
}

export const xlsxCodec: ExcelCodec = {
  readWorkbook,
  writeWorkbook,
  createWorkbook,
};
