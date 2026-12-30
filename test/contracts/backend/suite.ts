/**
 * Backend contract suite (HLD §6.3). One `describe` block run against every
 * TrackerBackend: memory and Google Sheets (fake API). The groups live in the
 * sibling files; the shared set-up and tolerant helpers in harness.ts.
 */
import { describe } from "vitest";
import { createCtx, type ContractFactory } from "./harness";
import { detailsGroups } from "./details";
import { headerEditsGroups } from "./header-edits";
import { insertRowGroups } from "./insert-row";
import { loadGroups } from "./load";
import { schemaGroups } from "./schema";
import { setStatusGroups } from "./set-status";
import { settingsGroups } from "./settings";
import { updateCellsGroups } from "./update-cells";

export function runBackendContract(
  name: string,
  make: ContractFactory,
  opts: { details?: false } = {},
): void {
  const ctx = createCtx(make);
  describe(`backend contract: ${name}`, () => {
    loadGroups(ctx);
    insertRowGroups(ctx);
    setStatusGroups(ctx);
    updateCellsGroups(ctx);
    headerEditsGroups(ctx);
    schemaGroups(ctx);
    settingsGroups(ctx);
    if (opts.details !== false) detailsGroups(ctx);
  });
}
