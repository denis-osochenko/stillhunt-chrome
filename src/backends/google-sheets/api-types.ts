import type { SheetProperties } from "./mapping";

export const META_FIELDS =
  "properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))";
export const FORMAT_FIELDS =
  "properties(locale),sheets(properties(sheetId,title),conditionalFormats)";
export const CATEGORY_FILL_FIELDS =
  "sheets(data(rowData(values(effectiveFormat.backgroundColor))))";
export const VALIDATION_FIELDS =
  "sheets(properties(sheetId),data(rowData(values(dataValidation))))";

/** What a row's cells hold as entered, for a removed detail's row (my-details HLD §3). */
export const ENTERED_ROW_FIELDS =
  "sheets(data(rowData(values(userEnteredValue,userEnteredFormat))))";

export interface EnteredRowResponse {
  sheets?: Array<{
    data?: Array<{ rowData?: Array<{ values?: object[] }> }>;
  }>;
}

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

export interface CreateResponse {
  spreadsheetId: string;
  properties?: { title?: string };
  sheets?: Array<{ properties: SheetProperties }>;
}
