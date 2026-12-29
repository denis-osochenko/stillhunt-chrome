import type { SheetProperties } from "./mapping";

export const META_FIELDS =
  "properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))";
export const FORMAT_FIELDS =
  "properties(locale),sheets(properties(sheetId,title),conditionalFormats)";
export const CATEGORY_FILL_FIELDS =
  "sheets(data(rowData(values(effectiveFormat.backgroundColor))))";
export const VALIDATION_FIELDS =
  "sheets(properties(sheetId),data(rowData(values(dataValidation))))";

/** Everything of a row that the API can write back (my-details HLD D5). */
export const ROW_CELL_FIELDS = [
  "userEnteredValue",
  "userEnteredFormat",
  "dataValidation",
  "note",
  "textFormatRuns",
] as const;
export const WHOLE_ROW_FIELDS = `sheets(data(rowData(values(${ROW_CELL_FIELDS.join(",")}))))`;

export type RowCell = Partial<
  Record<(typeof ROW_CELL_FIELDS)[number], unknown>
>;

export interface WholeRowResponse {
  sheets?: Array<{ data?: Array<{ rowData?: Array<{ values?: RowCell[] }> }> }>;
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
