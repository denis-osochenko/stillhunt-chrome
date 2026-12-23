import { runBackendContract } from "@@/test/contracts/backend/suite";
import { createFakeFile } from "@@/test/fakes/fake-file";
import { rulesIn, tablesOf, workbookFile } from "@@/test/helpers/excel-files";
import { ExcelBackend } from "./backend";

runBackendContract("excel", async (seed) => {
  const file = createFakeFile(
    await workbookFile({
      tables: seed.tables,
      ...(seed.formulas ? { formulas: seed.formulas } : {}),
      rules: [...(seed.ourRules ?? []), ...(seed.userRules ?? [])],
    }),
  );
  const backend = new ExcelBackend(async () => file, file.name, {
    today: () => seed.today,
    // Formatting on load is tested below; sorting on load is part of the contract.
    formatOnLoad: false,
  });
  return {
    backend,
    read: () => tablesOf(file.bytes()),
    readRules: () => rulesIn(file.bytes()),
  };
});
