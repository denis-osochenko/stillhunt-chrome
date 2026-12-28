import type { SheetProperties } from "./mapping";

export const META_FIELDS =
  "properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount,frozenRowCount)))";
export const FORMAT_FIELDS =
  "properties(locale),sheets(properties(sheetId,title),conditionalFormats)";
export const CATEGORY_FILL_FIELDS =
  "sheets(data(rowData(values(effectiveFormat.backgroundColor))))";
/** Everything of a cell that can be written back (my-details HLD §4). */
export const OWN_CELL_FIELDS =
  "userEnteredValue,userEnteredFormat,textFormatRuns,dataValidation,note";
export const ROW_CELLS_FIELDS = `sheets(data(rowData(values(${OWN_CELL_FIELDS}))))`;
export const VALIDATION_FIELDS =
  "sheets(properties(sheetId),data(rowData(values(dataValidation))))";

export interface Metadata {
  properties?: { title?: string };
  sheets?: Array<{ properties: SheetProperties }>;
}

export interface FormatsResponse {
  properties?: { locale?: string };
  sheets?: Array<{
    properties?: { sheetId?: number };
    conditionalFormats?: Array<{
      booleanRule?: {
        condition?: {
          type?: string;
          values?: Array<{ userEnteredValue?: string }>;
        };
      };
    }>;
  }>;
}

export interface CategoryFillsResponse {
  sheets?: Array<{
    data?: Array<{
      rowData?: Array<{
        values?: Array<{
          effectiveFormat?: {
            backgroundColor?: { red?: number; green?: number; blue?: number };
          };
        }>;
      }>;
    }>;
  }>;
}

export interface RowCellsResponse {
  sheets?: Array<{
    data?: Array<{
      rowData?: Array<{ values?: Array<Record<string, unknown>> }>;
    }>;
  }>;
}

export interface ValidationResponse {
  sheets?: Array<{
    properties?: { sheetId?: number };
    data?: Array<{
      rowData?: Array<{ values?: Array<{ dataValidation?: object }> }>;
    }>;
  }>;
}

export interface CreateResponse {
  spreadsheetId: string;
  properties?: { title?: string };
  sheets?: Array<{ properties: SheetProperties }>;
}
