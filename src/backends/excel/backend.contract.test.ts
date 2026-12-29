import { runBackendContract } from "@@/test/contracts/backend/suite";
import { FakeFile } from "@@/test/fakes/excel/file";
import { readRules, readTables, seedFile } from "@@/test/fakes/excel/tracker";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";

runBackendContract("excel", async (seed) => {
  const disk = new FakeFile(
    await seedFile({
      tables: seed.tables,
      rules: [...(seed.userRules ?? []), ...(seed.ourRules ?? [])],
      ...(seed.formulas ? { formulas: seed.formulas } : {}),
    }),
  );
  return {
    place: "file",
    backend: new ExcelBackend(new TrackerFile(async () => disk), {
      today: () => seed.today,
      // Formatting on load is tested in backend.test.ts; sorting on load is part of the contract.
      formatOnLoad: false,
    }),
    read: () => readTables(disk.bytes),
    readRules: () => readRules(disk.bytes),
  };
});
