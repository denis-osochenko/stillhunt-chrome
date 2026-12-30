import type { SheetProperties } from "./mapping";

export const META_FIELDS =
  "properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount,frozenRowCount)))";
export const FORMAT_FIELDS =
  "properties(locale),sheets(properties(sheetId,title),conditionalFormats)";
export const CATEGORY_FILL_FIELDS =
  "sheets(data(rowData(values(effectiveFormat.backgroundColor))))";
export const VALIDATION_FIELDS =
  "sheets(properties(sheetId),data(rowData(values(dataValidation))))";
/** What a removed row of the My details tab is kept by, so that Undo brings all of it back (my-details HLD §3); also the mask it is written with. */
export const ROW_CELL_FIELDS =
  "userEnteredValue,userEnteredFormat,note,textFormatRuns,dataValidation";
export const ROW_FIELDS = `sheets(data(rowData(values(${ROW_CELL_FIELDS}))))`;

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

export interface ValidationResponse {
  sheets?: Array<{
    properties?: { sheetId?: number };
    data?: Array<{
      rowData?: Array<{ values?: Array<{ dataValidation?: object }> }>;
    }>;
  }>;
}

export interface RowResponse {
  sheets?: Array<{
    data?: Array<{ rowData?: Array<{ values?: object[] }> }>;
  }>;
}

export interface CreateResponse {
  spreadsheetId: string;
  properties?: { title?: string };
  sheets?: Array<{ properties: SheetProperties }>;
}
