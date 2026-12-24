import { CATEGORIES_TITLE } from "@/tracker/categories";
import { headerWidth, ruleSpecs } from "@/tracker/colors";
import { argSeparator, columnLetter } from "@/tracker/formulas";
import * as ops from "../ops/table-ops";
import { FORMAT_FIELDS, VALIDATION_FIELDS } from "./api-types";
import type { FormatsResponse, ValidationResponse } from "./api-types";
import { quoteTitle, type SheetProperties } from "./mapping";
import { STATUSES_TITLE } from "../ops/tabs";
import {
  categoryValidationRequest,
  conditionalFormatRequests,
  isDriftedValidation,
  statusValidationRequest,
} from "./format-requests";
import { CATEGORY_COLUMN, FIRST_DATA_ROW } from "./requests";
import {
  d2Requests,
  seedCategoriesRequests,
  seedStatusesRequests,
  sideTabRequests,
  withAdded,
} from "./side-tabs";
import { type SheetSession, type State } from "./sheet-state";

/** The data validation on the first data cell of the Status column, or null. */
export function statusValidation(
  session: SheetSession,
  state: State,
  statusCol: number,
): Promise<object | null> {
  return validationAt(
    session,
    state.main,
    `${columnLetter(statusCol)}${FIRST_DATA_ROW}`,
  );
}

/** The data validation on one cell (A1 notation) of a tab, or null. */
export async function validationAt(
  session: SheetSession,
  tab: SheetProperties,
  a1: string,
): Promise<object | null> {
  const resp = await session.client.get<ValidationResponse>(session.path, {
    ranges: `${quoteTitle(tab.title)}!${a1}`,
    fields: VALIDATION_FIELDS,
  });
  const sheet =
    resp.sheets?.find((s) => s.properties?.sheetId === tab.sheetId) ??
    resp.sheets?.[0];
  return sheet?.data?.[0]?.rowData?.[0]?.values?.[0]?.dataValidation ?? null;
}

/**
 * Replaces our color rules, writes the Formatting version and, in single
 * mode, adds D2 when there is no validation. Our dropdowns whose source
 * range drifted off row 2 (Sheets shifts it when source rows move) are
 * rewritten; a user's rule is never touched.
 */
export async function format(
  session: SheetSession,
  initial: State,
): Promise<void> {
  let state = initial;
  // Blank Statuses and Categories tabs are seeded below; the rules follow the seed.
  const next = ops.ensureFormatting(state.doc); // SchemaInvalid without a Status column
  const { schema } = ops.parseDocument(ops.withSeedTabs(state.doc));
  const statusCol = schema.columns.Status as number;
  const settings = sideTabRequests(state, "settings", next.tables.settings);
  state = withAdded(state, settings);
  // Before seeding: a tab added below gets a fresh Category dropdown already.
  const statusesTab = state.tabs.statuses;
  const categories = seedCategoriesRequests(state);
  state = withAdded(state, categories);
  const statuses = seedStatusesRequests(state);
  state = withAdded(state, statuses);
  // Colour rules stop at the last non-empty header cell.
  const width = headerWidth(state.doc.tables.main[0] ?? []);
  // Dropdown reads first; the rules read is the last request before the write.
  let d2Needed = false;
  let statusDrift = false;
  if (schema.statusMode === "single") {
    const current = await statusValidation(session, state, statusCol);
    d2Needed = current === null;
    statusDrift =
      current !== null && isDriftedValidation(current, STATUSES_TITLE);
  }
  const categoryDrift =
    statusesTab !== undefined &&
    isDriftedValidation(
      await validationAt(
        session,
        statusesTab,
        `${columnLetter(CATEGORY_COLUMN)}${FIRST_DATA_ROW}`,
      ),
      CATEGORIES_TITLE,
    );
  const fmt = await session.client.get<FormatsResponse>(session.path, {
    fields: FORMAT_FIELDS,
  });
  const rules =
    fmt.sheets?.find((s) => s.properties?.sheetId === state.main.sheetId)
      ?.conditionalFormats ?? [];
  const existing = rules.map((r, index) => {
    const cond = r.booleanRule?.condition;
    return {
      index,
      formula:
        cond?.type === "CUSTOM_FORMULA"
          ? (cond.values?.[0]?.userEnteredValue ?? "")
          : "",
    };
  });
  const requests = [
    ...conditionalFormatRequests(
      state.main.sheetId,
      statusCol,
      width,
      ruleSpecs(schema.labels, schema.categories),
      existing,
      argSeparator(fmt.properties?.locale),
    ),
    ...settings.requests,
    ...categories.requests,
    ...statuses.requests,
  ];
  let structural = settings.added || categories.added || statuses.added;
  if (d2Needed) {
    const d2 = d2Requests(state, statusCol);
    requests.push(...d2.requests);
    structural ||= d2.added;
  } else if (statusDrift)
    requests.push(statusValidationRequest(state.main.sheetId, statusCol, true));
  if (categoryDrift && statusesTab !== undefined)
    requests.push(categoryValidationRequest(statusesTab.sheetId));
  await session.batchUpdate(requests, structural);
}
